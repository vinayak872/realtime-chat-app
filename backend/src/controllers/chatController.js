import { Chat, Message, User } from '../models/index.js';
import { Op, fn, col } from 'sequelize';
import { isEitherBlocked } from '../utils/blockUtils.js';

const ALLOWED_DISAPPEARING_SECONDS = [0, 60, 3600, 86400, 604800];

const formatChatForUser = (chat, viewerId) => {
  const numericViewerId = Number(viewerId);
  const isUser1 = Number(chat.user1Id) === numericViewerId;
  const otherUser = isUser1 ? chat.user2 : chat.user1;
  const clearedAt = isUser1 ? chat.user1ClearedAt : chat.user2ClearedAt;

  let lastMessage = chat.messages?.[0] || null;
  if (lastMessage) {
    const isExpired = lastMessage.expiresAt && new Date(lastMessage.expiresAt) <= new Date();
    const isCleared = clearedAt && new Date(lastMessage.createdAt) <= new Date(clearedAt);
    if (isExpired || isCleared) {
      lastMessage = null;
    }
  }

  return {
    id: chat.id,
    isGroup: false,
    user1Id: chat.user1Id,
    user2Id: chat.user2Id,
    requesterId: chat.requesterId ?? chat.user1Id,
    status: chat.status || 'accepted',
    disappearingSeconds: chat.disappearingSeconds || 0,
    otherUser: otherUser || null,
    lastMessage,
    createdAt: chat.createdAt,
    updatedAt: chat.updatedAt,
  };
};

export const createChat = async (req, res, next) => {
  try {
    const user1Id = Number(req.user.userId);
    const targetUserId = Number(req.body.user2Id);

    if (!targetUserId || Number.isNaN(targetUserId)) {
      return res.status(400).json({ message: 'user2Id is required' });
    }

    if (user1Id === targetUserId) {
      return res.status(400).json({ message: 'Cannot send chat request to yourself' });
    }

    const blocked = await isEitherBlocked(user1Id, targetUserId);
    if (blocked) {
      return res.status(403).json({
        message: 'Cannot send request because one of you has blocked the other',
      });
    }

    const user2 = await User.findByPk(targetUserId, {
      attributes: { exclude: ['password'] },
    });
    if (!user2) {
      return res.status(404).json({ message: 'User not found' });
    }

    let chat = await Chat.findOne({
      where: {
        [Op.or]: [
          { user1Id, user2Id: targetUserId },
          { user1Id: targetUserId, user2Id: user1Id },
        ],
      },
      include: [
        { as: 'user1', model: User, attributes: { exclude: ['password'] } },
        { as: 'user2', model: User, attributes: { exclude: ['password'] } },
      ],
    });

    const io = req.app.get('io');

    if (chat) {
      if (chat.status === 'accepted') {
        return res.status(200).json({
          message: 'Chat already active',
          chat: formatChatForUser(chat, user1Id),
        });
      }

      if (chat.status === 'pending') {
        const isSender = Number(chat.requesterId ?? chat.user1Id) === user1Id;
        return res.status(200).json({
          message: isSender
            ? 'Chat request already sent'
            : 'This user has already sent you a chat request',
          chat: formatChatForUser(chat, user1Id),
        });
      }

      // If previously rejected, allow re-sending a fresh request
      chat.status = 'pending';
      chat.requesterId = user1Id;
      await chat.save();

      if (io) {
        io.to(`user:${targetUserId}`).to(`user:${String(targetUserId)}`).emit(
          'chat:request-received',
          formatChatForUser(chat, targetUserId)
        );
      }

      return res.status(201).json({
        message: 'Chat request sent successfully',
        chat: formatChatForUser(chat, user1Id),
      });
    }

    const created = await Chat.create({
      user1Id,
      user2Id: targetUserId,
      requesterId: user1Id,
      status: 'pending',
    });

    chat = await Chat.findByPk(created.id, {
      include: [
        { as: 'user1', model: User, attributes: { exclude: ['password'] } },
        { as: 'user2', model: User, attributes: { exclude: ['password'] } },
      ],
    });

    if (io) {
      io.to(`user:${targetUserId}`).to(`user:${String(targetUserId)}`).emit(
        'chat:request-received',
        formatChatForUser(chat, targetUserId)
      );
    }

    res.status(201).json({
      message: 'Chat request sent successfully',
      chat: formatChatForUser(chat, user1Id),
    });
  } catch (error) {
    next(error);
  }
};

export const getUserChats = async (req, res, next) => {
  try {
    const userId = Number(req.user.userId);

    const chats = await Chat.findAll({
      where: {
        [Op.and]: [
          { [Op.or]: [{ user1Id: userId }, { user2Id: userId }] },
          { status: 'accepted' },
        ],
      },
      include: [
        { as: 'user1', model: User, attributes: { exclude: ['password'] } },
        { as: 'user2', model: User, attributes: { exclude: ['password'] } },
        { as: 'messages', model: Message, separate: true, limit: 1, order: [['createdAt', 'DESC']] },
      ],
      order: [['updatedAt', 'DESC']],
    });

    const formattedChats = chats.map((chat) => formatChatForUser(chat, userId));

    res.status(200).json({
      chats: formattedChats,
    });
  } catch (error) {
    next(error);
  }
};

