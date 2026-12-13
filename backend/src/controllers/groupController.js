import { Group, GroupMember, GroupMessage, GroupJoinRequest, User } from '../models/index.js';
import { Op } from 'sequelize';
import { resolveUploadedFileUrl } from '../utils/mediaStorage.js';

const ALLOWED_DISAPPEARING_SECONDS = [0, 60, 3600, 86400, 604800];

const formatGroupForUser = async (group, viewerId) => {
  const members = await GroupMember.findAll({
    where: { groupId: group.id },
    include: [{ as: 'user', model: User, attributes: { exclude: ['password'] } }],
    order: [['joinedAt', 'ASC']],
  });

  const myMembership = members.find((m) => Number(m.userId) === Number(viewerId));
  const now = new Date();
  const msgWhere = [
    { groupId: group.id },
    { [Op.or]: [{ expiresAt: null }, { expiresAt: { [Op.gt]: now } }] },
  ];
  if (myMembership?.clearedAt) {
    msgWhere.push({ createdAt: { [Op.gt]: new Date(myMembership.clearedAt) } });
  }

  const lastMessage = await GroupMessage.findOne({
    where: { [Op.and]: msgWhere },
    include: [{ as: 'sender', model: User, attributes: ['id', 'username', 'profilePicture'] }],
    order: [['id', 'DESC']],
  });

  return {
    id: group.id,
    isGroup: true,
    name: group.name,
    description: group.description || '',
    avatar: group.avatar || null,
    adminId: group.adminId,
    role: myMembership?.role || 'member',
    disappearingSeconds: group.disappearingSeconds || 0,
    members: members.map((m) => ({
      id: m.user?.id || m.userId,
      username: m.user?.username || 'User',
      email: m.user?.email,
      profilePicture: m.user?.profilePicture,
      status: m.user?.status,
      role: m.role,
    })),
    lastMessage: lastMessage || null,
    createdAt: group.createdAt,
    updatedAt: group.updatedAt,
  };
};

export const createGroup = async (req, res, next) => {
  try {
    const adminId = Number(req.user.userId);
    const { name, description } = req.body;
    let memberIds = req.body.memberIds || [];

    if (typeof memberIds === 'string') {
      try {
        memberIds = JSON.parse(memberIds);
      } catch {
        memberIds = memberIds.split(',').map((s) => Number(s.trim()));
      }
    }

    if (!name || !name.trim()) {
      return res.status(400).json({ message: 'Group name is required' });
    }

    const uniqueMemberIds = [
      ...new Set(
        (Array.isArray(memberIds) ? memberIds : [])
          .map((id) => Number(id))
          .filter((id) => id && !Number.isNaN(id) && id !== adminId)
      ),
    ];

    if (uniqueMemberIds.length === 0) {
      return res.status(400).json({ message: 'Select at least 1 other member for the group' });
    }

    const validUsers = await User.findAll({
      where: { id: { [Op.in]: uniqueMemberIds } },
      attributes: ['id'],
    });
    const validIds = validUsers.map((u) => Number(u.id));

    let avatar = null;
    if (req.file) {
      avatar = await resolveUploadedFileUrl(req.file);
    }

    const group = await Group.create({
      name: name.trim().slice(0, 100),
      description: description ? String(description).trim().slice(0, 255) : '',
      avatar,
      adminId,
      disappearingSeconds: 0,
    });

    const memberRows = [
      { groupId: group.id, userId: adminId, role: 'admin' },
      ...validIds.map((uid) => ({ groupId: group.id, userId: uid, role: 'member' })),
    ];

    await GroupMember.bulkCreate(memberRows);

    const formatted = await formatGroupForUser(group, adminId);

    const io = req.app.get('io');
    if (io) {
      const allIds = [adminId, ...validIds];
      for (const uid of allIds) {
        const memberFormatted = await formatGroupForUser(group, uid);
        io.to(`user:${uid}`).to(`user:${String(uid)}`).emit('group:created', memberFormatted);
      }
      io.emit('group:discover-updated');
    }

    res.status(201).json({
      message: 'Group created successfully',
      group: formatted,
    });
  } catch (error) {
    next(error);
  }
};

