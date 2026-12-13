import React, { useContext, useEffect, useState, useRef, useMemo } from 'react';
import { ChatContext } from '../context/ChatContext';
import { AuthContext } from '../context/AuthContext';
import { CallContext } from '../context/CallContext';
import { authService, chatService, groupService, messageService } from '../services/api';
import { getSocket, initializeSocket, socketEvents } from '../services/socket';
import {
  playIncomingMessageSound,
  requestNotificationPermission,
  showDesktopNotification,
} from '../utils/chatSounds';
import { formatDisappearingLabel } from '../utils/mediaUrl';
import UserAvatar from './UserAvatar';
import GroupInfoModal from './GroupInfoModal';
import {
  Phone,
  Video,
  ChevronLeft,
  Search,
  X,
  ChevronUp,
  ChevronDown,
  Volume2,
  VolumeX,
  Lock,
  Check,
  UserPlus,
  Clock,
  MoreVertical,
  Trash2,
  Ban,
  Timer,
  Users,
} from 'lucide-react';
import MessageList from './MessageList';
import MessageInput from './MessageInput';

const TIMER_OPTIONS = [
  { label: 'Off', seconds: 0 },
  { label: '1 minute', seconds: 60 },
  { label: '1 hour', seconds: 3600 },
  { label: '24 hours', seconds: 86400 },
  { label: '7 days', seconds: 604800 },
];