export const getChatRequests = async (req, res, next) => {
  try {
    const userId = Number(req.user.userId);

    const requestChats = await Chat.findAll({
      where: {
        [Op.and]: [
          { [Op.or]: [{ user1Id: userId }, { user2Id: userId }] },
          { status: { [Op.in]: ['pending', 'rejected'] } },
        ],
      },
      include: [
        { as: 'user1', model: User, attributes: { exclude: ['password'] } },
        { as: 'user2', model: User, attributes: { exclude: ['password'] } },
      ],
      order: [['updatedAt', 'DESC']],
    });

    const incoming = [];
    const outgoing = [];
    const rejected = [];

    for (const chat of requestChats) {
      const formatted = formatChatForUser(chat, userId);
      const requesterId = Number(chat.requesterId ?? chat.user1Id);

      if (chat.status === 'pending') {
        if (requesterId === userId) {
          outgoing.push(formatted);
        } else {
          incoming.push(formatted);
        }
      } else if (chat.status === 'rejected') {
        rejected.push(formatted);
      }
    }

    res.status(200).json({
      incoming,
      outgoing,
      rejected,
    });
  } catch (error) {
    next(error);
  }
};

export const acceptChatRequest = async (req, res, next) => {
  try {
    const { chatId } = req.params;
    const userId = Number(req.user.userId);

    const chat = await Chat.findByPk(chatId, {
      include: [
        { as: 'user1', model: User, attributes: { exclude: ['password'] } },
        { as: 'user2', model: User, attributes: { exclude: ['password'] } },
      ],
    });

    if (!chat) {
      return res.status(404).json({ message: 'Chat request not found' });
    }

    if (Number(chat.user1Id) !== userId && Number(chat.user2Id) !== userId) {
      return res.status(403).json({ message: 'Unauthorized access' });
    }

    if (chat.status === 'accepted') {
      return res.status(200).json({
        message: 'Chat request already accepted',
        chat: formatChatForUser(chat, userId),
      });
    }

    if (chat.status !== 'pending') {
      return res.status(400).json({ message: 'This chat request is no longer pending' });
    }

    const requesterId = Number(chat.requesterId ?? chat.user1Id);
    if (requesterId === userId) {
      return res.status(403).json({ message: 'Only the recipient can accept a chat request' });
    }

    chat.status = 'accepted';
    await chat.save();

    const io = req.app.get('io');
    if (io) {
      io.to(`user:${chat.user1Id}`)
        .to(`user:${String(chat.user1Id)}`)
        .emit('chat:request-accepted', formatChatForUser(chat, chat.user1Id));
      io.to(`user:${chat.user2Id}`)
        .to(`user:${String(chat.user2Id)}`)
        .emit('chat:request-accepted', formatChatForUser(chat, chat.user2Id));
    }

    res.status(200).json({
      message: 'Chat request accepted',
      chat: formatChatForUser(chat, userId),
    });
  } catch (error) {
    next(error);
  }
};

export const rejectChatRequest = async (req, res, next) => {
  try {
    const { chatId } = req.params;
    const userId = Number(req.user.userId);

    const chat = await Chat.findByPk(chatId);

    if (!chat) {
      return res.status(404).json({ message: 'Chat request not found' });
    }

    if (Number(chat.user1Id) !== userId && Number(chat.user2Id) !== userId) {
      return res.status(403).json({ message: 'Unauthorized access' });
    }

    if (chat.status !== 'pending') {
      return res.status(400).json({ message: 'Only pending requests can be declined or cancelled' });
    }

    const requesterId = Number(chat.requesterId ?? chat.user1Id);
    const isSenderCancelling = requesterId === userId;
    const user1Id = Number(chat.user1Id);
    const user2Id = Number(chat.user2Id);
    const io = req.app.get('io');

    if (isSenderCancelling) {
      await chat.destroy();

      if (io) {
        const payload = {
          chatId: Number(chatId),
          user1Id,
          user2Id,
          cancelledBy: userId,
        };
        io.to(`user:${user1Id}`).to(`user:${String(user1Id)}`).emit('chat:request-cancelled', payload);
        io.to(`user:${user2Id}`).to(`user:${String(user2Id)}`).emit('chat:request-cancelled', payload);
      }

      return res.status(200).json({
        message: 'Chat request cancelled',
        action: 'cancelled',
        chatId: Number(chatId),
      });
    }

    chat.status = 'rejected';
    await chat.save();

    if (io) {
      const payload = {
        chatId: Number(chatId),
        user1Id,
        user2Id,
        rejectedBy: userId,
        requesterId,
      };
      io.to(`user:${user1Id}`).to(`user:${String(user1Id)}`).emit('chat:request-rejected', payload);
      io.to(`user:${user2Id}`).to(`user:${String(user2Id)}`).emit('chat:request-rejected', payload);
    }

    res.status(200).json({
      message: 'Chat request declined',
      action: 'rejected',
      chatId: Number(chatId),
    });
  } catch (error) {
    next(error);
  }
};

