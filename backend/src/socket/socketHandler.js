import { Op } from 'sequelize';
import { User, Message, Chat, Group, GroupMember, GroupMessage } from '../models/index.js';
import { verifyToken } from '../utils/jwt.js';
import { isEitherBlocked } from '../utils/blockUtils.js';

const getAcceptedChat = async (chatId, userId) => {
  if (!chatId || !userId) return null;
  const chat = await Chat.findByPk(chatId);
  if (!chat) return null;
  if (Number(chat.user1Id) !== Number(userId) && Number(chat.user2Id) !== Number(userId)) {
    return null;
  }
  if (chat.status !== 'accepted') return null;
  return chat;
};

const emitToGroupMembers = async (io, groupId, event, payload, excludeUserId = null) => {
  const members = await GroupMember.findAll({ where: { groupId }, attributes: ['userId'] });
  for (const m of members) {
    if (excludeUserId && Number(m.userId) === Number(excludeUserId)) continue;
    io.to(`user:${m.userId}`).to(`user:${String(m.userId)}`).emit(event, payload);
  }
};

const onlineUsers = new Map(); // userId -> socketId
const typingUsers = new Map(); // chatId -> Set of userIds
const activeCalls = new Map(); // callId -> call details
const userCallMap = new Map(); // userId -> callId
const activeGroupCalls = new Map(); // groupId -> group call details
const userGroupCallMap = new Map(); // userId -> groupId

