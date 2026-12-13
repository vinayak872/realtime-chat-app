import express from 'express';
import {
  createGroup,
  getUserGroups,
  discoverGroups,
  requestToJoinGroup,
  getGroupJoinRequests,
  approveGroupJoinRequest,
  rejectGroupJoinRequest,
  updateGroup,
  deleteGroup,
  getGroupMessages,
  sendGroupMessage,
  addGroupMembers,
  removeGroupMember,
  clearGroupMessages,
  updateGroupDisappearing,
} from '../controllers/groupController.js';
import verifyToken from '../middlewares/auth.js';
import upload from '../config/multer.js';

const router = express.Router();

router.post('/', verifyToken, upload.single('avatar'), createGroup);
router.get('/', verifyToken, getUserGroups);
router.get('/discover', verifyToken, discoverGroups);
router.get('/join-requests', verifyToken, getGroupJoinRequests);
router.put('/join-requests/:requestId/approve', verifyToken, approveGroupJoinRequest);
router.put('/join-requests/:requestId/reject', verifyToken, rejectGroupJoinRequest);
router.post('/:groupId/join-request', verifyToken, requestToJoinGroup);
router.put('/:groupId', verifyToken, upload.single('avatar'), updateGroup);
router.delete('/:groupId', verifyToken, deleteGroup);
router.get('/:groupId/messages', verifyToken, getGroupMessages);
router.post('/:groupId/messages', verifyToken, sendGroupMessage);
router.delete('/:groupId/messages', verifyToken, clearGroupMessages);
router.post('/:groupId/members', verifyToken, addGroupMembers);
router.delete('/:groupId/members/:memberId', verifyToken, removeGroupMember);
router.put('/:groupId/disappearing', verifyToken, updateGroupDisappearing);

export default router;