export const getUserGroups = async (req, res, next) => {
  try {
    const userId = Number(req.user.userId);
    const memberships = await GroupMember.findAll({
      where: { userId },
      include: [{ as: 'group', model: Group }],
    });

    const groups = [];
    for (const m of memberships) {
      if (m.group) {
        groups.push(await formatGroupForUser(m.group, userId));
      }
    }

    groups.sort((a, b) => {
      const dateA = a.lastMessage?.createdAt ? new Date(a.lastMessage.createdAt) : new Date(a.updatedAt);
      const dateB = b.lastMessage?.createdAt ? new Date(b.lastMessage.createdAt) : new Date(b.updatedAt);
      return dateB - dateA;
    });

    res.status(200).json({ groups });
  } catch (error) {
    next(error);
  }
};

export const getGroupMessages = async (req, res, next) => {
  try {
    const groupId = Number(req.params.groupId);
    const userId = Number(req.user.userId);
    const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
    const beforeId = req.query.before ? Number(req.query.before) : null;

    const membership = await GroupMember.findOne({ where: { groupId, userId } });
    if (!membership) {
      return res.status(403).json({ message: 'You are not a member of this group' });
    }

    const now = new Date();
    const whereConditions = [
      { groupId },
      { [Op.or]: [{ expiresAt: null }, { expiresAt: { [Op.gt]: now } }] },
    ];

    if (membership.clearedAt) {
      whereConditions.push({ createdAt: { [Op.gt]: new Date(membership.clearedAt) } });
    }

    if (beforeId && !Number.isNaN(beforeId)) {
      whereConditions.push({ id: { [Op.lt]: beforeId } });
    }

    const rows = await GroupMessage.findAll({
      where: { [Op.and]: whereConditions },
      include: [{ as: 'sender', model: User, attributes: ['id', 'username', 'profilePicture'] }],
      order: [['id', 'DESC']],
      limit: limit + 1,
    });

    const hasMore = rows.length > limit;
    const messages = rows.slice(0, limit).reverse();

    res.status(200).json({ messages, hasMore });
  } catch (error) {
    next(error);
  }
};

export const sendGroupMessage = async (req, res, next) => {
  try {
    const groupId = Number(req.params.groupId);
    const senderId = Number(req.user.userId);
    const { content, fileUrl, fileType, fileName, replyTo } = req.body;

    if (!content && !fileUrl) {
      return res.status(400).json({ message: 'Invalid message data' });
    }

    const membership = await GroupMember.findOne({ where: { groupId, userId: senderId } });
    if (!membership) {
      return res.status(403).json({ message: 'You are not a member of this group' });
    }

    const group = await Group.findByPk(groupId);
    if (!group) {
      return res.status(404).json({ message: 'Group not found' });
    }

    const expiresAt =
      group.disappearingSeconds > 0
        ? new Date(Date.now() + group.disappearingSeconds * 1000)
        : null;

    const created = await GroupMessage.create({
      groupId,
      senderId,
      content: content || null,
      fileUrl: fileUrl || null,
      fileType: fileType || null,
      fileName: fileName || null,
      replyTo: replyTo ? (typeof replyTo === 'object' ? JSON.stringify(replyTo) : replyTo) : null,
      reactions: '[]',
      isDeleted: false,
      isEdited: false,
      expiresAt,
    });

    const sender = await User.findByPk(senderId, {
      attributes: ['id', 'username', 'profilePicture'],
    });

    const messageData = {
      id: created.id,
      groupId,
      isGroup: true,
      senderId,
      sender: sender ? sender.toJSON() : { id: senderId, username: 'User' },
      content: created.content,
      fileUrl: created.fileUrl,
      fileType: created.fileType,
      fileName: created.fileName,
      replyTo: created.replyTo,
      reactions: created.reactions,
      isDeleted: created.isDeleted,
      isEdited: created.isEdited,
      expiresAt: created.expiresAt,
      createdAt: created.createdAt,
    };

    const io = req.app.get('io');
    if (io) {
      const members = await GroupMember.findAll({ where: { groupId }, attributes: ['userId'] });
      for (const m of members) {
        io.to(`user:${m.userId}`).to(`user:${String(m.userId)}`).emit('group:message-new', messageData);
      }
    }

    res.status(201).json({ message: 'Message sent', data: messageData });
  } catch (error) {
    next(error);
  }
};

