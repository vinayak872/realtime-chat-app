import express from 'express';
import {
  createChat,
  getUserChats,
  getChatRequests,
  acceptChatRequest,
  rejectChatRequest,
  getChatMessages,
  clearChatMessages,
  updateDisappearingTimer,
  getUnreadCount,
} from '../controllers/chatController.js';
import verifyToken from '../middlewares/auth.js';

const router = express.Router();

router.post('/', verifyToken, createChat);
router.post('/request', verifyToken, createChat);
router.get('/', verifyToken, getUserChats);
router.get('/requests', verifyToken, getChatRequests);
router.get('/unread/count', verifyToken, getUnreadCount);
router.put('/:chatId/accept', verifyToken, acceptChatRequest);
router.put('/:chatId/reject', verifyToken, rejectChatRequest);
router.delete('/:chatId/request', verifyToken, rejectChatRequest);
router.get('/:chatId/messages', verifyToken, getChatMessages);
router.delete('/:chatId/messages', verifyToken, clearChatMessages);
router.put('/:chatId/disappearing', verifyToken, updateDisappearingTimer);

export default router;