const ChatWindow = () => {
  const {
    currentChat,
    setCurrentChat,
    setChats,
    setGroups,
    setIncomingRequests,
    setOutgoingRequests,
    setRejectedRequests,
    incomingGroupRequests,
    setIncomingGroupRequests,
    blockedByMe,
    setBlockedByMe,
    blockedMe,
    messages,
    setMessages,
    hasMoreMessages,
    setHasMoreMessages,
    prependMessages,
    addMessage,
    markMessageAsRead,
    setUnreadCounts,
    updateMessageReactions,
    updateMessageContent,
    deleteMessageById,
    typingMap,
    addTypingUser,
    removeTypingUser,
    soundEnabled,
    toggleSound,
    searchQuery,
    setSearchQuery,
  } = useContext(ChatContext);
  const { user, token } = useContext(AuthContext);
  const { startCall, startGroupCall, callStatus } = useContext(CallContext);

  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [requestBusy, setRequestBusy] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showTimerMenu, setShowTimerMenu] = useState(false);
  const [showGroupInfo, setShowGroupInfo] = useState(false);
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);

  const messagesEndRef = useRef(null);
  const searchInputRef = useRef(null);
  const skipNextAutoScrollRef = useRef(false);

  useEffect(() => {
    requestNotificationPermission();
  }, []);

  const isGroup = Boolean(currentChat?.isGroup);
  const isAccepted = isGroup || !currentChat?.status || currentChat.status === 'accepted';
  const convKey = currentChat ? (isGroup ? `group:${currentChat.id}` : `direct:${currentChat.id}`) : '';
  const otherUserId = !isGroup ? Number(currentChat?.otherUser?.id) : null;
  const isBlockedByMe = Boolean(otherUserId && blockedByMe.includes(otherUserId));
  const isBlockedMe = Boolean(otherUserId && blockedMe.includes(otherUserId));
  const isAnyBlocked = isBlockedByMe || isBlockedMe;

  // Fetch initial paginated messages
  useEffect(() => {
    const fetchMessages = async () => {
      if (!currentChat || !isAccepted) {
        setMessages([]);
        setHasMoreMessages(false);
        return;
      }

      setLoading(true);
      try {
        const res = isGroup
          ? await groupService.getGroupMessages(currentChat.id, { limit: 30 })
          : await chatService.getChatMessages(currentChat.id, { limit: 30 });

        setMessages(res.data.messages || []);
        setHasMoreMessages(Boolean(res.data.hasMore));
        setUnreadCounts((prev) => ({ ...prev, [convKey]: 0 }));

        if (!isGroup) {
          await messageService.markChatAsRead(currentChat.id);
        }
      } catch (error) {
        console.error('Error fetching messages:', error);
      } finally {
        setLoading(false);
      }
    };

    fetchMessages();
    setSearchQuery('');
    setShowSearch(false);
    setShowMenu(false);
    setShowTimerMenu(false);
  }, [currentChat?.id, isGroup, isAccepted, convKey, setMessages, setHasMoreMessages, setUnreadCounts, setSearchQuery]);

  const handleLoadOlderMessages = async () => {
    if (!currentChat || !hasMoreMessages || loadingOlder || messages.length === 0) return;
    setLoadingOlder(true);
    skipNextAutoScrollRef.current = true;
    try {
      const oldestId = messages[0].id;
      const res = isGroup
        ? await groupService.getGroupMessages(currentChat.id, { limit: 30, before: oldestId })
        : await chatService.getChatMessages(currentChat.id, { limit: 30, before: oldestId });

      prependMessages(res.data.messages || []);
      setHasMoreMessages(Boolean(res.data.hasMore));
    } catch (error) {
      console.error('Error loading older messages:', error);
    } finally {
      setLoadingOlder(false);
    }
  };

  // Real-time socket subscriptions (direct + group + typing)
  useEffect(() => {
    const socket = getSocket() || (token ? initializeSocket(token) : null);
    if (!socket || !currentChat) return;

    const notifyIncoming = (message, title) => {
      if (Number(message.senderId) !== Number(user?.id)) {
        if (soundEnabled) playIncomingMessageSound();
        if (document.hidden) {
          showDesktopNotification({
            title: title || 'New message',
            body:
              message.content ||
              (message.fileName ? `📎 File: ${message.fileName}` : 'Voice note received'),
          });
        }
      }
    };

    const handleNewDirectMessage = (message) => {
      if (!isGroup && Number(message.chatId) === Number(currentChat.id)) {
        addMessage(message);
        notifyIncoming(message, currentChat.otherUser?.username);
      }
    };

    const handleNewGroupMessage = (message) => {
      if (isGroup && Number(message.groupId) === Number(currentChat.id)) {
        addMessage(message);
        notifyIncoming(message, `${currentChat.name}: ${message.sender?.username || 'Member'}`);
      }
    };

    const handleReadReceipt = (data) => {
      if (!isGroup && Number(data.chatId) === Number(currentChat.id)) {
        markMessageAsRead(data.messageId);
      }
    };

    const handleReactionUpdated = (data) => {
      if (!isGroup && Number(data.chatId) === Number(currentChat.id)) {
        updateMessageReactions(data.messageId, data.reactions);
      }
    };

    const handleGroupReactionUpdated = (data) => {
      if (isGroup && Number(data.groupId) === Number(currentChat.id)) {
        updateMessageReactions(data.messageId, data.reactions);
      }
    };

    const handleMessageEdited = (data) => {
      if (!isGroup && Number(data.chatId) === Number(currentChat.id)) {
        updateMessageContent(data.messageId, data.content, true);
      }
    };

    const handleGroupMessageEdited = (data) => {
      if (isGroup && Number(data.groupId) === Number(currentChat.id)) {
        updateMessageContent(data.messageId, data.content, true);
      }
    };

    const handleMessageDeleted = (data) => {
      if (!isGroup && Number(data.chatId) === Number(currentChat.id)) {
        deleteMessageById(data.messageId);
      }
    };

    const handleGroupMessageDeleted = (data) => {
      if (isGroup && Number(data.groupId) === Number(currentChat.id)) {
        deleteMessageById(data.messageId);
      }
    };

    const handleTypingIndicator = (data) => {
      const targetKey = data.isGroup ? `group:${data.groupId}` : `direct:${data.chatId}`;
      if (Number(data.userId) === Number(user?.id)) return;
      if (data.isTyping) {
        addTypingUser(targetKey, data.userId, data.username || 'Someone');
      } else {
        removeTypingUser(targetKey, data.userId);
      }
    };

    socket.on(socketEvents.messageNew, handleNewDirectMessage);
    socket.on(socketEvents.groupMessageNew, handleNewGroupMessage);
    socket.on(socketEvents.messageReadReceipt, handleReadReceipt);
    socket.on(socketEvents.messageReactionUpdated, handleReactionUpdated);
    socket.on(socketEvents.groupMessageReactionUpdated, handleGroupReactionUpdated);
    socket.on(socketEvents.messageEdited, handleMessageEdited);
    socket.on(socketEvents.groupMessageEdited, handleGroupMessageEdited);
    socket.on(socketEvents.messageDeleted, handleMessageDeleted);
    socket.on(socketEvents.groupMessageDeleted, handleGroupMessageDeleted);
    socket.on(socketEvents.typingIndicator, handleTypingIndicator);

    return () => {
      socket.off(socketEvents.messageNew, handleNewDirectMessage);
      socket.off(socketEvents.groupMessageNew, handleNewGroupMessage);
      socket.off(socketEvents.messageReadReceipt, handleReadReceipt);
      socket.off(socketEvents.messageReactionUpdated, handleReactionUpdated);
      socket.off(socketEvents.groupMessageReactionUpdated, handleGroupReactionUpdated);
      socket.off(socketEvents.messageEdited, handleMessageEdited);
      socket.off(socketEvents.groupMessageEdited, handleGroupMessageEdited);
      socket.off(socketEvents.messageDeleted, handleMessageDeleted);
      socket.off(socketEvents.groupMessageDeleted, handleGroupMessageDeleted);
      socket.off(socketEvents.typingIndicator, handleTypingIndicator);
    };
  }, [
    currentChat?.id,
    currentChat?.name,
    currentChat?.otherUser?.username,
    isGroup,
    token,
    user?.id,
    soundEnabled,
    addMessage,
    markMessageAsRead,
    updateMessageReactions,
    updateMessageContent,
    deleteMessageById,
    addTypingUser,
    removeTypingUser,
  ]);

  // Auto-scroll to bottom on new messages unless loading older page or searching
  useEffect(() => {
    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false;
      return;
    }
    if (!searchQuery) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, searchQuery]);

  // Search matches
  const matchedMessageIds = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const q = searchQuery.toLowerCase();
    return messages
      .filter((m) => !m.isDeleted && m.content && m.content.toLowerCase().includes(q))
      .map((m) => m.id);
  }, [messages, searchQuery]);

  useEffect(() => {
    setCurrentMatchIndex(0);
    if (matchedMessageIds.length > 0) {
      scrollToMatch(matchedMessageIds[0]);
    }
  }, [matchedMessageIds]);

  const scrollToMatch = (messageId) => {
    const el = document.getElementById(`message-${messageId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('ring-2', 'ring-amber-400');
      setTimeout(() => el.classList.remove('ring-2', 'ring-amber-400'), 1500);
    }
  };

  const handleNextMatch = () => {
    if (matchedMessageIds.length === 0) return;
    const nextIdx = (currentMatchIndex + 1) % matchedMessageIds.length;
    setCurrentMatchIndex(nextIdx);
    scrollToMatch(matchedMessageIds[nextIdx]);
  };

  const handlePrevMatch = () => {
    if (matchedMessageIds.length === 0) return;
    const prevIdx = (currentMatchIndex - 1 + matchedMessageIds.length) % matchedMessageIds.length;
    setCurrentMatchIndex(prevIdx);
    scrollToMatch(matchedMessageIds[prevIdx]);
  };

  const handleToggleSearch = () => {
    setShowSearch((prev) => {
      const next = !prev;
      if (!next) {
        setSearchQuery('');
      } else {
        setTimeout(() => searchInputRef.current?.focus(), 50);
      }
      return next;
    });
  };

  if (!currentChat) return null;

  const handleStartAudioCall = () => {
    if (!isAccepted || isAnyBlocked) return;
    if (isGroup) {
      startGroupCall({ group: currentChat, callType: 'audio' });
      return;
    }
    if (!currentChat?.otherUser) return;
    startCall({
      targetUser: currentChat.otherUser,
      callType: 'audio',
      chatId: currentChat.id,
    });
  };

  const handleStartVideoCall = () => {
    if (!isAccepted || isAnyBlocked) return;
    if (isGroup) {
      startGroupCall({ group: currentChat, callType: 'video' });
      return;
    }
    if (!currentChat?.otherUser) return;
    startCall({
      targetUser: currentChat.otherUser,
      callType: 'video',
      chatId: currentChat.id,
    });
  };

  const handleAcceptInWindow = async () => {
    setRequestBusy(true);
    try {
      const response = await chatService.acceptRequest(currentChat.id);
      const acceptedChat = response.data.chat;
      setIncomingRequests((prev) => prev.filter((r) => Number(r.id) !== Number(currentChat.id)));
      setRejectedRequests((prev) => prev.filter((r) => Number(r.id) !== Number(currentChat.id)));
      setChats((prev) =>
        prev.some((c) => Number(c.id) === Number(acceptedChat.id)) ? prev : [acceptedChat, ...prev]
      );
      setCurrentChat(acceptedChat);
    } catch (error) {
      console.error('Error accepting request:', error);
    } finally {
      setRequestBusy(false);
    }
  };

  const handleRejectOrCancelInWindow = async (isCancel) => {
    setRequestBusy(true);
    try {
      await chatService.rejectRequest(currentChat.id);
      setIncomingRequests((prev) => prev.filter((r) => Number(r.id) !== Number(currentChat.id)));
      setOutgoingRequests((prev) => prev.filter((r) => Number(r.id) !== Number(currentChat.id)));
      setCurrentChat(isCancel ? null : { ...currentChat, status: 'rejected' });
    } catch (error) {
      console.error('Error updating request:', error);
    } finally {
      setRequestBusy(false);
    }
  };

  const handleResendInWindow = async () => {
    if (!currentChat?.otherUser?.id) return;
    setRequestBusy(true);
    try {
      const response = await chatService.sendRequest(currentChat.otherUser.id);
      const updated = response.data.chat;
      setRejectedRequests((prev) => prev.filter((r) => Number(r.id) !== Number(updated.id)));
      setOutgoingRequests((prev) =>
        prev.some((r) => Number(r.id) === Number(updated.id)) ? prev : [updated, ...prev]
      );
      setCurrentChat(updated);
    } catch (error) {
      console.error('Error resending request:', error);
    } finally {
      setRequestBusy(false);
    }
  };

  const handleClearChat = async () => {
    setShowMenu(false);
    if (!window.confirm('Clear all messages in this chat for yourself?')) return;
    try {
      if (isGroup) {
        await groupService.clearGroupMessages(currentChat.id);
        setGroups((prev) =>
          prev.map((g) => (Number(g.id) === Number(currentChat.id) ? { ...g, lastMessage: null } : g))
        );
      } else {
        await chatService.clearChatMessages(currentChat.id);
        setChats((prev) =>
          prev.map((c) => (Number(c.id) === Number(currentChat.id) ? { ...c, lastMessage: null } : c))
        );
      }
      setMessages([]);
      setHasMoreMessages(false);
    } catch (err) {
      console.error('Failed to clear chat:', err);
    }
  };

  const handleToggleBlock = async () => {
    if (!otherUserId) return;
    setShowMenu(false);
    try {
      if (isBlockedByMe) {
        await authService.unblockUser(otherUserId);
        setBlockedByMe((prev) => prev.filter((id) => id !== otherUserId));
      } else {
        if (!window.confirm(`Block ${currentChat.otherUser?.username}? They won't be able to message or call you.`)) return;
        await authService.blockUser(otherUserId);
        setBlockedByMe((prev) => [...new Set([...prev, otherUserId])]);
      }
    } catch (err) {
      console.error('Block toggle failed:', err);
    }
  };

  const handleSetDisappearing = async (seconds) => {
    setShowTimerMenu(false);
    setShowMenu(false);
    try {
      if (isGroup) {
        await groupService.updateDisappearing(currentChat.id, seconds);
        setGroups((prev) =>
          prev.map((g) => (Number(g.id) === Number(currentChat.id) ? { ...g, disappearingSeconds: seconds } : g))
        );
      } else {
        await chatService.updateDisappearing(currentChat.id, seconds);
        setChats((prev) =>
          prev.map((c) => (Number(c.id) === Number(currentChat.id) ? { ...c, disappearingSeconds: seconds } : c))
        );
      }
      setCurrentChat((prev) => (prev ? { ...prev, disappearingSeconds: seconds } : prev));
    } catch (err) {
      console.error('Failed to update disappearing timer:', err);
    }
  };

  const typingEntries = Object.values(typingMap[convKey] || {});
  const isTypingActive = typingEntries.length > 0;
  const typingLabel =
    typingEntries.length === 1
      ? `${typingEntries[0]} is typing...`
      : typingEntries.length > 1
      ? `${typingEntries.slice(0, 2).join(', ')} are typing...`
      : '';

  const isCallDisabled = callStatus !== 'idle' || !isAccepted || isAnyBlocked;
  const isOnline = !isGroup && currentChat.otherUser?.status === 'online';
  const isSentByMe = Number(currentChat?.requesterId) === Number(user?.id);
  const canEditDisappearing = !isGroup || Number(currentChat.adminId) === Number(user?.id);
  const isGroupAdmin = isGroup && Number(currentChat.adminId) === Number(user?.id);
  const pendingGroupJoinRequests = isGroupAdmin
    ? incomingGroupRequests.filter((r) => Number(r.groupId) === Number(currentChat.id))
    : [];

  const handleApproveGroupRequestInWindow = async (requestId) => {
    setRequestBusy(true);
    try {
      const res = await groupService.approveJoinRequest(requestId);
      setIncomingGroupRequests((prev) => prev.filter((r) => Number(r.id) !== Number(requestId)));
      if (res.data?.group) {
        setGroups((prev) =>
          prev.map((g) => (Number(g.id) === Number(res.data.group.id) ? res.data.group : g))
        );
        setCurrentChat(res.data.group);
      }
    } catch (err) {
      console.error('Failed to approve join request:', err);
    } finally {
      setRequestBusy(false);
    }
  };

  const handleRejectGroupRequestInWindow = async (requestId) => {
    setRequestBusy(true);
    try {
      await groupService.rejectJoinRequest(requestId);
      setIncomingGroupRequests((prev) => prev.filter((r) => Number(r.id) !== Number(requestId)));
    } catch (err) {
      console.error('Failed to decline join request:', err);
    } finally {
      setRequestBusy(false);
    }
  };
  const title = isGroup ? currentChat.name : currentChat.otherUser?.username;
  const avatarSrc = isGroup ? currentChat.avatar : currentChat.otherUser?.profilePicture;

  return (
    <div className="flex-1 flex flex-col bg-[#0B0F19] text-slate-100 h-full w-full max-w-full overflow-hidden relative">
      {/* Header */}
      <div className="p-3 sm:p-4 border-b border-white/10 bg-[#0F172A]/95 backdrop-blur-xl flex items-center justify-between z-20 shrink-0">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            onClick={() => setCurrentChat(null)}
            className="md:hidden p-1.5 -ml-1 text-slate-300 hover:text-white active:scale-95 rounded-xl hover:bg-white/10 transition shrink-0"
            title="Back to chats"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>

          <button
            onClick={() => isGroup && setShowGroupInfo(true)}
            className={`flex items-center gap-2.5 min-w-0 text-left ${isGroup ? 'cursor-pointer' : 'cursor-default'}`}
          >
            <UserAvatar
              src={avatarSrc}
              name={title}
              isGroup={isGroup}
              isOnline={isOnline}
              sizeClass="w-10 h-10 sm:w-11 sm:h-11"
              ringGradient={isGroup ? 'from-cyan-500 to-indigo-500' : 'from-emerald-500 to-cyan-500'}
            />

            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="font-semibold text-sm sm:text-base text-white truncate leading-tight">
                  {title}
                </h2>
                {currentChat.disappearingSeconds > 0 && (
                  <span
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-300 text-[10px] font-semibold shrink-0"
                    title="Disappearing messages active"
                  >
                    <Timer className="w-3 h-3" />
                    {formatDisappearingLabel(currentChat.disappearingSeconds)}
                  </span>
                )}
              </div>
              <p className="text-xs truncate">
                {isTypingActive ? (
                  <span className="text-emerald-400 font-medium animate-pulse">{typingLabel}</span>
                ) : isGroup ? (
                  <span className="text-slate-400">
                    {currentChat.members?.length || 0} members • click for info
                  </span>
                ) : isOnline ? (
                  <span className="text-emerald-400 font-medium">
                    ● Active now {currentChat.otherUser?.bio ? `• ${currentChat.otherUser.bio}` : ''}
                  </span>
                ) : currentChat.otherUser?.lastSeen ? (
                  <span className="text-slate-400">
                    Last seen{' '}
                    {new Date(currentChat.otherUser.lastSeen).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                ) : (
                  <span className="text-slate-500">Offline</span>
                )}
              </p>
            </div>
          </button>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-0.5 sm:gap-1.5 relative shrink-0">
          <button
            onClick={toggleSound}
            className={`p-1.5 sm:p-2 rounded-xl transition-all duration-150 active:scale-95 ${
              soundEnabled
                ? 'text-emerald-400 hover:bg-emerald-500/10'
                : 'text-slate-500 hover:text-slate-300 hover:bg-white/5'
            }`}
            title={soundEnabled ? 'Mute notification sounds' : 'Unmute notification sounds'}
          >
            {soundEnabled ? <Volume2 className="w-4.5 h-4.5" /> : <VolumeX className="w-4.5 h-4.5" />}
          </button>

          {isAccepted && (
            <button
              onClick={handleToggleSearch}
              className={`p-1.5 sm:p-2 rounded-xl transition-all duration-150 active:scale-95 ${
                showSearch
                  ? 'text-cyan-400 bg-cyan-500/15'
                  : 'text-slate-300 hover:text-cyan-400 hover:bg-white/5'
              }`}
              title="Search messages"
            >
              <Search className="w-4.5 h-4.5" />
            </button>
          )}

          {isAccepted && (
            <>
              <button
                onClick={handleStartAudioCall}
                disabled={isCallDisabled}
                className={`p-1.5 sm:p-2.5 rounded-xl transition-all duration-150 flex items-center justify-center ${
                  isCallDisabled
                    ? 'text-slate-600 cursor-not-allowed'
                    : 'text-slate-300 hover:text-emerald-400 hover:bg-emerald-500/10 active:scale-95'
                }`}
                title={isGroup ? 'Group Voice Call' : 'Voice Call'}
              >
                <Phone className="w-4.5 h-4.5 sm:w-5 sm:h-5" />
              </button>

              <button
                onClick={handleStartVideoCall}
                disabled={isCallDisabled}
                className={`p-1.5 sm:p-2.5 rounded-xl transition-all duration-150 flex items-center justify-center ${
                  isCallDisabled
                    ? 'text-slate-600 cursor-not-allowed'
                    : 'text-slate-300 hover:text-cyan-400 hover:bg-cyan-500/10 active:scale-95'
                }`}
                title={isGroup ? 'Group Video Call' : 'Video Call'}
              >
                <Video className="w-4.5 h-4.5 sm:w-5 sm:h-5" />
              </button>
            </>
          )}

          {/* 3-Dot More Options */}
          {isAccepted && (
            <div className="relative">
              <button
                onClick={() => {
                  setShowMenu(!showMenu);
                  setShowTimerMenu(false);
                }}
                className="p-2 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition"
                title="Chat options"
              >
                <MoreVertical className="w-4.5 h-4.5" />
              </button>

              {showMenu && (
                <div className="absolute right-0 mt-2 w-56 rounded-2xl bg-gray-900 border border-white/10 shadow-2xl p-1.5 z-50 animate-slide-up">
                  {isGroup && (
                    <button
                      onClick={() => {
                        setShowMenu(false);
                        setShowGroupInfo(true);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-slate-200 hover:bg-white/10 text-xs font-medium"
                    >
                      <Users className="w-4 h-4 text-cyan-400" />
                      <span>{Number(currentChat.adminId) === Number(user?.id) ? 'Edit Group & Members' : 'Group Info & Members'}</span>
                    </button>
                  )}

                  {canEditDisappearing && (
                    <div>
                      <button
                        onClick={() => setShowTimerMenu(!showTimerMenu)}
                        className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-slate-200 hover:bg-white/10 text-xs font-medium"
                      >
                        <span className="flex items-center gap-2.5">
                          <Timer className="w-4 h-4 text-amber-400" />
                          <span>Disappearing Messages</span>
                        </span>
                        <span className="text-[10px] text-amber-300">
                          {formatDisappearingLabel(currentChat.disappearingSeconds)}
                        </span>
                      </button>

                      {showTimerMenu && (
                        <div className="pl-7 pr-2 py-1 space-y-1">
                          {TIMER_OPTIONS.map((opt) => (
                            <button
                              key={opt.seconds}
                              onClick={() => handleSetDisappearing(opt.seconds)}
                              className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] transition ${
                                (currentChat.disappearingSeconds || 0) === opt.seconds
                                  ? 'bg-amber-500/20 text-amber-300 font-semibold'
                                  : 'text-slate-300 hover:bg-white/5'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <button
                    onClick={handleClearChat}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-slate-200 hover:bg-white/10 text-xs font-medium"
                  >
                    <Trash2 className="w-4 h-4 text-slate-400" />
                    <span>Clear Chat</span>
                  </button>

                  {!isGroup && (
                    <button
                      onClick={handleToggleBlock}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-rose-400 hover:bg-rose-500/10 text-xs font-medium"
                    >
                      <Ban className="w-4 h-4" />
                      <span>{isBlockedByMe ? 'Unblock User' : 'Block User'}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Expandable In-Chat Search Bar */}
      {showSearch && isAccepted && (
        <div className="px-4 py-2.5 bg-slate-900/95 border-b border-white/10 flex items-center gap-2 z-10 animate-slide-down">
          <div className="flex-1 flex items-center gap-2 bg-[#0B0F19] rounded-xl px-3 py-1.5 border border-white/10 focus-within:border-cyan-500/50">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search in this conversation..."
              className="flex-1 bg-transparent text-white placeholder-slate-500 text-xs sm:text-sm focus:outline-none min-w-0"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="p-0.5 text-slate-400 hover:text-white rounded"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {searchQuery && (
            <div className="flex items-center gap-1.5 text-xs text-slate-400 shrink-0">
              <span>
                {matchedMessageIds.length === 0
                  ? 'No results'
                  : `${currentMatchIndex + 1} of ${matchedMessageIds.length}`}
              </span>
              <button
                onClick={handlePrevMatch}
                disabled={matchedMessageIds.length === 0}
                className="p-1 text-slate-300 hover:text-white hover:bg-white/10 rounded disabled:opacity-40"
              >
                <ChevronUp className="w-4 h-4" />
              </button>
              <button
                onClick={handleNextMatch}
                disabled={matchedMessageIds.length === 0}
                className="p-1 text-slate-300 hover:text-white hover:bg-white/10 rounded disabled:opacity-40"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          )}

          <button
            onClick={handleToggleSearch}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Admin Join Approval Banner inside Group Chat */}
      {isAccepted && pendingGroupJoinRequests.length > 0 && (
        <div className="px-3 sm:px-4 py-2 bg-cyan-950/60 border-b border-cyan-500/25 flex flex-wrap items-center justify-between gap-2 z-10 animate-slide-down">
          <div className="flex items-center gap-2 text-xs text-cyan-200 min-w-0">
            <UserPlus className="w-4 h-4 text-cyan-400 shrink-0" />
            <span className="truncate">
              <strong className="text-white">
                {pendingGroupJoinRequests[0].user?.username || 'Someone'}
              </strong>{' '}
              wants to join this group
              {pendingGroupJoinRequests.length > 1 &&
                ` (+${pendingGroupJoinRequests.length - 1} more)`}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => handleApproveGroupRequestInWindow(pendingGroupJoinRequests[0].id)}
              disabled={requestBusy}
              className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1 transition disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Approve</span>
            </button>
            <button
              onClick={() => handleRejectGroupRequestInWindow(pendingGroupJoinRequests[0].id)}
              disabled={requestBusy}
              className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 text-xs font-semibold transition disabled:opacity-50"
            >
              Decline
            </button>
          </div>
        </div>
      )}

      {/* Messages Canvas or Request Lock Screen */}
      {isAccepted ? (
        <>
          <div className="flex-1 overflow-hidden relative flex flex-col bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900/30 via-[#0B0F19] to-[#0B0F19]">
            <MessageList
              ref={messagesEndRef}
              loading={loading}
              hasMore={hasMoreMessages}
              loadingOlder={loadingOlder}
              onLoadOlder={handleLoadOlderMessages}
            />

            {/* Floating Typing Indicator Banner */}
            {isTypingActive && (
              <div className="px-4 py-1.5 bg-[#0B0F19]/90 border-t border-white/5 flex items-center gap-2 text-xs text-emerald-400 animate-fade-in">
                <span className="flex gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce" style={{ animationDelay: '0ms' }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce" style={{ animationDelay: '150ms' }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce" style={{ animationDelay: '300ms' }} />
                </span>
                <span className="font-medium">{typingLabel}</span>
              </div>
            )}
          </div>

          {isAnyBlocked ? (
            <div className="p-4 border-t border-white/10 bg-[#0F172A] flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-rose-300">
                <Ban className="w-4 h-4 shrink-0" />
                <span>
                  {isBlockedByMe
                    ? `You blocked ${currentChat.otherUser?.username}. Unblock to send messages or calls.`
                    : `You cannot send messages or calls to ${currentChat.otherUser?.username}.`}
                </span>
              </div>
              {isBlockedByMe && (
                <button
                  onClick={handleToggleBlock}
                  className="px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-semibold shrink-0 transition"
                >
                  Unblock
                </button>
              )}
            </div>
          ) : (
            <div className="shrink-0 z-20">
              <MessageInput />
            </div>
          )}
        </>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900/40 via-[#0B0F19] to-[#0B0F19]">
          <div className="max-w-sm w-full p-6 rounded-3xl bg-[#0F172A]/90 border border-white/10 shadow-2xl">
            <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
              {currentChat.status === 'pending' ? (
                isSentByMe ? (
                  <Clock className="w-7 h-7 text-amber-400" />
                ) : (
                  <UserPlus className="w-7 h-7 text-emerald-400" />
                )
              ) : (
                <Lock className="w-7 h-7 text-rose-400" />
              )}
            </div>

            {currentChat.status === 'pending' ? (
              isSentByMe ? (
                <>
                  <h3 className="text-lg font-bold text-white mb-1">Request Pending</h3>
                  <p className="text-xs text-slate-400 mb-5 leading-relaxed">
                    Waiting for <span className="text-white font-semibold">{currentChat.otherUser?.username}</span> to accept your chat request. Messaging and calling will unlock once they accept.
                  </p>
                  <button
                    onClick={() => handleRejectOrCancelInWindow(true)}
                    disabled={requestBusy}
                    className="w-full py-2.5 px-4 rounded-xl bg-white/5 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 text-xs font-semibold transition disabled:opacity-50"
                  >
                    Cancel Request
                  </button>
                </>
              ) : (
                <>
                  <h3 className="text-lg font-bold text-white mb-1">
                    {currentChat.otherUser?.username} wants to talk
                  </h3>
                  <p className="text-xs text-slate-400 mb-5 leading-relaxed">
                    Accept this request to start chatting, sharing files, and making voice or video calls.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleAcceptInWindow}
                      disabled={requestBusy}
                      className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                    >
                      <Check className="w-4 h-4" />
                      <span>Accept Request</span>
                    </button>
                    <button
                      onClick={() => handleRejectOrCancelInWindow(false)}
                      disabled={requestBusy}
                      className="py-2.5 px-4 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-semibold transition disabled:opacity-50"
                    >
                      Decline
                    </button>
                  </div>
                </>
              )
            ) : (
              <>
                <h3 className="text-lg font-bold text-white mb-1">Request Declined</h3>
                <p className="text-xs text-slate-400 mb-5 leading-relaxed">
                  You cannot send messages or call until a new chat request is accepted.
                </p>
                <button
                  onClick={handleResendInWindow}
                  disabled={requestBusy}
                  className="w-full py-2.5 px-4 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 text-xs font-semibold transition disabled:opacity-50"
                >
                  Send Request Again
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Modals */}
      {showGroupInfo && isGroup && (
        <GroupInfoModal group={currentChat} onClose={() => setShowGroupInfo(false)} />
      )}
    </div>
  );
};

export default ChatWindow;