export const updateGroup = async (req, res, next) => {
  try {
    const groupId = Number(req.params.groupId);
    const userId = Number(req.user.userId);
    const { name, description } = req.body;

    const group = await Group.findByPk(groupId);
    if (!group) return res.status(404).json({ message: 'Group not found' });

    const myMembership = await GroupMember.findOne({ where: { groupId, userId } });
    if (!myMembership || myMembership.role !== 'admin') {
      return res.status(403).json({ message: 'Only group admins can edit group details' });
    }

    if (name !== undefined) {
      if (!String(name).trim()) {
        return res.status(400).json({ message: 'Group name cannot be empty' });
      }
      group.name = String(name).trim().slice(0, 100);
    }

    if (description !== undefined) {
      group.description = String(description).trim().slice(0, 255);
    }

    if (req.file) {
      group.avatar = await resolveUploadedFileUrl(req.file);
    }

    await group.save();

    const updated = await formatGroupForUser(group, userId);

    const io = req.app.get('io');
    if (io) {
      for (const m of updated.members) {
        const memberGroup = await formatGroupForUser(group, m.id);
        io.to(`user:${m.id}`).to(`user:${String(m.id)}`).emit('group:updated', memberGroup);
      }
    }

    res.status(200).json({ message: 'Group updated successfully', group: updated });
  } catch (error) {
    next(error);
  }
};

export const deleteGroup = async (req, res, next) => {
  try {
    const groupId = Number(req.params.groupId);
    const userId = Number(req.user.userId);

    const group = await Group.findByPk(groupId);
    if (!group) return res.status(404).json({ message: 'Group not found' });

    const myMembership = await GroupMember.findOne({ where: { groupId, userId } });
    if (!myMembership || myMembership.role !== 'admin') {
      return res.status(403).json({ message: 'Only group admins can delete the group' });
    }

    const members = await GroupMember.findAll({ where: { groupId }, attributes: ['userId'] });

    await GroupJoinRequest.destroy({ where: { groupId } });
    await GroupMessage.destroy({ where: { groupId } });
    await GroupMember.destroy({ where: { groupId } });
    await group.destroy();

    const io = req.app.get('io');
    if (io) {
      for (const m of members) {
        io.to(`user:${m.userId}`).to(`user:${String(m.userId)}`).emit('group:removed', {
          groupId,
          deletedBy: userId,
        });
      }
      io.emit('group:discover-updated');
    }

    res.status(200).json({ message: 'Group deleted successfully', groupId });
  } catch (error) {
    next(error);
  }
};

export const addGroupMembers = async (req, res, next) => {
  try {
    const groupId = Number(req.params.groupId);
    const userId = Number(req.user.userId);
    const { memberIds } = req.body;

    const group = await Group.findByPk(groupId);
    if (!group) return res.status(404).json({ message: 'Group not found' });

    const myMembership = await GroupMember.findOne({ where: { groupId, userId } });
    if (!myMembership || myMembership.role !== 'admin') {
      return res.status(403).json({ message: 'Only group admins can add members' });
    }

    const idsToAdd = (Array.isArray(memberIds) ? memberIds : [memberIds])
      .map((id) => Number(id))
      .filter((id) => id && !Number.isNaN(id));

    for (const uid of idsToAdd) {
      await GroupMember.findOrCreate({
        where: { groupId, userId: uid },
        defaults: { groupId, userId: uid, role: 'member' },
      });
    }

    const updated = await formatGroupForUser(group, userId);

    const io = req.app.get('io');
    if (io) {
      for (const m of updated.members) {
        const memberGroup = await formatGroupForUser(group, m.id);
        io.to(`user:${m.id}`).to(`user:${String(m.id)}`).emit('group:updated', memberGroup);
      }
    }

    res.status(200).json({ message: 'Members added', group: updated });
  } catch (error) {
    next(error);
  }
};

