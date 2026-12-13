import express from 'express';
import { summarizeConversation, getSmartReplies } from '../controllers/aiController.js';
import verifyToken from '../middlewares/auth.js';

const router = express.Router();

router.post('/summarize', verifyToken, summarizeConversation);
router.post('/smart-replies', verifyToken, getSmartReplies);

export default router;
