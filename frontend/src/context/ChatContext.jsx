import React, { createContext, useState, useCallback, useContext } from 'react';
import { AuthContext } from './AuthContext';

export const ChatContext = createContext();

export const ChatProvider = ({ children }) => {
  const { token } = useContext(AuthContext);
  const [chats, setChats] = useState([]);
  const [groups, setGroups] = useState([]);
  const [discoverableGroups, setDiscoverableGroups] = useState([]);
  const [incomingRequests, setIncomingRequests] = useState([]);
  const [outgoingRequests, setOutgoingRequests] = useState([]);
  const [rejectedRequests, setRejectedRequests] = useState([]);
  const [incomingGroupRequests, setIncomingGroupRequests] = useState([]);
  const [outgoingGroupRequests, setOutgoingGroupRequests] = useState([]);
  const [blockedByMe, setBlockedByMe] = useState([]);
  const [blockedMe, setBlockedMe] = useState([]);
  const [currentChat, setCurrentChat] = useState(null);
  const [messages, setMessages] = useState([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [typingMap, setTypingMap] = useState({}); // { "direct:1" | "group:2": { userId: username } }
  const [unreadCounts, setUnreadCounts] = useState({});
  const [replyingTo, setReplyingTo] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [soundEnabled, setSoundEnabled] = useState(() => {
    return localStorage.getItem('chat_sound_enabled') !== 'false';
  });
  const [searchQuery, setSearchQuery] = useState('');

  const toggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev;
      localStorage.setItem('chat_sound_enabled', String(next));
      return next;
    });
  }, []);

  const addMessage = useCallback((message) => {
    setMessages((prev) => {
      if (prev.some((m) => Number(m.id) === Number(message.id))) {
        return prev;
      }
      return [...prev, message];
    });
  }, []);

  const prependMessages = useCallback((olderMessages) => {
    setMessages((prev) => {
      const existingIds = new Set(prev.map((m) => Number(m.id)));
      const uniqueOlder = olderMessages.filter((m) => !existingIds.has(Number(m.id)));
      return [...uniqueOlder, ...prev];
    });
  }, []);

  const markMessageAsRead = useCallback((messageId) => {
    setMessages((prev) =>
      prev.map((msg) =>
        msg.id === messageId ? { ...msg, isRead: true } : msg
      )
    );
  }, []);

  const updateMessageReactions = useCallback((messageId, reactions) => {
    setMessages((prev) =>
      prev.map((msg) =>
        msg.id === messageId ? { ...msg, reactions } : msg
      )
    );
  }, []);

  const updateMessageContent = useCallback((messageId, content, isEdited = true) => {
    setMessages((prev) =>
      prev.map((msg) =>
        msg.id === messageId ? { ...msg, content, isEdited } : msg
      )
    );
  }, []);

  const deleteMessageById = useCallback((messageId) => {
    setMessages((prev) =>
      prev.map((msg) =>
        msg.id === messageId
          ? {
              ...msg,
              isDeleted: true,
              content: '🚫 This message was deleted',
              fileUrl: null,
              fileType: null,
              fileName: null,
            }
          : msg
      )
    );
  }, []);

  const addTypingUser = useCallback((convKey, userId, username = 'Someone') => {
    setTypingMap((prev) => ({
      ...prev,
      [convKey]: { ...(prev[convKey] || {}), [userId]: username },
    }));
  }, []);

  const removeTypingUser = useCallback((convKey, userId) => {
    setTypingMap((prev) => {
      if (!prev[convKey]) return prev;
      const nextConv = { ...prev[convKey] };
      delete nextConv[userId];
      return { ...prev, [convKey]: nextConv };
    });
  }, []);

  return (
    <ChatContext.Provider
      value={{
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
        blockedMe,
        setBlockedMe,
        currentChat,
        setCurrentChat,
        messages,
        setMessages,
        hasMoreMessages,
        setHasMoreMessages,
        prependMessages,
        users,
        setUsers,
        loading,
        setLoading,
        onlineUsers,
        setOnlineUsers,
        typingMap,
        addTypingUser,
        removeTypingUser,
        addMessage,
        markMessageAsRead,
        updateMessageReactions,
        updateMessageContent,
        deleteMessageById,
        unreadCounts,
        setUnreadCounts,
        replyingTo,
        setReplyingTo,
        editingMessage,
        setEditingMessage,
        soundEnabled,
        toggleSound,
        searchQuery,
        setSearchQuery,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
};