export const removeGroupMember = async (req, res, next) => {
  try {
    const groupId = Number(req.params.groupId);
    const targetUserId = Number(req.params.memberId);
    const requesterId = Number(req.user.userId);

    const group = await Group.findByPk(groupId);
    if (!group) return res.status(404).json({ message: 'Group not found' });

    const myMembership = await GroupMember.findOne({ where: { groupId, userId: requesterId } });
    if (!myMembership) {
      return res.status(403).json({ message: 'Not a group member' });
    }

    const isSelfLeave = targetUserId === requesterId;
    if (!isSelfLeave && myMembership.role !== 'admin') {
      return res.status(403).json({ message: 'Only admins can remove other members' });
    }

    await GroupMember.destroy({ where: { groupId, userId: targetUserId } });

    const remaining = await GroupMember.findAll({
      where: { groupId },
      order: [['joinedAt', 'ASC']],
    });

    const io = req.app.get('io');
    if (io) {
      io.to(`user:${targetUserId}`).to(`user:${String(targetUserId)}`).emit('group:removed', { groupId });
    }

    if (remaining.length === 0) {
      await GroupJoinRequest.destroy({ where: { groupId } });
      await GroupMessage.destroy({ where: { groupId } });
      await group.destroy();
      if (io) io.emit('group:discover-updated');
      return res.status(200).json({ message: 'Group deleted as no members remain', groupDeleted: true });
    }

    // Transfer admin role if the admin left
    if (Number(group.adminId) === targetUserId) {
      const nextAdmin = remaining[0];
      group.adminId = nextAdmin.userId;
      await group.save();
      nextAdmin.role = 'admin';
      await nextAdmin.save();
    }

    const updated = await formatGroupForUser(group, requesterId);
    if (io) {
      for (const m of remaining) {
        const memberGroup = await formatGroupForUser(group, m.userId);
        io.to(`user:${m.userId}`).to(`user:${String(m.userId)}`).emit('group:updated', memberGroup);
      }
    }

    res.status(200).json({ message: isSelfLeave ? 'Left group' : 'Member removed', group: updated });
  } catch (error) {
    next(error);
  }
};

export const clearGroupMessages = async (req, res, next) => {
  try {
    const groupId = Number(req.params.groupId);
    const userId = Number(req.user.userId);

    const membership = await GroupMember.findOne({ where: { groupId, userId } });
    if (!membership) {
      return res.status(403).json({ message: 'Not a group member' });
    }

    membership.clearedAt = new Date();
    await membership.save();

    res.status(200).json({ message: 'Group chat cleared' });
  } catch (error) {
    next(error);
  }
};

export const updateGroupDisappearing = async (req, res, next) => {
  try {
    const groupId = Number(req.params.groupId);
    const userId = Number(req.user.userId);
    const seconds = Number(req.body.seconds ?? 0);

    if (!ALLOWED_DISAPPEARING_SECONDS.includes(seconds)) {
      return res.status(400).json({ message: 'Invalid timer value' });
    }

    const membership = await GroupMember.findOne({ where: { groupId, userId } });
    if (!membership || membership.role !== 'admin') {
      return res.status(403).json({ message: 'Only group admins can change disappearing settings' });
    }

    const group = await Group.findByPk(groupId);
    if (!group) return res.status(404).json({ message: 'Group not found' });

    group.disappearingSeconds = seconds;
    await group.save();

    const io = req.app.get('io');
    if (io) {
      const members = await GroupMember.findAll({ where: { groupId }, attributes: ['userId'] });
      for (const m of members) {
        io.to(`user:${m.userId}`).to(`user:${String(m.userId)}`).emit('group:disappearing-updated', {
          groupId,
          disappearingSeconds: seconds,
        });
      }
    }

    res.status(200).json({ message: 'Group disappearing timer updated', disappearingSeconds: seconds });
  } catch (error) {
    next(error);
  }
};

// Discover existing groups that the user has NOT joined yet
export const discoverGroups = async (req, res, next) => {
  try {
    const userId = Number(req.user.userId);

    const myMemberships = await GroupMember.findAll({
      where: { userId },
      attributes: ['groupId'],
    });
    const myGroupIds = myMemberships.map((m) => Number(m.groupId));

    const whereClause = myGroupIds.length > 0 ? { id: { [Op.notIn]: myGroupIds } } : {};

    const groups = await Group.findAll({
      where: whereClause,
      include: [
        { as: 'admin', model: User, attributes: ['id', 'username', 'profilePicture'] },
        { as: 'members', model: GroupMember, attributes: ['id', 'userId'] },
      ],
      order: [['createdAt', 'DESC']],
    });

    const myRequests = await GroupJoinRequest.findAll({
      where: { userId },
    });
    const reqByGroupId = new Map();
    for (const r of myRequests) {
      reqByGroupId.set(Number(r.groupId), r);
    }

    const formatted = groups.map((g) => {
      const existingReq = reqByGroupId.get(Number(g.id));
      return {
        id: g.id,
        name: g.name,
        description: g.description || '',
        avatar: g.avatar || null,
        adminId: g.adminId,
        admin: g.admin || null,
        memberCount: g.members?.length || 0,
        joinRequestId: existingReq?.id || null,
        joinRequestStatus: existingReq?.status || 'none',
        createdAt: g.createdAt,
      };
    });

    res.status(200).json({ groups: formatted });
  } catch (error) {
    next(error);
  }
};