export const initializeSocket = (io) => {
  io.on('connection', (socket) => {
    console.log('User connected:', socket.id);

    // User comes online
    socket.on('user:online', async (data) => {
      try {
        const token = data?.token;
        const decoded = verifyToken(token);

        if (!decoded) {
          socket.disconnect();
          return;
        }

        const userId = Number(decoded.userId);
        onlineUsers.set(userId, socket.id);
        onlineUsers.set(String(userId), socket.id);

        await User.update({ status: 'online', lastSeen: new Date() }, { where: { id: userId } });

        io.emit('user:status-change', {
          userId,
          status: 'online',
        });

        socket.userId = userId;
        socket.join(`user:${userId}`);
        socket.join(`user:${String(userId)}`);

        console.log(`User ${userId} is now online (socket: ${socket.id})`);
      } catch (error) {
        console.error('Error in user:online:', error);
      }
    });

    // Send message event
    socket.on('message:send', async (data) => {
      try {
        const { chatId, content, fileUrl, fileType, fileName, replyTo, token, authToken } = data;
        let userId = Number(socket.userId);

        // Defensive auth fallback: if socket.userId was lost on reconnect, decode token
        if ((!userId || isNaN(userId)) && (token || authToken)) {
          const decoded = verifyToken(token || authToken);
          if (decoded?.userId) {
            userId = Number(decoded.userId);
            socket.userId = userId;
            socket.join(`user:${userId}`);
            socket.join(`user:${String(userId)}`);
          }
        }

        if (!chatId || (!content && !fileUrl)) {
          return;
        }

        if (!userId || isNaN(userId)) {
          console.warn('[Socket message:send] Rejected unauthenticated message attempt');
          socket.emit('message:error', { chatId, error: 'User is not authenticated' });
          return;
        }

        const chat = await getAcceptedChat(chatId, userId);
        if (!chat) {
          socket.emit('message:error', {
            chatId,
            error: 'Chat request must be accepted before sending messages',
          });
          return;
        }

        const receiverId = Number(chat.user1Id) === userId ? Number(chat.user2Id) : Number(chat.user1Id);
        if (await isEitherBlocked(userId, receiverId)) {
          socket.emit('message:error', {
            chatId,
            error: 'Cannot send message because one of you has blocked the other',
          });
          return;
        }

        const expiresAt =
          chat.disappearingSeconds > 0
            ? new Date(Date.now() + chat.disappearingSeconds * 1000)
            : null;

        const message = await Message.create({
          chatId,
          senderId: userId,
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

        const messageData = {
          id: message.id,
          chatId,
          senderId: userId,
          content: message.content,
          fileUrl: message.fileUrl,
          fileType: message.fileType,
          fileName: message.fileName,
          replyTo: message.replyTo,
          reactions: message.reactions,
          isDeleted: message.isDeleted,
          isEdited: message.isEdited,
          expiresAt: message.expiresAt,
          createdAt: message.createdAt,
          isRead: false,
        };

        // Emit to both sender and receiver
        io.to(`user:${userId}`).to(`user:${String(userId)}`).emit('message:new', messageData);
        io.to(`user:${receiverId}`).to(`user:${String(receiverId)}`).emit('message:new', messageData);

        socket.emit('message:sent', {
          id: message.id,
          chatId,
        });
      } catch (error) {
        console.error('Error in message:send:', error);
        socket.emit('message:error', {
          chatId: data?.chatId,
          error: error.message || 'Failed to send message',
        });
      }
    });

    // Message reaction toggle
    socket.on('message:reaction', async (data) => {
      try {
        const { messageId, chatId, emoji } = data;
        const userId = Number(socket.userId);
        const chat = await getAcceptedChat(chatId, userId);
        if (!chat) return;

        const user = await User.findByPk(userId);
        const username = user?.username || `User ${userId}`;

        const message = await Message.findByPk(messageId);
        if (!message || Number(message.chatId) !== Number(chat.id)) return;

        let reactions = [];
        try {
          reactions = message.reactions ? JSON.parse(message.reactions) : [];
        } catch (e) {
          reactions = [];
        }

        const existingIndex = reactions.findIndex(r => r.userId === userId && r.emoji === emoji);
        if (existingIndex > -1) {
          reactions.splice(existingIndex, 1);
        } else {
          reactions.push({ emoji, userId, username });
        }

        message.reactions = JSON.stringify(reactions);
        await message.save();

        const payload = {
          messageId,
          chatId,
          reactions: message.reactions,
        };

        io.to(`user:${chat.user1Id}`).to(`user:${String(chat.user1Id)}`).emit('message:reaction-updated', payload);
        io.to(`user:${chat.user2Id}`).to(`user:${String(chat.user2Id)}`).emit('message:reaction-updated', payload);
      } catch (error) {
        console.error('Error in message:reaction:', error);
      }
    });

    // Message edit
    socket.on('message:edit', async (data) => {
      try {
        const { messageId, chatId, content } = data;
        const userId = Number(socket.userId);
        const chat = await getAcceptedChat(chatId, userId);
        if (!chat) return;

        const message = await Message.findByPk(messageId);
        if (!message || Number(message.chatId) !== Number(chat.id) || message.senderId !== userId || message.isDeleted) return;

        message.content = content;
        message.isEdited = true;
        await message.save();

        const payload = {
          messageId,
          chatId,
          content: message.content,
          isEdited: true,
        };

        io.to(`user:${chat.user1Id}`).to(`user:${String(chat.user1Id)}`).emit('message:edited', payload);
        io.to(`user:${chat.user2Id}`).to(`user:${String(chat.user2Id)}`).emit('message:edited', payload);
      } catch (error) {
        console.error('Error in message:edit:', error);
      }
    });

    // Message delete ("Delete for everyone")
    socket.on('message:delete', async (data) => {
      try {
        const { messageId, chatId } = data;
        const userId = Number(socket.userId);
        const chat = await getAcceptedChat(chatId, userId);
        if (!chat) return;

        const message = await Message.findByPk(messageId);
        if (!message || Number(message.chatId) !== Number(chat.id) || message.senderId !== userId) return;

        message.isDeleted = true;
        message.content = '🚫 This message was deleted';
        message.fileUrl = null;
        message.fileType = null;
        message.fileName = null;
        await message.save();

        const payload = {
          messageId,
          chatId,
          isDeleted: true,
          content: message.content,
        };

        io.to(`user:${chat.user1Id}`).to(`user:${String(chat.user1Id)}`).emit('message:deleted', payload);
        io.to(`user:${chat.user2Id}`).to(`user:${String(chat.user2Id)}`).emit('message:deleted', payload);
      } catch (error) {
        console.error('Error in message:delete:', error);
      }
    });

    // Mark message as read
    socket.on('message:read', async (data) => {
      try {
        const { messageId, chatId } = data;
        const userId = Number(socket.userId);
        const chat = await getAcceptedChat(chatId, userId);
        if (!chat) return;

        const message = await Message.findByPk(messageId);
        if (message && Number(message.chatId) === Number(chat.id) && message.senderId !== userId) {
          message.isRead = true;
          message.readAt = new Date();
          await message.save();

          const senderId = message.senderId;

          io.to(`user:${senderId}`).to(`user:${String(senderId)}`).emit('message:read-receipt', {
            messageId,
            chatId,
          });
        }
      } catch (error) {
        console.error('Error in message:read:', error);
      }
    });

    // ==========================================
    // Group Chat Socket Events
    // ==========================================

    socket.on('group:message-send', async (data) => {
      try {
        const { groupId, content, fileUrl, fileType, fileName, replyTo, token, authToken } = data;
        let userId = Number(socket.userId);

        if ((!userId || isNaN(userId)) && (token || authToken)) {
          const decoded = verifyToken(token || authToken);
          if (decoded?.userId) {
            userId = Number(decoded.userId);
            socket.userId = userId;
            socket.join(`user:${userId}`);
            socket.join(`user:${String(userId)}`);
          }
        }

        if (!groupId || (!content && !fileUrl) || !userId || isNaN(userId)) return;

        const membership = await GroupMember.findOne({ where: { groupId, userId } });
        if (!membership) return;

        const group = await Group.findByPk(groupId);
        if (!group) return;

        const expiresAt =
          group.disappearingSeconds > 0
            ? new Date(Date.now() + group.disappearingSeconds * 1000)
            : null;

        const created = await GroupMessage.create({
          groupId,
          senderId: userId,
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

        const sender = await User.findByPk(userId, {
          attributes: ['id', 'username', 'profilePicture'],
        });

        const messageData = {
          id: created.id,
          groupId: Number(groupId),
          isGroup: true,
          senderId: userId,
          sender: sender ? sender.toJSON() : { id: userId, username: 'User' },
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

        await emitToGroupMembers(io, groupId, 'group:message-new', messageData);
      } catch (error) {
        console.error('Error in group:message-send:', error);
      }
    });

    socket.on('group:message-reaction', async (data) => {
      try {
        const { messageId, groupId, emoji } = data;
        const userId = Number(socket.userId);
        const membership = await GroupMember.findOne({ where: { groupId, userId } });
        if (!membership) return;

        const user = await User.findByPk(userId);
        const username = user?.username || `User ${userId}`;

        const message = await GroupMessage.findByPk(messageId);
        if (!message || Number(message.groupId) !== Number(groupId)) return;

        let reactions = [];
        try {
          reactions = message.reactions ? JSON.parse(message.reactions) : [];
        } catch {
          reactions = [];
        }

        const existingIndex = reactions.findIndex((r) => r.userId === userId && r.emoji === emoji);
        if (existingIndex > -1) {
          reactions.splice(existingIndex, 1);
        } else {
          reactions.push({ emoji, userId, username });
        }

        message.reactions = JSON.stringify(reactions);
        await message.save();

        await emitToGroupMembers(io, groupId, 'group:message-reaction-updated', {
          messageId,
          groupId: Number(groupId),
          reactions: message.reactions,
        });
      } catch (error) {
        console.error('Error in group:message-reaction:', error);
      }
    });

    socket.on('group:message-edit', async (data) => {
      try {
        const { messageId, groupId, content } = data;
        const userId = Number(socket.userId);
        const membership = await GroupMember.findOne({ where: { groupId, userId } });
        if (!membership) return;

        const message = await GroupMessage.findByPk(messageId);
        if (!message || Number(message.groupId) !== Number(groupId) || message.senderId !== userId || message.isDeleted) return;

        message.content = content;
        message.isEdited = true;
        await message.save();

        await emitToGroupMembers(io, groupId, 'group:message-edited', {
          messageId,
          groupId: Number(groupId),
          content: message.content,
          isEdited: true,
        });
      } catch (error) {
        console.error('Error in group:message-edit:', error);
      }
    });

    socket.on('group:message-delete', async (data) => {
      try {
        const { messageId, groupId } = data;
        const userId = Number(socket.userId);
        const membership = await GroupMember.findOne({ where: { groupId, userId } });
        if (!membership) return;

        const message = await GroupMessage.findByPk(messageId);
        if (!message || Number(message.groupId) !== Number(groupId) || message.senderId !== userId) return;

        message.isDeleted = true;
        message.content = '🚫 This message was deleted';
        message.fileUrl = null;
        message.fileType = null;
        message.fileName = null;
        await message.save();

        await emitToGroupMembers(io, groupId, 'group:message-deleted', {
          messageId,
          groupId: Number(groupId),
          isDeleted: true,
          content: message.content,
        });
      } catch (error) {
        console.error('Error in group:message-delete:', error);
      }
    });

    // Typing indicator (supports direct chat & group chat)
    socket.on('typing:start', async (data) => {
      try {
        const { chatId, groupId } = data;
        const userId = Number(socket.userId);
        if ((!chatId && !groupId) || !userId) return;

        const sender = await User.findByPk(userId, { attributes: ['username'] });
        const username = sender?.username || 'Someone';

        if (groupId) {
          const membership = await GroupMember.findOne({ where: { groupId, userId } });
          if (!membership) return;
          await emitToGroupMembers(
            io,
            groupId,
            'typing:indicator',
            { groupId: Number(groupId), isGroup: true, userId, username, isTyping: true },
            userId
          );
          return;
        }

        const chat = await getAcceptedChat(chatId, userId);
        if (!chat) return;

        if (!typingUsers.has(chatId)) {
          typingUsers.set(chatId, new Set());
        }
        typingUsers.get(chatId).add(userId);

        const otherUserId = Number(chat.user1Id) === userId ? chat.user2Id : chat.user1Id;
        io.to(`user:${otherUserId}`).to(`user:${String(otherUserId)}`).emit('typing:indicator', {
          chatId,
          userId,
          username,
          isTyping: true,
        });
      } catch (error) {
        console.error('Error in typing:start:', error);
      }
    });

    socket.on('typing:stop', async (data) => {
      try {
        const { chatId, groupId } = data;
        const userId = Number(socket.userId);
        if ((!chatId && !groupId) || !userId) return;

        if (groupId) {
          const membership = await GroupMember.findOne({ where: { groupId, userId } });
          if (!membership) return;
          await emitToGroupMembers(
            io,
            groupId,
            'typing:indicator',
            { groupId: Number(groupId), isGroup: true, userId, isTyping: false },
            userId
          );
          return;
        }

        if (!typingUsers.has(chatId)) {
          typingUsers.set(chatId, new Set());
        }
        typingUsers.get(chatId).delete(userId);

        const chat = await getAcceptedChat(chatId, userId);
        if (!chat) return;

        const otherUserId = Number(chat.user1Id) === userId ? chat.user2Id : chat.user1Id;
        io.to(`user:${otherUserId}`).to(`user:${String(otherUserId)}`).emit('typing:indicator', {
          chatId,
          userId,
          isTyping: false,
        });
      } catch (error) {
        console.error('Error in typing:stop:', error);
      }
    });

    // ==========================================
    // Call Signaling & Management Events
    // ==========================================

    // Initiate Call
    socket.on('call:initiate', async (data) => {
      try {
        const { toUserId, callType = 'audio', chatId } = data;
        const callerId = socket.userId ? Number(socket.userId) : null;
        const targetUserId = toUserId ? Number(toUserId) : null;

        console.log(`[call:initiate] Caller: ${callerId} -> Recipient: ${targetUserId} (Type: ${callType})`);

        if (!callerId || !targetUserId) {
          console.warn(`[call:initiate] Missing callerId (${callerId}) or targetUserId (${targetUserId})`);
          socket.emit('call:error', { message: 'Invalid call parameters' });
          return;
        }

        // Enforce accepted chat relationship before allowing voice/video calls
        const callChat = chatId
          ? await getAcceptedChat(chatId, callerId)
          : await Chat.findOne({
              where: {
                [Op.and]: [
                  {
                    [Op.or]: [
                      { user1Id: callerId, user2Id: targetUserId },
                      { user1Id: targetUserId, user2Id: callerId },
                    ],
                  },
                  { status: 'accepted' },
                ],
              },
            });

        if (!callChat) {
          socket.emit('call:error', {
            message: 'Chat request must be accepted before starting a call',
          });
          return;
        }

        if (await isEitherBlocked(callerId, targetUserId)) {
          socket.emit('call:error', {
            message: 'Cannot place a call because one of you has blocked the other',
          });
          return;
        }

        // Check if recipient is online: check onlineUsers or active socket room
        const recipientRoom = io.sockets.adapter.rooms.get(`user:${targetUserId}`) ||
                              io.sockets.adapter.rooms.get(`user:${String(targetUserId)}`);
        const isRecipientConnected = (recipientRoom && recipientRoom.size > 0) ||
                                     onlineUsers.has(targetUserId) ||
                                     onlineUsers.has(String(targetUserId));

        if (!isRecipientConnected) {
          console.log(`[call:initiate] Recipient ${targetUserId} is offline`);
          socket.emit('call:unavailable', {
            toUserId: targetUserId,
            reason: 'User is currently offline'
          });
          return;
        }

        // Check if caller or recipient is busy in an actual active call
        if (userCallMap.has(callerId)) {
          const prevCallId = userCallMap.get(callerId);
          const prevCall = activeCalls.get(prevCallId);
          if (prevCall && prevCall.status === 'active') {
            socket.emit('call:error', { message: 'You are already in an active call' });
            return;
          } else {
            // Clean up stale or ringing call session
            if (prevCall?.timeout) clearTimeout(prevCall.timeout);
            activeCalls.delete(prevCallId);
            userCallMap.delete(callerId);
          }
        }

        if (userCallMap.has(targetUserId)) {
          const prevCallId = userCallMap.get(targetUserId);
          const prevCall = activeCalls.get(prevCallId);
          if (prevCall && prevCall.status === 'active') {
            socket.emit('call:busy', {
              toUserId: targetUserId,
              reason: 'User is on another call'
            });
            return;
          } else {
            // Clean up stale or ringing call session
            if (prevCall?.timeout) clearTimeout(prevCall.timeout);
            activeCalls.delete(prevCallId);
            userCallMap.delete(targetUserId);
          }
        }

        const caller = await User.findByPk(callerId, {
          attributes: ['id', 'username', 'email', 'profilePicture']
        });

        const callId = `call_${Date.now()}_${callerId}_${targetUserId}`;
        const callerData = caller
          ? { ...caller.toJSON(), profilePic: caller.profilePicture }
          : { id: callerId, username: 'Caller' };

        const callData = {
          callId,
          callerId,
          calleeId: targetUserId,
          callType,
          chatId,
          startTime: null,
          status: 'ringing',
          caller: callerData,
          callerSocketId: socket.id,
          createdAt: Date.now(),
        };

        // Ringing timeout (45s) to auto-clean unanswered calls
        const ringingTimeout = setTimeout(() => {
          const c = activeCalls.get(callId);
          if (c && c.status === 'ringing') {
            console.log(`[call:timeout] Call ${callId} timed out`);
            io.to(`user:${targetUserId}`).to(`user:${String(targetUserId)}`).emit('call:ended', {
              callId,
              reason: 'Missed call'
            });
            socket.emit('call:ended', {
              callId,
              reason: 'No answer'
            });
            userCallMap.delete(callerId);
            userCallMap.delete(targetUserId);
            activeCalls.delete(callId);
          }
        }, 45000);

        callData.timeout = ringingTimeout;

        activeCalls.set(callId, callData);
        userCallMap.set(callerId, callId);
        userCallMap.set(targetUserId, callId);

        console.log(`[call:initiate] Emitting call:incoming to user:${targetUserId}`);

        // Notify recipient with incoming call event (to both numeric and string rooms)
        io.to(`user:${targetUserId}`).to(`user:${String(targetUserId)}`).emit('call:incoming', {
          callId,
          fromUserId: callerId,
          caller: callData.caller,
          callType: callData.callType,
          chatId
        });

        // Notify caller that call is ringing
        socket.emit('call:ringing', {
          callId,
          toUserId: targetUserId,
          callType: callData.callType
        });
      } catch (error) {
        console.error('Error in call:initiate:', error);
        socket.emit('call:error', { message: 'Failed to initiate call' });
      }
    });

    // Accept Call
    socket.on('call:accept', async (data) => {
      try {
        const { callId } = data;
        const call = activeCalls.get(callId);

        if (!call) {
          socket.emit('call:error', { message: 'Call session not found' });
          return;
        }

        if (call.timeout) {
          clearTimeout(call.timeout);
          call.timeout = null;
        }

        call.calleeSocketId = socket.id;
        call.status = 'active';
        call.startTime = Date.now();

        const calleeId = Number(socket.userId);
        const callee = await User.findByPk(calleeId, {
          attributes: ['id', 'username', 'email', 'profilePicture']
        });

        const calleeData = callee
          ? { ...callee.toJSON(), profilePic: callee.profilePicture }
          : { id: calleeId };

        console.log(`[call:accept] Call ${callId} accepted by ${calleeId}`);

        // Notify caller that call was accepted
        io.to(`user:${call.callerId}`).to(`user:${String(call.callerId)}`).emit('call:accepted', {
          callId,
          callee: calleeData
        });

        // Confirm to callee
        socket.emit('call:started', {
          callId,
          caller: call.caller
        });
      } catch (error) {
        console.error('Error in call:accept:', error);
      }
    });

    // Reject / Decline Call
    socket.on('call:reject', async (data) => {
      try {
        const { callId, reason = 'Call declined' } = data;
        const call = activeCalls.get(callId);

        if (call) {
          if (call.timeout) {
            clearTimeout(call.timeout);
            call.timeout = null;
          }
          console.log(`[call:reject] Call ${callId} rejected: ${reason}`);
          io.to(`user:${call.callerId}`).to(`user:${String(call.callerId)}`).emit('call:rejected', {
            callId,
            reason
          });

          // Log declined call in chat
          if (call.chatId) {
            const content = call.callType === 'video' ? '📹 Video call declined' : '📞 Voice call declined';
            const message = await Message.create({
              chatId: call.chatId,
              senderId: call.callerId,
              content,
              fileType: 'call_declined',
              fileName: null,
              fileUrl: null
            });

            const messageData = {
              id: message.id,
              chatId: call.chatId,
              senderId: call.callerId,
              content: message.content,
              fileType: message.fileType,
              createdAt: message.createdAt,
              isRead: false
            };

            io.to(`user:${call.callerId}`).to(`user:${String(call.callerId)}`).emit('message:new', messageData);
            io.to(`user:${call.calleeId}`).to(`user:${String(call.calleeId)}`).emit('message:new', messageData);
          }

          userCallMap.delete(call.callerId);
          userCallMap.delete(call.calleeId);
          activeCalls.delete(callId);
        }
      } catch (error) {
        console.error('Error in call:reject:', error);
      }
    });

    // Relay WebRTC Signal (Offer, Answer, ICE Candidate)
    socket.on('call:signal', (data) => {
      try {
        const { toUserId, signal, callId } = data;
        const fromUserId = Number(socket.userId);
        const targetId = Number(toUserId);

        if (!targetId || !signal) return;

        io.to(`user:${targetId}`).to(`user:${String(targetId)}`).emit('call:signal', {
          fromUserId,
          signal,
          callId
        });
      } catch (error) {
        console.error('Error in call:signal:', error);
      }
    });

    // Media State changes (Mute Audio / Camera Off)
    socket.on('call:media-state', (data) => {
      try {
        const { toUserId, mediaType, enabled, callId } = data;
        const targetId = Number(toUserId);
        io.to(`user:${targetId}`).to(`user:${String(targetId)}`).emit('call:media-state', {
          fromUserId: Number(socket.userId),
          mediaType,
          enabled,
          callId
        });
      } catch (error) {
        console.error('Error in call:media-state:', error);
      }
    });

    // End Call
    socket.on('call:end', async (data) => {
      try {
        const { callId } = data;
        const call = activeCalls.get(callId);

        if (call) {
          if (call.timeout) {
            clearTimeout(call.timeout);
            call.timeout = null;
          }
          const currentUserId = Number(socket.userId);
          const otherUserId = currentUserId === call.callerId ? call.calleeId : call.callerId;

          let durationSeconds = 0;
          if (call.startTime) {
            durationSeconds = Math.max(0, Math.round((Date.now() - call.startTime) / 1000));
          }

          const minutes = Math.floor(durationSeconds / 60);
          const seconds = durationSeconds % 60;
          const durationFormatted = `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;

          console.log(`[call:end] Call ${callId} ended by ${currentUserId}, duration: ${durationFormatted}`);

          io.to(`user:${otherUserId}`).to(`user:${String(otherUserId)}`).emit('call:ended', {
            callId,
            duration: durationSeconds,
            reason: 'Call ended'
          });

          socket.emit('call:ended', {
            callId,
            duration: durationSeconds,
            reason: 'Call ended'
          });

          // Create call summary message in chat
          if (call.chatId) {
            let content;
            let fileType;

            if (call.status === 'active') {
              content = call.callType === 'video'
                ? `📹 Video call ended • ${durationFormatted}`
                : `📞 Voice call ended • ${durationFormatted}`;
              fileType = 'call_ended';
            } else {
              content = call.callType === 'video'
                ? '📹 Missed video call'
                : '📞 Missed voice call';
              fileType = 'call_missed';
            }

            const message = await Message.create({
              chatId: call.chatId,
              senderId: call.callerId,
              content,
              fileType,
              fileName: null,
              fileUrl: null
            });

            const messageData = {
              id: message.id,
              chatId: call.chatId,
              senderId: call.callerId,
              content: message.content,
              fileType: message.fileType,
              createdAt: message.createdAt,
              isRead: false
            };

            io.to(`user:${call.callerId}`).to(`user:${String(call.callerId)}`).emit('message:new', messageData);
            io.to(`user:${call.calleeId}`).to(`user:${String(call.calleeId)}`).emit('message:new', messageData);
          }

          userCallMap.delete(call.callerId);
          userCallMap.delete(call.calleeId);
          activeCalls.delete(callId);
        }
      } catch (error) {
        console.error('Error in call:end:', error);
      }
    });

    // ==========================================
    // Group Audio & Video Call Signaling (Mesh WebRTC)
    // ==========================================

    const leaveGroupCallForUser = async (targetUserId, onlyIfSocketId = null) => {
      const uid = Number(targetUserId);
      const groupId = userGroupCallMap.get(uid);
      if (!groupId) return;

      const groupCall = activeGroupCalls.get(groupId);
      if (!groupCall) {
        userGroupCallMap.delete(uid);
        return;
      }

      const participant = groupCall.participants.get(uid);
      if (onlyIfSocketId && participant?.socketId && participant.socketId !== onlyIfSocketId) {
        return;
      }

      groupCall.participants.delete(uid);
      userGroupCallMap.delete(uid);

      for (const pId of groupCall.participants.keys()) {
        io.to(`user:${pId}`).to(`user:${String(pId)}`).emit('group:call-participant-left', {
          groupId,
          callId: groupCall.callId,
          userId: uid,
        });
      }

      if (groupCall.participants.size === 0) {
        if (groupCall.timeout) clearTimeout(groupCall.timeout);
        activeGroupCalls.delete(groupId);

        let durationSeconds = 0;
        if (groupCall.connectedAt) {
          durationSeconds = Math.max(0, Math.round((Date.now() - groupCall.connectedAt) / 1000));
        }
        const mins = Math.floor(durationSeconds / 60);
        const secs = durationSeconds % 60;
        const durationFormatted = `${mins}:${secs < 10 ? '0' : ''}${secs}`;

        await emitToGroupMembers(io, groupId, 'group:call-ended', {
          groupId,
          callId: groupCall.callId,
          duration: durationSeconds,
          reason: 'Group call ended',
        });

        try {
          const isVideo = groupCall.callType === 'video';
          const content = groupCall.connectedAt
            ? isVideo
              ? `📹 Group video call ended • ${durationFormatted}`
              : `📞 Group voice call ended • ${durationFormatted}`
            : isVideo
            ? '📹 Missed group video call'
            : '📞 Missed group voice call';
          const fileType = groupCall.connectedAt ? 'call_ended' : 'call_missed';

          const msg = await GroupMessage.create({
            groupId,
            senderId: groupCall.startedBy,
            content,
            fileType,
            fileName: null,
            fileUrl: null,
          });

          const sender = await User.findByPk(groupCall.startedBy, {
            attributes: ['id', 'username', 'profilePicture'],
          });

          await emitToGroupMembers(io, groupId, 'group:message-new', {
            id: msg.id,
            groupId,
            isGroup: true,
            senderId: groupCall.startedBy,
            sender: sender ? sender.toJSON() : { id: groupCall.startedBy, username: 'User' },
            content: msg.content,
            fileType: msg.fileType,
            createdAt: msg.createdAt,
          });
        } catch (err) {
          console.error('Error logging group call summary:', err);
        }
      }
    };

    // Start or Join Group Call
    socket.on('group:call-start', async (data) => {
      try {
        const groupId = Number(data?.groupId);
        const callType = data?.callType === 'video' ? 'video' : 'audio';
        const callerId = Number(socket.userId);

        if (!groupId || !callerId) {
          socket.emit('call:error', { message: 'Invalid group call parameters' });
          return;
        }

        const membership = await GroupMember.findOne({ where: { groupId, userId: callerId } });
        if (!membership) {
          socket.emit('call:error', { message: 'You are not a member of this group' });
          return;
        }

        const group = await Group.findByPk(groupId);
        if (!group) {
          socket.emit('call:error', { message: 'Group not found' });
          return;
        }

        if (userCallMap.has(callerId) || userGroupCallMap.has(callerId)) {
          socket.emit('call:error', { message: 'You are already in an active call' });
          return;
        }

        const user = await User.findByPk(callerId, {
          attributes: ['id', 'username', 'email', 'profilePicture'],
        });
        const callerData = user
          ? { ...user.toJSON(), profilePic: user.profilePicture }
          : { id: callerId, username: 'Member' };

        const existingGroupCall = activeGroupCalls.get(groupId);
        if (existingGroupCall) {
          // Join the already-active group call!
          if (existingGroupCall.timeout) {
            clearTimeout(existingGroupCall.timeout);
            existingGroupCall.timeout = null;
          }
          if (!existingGroupCall.connectedAt) {
            existingGroupCall.connectedAt = Date.now();
          }

          const existingParticipants = Array.from(existingGroupCall.participants.values()).map((p) => ({
            id: p.id,
            username: p.username,
            profilePicture: p.profilePicture,
            profilePic: p.profilePicture,
            mediaState: p.mediaState,
          }));

          const newParticipant = {
            id: callerId,
            username: callerData.username,
            profilePicture: callerData.profilePicture,
            socketId: socket.id,
            mediaState: { audio: true, video: callType === 'video', screen: false },
          };

          existingGroupCall.participants.set(callerId, newParticipant);
          userGroupCallMap.set(callerId, groupId);

          for (const pId of existingGroupCall.participants.keys()) {
            if (Number(pId) === callerId) continue;
            io.to(`user:${pId}`).to(`user:${String(pId)}`).emit('group:call-participant-joined', {
              groupId,
              callId: existingGroupCall.callId,
              user: {
                id: callerId,
                username: newParticipant.username,
                profilePicture: newParticipant.profilePicture,
                profilePic: newParticipant.profilePicture,
                mediaState: newParticipant.mediaState,
              },
            });
          }

          socket.emit('group:call-joined', {
            groupId,
            groupName: group.name,
            callId: existingGroupCall.callId,
            callType: existingGroupCall.callType,
            participants: existingParticipants,
          });
          return;
        }

        const callId = `grpcall_${Date.now()}_${groupId}_${callerId}`;
        const participants = new Map();
        participants.set(callerId, {
          id: callerId,
          username: callerData.username,
          profilePicture: callerData.profilePicture,
          socketId: socket.id,
          mediaState: { audio: true, video: callType === 'video', screen: false },
        });

        const groupCall = {
          callId,
          groupId,
          groupName: group.name,
          callType,
          startedBy: callerId,
          caller: callerData,
          participants,
          connectedAt: null,
          createdAt: Date.now(),
          timeout: null,
        };

        // Auto-cancel if no one joins within 45s
        groupCall.timeout = setTimeout(() => {
          const gc = activeGroupCalls.get(groupId);
          if (gc && gc.callId === callId && gc.participants.size <= 1 && !gc.connectedAt) {
            leaveGroupCallForUser(callerId);
          }
        }, 45000);

        activeGroupCalls.set(groupId, groupCall);
        userGroupCallMap.set(callerId, groupId);

        socket.emit('group:call-started', {
          groupId,
          groupName: group.name,
          callId,
          callType,
        });

        await emitToGroupMembers(
          io,
          groupId,
          'group:call-incoming',
          {
            groupId,
            groupName: group.name,
            callId,
            callType,
            fromUserId: callerId,
            caller: callerData,
          },
          callerId
        );
      } catch (error) {
        console.error('Error in group:call-start:', error);
        socket.emit('call:error', { message: 'Failed to start group call' });
      }
    });

    // Join an incoming / active Group Call
    socket.on('group:call-join', async (data) => {
      try {
        const groupId = Number(data?.groupId);
        const userId = Number(socket.userId);
        const groupCall = activeGroupCalls.get(groupId);

        if (!groupCall || (data?.callId && groupCall.callId !== data.callId)) {
          socket.emit('call:error', { message: 'Group call has already ended' });
          return;
        }

        const membership = await GroupMember.findOne({ where: { groupId, userId } });
        if (!membership) {
          socket.emit('call:error', { message: 'Not a group member' });
          return;
        }

        if (groupCall.timeout) {
          clearTimeout(groupCall.timeout);
          groupCall.timeout = null;
        }
        if (!groupCall.connectedAt) {
          groupCall.connectedAt = Date.now();
        }

        const user = await User.findByPk(userId, {
          attributes: ['id', 'username', 'profilePicture'],
        });

        const existingParticipants = Array.from(groupCall.participants.values())
          .filter((p) => Number(p.id) !== userId)
          .map((p) => ({
            id: p.id,
            username: p.username,
            profilePicture: p.profilePicture,
            profilePic: p.profilePicture,
            mediaState: p.mediaState,
          }));

        const newParticipant = {
          id: userId,
          username: user?.username || 'Member',
          profilePicture: user?.profilePicture || null,
          socketId: socket.id,
          mediaState: { audio: true, video: groupCall.callType === 'video', screen: false },
        };

        groupCall.participants.set(userId, newParticipant);
        userGroupCallMap.set(userId, groupId);

        // Notify existing participants
        for (const pId of groupCall.participants.keys()) {
          if (Number(pId) === userId) continue;
          io.to(`user:${pId}`).to(`user:${String(pId)}`).emit('group:call-participant-joined', {
            groupId,
            callId: groupCall.callId,
            user: {
              id: userId,
              username: newParticipant.username,
              profilePicture: newParticipant.profilePicture,
              profilePic: newParticipant.profilePicture,
              mediaState: newParticipant.mediaState,
            },
          });
        }

        // Send existing participants to the joiner
        socket.emit('group:call-joined', {
          groupId,
          groupName: groupCall.groupName,
          callId: groupCall.callId,
          callType: groupCall.callType,
          participants: existingParticipants,
        });
      } catch (error) {
        console.error('Error in group:call-join:', error);
      }
    });

    // Decline incoming Group Call (only dismisses for this user)
    socket.on('group:call-reject', (data) => {
      // No-op on server room; call remains active for other group members
      console.log(`[group:call-reject] User ${socket.userId} declined group call ${data?.callId}`);
    });

    // Relay WebRTC Signal between group call peers
    socket.on('group:call-signal', (data) => {
      try {
        const { groupId, callId, toUserId, signal } = data;
        const fromUserId = Number(socket.userId);
        const targetId = Number(toUserId);
        if (!targetId || !signal) return;

        io.to(`user:${targetId}`).to(`user:${String(targetId)}`).emit('group:call-signal', {
          groupId: Number(groupId),
          callId,
          fromUserId,
          signal,
        });
      } catch (error) {
        console.error('Error in group:call-signal:', error);
      }
    });

    // Broadcast media state change (mute/video/screen) inside group call
    socket.on('group:call-media-state', (data) => {
      try {
        const groupId = Number(data?.groupId);
        const { callId, mediaType, enabled } = data;
        const userId = Number(socket.userId);
        const groupCall = activeGroupCalls.get(groupId);
        if (!groupCall) return;

        const participant = groupCall.participants.get(userId);
        if (participant) {
          participant.mediaState = {
            ...participant.mediaState,
            [mediaType]: enabled,
          };
        }

        for (const pId of groupCall.participants.keys()) {
          if (Number(pId) === userId) continue;
          io.to(`user:${pId}`).to(`user:${String(pId)}`).emit('group:call-media-state', {
            groupId,
            callId,
            fromUserId: userId,
            mediaType,
            enabled,
          });
        }
      } catch (error) {
        console.error('Error in group:call-media-state:', error);
      }
    });

    // Leave Group Call
    socket.on('group:call-leave', async () => {
      try {
        const userId = Number(socket.userId);
        if (userId) {
          await leaveGroupCallForUser(userId);
        }
      } catch (error) {
        console.error('Error in group:call-leave:', error);
      }
    });

    // User comes offline / disconnects
    socket.on('disconnect', async () => {
      try {
        const userId = socket.userId ? Number(socket.userId) : null;

        if (userId) {
          await leaveGroupCallForUser(userId, socket.id);

          // Only terminate call if THIS socket was the active caller or callee
          if (userCallMap.has(userId)) {
            const callId = userCallMap.get(userId);
            const call = activeCalls.get(callId);

            if (call) {
              const isCallSocket = !call.callerSocketId || call.callerSocketId === socket.id || call.calleeSocketId === socket.id;
              if (isCallSocket) {
                if (call.timeout) clearTimeout(call.timeout);
                const otherUserId = userId === call.callerId ? call.calleeId : call.callerId;
                io.to(`user:${otherUserId}`).to(`user:${String(otherUserId)}`).emit('call:ended', {
                  callId,
                  reason: 'User disconnected'
                });

                userCallMap.delete(call.callerId);
                userCallMap.delete(call.calleeId);
                activeCalls.delete(callId);
              }
            }
          }

          const remainingRoom = io.sockets.adapter.rooms.get(`user:${userId}`) || io.sockets.adapter.rooms.get(`user:${String(userId)}`);
          if (!remainingRoom || remainingRoom.size === 0) {
            onlineUsers.delete(userId);
            onlineUsers.delete(String(userId));
            await User.update({ status: 'offline', lastSeen: new Date() }, { where: { id: userId } }).catch(() => {});

            io.emit('user:status-change', {
              userId,
              status: 'offline',
            });

            console.log(`User ${userId} is now offline`);
          }
        }

        console.log('User disconnected:', socket.id);
      } catch (error) {
        console.error('Error in disconnect:', error);
      }
    });

    // Cleanup on error
    socket.on('error', (error) => {
      console.error('Socket error:', error);
    });
  });
};

export const getOnlineUsers = () => {
  return Array.from(onlineUsers.keys());
};
