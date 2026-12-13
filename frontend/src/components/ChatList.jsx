import React, { useContext, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChatContext } from '../context/ChatContext';
import { AuthContext } from '../context/AuthContext';
import { chatService, authService, groupService } from '../services/api';
import { getSocket, initializeSocket, socketEvents } from '../services/socket';
import UserAvatar from './UserAvatar';
import ProfileModal from './ProfileModal';
import CreateGroupModal from './CreateGroupModal';
import {
  Search,
  LogOut,
  Users,
  MessageSquare,
  CheckCheck,
  Check,
  X,
  Phone,
  Mic,
  UserPlus,
  UserCheck,
  Clock,
  Inbox,
  UserCog,
  Plus,
  Ban,
} from 'lucide-react';

const formatChatTime = (timestamp) => {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  const now = new Date();
  const diffInHours = (now - date) / (1000 * 60 * 60);

  if (diffInHours < 24 && date.getDate() === now.getDate()) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (diffInHours < 48) {
    return 'Yesterday';
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

const getConvKey = (chat) => (chat?.isGroup ? `group:${chat.id}` : `direct:${chat?.id}`);

const ChatList = () => {
  const {
    chats,
    setChats,
    groups,
    setGroups,
    discoverableGroups,
    setDiscoverableGroups,
    incomingRequests,
    setIncomingRequests,
    outgoingRequests,
    setOutgoingRequests,
    rejectedRequests,
    setRejectedRequests,
    incomingGroupRequests,
    setIncomingGroupRequests,
    outgoingGroupRequests,
    setOutgoingGroupRequests,
    blockedByMe,
    setBlockedByMe,
    setBlockedMe,
    currentChat,
    setCurrentChat,
    unreadCounts,
    setUnreadCounts,
  } = useContext(ChatContext);
  const { user, token, logout } = useContext(AuthContext);
  const navigate = useNavigate();

  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState('chats'); // 'chats' | 'requests' | 'users'
  const [allUsers, setAllUsers] = useState([]);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false);
  const [pendingActionUserId, setPendingActionUserId] = useState(null);
  const [actionFeedback, setActionFeedback] = useState(null);

  const showToast = (text, type = 'success') => {
    setActionFeedback({ text, type });
    setTimeout(() => setActionFeedback(null), 3000);
  };

  useEffect(() => {
    const fetchAllUsers = async () => {
      try {
        const response = await authService.getAllUsers();
        setAllUsers(response.data.users || []);
      } catch (error) {
        console.error('Error fetching users:', error);
      }
    };

    fetchAllUsers();
  }, []);

  // Real-time socket listeners for messages, requests, groups, blocks, and profile updates
  useEffect(() => {
    const socket = getSocket() || (token ? initializeSocket(token) : null);
    if (!socket) return;

    const handleNewMessage = (message) => {
      setChats((prevChats) => {
        const chatIndex = prevChats.findIndex((c) => Number(c.id) === Number(message.chatId));
        if (chatIndex > -1) {
          const updatedChat = { ...prevChats[chatIndex], lastMessage: message };
          const newChats = [...prevChats];
          newChats.splice(chatIndex, 1);
          return [updatedChat, ...newChats];
        }
        return prevChats;
      });

      const isViewingThis = !currentChat?.isGroup && Number(currentChat?.id) === Number(message.chatId);
      if (!isViewingThis && Number(message.senderId) !== Number(user?.id)) {
        const key = `direct:${message.chatId}`;
        setUnreadCounts((prev) => ({
          ...prev,
          [key]: (prev[key] || 0) + 1,
        }));
      }
    };

    const handleNewGroupMessage = (message) => {
      setGroups((prevGroups) => {
        const idx = prevGroups.findIndex((g) => Number(g.id) === Number(message.groupId));
        if (idx > -1) {
          const updated = { ...prevGroups[idx], lastMessage: message };
          const next = [...prevGroups];
          next.splice(idx, 1);
          return [updated, ...next];
        }
        return prevGroups;
      });

      const isViewingThis = currentChat?.isGroup && Number(currentChat?.id) === Number(message.groupId);
      if (!isViewingThis && Number(message.senderId) !== Number(user?.id)) {
        const key = `group:${message.groupId}`;
        setUnreadCounts((prev) => ({
          ...prev,
          [key]: (prev[key] || 0) + 1,
        }));
      }
    };

    const handleRequestReceived = (requestChat) => {
      setRejectedRequests((prev) => prev.filter((r) => Number(r.id) !== Number(requestChat.id)));
      setIncomingRequests((prev) => {
        if (prev.some((r) => Number(r.id) === Number(requestChat.id))) return prev;
        return [requestChat, ...prev];
      });
      showToast(`New chat request from ${requestChat.otherUser?.username || 'a user'}`);
    };

    const handleRequestAccepted = (acceptedChat) => {
      setIncomingRequests((prev) => prev.filter((r) => Number(r.id) !== Number(acceptedChat.id)));
      setOutgoingRequests((prev) => prev.filter((r) => Number(r.id) !== Number(acceptedChat.id)));
      setRejectedRequests((prev) => prev.filter((r) => Number(r.id) !== Number(acceptedChat.id)));

      setChats((prev) => {
        const exists = prev.some((c) => Number(c.id) === Number(acceptedChat.id));
        if (exists) {
          return prev.map((c) => (Number(c.id) === Number(acceptedChat.id) ? acceptedChat : c));
        }
        return [acceptedChat, ...prev];
      });

      setCurrentChat((prev) =>
        prev && !prev.isGroup && Number(prev.id) === Number(acceptedChat.id) ? acceptedChat : prev
      );
      showToast(`${acceptedChat.otherUser?.username || 'User'} accepted the chat request!`);
    };

    const handleRequestRejected = (data) => {
      const chatId = Number(data.chatId);
      setIncomingRequests((prev) => prev.filter((r) => Number(r.id) !== chatId));
      setOutgoingRequests((prev) => prev.filter((r) => Number(r.id) !== chatId));
      setCurrentChat((prev) =>
        prev && !prev.isGroup && Number(prev.id) === chatId ? { ...prev, status: 'rejected' } : prev
      );
    };

    const handleRequestCancelled = (data) => {
      const chatId = Number(data.chatId);
      setIncomingRequests((prev) => prev.filter((r) => Number(r.id) !== chatId));
      setOutgoingRequests((prev) => prev.filter((r) => Number(r.id) !== chatId));
      setRejectedRequests((prev) => prev.filter((r) => Number(r.id) !== chatId));
      setCurrentChat((prev) =>
        prev && !prev.isGroup && Number(prev.id) === chatId ? null : prev
      );
    };

    const handleStatusChange = ({ userId: changedUserId, status }) => {
      const numId = Number(changedUserId);
      setAllUsers((prev) => prev.map((u) => (Number(u.id) === numId ? { ...u, status } : u)));
      const updateOtherUserStatus = (list) =>
        list.map((c) =>
          Number(c.otherUser?.id) === numId
            ? { ...c, otherUser: { ...c.otherUser, status } }
            : c
        );
      setChats(updateOtherUserStatus);
      setIncomingRequests(updateOtherUserStatus);
      setOutgoingRequests(updateOtherUserStatus);
      setCurrentChat((prev) =>
        prev && !prev.isGroup && Number(prev.otherUser?.id) === numId
          ? { ...prev, otherUser: { ...prev.otherUser, status } }
          : prev
      );
    };

    const handleProfileUpdated = (updatedUser) => {
      const numId = Number(updatedUser.id);
      setAllUsers((prev) =>
        prev.map((u) => (Number(u.id) === numId ? { ...u, ...updatedUser } : u))
      );
      const mergeUser = (list) =>
        list.map((c) =>
          Number(c.otherUser?.id) === numId
            ? { ...c, otherUser: { ...c.otherUser, ...updatedUser } }
            : c
        );
      setChats(mergeUser);
      setIncomingRequests(mergeUser);
      setOutgoingRequests(mergeUser);
      setCurrentChat((prev) =>
        prev && !prev.isGroup && Number(prev.otherUser?.id) === numId
          ? { ...prev, otherUser: { ...prev.otherUser, ...updatedUser } }
          : prev
      );
    };

    const handleBlockStatus = ({ blockerId, blockedId, isBlocked }) => {
      const myId = Number(user?.id);
      if (Number(blockerId) === myId) {
        setBlockedByMe((prev) =>
          isBlocked
            ? [...new Set([...prev, Number(blockedId)])]
            : prev.filter((id) => id !== Number(blockedId))
        );
      } else if (Number(blockedId) === myId) {
        setBlockedMe((prev) =>
          isBlocked
            ? [...new Set([...prev, Number(blockerId)])]
            : prev.filter((id) => id !== Number(blockerId))
        );
      }
    };

    const handleDisappearingUpdated = ({ chatId, disappearingSeconds }) => {
      setChats((prev) =>
        prev.map((c) => (Number(c.id) === Number(chatId) ? { ...c, disappearingSeconds } : c))
      );
      setCurrentChat((prev) =>
        prev && !prev.isGroup && Number(prev.id) === Number(chatId)
          ? { ...prev, disappearingSeconds }
          : prev
      );
    };

    const handleGroupCreated = (group) => {
      setGroups((prev) =>
        prev.some((g) => Number(g.id) === Number(group.id)) ? prev : [group, ...prev]
      );
    };

    const handleGroupUpdated = (group) => {
      setGroups((prev) => {
        const exists = prev.some((g) => Number(g.id) === Number(group.id));
        if (exists) {
          return prev.map((g) => (Number(g.id) === Number(group.id) ? group : g));
        }
        return [group, ...prev];
      });
      setCurrentChat((prev) =>
        prev && prev.isGroup && Number(prev.id) === Number(group.id) ? group : prev
      );
    };

    const handleGroupRemoved = ({ groupId }) => {
      setGroups((prev) => prev.filter((g) => Number(g.id) !== Number(groupId)));
      setCurrentChat((prev) =>
        prev && prev.isGroup && Number(prev.id) === Number(groupId) ? null : prev
      );
    };

    const handleGroupDisappearingUpdated = ({ groupId, disappearingSeconds }) => {
      setGroups((prev) =>
        prev.map((g) => (Number(g.id) === Number(groupId) ? { ...g, disappearingSeconds } : g))
      );
      setCurrentChat((prev) =>
        prev && prev.isGroup && Number(prev.id) === Number(groupId)
          ? { ...prev, disappearingSeconds }
          : prev
      );
    };

    const handleGroupDiscoverUpdated = async () => {
      try {
        const res = await groupService.discoverGroups();
        setDiscoverableGroups(res.data.groups || []);
      } catch {}
    };

    const handleGroupJoinRequestReceived = (payload) => {
      setIncomingGroupRequests((prev) =>
        prev.some((r) => Number(r.id) === Number(payload.id)) ? prev : [payload, ...prev]
      );
      showToast(
        `${payload.user?.username || 'Someone'} requested to join ${payload.groupName || 'your group'}`
      );
    };

    const handleGroupJoinRequestApproved = ({ requestId, groupId, group }) => {
      setIncomingGroupRequests((prev) => prev.filter((r) => Number(r.id) !== Number(requestId)));
      setOutgoingGroupRequests((prev) => prev.filter((r) => Number(r.id) !== Number(requestId)));
      setDiscoverableGroups((prev) => prev.filter((g) => Number(g.id) !== Number(groupId)));
      if (group) {
        setGroups((prev) =>
          prev.some((g) => Number(g.id) === Number(group.id)) ? prev : [group, ...prev]
        );
        showToast(`Request approved! You joined ${group.name}`);
      }
    };

    const handleGroupJoinRequestRejected = ({ requestId, groupId, groupName, userId: targetUid }) => {
      setIncomingGroupRequests((prev) => prev.filter((r) => Number(r.id) !== Number(requestId)));
      setOutgoingGroupRequests((prev) => prev.filter((r) => Number(r.id) !== Number(requestId)));
      setDiscoverableGroups((prev) =>
        prev.map((g) =>
          Number(g.id) === Number(groupId) ? { ...g, joinRequestStatus: 'rejected' } : g
        )
      );
      if (Number(targetUid) === Number(user?.id)) {
        showToast(`Your request to join ${groupName || 'the group'} was declined`, 'error');
      }
    };

    const handleGroupJoinRequestCancelled = ({ requestId, groupId }) => {
      setIncomingGroupRequests((prev) => prev.filter((r) => Number(r.id) !== Number(requestId)));
      setOutgoingGroupRequests((prev) => prev.filter((r) => Number(r.id) !== Number(requestId)));
      setDiscoverableGroups((prev) =>
        prev.map((g) =>
          Number(g.id) === Number(groupId)
            ? { ...g, joinRequestStatus: 'none', joinRequestId: null }
            : g
        )
      );
    };

    socket.on(socketEvents.messageNew, handleNewMessage);
    socket.on(socketEvents.groupMessageNew, handleNewGroupMessage);
    socket.on(socketEvents.chatRequestReceived, handleRequestReceived);
    socket.on(socketEvents.chatRequestAccepted, handleRequestAccepted);
    socket.on(socketEvents.chatRequestRejected, handleRequestRejected);
    socket.on(socketEvents.chatRequestCancelled, handleRequestCancelled);
    socket.on(socketEvents.userStatusChange, handleStatusChange);
    socket.on(socketEvents.userProfileUpdated, handleProfileUpdated);
    socket.on(socketEvents.userBlockStatus, handleBlockStatus);
    socket.on(socketEvents.chatDisappearingUpdated, handleDisappearingUpdated);
    socket.on(socketEvents.groupCreated, handleGroupCreated);
    socket.on(socketEvents.groupUpdated, handleGroupUpdated);
    socket.on(socketEvents.groupRemoved, handleGroupRemoved);
    socket.on(socketEvents.groupDisappearingUpdated, handleGroupDisappearingUpdated);
    socket.on(socketEvents.groupDiscoverUpdated, handleGroupDiscoverUpdated);
    socket.on(socketEvents.groupJoinRequestReceived, handleGroupJoinRequestReceived);
    socket.on(socketEvents.groupJoinRequestApproved, handleGroupJoinRequestApproved);
    socket.on(socketEvents.groupJoinRequestRejected, handleGroupJoinRequestRejected);
    socket.on(socketEvents.groupJoinRequestCancelled, handleGroupJoinRequestCancelled);

    return () => {
      socket.off(socketEvents.messageNew, handleNewMessage);
      socket.off(socketEvents.groupMessageNew, handleNewGroupMessage);
      socket.off(socketEvents.chatRequestReceived, handleRequestReceived);
      socket.off(socketEvents.chatRequestAccepted, handleRequestAccepted);
      socket.off(socketEvents.chatRequestRejected, handleRequestRejected);
      socket.off(socketEvents.chatRequestCancelled, handleRequestCancelled);
      socket.off(socketEvents.userStatusChange, handleStatusChange);
      socket.off(socketEvents.userProfileUpdated, handleProfileUpdated);
      socket.off(socketEvents.userBlockStatus, handleBlockStatus);
      socket.off(socketEvents.chatDisappearingUpdated, handleDisappearingUpdated);
      socket.off(socketEvents.groupCreated, handleGroupCreated);
      socket.off(socketEvents.groupUpdated, handleGroupUpdated);
      socket.off(socketEvents.groupRemoved, handleGroupRemoved);
      socket.off(socketEvents.groupDisappearingUpdated, handleGroupDisappearingUpdated);
      socket.off(socketEvents.groupDiscoverUpdated, handleGroupDiscoverUpdated);
      socket.off(socketEvents.groupJoinRequestReceived, handleGroupJoinRequestReceived);
      socket.off(socketEvents.groupJoinRequestApproved, handleGroupJoinRequestApproved);
      socket.off(socketEvents.groupJoinRequestRejected, handleGroupJoinRequestRejected);
      socket.off(socketEvents.groupJoinRequestCancelled, handleGroupJoinRequestCancelled);
    };
  }, [
    currentChat?.id,
    currentChat?.isGroup,
    token,
    user?.id,
    setChats,
    setGroups,
    setDiscoverableGroups,
    setIncomingRequests,
    setOutgoingRequests,
    setRejectedRequests,
    setIncomingGroupRequests,
    setOutgoingGroupRequests,
    setBlockedByMe,
    setBlockedMe,
    setCurrentChat,
    setUnreadCounts,
  ]);

  const handleOpenAcceptedChat = (chat) => {
    setCurrentChat(chat);
    const key = getConvKey(chat);
    setUnreadCounts((prev) => ({ ...prev, [key]: 0 }));
    setActiveTab('chats');
  };

  const handleSendRequest = async (user2Id) => {
    setPendingActionUserId(user2Id);
    try {
      const response = await chatService.sendRequest(user2Id);
      const chat = response.data.chat;
      if (!chat) return;

      if (chat.status === 'accepted') {
        setChats((prev) => (prev.some((c) => c.id === chat.id) ? prev : [chat, ...prev]));
        handleOpenAcceptedChat(chat);
      } else if (chat.status === 'pending') {
        const isMine = Number(chat.requesterId) === Number(user?.id);
        setRejectedRequests((prev) => prev.filter((r) => Number(r.id) !== Number(chat.id)));
        if (isMine) {
          setOutgoingRequests((prev) =>
            prev.some((r) => Number(r.id) === Number(chat.id)) ? prev : [chat, ...prev]
          );
          showToast(`Request sent to ${chat.otherUser?.username || 'user'}`);
        } else {
          setIncomingRequests((prev) =>
            prev.some((r) => Number(r.id) === Number(chat.id)) ? prev : [chat, ...prev]
          );
          setActiveTab('requests');
          showToast(`${chat.otherUser?.username || 'User'} already sent you a request`);
        }
      }
    } catch (error) {
      console.error('Error sending request:', error);
      showToast(error.response?.data?.message || 'Failed to send request', 'error');
    } finally {
      setPendingActionUserId(null);
    }
  };

  const handleAcceptRequest = async (chatId) => {
    setPendingActionUserId(chatId);
    try {
      const response = await chatService.acceptRequest(chatId);
      const acceptedChat = response.data.chat;
      setIncomingRequests((prev) => prev.filter((r) => Number(r.id) !== Number(chatId)));
      setRejectedRequests((prev) => prev.filter((r) => Number(r.id) !== Number(chatId)));
      setChats((prev) =>
        prev.some((c) => Number(c.id) === Number(acceptedChat.id))
          ? prev
          : [acceptedChat, ...prev]
      );
      setCurrentChat(acceptedChat);
      setActiveTab('chats');
      showToast(`You can now talk with ${acceptedChat.otherUser?.username}`);
    } catch (error) {
      console.error('Error accepting request:', error);
      showToast(error.response?.data?.message || 'Failed to accept request', 'error');
    } finally {
      setPendingActionUserId(null);
    }
  };

  const handleRejectOrCancelRequest = async (chatId, isCancel = false) => {
    setPendingActionUserId(chatId);
    try {
      await chatService.rejectRequest(chatId);
      setIncomingRequests((prev) => prev.filter((r) => Number(r.id) !== Number(chatId)));
      setOutgoingRequests((prev) => prev.filter((r) => Number(r.id) !== Number(chatId)));
      if (currentChat && !currentChat.isGroup && Number(currentChat.id) === Number(chatId)) {
        setCurrentChat(isCancel ? null : { ...currentChat, status: 'rejected' });
      }
      showToast(isCancel ? 'Request cancelled' : 'Request declined');
    } catch (error) {
      console.error('Error updating request:', error);
      showToast(error.response?.data?.message || 'Action failed', 'error');
    } finally {
      setPendingActionUserId(null);
    }
  };

  const handleUnblockFromList = async (targetUserId) => {
    setPendingActionUserId(targetUserId);
    try {
      await authService.unblockUser(targetUserId);
      setBlockedByMe((prev) => prev.filter((id) => Number(id) !== Number(targetUserId)));
      showToast('User unblocked');
    } catch (error) {
      showToast('Failed to unblock user', 'error');
    } finally {
      setPendingActionUserId(null);
    }
  };

  const handleRequestJoinGroup = async (group) => {
    setPendingActionUserId(`grp_${group.id}`);
    try {
      const res = await groupService.requestToJoin(group.id);
      const req = res.data.request;
      setDiscoverableGroups((prev) =>
        prev.map((g) =>
          Number(g.id) === Number(group.id)
            ? { ...g, joinRequestId: req?.id, joinRequestStatus: 'pending' }
            : g
        )
      );
      if (req) {
        setOutgoingGroupRequests((prev) =>
          prev.some((r) => Number(r.id) === Number(req.id)) ? prev : [req, ...prev]
        );
      }
      showToast(`Join request sent to ${group.name} admin`);
    } catch (error) {
      showToast(error.response?.data?.message || 'Failed to send join request', 'error');
    } finally {
      setPendingActionUserId(null);
    }
  };

  const handleApproveGroupJoin = async (requestId) => {
    setPendingActionUserId(`greq_${requestId}`);
    try {
      const res = await groupService.approveJoinRequest(requestId);
      setIncomingGroupRequests((prev) => prev.filter((r) => Number(r.id) !== Number(requestId)));
      if (res.data?.group) {
        setGroups((prev) =>
          prev.map((g) => (Number(g.id) === Number(res.data.group.id) ? res.data.group : g))
        );
        if (currentChat?.isGroup && Number(currentChat.id) === Number(res.data.group.id)) {
          setCurrentChat(res.data.group);
        }
      }
      showToast('Member approved and added to group');
    } catch (error) {
      showToast(error.response?.data?.message || 'Failed to approve request', 'error');
    } finally {
      setPendingActionUserId(null);
    }
  };

  const handleRejectOrCancelGroupJoin = async (requestId, groupId, isCancel = false) => {
    setPendingActionUserId(`greq_${requestId}`);
    try {
      await groupService.rejectJoinRequest(requestId);
      setIncomingGroupRequests((prev) => prev.filter((r) => Number(r.id) !== Number(requestId)));
      setOutgoingGroupRequests((prev) => prev.filter((r) => Number(r.id) !== Number(requestId)));
      setDiscoverableGroups((prev) =>
        prev.map((g) =>
          Number(g.id) === Number(groupId)
            ? {
                ...g,
                joinRequestStatus: isCancel ? 'none' : 'rejected',
                joinRequestId: isCancel ? null : g.joinRequestId,
              }
            : g
        )
      );
      showToast(isCancel ? 'Join request cancelled' : 'Join request declined');
    } catch (error) {
      showToast(error.response?.data?.message || 'Action failed', 'error');
    } finally {
      setPendingActionUserId(null);
    }
  };

  const handleLogout = async () => {
    try {
      await logout();
      navigate('/login');
    } catch (error) {
      console.error('Logout failed:', error);
    }
  };

  const getRelationshipForUser = (targetUserId) => {
    const numId = Number(targetUserId);
    if (blockedByMe.includes(numId)) return { state: 'blocked_by_me', chat: null };

    const accepted = chats.find((c) => Number(c.otherUser?.id) === numId);
    if (accepted) return { state: 'accepted', chat: accepted };

    const incoming = incomingRequests.find((r) => Number(r.otherUser?.id) === numId);
    if (incoming) return { state: 'incoming', chat: incoming };

    const outgoing = outgoingRequests.find((r) => Number(r.otherUser?.id) === numId);
    if (outgoing) return { state: 'outgoing', chat: outgoing };

    const rejected = rejectedRequests.find((r) => Number(r.otherUser?.id) === numId);
    if (rejected) return { state: 'rejected', chat: rejected };

    return { state: 'none', chat: null };
  };

  // Merge accepted 1-on-1 chats + group chats, sorted by latest activity
  const combinedConversations = [...chats, ...groups].sort((a, b) => {
    const dateA = a.lastMessage?.createdAt ? new Date(a.lastMessage.createdAt) : new Date(a.updatedAt || a.createdAt);
    const dateB = b.lastMessage?.createdAt ? new Date(b.lastMessage.createdAt) : new Date(b.updatedAt || b.createdAt);
    return dateB - dateA;
  });

  const filteredConversations = combinedConversations.filter((conv) => {
    const title = conv.isGroup ? conv.name : conv.otherUser?.username;
    return title?.toLowerCase().includes(searchTerm.toLowerCase());
  });

  const otherUsers = allUsers.filter((u) => Number(u.id) !== Number(user?.id));
  const acceptedUserIds = new Set(chats.map((c) => Number(c.otherUser?.id)));
  const onlineFriends = otherUsers.filter(
    (u) => u.status === 'online' && acceptedUserIds.has(Number(u.id))
  );

  const filteredUsers = otherUsers.filter(
    (u) =>
      u.username.toLowerCase().includes(searchTerm.toLowerCase()) ||
      u.email.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const filteredIncoming = incomingRequests.filter((r) =>
    r.otherUser?.username?.toLowerCase().includes(searchTerm.toLowerCase())
  );
  const filteredOutgoing = outgoingRequests.filter((r) =>
    r.otherUser?.username?.toLowerCase().includes(searchTerm.toLowerCase())
  );
  const filteredIncomingGroupReqs = incomingGroupRequests.filter(
    (r) =>
      r.user?.username?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.groupName?.toLowerCase().includes(searchTerm.toLowerCase())
  );
  const filteredOutgoingGroupReqs = outgoingGroupRequests.filter((r) =>
    r.groupName?.toLowerCase().includes(searchTerm.toLowerCase())
  );
  const filteredDiscoverableGroups = discoverableGroups.filter(
    (g) =>
      g.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      g.description?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const totalIncomingBadges = incomingRequests.length + incomingGroupRequests.length;
  const totalUnreads = Object.values(unreadCounts).reduce((acc, count) => acc + count, 0);

  return (
    <div className="flex flex-col h-full w-full bg-[#0F172A] text-slate-100 select-none overflow-hidden">
      {/* Header */}
      <div className="p-4 sm:p-5 border-b border-white/10 bg-[#0F172A]/90 backdrop-blur-md shrink-0">
        <div className="flex items-center justify-between mb-4">
          <button
            onClick={() => setShowProfileModal(true)}
            className="flex items-center gap-3 text-left group focus:outline-none min-w-0"
            title="Edit Profile & Bio"
          >
            <UserAvatar
              src={user?.profilePicture}
              name={user?.username}
              isOnline
              sizeClass="w-11 h-11"
            />
            <div className="min-w-0">
              <h1 className="font-bold text-lg text-white leading-tight truncate group-hover:text-emerald-300 transition">
                {user?.username}
              </h1>
              <p className="text-xs text-emerald-400 font-medium truncate">
                {user?.bio ? user.bio : 'Active Now'}
              </p>
            </div>
          </button>

          {/* Header Actions: New Group + Menu */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => setShowCreateGroupModal(true)}
              className="p-2.5 rounded-xl bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 transition"
              title="Create Group Chat"
            >
              <Plus className="w-5 h-5" />
            </button>

            <div className="relative">
              <button
                onClick={() => setShowProfileMenu(!showProfileMenu)}
                className="p-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white transition"
                title="Account Menu"
              >
                <UserCog className="w-5 h-5 text-slate-300" />
              </button>

              {showProfileMenu && (
                <div className="absolute right-0 mt-2 w-52 rounded-2xl bg-gray-900 border border-white/10 shadow-2xl p-2 z-50 animate-slide-up">
                  <div className="px-3 py-2 border-b border-white/10 mb-1">
                    <p className="text-xs text-slate-400">Signed in as</p>
                    <p className="text-sm font-semibold text-white truncate">{user?.email}</p>
                  </div>
                  <button
                    onClick={() => {
                      setShowProfileMenu(false);
                      setShowProfileModal(true);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-slate-200 hover:bg-white/10 transition text-sm font-medium"
                  >
                    <UserCog className="w-4 h-4 text-emerald-400" />
                    <span>Profile &amp; Bio</span>
                  </button>
                  <button
                    onClick={() => {
                      setShowProfileMenu(false);
                      setShowCreateGroupModal(true);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-slate-200 hover:bg-white/10 transition text-sm font-medium"
                  >
                    <Users className="w-4 h-4 text-cyan-400" />
                    <span>New Group Chat</span>
                  </button>
                  <button
                    onClick={handleLogout}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-rose-400 hover:bg-rose-500/10 transition text-sm font-medium mt-1"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Log Out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            placeholder={
              activeTab === 'chats'
                ? 'Search chats & groups...'
                : activeTab === 'requests'
                ? 'Search requests...'
                : 'Search people & groups...'
            }
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-9 py-2.5 bg-white/5 border border-white/10 rounded-xl text-sm text-white placeholder-slate-400 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/30 transition-all"
          />
          {searchTerm && (
            <button
              onClick={() => setSearchTerm('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Toast Feedback */}
      {actionFeedback && (
        <div
          className={`mx-4 mt-2 px-3 py-2 rounded-xl text-xs font-medium border animate-slide-up ${
            actionFeedback.type === 'error'
              ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
              : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
          }`}
        >
          {actionFeedback.text}
        </div>
      )}

      {/* Online Accepted Friends Carousel */}
      {onlineFriends.length > 0 && (
        <div className="py-3 px-4 border-b border-white/5 bg-[#0B0F19]/50 shrink-0">
          <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-2">
            Online Friends ({onlineFriends.length})
          </p>
          <div className="flex items-center gap-3 overflow-x-auto no-scrollbar py-1">
            {onlineFriends.map((contact) => {
              const chatObj = chats.find((c) => Number(c.otherUser?.id) === Number(contact.id));
              return (
                <button
                  key={contact.id}
                  onClick={() => chatObj && handleOpenAcceptedChat(chatObj)}
                  className="flex flex-col items-center gap-1.5 shrink-0 group focus:outline-none"
                >
                  <UserAvatar
                    src={contact.profilePicture}
                    name={contact.username}
                    isOnline
                    sizeClass="w-12 h-12"
                    dotBorder="border-[#0B0F19]"
                  />
                  <span className="text-xs font-medium text-slate-300 group-hover:text-white max-w-[60px] truncate text-center">
                    {contact.username}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 3-Tab Switcher */}
      <div className="px-3 pt-3 pb-1 shrink-0 flex items-center gap-1.5">
        <button
          onClick={() => setActiveTab('chats')}
          className={`flex-1 py-2 px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
            activeTab === 'chats'
              ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/20'
              : 'bg-white/5 text-slate-400 hover:text-slate-200 hover:bg-white/10'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          <span>Chats</span>
          {totalUnreads > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-white text-emerald-700 font-bold">
              {totalUnreads}
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab('requests')}
          className={`flex-1 py-2 px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
            activeTab === 'requests'
              ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/20'
              : 'bg-white/5 text-slate-400 hover:text-slate-200 hover:bg-white/10'
          }`}
        >
          <Inbox className="w-3.5 h-3.5" />
          <span>Requests</span>
          {totalIncomingBadges > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                activeTab === 'requests'
                  ? 'bg-white text-emerald-700'
                  : 'bg-amber-500 text-slate-950'
              }`}
            >
              {totalIncomingBadges}
            </span>
          )}
        </button>

        <button
          onClick={() => setActiveTab('users')}
          className={`flex-1 py-2 px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
            activeTab === 'users'
              ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/20'
              : 'bg-white/5 text-slate-400 hover:text-slate-200 hover:bg-white/10'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          <span>Explore</span>
          <span className="text-[10px] opacity-75">
            ({otherUsers.length + discoverableGroups.length})
          </span>
        </button>
      </div>

      {/* Main List */}
      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1">
        {activeTab === 'chats' ? (
          filteredConversations.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-64 text-center p-6 text-slate-400">
              <div className="w-12 h-12 rounded-2xl bg-white/5 flex items-center justify-center mb-3">
                <MessageSquare className="w-6 h-6 text-slate-500" />
              </div>
              <p className="text-sm font-medium text-slate-300">No active chats yet</p>
              <p className="text-xs text-slate-500 mt-1 max-w-[220px]">
                {searchTerm
                  ? 'Try a different search term'
                  : 'Send a chat request from People, accept a request, or create a Group!'}
              </p>
              {!searchTerm && (
                <div className="mt-4 flex items-center gap-2">
                  <button
                    onClick={() => setActiveTab('users')}
                    className="px-3.5 py-2 rounded-xl bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 text-xs font-semibold transition"
                  >
                    Find People
                  </button>
                  <button
                    onClick={() => setShowCreateGroupModal(true)}
                    className="px-3.5 py-2 rounded-xl bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20 text-xs font-semibold transition"
                  >
                    New Group
                  </button>
                </div>
              )}
            </div>
          ) : (
            filteredConversations.map((conv) => {
              const key = getConvKey(conv);
              const isSelected =
                currentChat &&
                Boolean(currentChat.isGroup) === Boolean(conv.isGroup) &&
                Number(currentChat.id) === Number(conv.id);
              const unread = unreadCounts[key] || 0;
              const lastMsg = conv.lastMessage;
              const isLastMsgMe = lastMsg && Number(lastMsg.senderId) === Number(user?.id);
              const title = conv.isGroup ? conv.name : conv.otherUser?.username;
              const avatarSrc = conv.isGroup ? conv.avatar : conv.otherUser?.profilePicture;

              return (
                <button
                  key={key}
                  onClick={() => handleOpenAcceptedChat(conv)}
                  className={`w-full p-3 rounded-2xl flex items-center gap-3 text-left transition-all duration-150 ${
                    isSelected
                      ? 'bg-emerald-500/15 border border-emerald-500/30'
                      : 'hover:bg-white/5 active:bg-white/10'
                  }`}
                >
                  <UserAvatar
                    src={avatarSrc}
                    name={title}
                    isGroup={Boolean(conv.isGroup)}
                    isOnline={!conv.isGroup && conv.otherUser?.status === 'online'}
                    sizeClass="w-12 h-12"
                    ringGradient={conv.isGroup ? 'from-cyan-500 to-indigo-500' : 'from-emerald-500 to-cyan-500'}
                  />

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between mb-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <h3 className="font-semibold text-sm text-white truncate">{title}</h3>
                        {conv.isGroup && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-cyan-500/15 text-cyan-300 font-medium shrink-0">
                            {conv.members?.length || 0}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-400 shrink-0 ml-2">
                        {formatChatTime(lastMsg?.createdAt || conv.updatedAt || conv.createdAt)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs text-slate-400 truncate flex items-center gap-1">
                        {!conv.isGroup && isLastMsgMe && (
                          <CheckCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        )}
                        {conv.isGroup && lastMsg?.sender?.username && (
                          <span className="text-cyan-300/90 font-medium shrink-0">
                            {Number(lastMsg.senderId) === Number(user?.id) ? 'You' : lastMsg.sender.username}:
                          </span>
                        )}
                        {lastMsg?.fileType === 'audio' ? (
                          <span className="flex items-center gap-1 text-slate-300">
                            <Mic className="w-3 h-3 text-emerald-400" /> Voice message
                          </span>
                        ) : lastMsg?.fileType?.startsWith('call') ? (
                          <span className="flex items-center gap-1 text-slate-300">
                            <Phone className="w-3 h-3 text-cyan-400" /> {lastMsg.content}
                          </span>
                        ) : (
                          lastMsg?.content || lastMsg?.fileName || (conv.isGroup ? 'Group created' : 'Request accepted — say hello!')
                        )}
                      </p>

                      {unread > 0 && (
                        <span className="shrink-0 px-2 py-0.5 rounded-full bg-emerald-500 text-white font-bold text-[11px] shadow-sm">
                          {unread}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )
        ) : activeTab === 'requests' ? (
          filteredIncoming.length === 0 &&
          filteredOutgoing.length === 0 &&
          filteredIncomingGroupReqs.length === 0 &&
          filteredOutgoingGroupReqs.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-64 text-center p-6 text-slate-400">
              <div className="w-12 h-12 rounded-2xl bg-white/5 flex items-center justify-center mb-3">
                <Inbox className="w-6 h-6 text-slate-500" />
              </div>
              <p className="text-sm font-medium text-slate-300">No pending requests</p>
              <p className="text-xs text-slate-500 mt-1 max-w-[220px]">
                Go to the &quot;Explore&quot; tab to send a chat request or join an existing group.
              </p>
            </div>
          ) : (
            <div className="space-y-4 p-1">
              {/* Group Join Requests (Admin Approvals) */}
              {filteredIncomingGroupReqs.length > 0 && (
                <div>
                  <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-cyan-400">
                    Group Join Approvals ({filteredIncomingGroupReqs.length})
                  </p>
                  <div className="space-y-1.5">
                    {filteredIncomingGroupReqs.map((req) => (
                      <div
                        key={`greq_${req.id}`}
                        className="p-3 rounded-2xl bg-cyan-500/5 border border-cyan-500/20 flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <UserAvatar
                            src={req.user?.profilePicture}
                            name={req.user?.username}
                            sizeClass="w-10 h-10"
                            outerRadius="rounded-xl"
                            innerRadius="rounded-[10px]"
                            ringGradient="from-cyan-500 to-indigo-500"
                          />
                          <div className="min-w-0">
                            <h4 className="font-semibold text-sm text-white truncate">
                              {req.user?.username}
                            </h4>
                            <p className="text-[11px] text-cyan-300 truncate">
                              Wants to join <span className="font-semibold">{req.groupName}</span>
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={() => handleApproveGroupJoin(req.id)}
                            disabled={pendingActionUserId === `greq_${req.id}`}
                            className="px-2.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1 transition disabled:opacity-50"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Approve</span>
                          </button>
                          <button
                            onClick={() => handleRejectOrCancelGroupJoin(req.id, req.groupId, false)}
                            disabled={pendingActionUserId === `greq_${req.id}`}
                            className="p-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 transition disabled:opacity-50"
                            title="Decline"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {filteredIncoming.length > 0 && (
                <div>
                  <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-400">
                    Incoming Requests ({filteredIncoming.length})
                  </p>
                  <div className="space-y-1.5">
                    {filteredIncoming.map((req) => (
                      <div
                        key={req.id}
                        className="p-3 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-between gap-2"
                      >
                        <button
                          onClick={() => setCurrentChat(req)}
                          className="flex items-center gap-3 min-w-0 flex-1 text-left"
                        >
                          <UserAvatar
                            src={req.otherUser?.profilePicture}
                            name={req.otherUser?.username}
                            sizeClass="w-10 h-10"
                            outerRadius="rounded-xl"
                            innerRadius="rounded-[10px]"
                            ringGradient="from-amber-500 to-orange-500"
                          />
                          <div className="min-w-0">
                            <h4 className="font-semibold text-sm text-white truncate">
                              {req.otherUser?.username}
                            </h4>
                            <p className="text-[11px] text-slate-400 truncate">
                              Wants to chat with you
                            </p>
                          </div>
                        </button>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={() => handleAcceptRequest(req.id)}
                            disabled={pendingActionUserId === req.id}
                            className="px-2.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1 transition disabled:opacity-50"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Accept</span>
                          </button>
                          <button
                            onClick={() => handleRejectOrCancelRequest(req.id, false)}
                            disabled={pendingActionUserId === req.id}
                            className="p-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 transition disabled:opacity-50"
                            title="Decline"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {filteredOutgoing.length > 0 && (
                <div>
                  <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Sent Requests ({filteredOutgoing.length})
                  </p>
                  <div className="space-y-1.5">
                    {filteredOutgoing.map((req) => (
                      <div
                        key={req.id}
                        className="p-3 rounded-2xl bg-white/5 border border-white/5 flex items-center justify-between gap-2"
                      >
                        <button
                          onClick={() => setCurrentChat(req)}
                          className="flex items-center gap-3 min-w-0 flex-1 text-left"
                        >
                          <UserAvatar
                            src={req.otherUser?.profilePicture}
                            name={req.otherUser?.username}
                            sizeClass="w-10 h-10"
                            outerRadius="rounded-xl"
                            innerRadius="rounded-[10px]"
                            ringGradient="from-slate-600 to-slate-500"
                          />
                          <div className="min-w-0">
                            <h4 className="font-semibold text-sm text-white truncate">
                              {req.otherUser?.username}
                            </h4>
                            <p className="text-[11px] text-amber-300/80 flex items-center gap-1">
                              <Clock className="w-3 h-3" /> Pending approval
                            </p>
                          </div>
                        </button>

                        <button
                          onClick={() => handleRejectOrCancelRequest(req.id, true)}
                          disabled={pendingActionUserId === req.id}
                          className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 text-xs font-medium transition disabled:opacity-50 shrink-0"
                        >
                          Cancel
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {filteredOutgoingGroupReqs.length > 0 && (
                <div>
                  <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Sent Group Join Requests ({filteredOutgoingGroupReqs.length})
                  </p>
                  <div className="space-y-1.5">
                    {filteredOutgoingGroupReqs.map((req) => (
                      <div
                        key={`ogreq_${req.id}`}
                        className="p-3 rounded-2xl bg-white/5 border border-white/5 flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <UserAvatar
                            src={req.groupAvatar}
                            name={req.groupName}
                            isGroup
                            sizeClass="w-10 h-10"
                            outerRadius="rounded-xl"
                            innerRadius="rounded-[10px]"
                            ringGradient="from-cyan-500 to-indigo-500"
                          />
                          <div className="min-w-0">
                            <h4 className="font-semibold text-sm text-white truncate">
                              {req.groupName}
                            </h4>
                            <p className="text-[11px] text-amber-300/80 flex items-center gap-1">
                              <Clock className="w-3 h-3" /> Waiting for admin approval
                            </p>
                          </div>
                        </div>

                        <button
                          onClick={() => handleRejectOrCancelGroupJoin(req.id, req.groupId, true)}
                          disabled={pendingActionUserId === `greq_${req.id}`}
                          className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 text-xs font-medium transition disabled:opacity-50 shrink-0"
                        >
                          Cancel
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )
        ) : (
          /* Explore Tab: Existing Groups to Join + All Users */
          <div className="space-y-4 p-1">
            {filteredDiscoverableGroups.length > 0 && (
              <div>
                <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-cyan-400">
                  Existing Groups ({filteredDiscoverableGroups.length})
                </p>
                <div className="space-y-1.5">
                  {filteredDiscoverableGroups.map((grp) => {
                    const isBusy =
                      pendingActionUserId === `grp_${grp.id}` ||
                      (grp.joinRequestId && pendingActionUserId === `greq_${grp.joinRequestId}`);
                    return (
                      <div
                        key={`disc_${grp.id}`}
                        className="w-full p-3 rounded-2xl flex items-center justify-between gap-2 bg-white/5 border border-white/5 hover:border-cyan-500/25 transition"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <UserAvatar
                            src={grp.avatar}
                            name={grp.name}
                            isGroup
                            sizeClass="w-11 h-11"
                            ringGradient="from-cyan-500 to-indigo-500"
                          />
                          <div className="min-w-0">
                            <h4 className="font-semibold text-sm text-white truncate">{grp.name}</h4>
                            <p className="text-xs text-slate-400 truncate">
                              {grp.memberCount} members
                              {grp.description ? ` • ${grp.description}` : ''}
                            </p>
                          </div>
                        </div>

                        {grp.joinRequestStatus === 'pending' ? (
                          <button
                            onClick={() =>
                              grp.joinRequestId &&
                              handleRejectOrCancelGroupJoin(grp.joinRequestId, grp.id, true)
                            }
                            disabled={isBusy}
                            className="px-2.5 py-1.5 rounded-xl bg-amber-500/10 text-amber-300 hover:bg-rose-500/15 hover:text-rose-300 text-xs font-semibold flex items-center gap-1 transition shrink-0 disabled:opacity-50"
                            title="Click to cancel join request"
                          >
                            <Clock className="w-3.5 h-3.5" />
                            <span>Requested</span>
                          </button>
                        ) : (
                          <button
                            onClick={() => handleRequestJoinGroup(grp)}
                            disabled={isBusy}
                            className="px-3 py-1.5 rounded-xl bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25 text-xs font-semibold flex items-center gap-1 transition shrink-0 disabled:opacity-50"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            <span>
                              {grp.joinRequestStatus === 'rejected' ? 'Request Again' : 'Join'}
                            </span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              {filteredDiscoverableGroups.length > 0 && (
                <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  People ({filteredUsers.length})
                </p>
              )}
              {filteredUsers.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-40 text-center p-6 text-slate-400">
                  <Users className="w-8 h-8 text-slate-500 mb-2" />
                  <p className="text-sm font-medium">No users found</p>
                </div>
              ) : (
                filteredUsers.map((item) => {
                  const rel = getRelationshipForUser(item.id);
                  const isBusy =
                    pendingActionUserId === item.id ||
                    (rel.chat && pendingActionUserId === rel.chat.id);

                  return (
                    <div
                      key={item.id}
                      className="w-full p-3 rounded-2xl flex items-center justify-between gap-2 hover:bg-white/5 transition"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <UserAvatar
                          src={item.profilePicture}
                          name={item.username}
                          isOnline={item.status === 'online'}
                          sizeClass="w-11 h-11"
                        />
                        <div className="min-w-0">
                          <h4 className="font-semibold text-sm text-white truncate">{item.username}</h4>
                          <p className="text-xs text-slate-400 truncate">
                            {item.bio ? (
                              item.bio
                            ) : item.status === 'online' ? (
                              <span className="text-emerald-400">Online</span>
                            ) : (
                              item.email
                            )}
                          </p>
                        </div>
                      </div>

                      {rel.state === 'blocked_by_me' ? (
                        <button
                          onClick={() => handleUnblockFromList(item.id)}
                          disabled={isBusy}
                          className="px-2.5 py-1.5 rounded-xl bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 text-xs font-semibold flex items-center gap-1 transition shrink-0"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          <span>Unblock</span>
                        </button>
                      ) : rel.state === 'accepted' ? (
                        <button
                          onClick={() => handleOpenAcceptedChat(rel.chat)}
                          className="px-3 py-1.5 rounded-xl bg-emerald-500/15 text-emerald-400 text-xs font-semibold hover:bg-emerald-500/25 flex items-center gap-1 transition shrink-0"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>Chat</span>
                        </button>
                      ) : rel.state === 'incoming' ? (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => handleAcceptRequest(rel.chat.id)}
                            disabled={isBusy}
                            className="px-2.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold transition disabled:opacity-50"
                          >
                            Accept
                          </button>
                          <button
                            onClick={() => handleRejectOrCancelRequest(rel.chat.id, false)}
                            disabled={isBusy}
                            className="p-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 transition disabled:opacity-50"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : rel.state === 'outgoing' ? (
                        <button
                          onClick={() => handleRejectOrCancelRequest(rel.chat.id, true)}
                          disabled={isBusy}
                          className="px-2.5 py-1.5 rounded-xl bg-amber-500/10 text-amber-300 hover:bg-rose-500/15 hover:text-rose-300 text-xs font-semibold flex items-center gap-1 transition shrink-0 disabled:opacity-50"
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>Requested</span>
                        </button>
                      ) : (
                        <button
                          onClick={() => handleSendRequest(item.id)}
                          disabled={isBusy}
                          className="px-3 py-1.5 rounded-xl bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25 text-xs font-semibold flex items-center gap-1 transition shrink-0 disabled:opacity-50"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>{rel.state === 'rejected' ? 'Send Again' : 'Send Request'}</span>
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Modals */}
      {showProfileModal && <ProfileModal onClose={() => setShowProfileModal(false)} />}
      {showCreateGroupModal && (
        <CreateGroupModal
          allUsers={otherUsers}
          onClose={() => setShowCreateGroupModal(false)}
          onGroupCreated={(newGroup) => {
            setGroups((prev) =>
              prev.some((g) => Number(g.id) === Number(newGroup.id)) ? prev : [newGroup, ...prev]
            );
            handleOpenAcceptedChat(newGroup);
          }}
        />
      )}
    </div>
  );
};

export default ChatList;