// Request to join an existing group
export const requestToJoinGroup = async (req, res, next) => {
  try {
    const groupId = Number(req.params.groupId);
    const userId = Number(req.user.userId);

    const group = await Group.findByPk(groupId);
    if (!group) {
      return res.status(404).json({ message: 'Group not found' });
    }

    const existingMember = await GroupMember.findOne({ where: { groupId, userId } });
    if (existingMember) {
      return res.status(400).json({ message: 'You are already a member of this group' });
    }

    let joinReq = await GroupJoinRequest.findOne({ where: { groupId, userId } });
    if (joinReq) {
      if (joinReq.status === 'pending') {
        return res.status(200).json({
          message: 'Join request already pending',
          request: joinReq,
        });
      }
      joinReq.status = 'pending';
      await joinReq.save();
    } else {
      joinReq = await GroupJoinRequest.create({
        groupId,
        userId,
        status: 'pending',
      });
    }

    const requester = await User.findByPk(userId, {
      attributes: ['id', 'username', 'email', 'profilePicture'],
    });

    const payload = {
      id: joinReq.id,
      groupId: group.id,
      groupName: group.name,
      groupAvatar: group.avatar || null,
      userId,
      status: 'pending',
      user: requester ? requester.toJSON() : { id: userId, username: 'User' },
      group: { id: group.id, name: group.name, avatar: group.avatar || null },
      createdAt: joinReq.createdAt,
    };

    const io = req.app.get('io');
    if (io) {
      // Notify group admin immediately for approval
      io.to(`user:${group.adminId}`)
        .to(`user:${String(group.adminId)}`)
        .emit('group:join-request-received', payload);
    }

    res.status(201).json({
      message: 'Join request sent to group admin',
      request: payload,
    });
  } catch (error) {
    next(error);
  }
};

// Get incoming join requests (for groups I admin) and outgoing join requests (I sent)
export const getGroupJoinRequests = async (req, res, next) => {
  try {
    const userId = Number(req.user.userId);

    const adminMemberships = await GroupMember.findAll({
      where: { userId, role: 'admin' },
      attributes: ['groupId'],
    });
    const adminGroupIds = adminMemberships.map((m) => Number(m.groupId));

    let incoming = [];
    if (adminGroupIds.length > 0) {
      const incomingRows = await GroupJoinRequest.findAll({
        where: {
          groupId: { [Op.in]: adminGroupIds },
          status: 'pending',
        },
        include: [
          { as: 'group', model: Group, attributes: ['id', 'name', 'avatar'] },
          { as: 'user', model: User, attributes: ['id', 'username', 'email', 'profilePicture'] },
        ],
        order: [['createdAt', 'DESC']],
      });
      incoming = incomingRows.map((r) => ({
        id: r.id,
        groupId: r.groupId,
        groupName: r.group?.name || 'Group',
        groupAvatar: r.group?.avatar || null,
        userId: r.userId,
        status: r.status,
        group: r.group,
        user: r.user,
        createdAt: r.createdAt,
      }));
    }

    const outgoingRows = await GroupJoinRequest.findAll({
      where: { userId, status: 'pending' },
      include: [{ as: 'group', model: Group, attributes: ['id', 'name', 'avatar', 'description'] }],
      order: [['createdAt', 'DESC']],
    });

    const outgoing = outgoingRows.map((r) => ({
      id: r.id,
      groupId: r.groupId,
      groupName: r.group?.name || 'Group',
      groupAvatar: r.group?.avatar || null,
      userId: r.userId,
      status: r.status,
      group: r.group,
      createdAt: r.createdAt,
    }));

    res.status(200).json({ incoming, outgoing });
  } catch (error) {
    next(error);
  }
};

