import { Message, Chat } from '../models/index.js';
import { Op } from 'sequelize';
import { isEitherBlocked } from '../utils/blockUtils.js';
import { resolveUploadedFileUrl } from '../utils/mediaStorage.js';

export const sendMessage = async (req, res, next) => {
  try {
    const { chatId, content, fileUrl, fileType, fileName, replyTo } = req.body;
    const senderId = Number(req.user.userId);

    if (!chatId || (!content && !fileUrl)) {
      return res.status(400).json({ message: 'Invalid message data' });
    }

    const chat = await Chat.findByPk(chatId);
    if (!chat) {
      return res.status(404).json({ message: 'Chat not found' });
    }

    if (Number(chat.user1Id) !== senderId && Number(chat.user2Id) !== senderId) {
      return res.status(403).json({ message: 'Unauthorized access to this chat' });
    }

    if (chat.status !== 'accepted') {
      return res.status(403).json({
        message: 'Chat request must be accepted before sending messages',
      });
    }

    const receiverId = Number(chat.user1Id) === senderId ? Number(chat.user2Id) : Number(chat.user1Id);
    if (await isEitherBlocked(senderId, receiverId)) {
      return res.status(403).json({
        message: 'Cannot send message because one of you has blocked the other',
      });
    }

    const expiresAt =
      chat.disappearingSeconds > 0
        ? new Date(Date.now() + chat.disappearingSeconds * 1000)
        : null;

    const message = await Message.create({
      chatId,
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

    const io = req.app.get('io');
    if (io) {
      const messageData = {
        id: message.id,
        chatId: message.chatId,
        senderId: message.senderId,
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

      io.to(`user:${senderId}`).to(`user:${String(senderId)}`).emit('message:new', messageData);
      io.to(`user:${receiverId}`).to(`user:${String(receiverId)}`).emit('message:new', messageData);
    }

    res.status(201).json({
      message: 'Message sent successfully',
      data: message,
    });
  } catch (error) {
    next(error);
  }
};

export const markAsRead = async (req, res, next) => {
  try {
    const { messageId } = req.params;
    const userId = req.user.userId;

    const message = await Message.findByPk(messageId, { include: ['chat'] });
    if (!message) {
      return res.status(404).json({ message: 'Message not found' });
    }

    if (message.senderId === userId) {
      return res.status(400).json({ message: 'Cannot mark own message as read' });
    }

    message.isRead = true;
    message.readAt = new Date();
    await message.save();

    res.status(200).json({
      message: 'Message marked as read',
      data: message,
    });
  } catch (error) {
    next(error);
  }
};

export const markChatMessagesAsRead = async (req, res, next) => {
  try {
    const { chatId } = req.params;
    const userId = req.user.userId;

    await Message.update(
      { isRead: true, readAt: new Date() },
      {
        where: {
          chatId,
          senderId: { [Op.ne]: userId },
          isRead: false,
        },
      }
    );

    res.status(200).json({
      message: 'Chat messages marked as read',
    });
  } catch (error) {
    next(error);
  }
};

export const uploadFile = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No file uploaded' });
    }

    const fileUrl = await resolveUploadedFileUrl(req.file);

    res.status(200).json({
      message: 'File uploaded successfully',
      fileUrl,
      fileName: req.file.originalname,
      fileType: req.file.mimetype,
    });
  } catch (error) {
    next(error);
  }
};