export const getChatMessages = async (req, res, next) => {
  try {
    const { chatId } = req.params;
    const userId = Number(req.user.userId);
    const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
    const beforeId = req.query.before ? Number(req.query.before) : null;

    const chat = await Chat.findByPk(chatId);
    if (!chat) {
      return res.status(404).json({ message: 'Chat not found' });
    }

    if (Number(chat.user1Id) !== userId && Number(chat.user2Id) !== userId) {
      return res.status(403).json({ message: 'Unauthorized access' });
    }

    if (chat.status !== 'accepted') {
      return res.status(403).json({
        message: 'Chat request must be accepted before viewing messages',
        status: chat.status,
      });
    }

    const clearedAt = Number(chat.user1Id) === userId ? chat.user1ClearedAt : chat.user2ClearedAt;
    const now = new Date();

    const whereConditions = [
      { chatId },
      {
        [Op.or]: [{ expiresAt: null }, { expiresAt: { [Op.gt]: now } }],
      },
    ];

    if (clearedAt) {
      whereConditions.push({ createdAt: { [Op.gt]: new Date(clearedAt) } });
    }

    if (beforeId && !Number.isNaN(beforeId)) {
      whereConditions.push({ id: { [Op.lt]: beforeId } });
    }

    const rows = await Message.findAll({
      where: { [Op.and]: whereConditions },
      include: [
        { as: 'sender', model: User, attributes: { exclude: ['password'] } },
      ],
      order: [['id', 'DESC']],
      limit: limit + 1,
    });

    const hasMore = rows.length > limit;
    const messages = rows.slice(0, limit).reverse();

    res.status(200).json({
      messages,
      hasMore,
    });
  } catch (error) {
    next(error);
  }
};

export const clearChatMessages = async (req, res, next) => {
  try {
    const { chatId } = req.params;
    const userId = Number(req.user.userId);

    const chat = await Chat.findByPk(chatId);
    if (!chat) {
      return res.status(404).json({ message: 'Chat not found' });
    }

    if (Number(chat.user1Id) !== userId && Number(chat.user2Id) !== userId) {
      return res.status(403).json({ message: 'Unauthorized access' });
    }

    const now = new Date();
    if (Number(chat.user1Id) === userId) {
      chat.user1ClearedAt = now;
    } else {
      chat.user2ClearedAt = now;
    }
    await chat.save();

    res.status(200).json({ message: 'Chat cleared successfully' });
  } catch (error) {
    next(error);
  }
};

export const updateDisappearingTimer = async (req, res, next) => {
  try {
    const { chatId } = req.params;
    const userId = Number(req.user.userId);
    const seconds = Number(req.body.seconds ?? 0);

    if (!ALLOWED_DISAPPEARING_SECONDS.includes(seconds)) {
      return res.status(400).json({
        message: 'Invalid disappearing timer. Allowed values: 0, 60, 3600, 86400, 604800',
      });
    }

    const chat = await Chat.findByPk(chatId);
    if (!chat) {
      return res.status(404).json({ message: 'Chat not found' });
    }

    if (Number(chat.user1Id) !== userId && Number(chat.user2Id) !== userId) {
      return res.status(403).json({ message: 'Unauthorized access' });
    }

    if (chat.status !== 'accepted') {
      return res.status(403).json({ message: 'Chat must be accepted first' });
    }

    chat.disappearingSeconds = seconds;
    await chat.save();

    const io = req.app.get('io');
    if (io) {
      const payload = { chatId: Number(chatId), disappearingSeconds: seconds, updatedBy: userId };
      io.to(`user:${chat.user1Id}`).to(`user:${String(chat.user1Id)}`).emit('chat:disappearing-updated', payload);
      io.to(`user:${chat.user2Id}`).to(`user:${String(chat.user2Id)}`).emit('chat:disappearing-updated', payload);
    }

    res.status(200).json({
      message: 'Disappearing message settings updated',
      disappearingSeconds: seconds,
    });
  } catch (error) {
    next(error);
  }
};

export const getUnreadCount = async (req, res, next) => {
  try {
    const userId = Number(req.user.userId);

    const unreadCounts = await Message.findAll({
      attributes: ['chatId', [fn('COUNT', col('Message.id')), 'unreadCount']],
      where: {
        isRead: false,
        senderId: { [Op.ne]: userId },
      },
      include: [
        {
          model: Chat,
          as: 'chat',
          attributes: [],
          where: {
            [Op.and]: [
              { [Op.or]: [{ user1Id: userId }, { user2Id: userId }] },
              { status: 'accepted' },
            ],
          },
          required: true,
        },
      ],
      group: ['chatId'],
      raw: true,
      subQuery: false,
    });

    res.status(200).json({
      unreadCounts,
    });
  } catch (error) {
    next(error);
  }
};