// Admin approves a group join request
export const approveGroupJoinRequest = async (req, res, next) => {
  try {
    const requestId = Number(req.params.requestId);
    const adminUserId = Number(req.user.userId);

    const joinReq = await GroupJoinRequest.findByPk(requestId);
    if (!joinReq) {
      return res.status(404).json({ message: 'Join request not found' });
    }

    const group = await Group.findByPk(joinReq.groupId);
    if (!group) {
      return res.status(404).json({ message: 'Group not found' });
    }

    const adminMembership = await GroupMember.findOne({
      where: { groupId: group.id, userId: adminUserId, role: 'admin' },
    });
    if (!adminMembership) {
      return res.status(403).json({ message: 'Only group admins can approve join requests' });
    }

    if (joinReq.status === 'approved') {
      const formatted = await formatGroupForUser(group, adminUserId);
      return res.status(200).json({ message: 'Request already approved', group: formatted });
    }

    joinReq.status = 'approved';
    await joinReq.save();

    await GroupMember.findOrCreate({
      where: { groupId: group.id, userId: joinReq.userId },
      defaults: { groupId: group.id, userId: joinReq.userId, role: 'member' },
    });

    const requester = await User.findByPk(joinReq.userId, {
      attributes: ['id', 'username', 'profilePicture'],
    });

    // Log welcome message in group chat
    const joinMsg = await GroupMessage.create({
      groupId: group.id,
      senderId: joinReq.userId,
      content: `👋 ${requester?.username || 'A new member'} joined the group`,
      reactions: '[]',
      isDeleted: false,
      isEdited: false,
    });

    const adminFormattedGroup = await formatGroupForUser(group, adminUserId);
    const requesterFormattedGroup = await formatGroupForUser(group, joinReq.userId);

    const io = req.app.get('io');
    if (io) {
      // Send newly unlocked group to requester
      io.to(`user:${joinReq.userId}`)
        .to(`user:${String(joinReq.userId)}`)
        .emit('group:join-request-approved', {
          requestId: joinReq.id,
          groupId: group.id,
          userId: joinReq.userId,
          group: requesterFormattedGroup,
        });

      // Update all group members & emit welcome message
      for (const m of adminFormattedGroup.members) {
        const memberGroup = await formatGroupForUser(group, m.id);
        io.to(`user:${m.id}`).to(`user:${String(m.id)}`).emit('group:updated', memberGroup);
        io.to(`user:${m.id}`).to(`user:${String(m.id)}`).emit('group:message-new', {
          id: joinMsg.id,
          groupId: group.id,
          isGroup: true,
          senderId: joinReq.userId,
          sender: requester ? requester.toJSON() : { id: joinReq.userId, username: 'Member' },
          content: joinMsg.content,
          reactions: '[]',
          isDeleted: false,
          isEdited: false,
          createdAt: joinMsg.createdAt,
        });
      }
    }

    res.status(200).json({
      message: 'Join request approved',
      requestId: joinReq.id,
      group: adminFormattedGroup,
    });
  } catch (error) {
    next(error);
  }
};

// Admin declines OR requester cancels a group join request
export const rejectGroupJoinRequest = async (req, res, next) => {
  try {
    const requestId = Number(req.params.requestId);
    const userId = Number(req.user.userId);

    const joinReq = await GroupJoinRequest.findByPk(requestId);
    if (!joinReq) {
      return res.status(404).json({ message: 'Join request not found' });
    }

    const group = await Group.findByPk(joinReq.groupId);
    if (!group) {
      return res.status(404).json({ message: 'Group not found' });
    }

    const isRequesterCancelling = Number(joinReq.userId) === userId;
    const isAdmin = Boolean(
      await GroupMember.findOne({ where: { groupId: group.id, userId, role: 'admin' } })
    );

    if (!isRequesterCancelling && !isAdmin) {
      return res.status(403).json({ message: 'Unauthorized to update this join request' });
    }

    const io = req.app.get('io');

    if (isRequesterCancelling) {
      const requesterId = Number(joinReq.userId);
      await joinReq.destroy();

      if (io) {
        const payload = { requestId, groupId: group.id, userId: requesterId };
        io.to(`user:${group.adminId}`).to(`user:${String(group.adminId)}`).emit('group:join-request-cancelled', payload);
        io.to(`user:${requesterId}`).to(`user:${String(requesterId)}`).emit('group:join-request-cancelled', payload);
      }

      return res.status(200).json({ message: 'Join request cancelled', action: 'cancelled', requestId });
    }

    joinReq.status = 'rejected';
    await joinReq.save();

    if (io) {
      const payload = {
        requestId,
        groupId: group.id,
        groupName: group.name,
        userId: Number(joinReq.userId),
      };
      io.to(`user:${joinReq.userId}`).to(`user:${String(joinReq.userId)}`).emit('group:join-request-rejected', payload);
      io.to(`user:${group.adminId}`).to(`user:${String(group.adminId)}`).emit('group:join-request-rejected', payload);
    }

    res.status(200).json({ message: 'Join request declined', action: 'rejected', requestId });
  } catch (error) {
    next(error);
  }
};
