import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

const api = axios.create({
  baseURL: API_URL,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export const authService = {
  register: (data) => api.post('/auth/register', data),
  login: (data) => api.post('/auth/login', data),
  logout: () => api.post('/auth/logout'),
  getProfile: () => api.get('/auth/profile'),
  getAllUsers: () => api.get('/auth/users'),
  updateProfile: (data) =>
    api.put('/auth/profile', data, {
      headers: data instanceof FormData ? { 'Content-Type': 'multipart/form-data' } : undefined,
    }),
  getBlockedUsers: () => api.get('/auth/blocked'),
  blockUser: (userId) => api.post(`/auth/block/${userId}`),
  unblockUser: (userId) => api.delete(`/auth/block/${userId}`),
};

export const chatService = {
  createChat: (data) => api.post('/chats', data),
  sendRequest: (user2Id) => api.post('/chats/request', { user2Id }),
  getUserChats: () => api.get('/chats'),
  getChatRequests: () => api.get('/chats/requests'),
  acceptRequest: (chatId) => api.put(`/chats/${chatId}/accept`),
  rejectRequest: (chatId) => api.put(`/chats/${chatId}/reject`),
  getChatMessages: (chatId, params = {}) => api.get(`/chats/${chatId}/messages`, { params }),
  clearChatMessages: (chatId) => api.delete(`/chats/${chatId}/messages`),
  updateDisappearing: (chatId, seconds) => api.put(`/chats/${chatId}/disappearing`, { seconds }),
  getUnreadCount: () => api.get('/chats/unread/count'),
};

export const groupService = {
  createGroup: (data) =>
    api.post('/groups', data, {
      headers: data instanceof FormData ? { 'Content-Type': 'multipart/form-data' } : undefined,
    }),
  getUserGroups: () => api.get('/groups'),
  discoverGroups: () => api.get('/groups/discover'),
  requestToJoin: (groupId) => api.post(`/groups/${groupId}/join-request`),
  getJoinRequests: () => api.get('/groups/join-requests'),
  approveJoinRequest: (requestId) => api.put(`/groups/join-requests/${requestId}/approve`),
  rejectJoinRequest: (requestId) => api.put(`/groups/join-requests/${requestId}/reject`),
  updateGroup: (groupId, data) =>
    api.put(`/groups/${groupId}`, data, {
      headers: data instanceof FormData ? { 'Content-Type': 'multipart/form-data' } : undefined,
    }),
  deleteGroup: (groupId) => api.delete(`/groups/${groupId}`),
  getGroupMessages: (groupId, params = {}) => api.get(`/groups/${groupId}/messages`, { params }),
  sendGroupMessage: (groupId, data) => api.post(`/groups/${groupId}/messages`, data),
  clearGroupMessages: (groupId) => api.delete(`/groups/${groupId}/messages`),
  addMembers: (groupId, memberIds) => api.post(`/groups/${groupId}/members`, { memberIds }),
  removeMember: (groupId, memberId) => api.delete(`/groups/${groupId}/members/${memberId}`),
  updateDisappearing: (groupId, seconds) => api.put(`/groups/${groupId}/disappearing`, { seconds }),
};

export const aiService = {
  summarize: (payload) => api.post('/ai/summarize', payload),
  smartReplies: (payload) => api.post('/ai/smart-replies', payload),
};

export const messageService = {
  sendMessage: (data) => api.post('/messages', data),
  markAsRead: (messageId) => api.put(`/messages/${messageId}/read`),
  markChatAsRead: (chatId) => api.put(`/messages/chat/${chatId}/read-all`),
  uploadFile: (formData) => api.post('/messages/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
};

export default api;
