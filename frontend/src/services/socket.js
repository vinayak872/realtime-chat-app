import io from 'socket.io-client';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000';

let socket = null;
let savedToken = null;

export const initializeSocket = (token) => {
  if (token) {
    savedToken = token;
  }

  // Singleton: if socket instance already exists, do NOT recreate or disconnect!
  if (socket) {
    if (socket.connected && savedToken) {
      socket.emit('user:online', { token: savedToken });
    }
    return socket;
  }

  console.log('[Socket] Initializing connection to:', SOCKET_URL);

  socket = io(SOCKET_URL, {
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    reconnectionAttempts: 10,
    transports: ['websocket', 'polling'],
  });

  socket.on('connect', () => {
    console.log('[Socket] Connected successfully, id:', socket.id);
    if (savedToken) {
      socket.emit('user:online', { token: savedToken });
    }
  });

  socket.on('disconnect', (reason) => {
    console.log('[Socket] Disconnected:', reason);
  });

  socket.on('connect_error', (error) => {
    console.warn('[Socket] Connection error:', error.message);
  });

  return socket;
};

export const getSocket = () => socket;

export const disconnectSocket = () => {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
  savedToken = null;
};

export const socketEvents = {
  userOnline: 'user:online',
  userStatusChange: 'user:status-change',
  userProfileUpdated: 'user:profile-updated',
  userBlockStatus: 'user:block-status',
  messageSend: 'message:send',
  messageNew: 'message:new',
  messageSent: 'message:sent',
  messageRead: 'message:read',
  messageReadReceipt: 'message:read-receipt',
  messageReaction: 'message:reaction',
  messageReactionUpdated: 'message:reaction-updated',
  messageEdit: 'message:edit',
  messageEdited: 'message:edited',
  messageDelete: 'message:delete',
  messageDeleted: 'message:deleted',
  typingStart: 'typing:start',
  typingStop: 'typing:stop',
  typingIndicator: 'typing:indicator',
  // Chat request & disappearing events
  chatRequestReceived: 'chat:request-received',
  chatRequestAccepted: 'chat:request-accepted',
  chatRequestRejected: 'chat:request-rejected',
  chatRequestCancelled: 'chat:request-cancelled',
  chatDisappearingUpdated: 'chat:disappearing-updated',
  // Group chat events
  groupCreated: 'group:created',
  groupUpdated: 'group:updated',
  groupRemoved: 'group:removed',
  groupMessageSend: 'group:message-send',
  groupMessageNew: 'group:message-new',
  groupMessageReaction: 'group:message-reaction',
  groupMessageReactionUpdated: 'group:message-reaction-updated',
  groupMessageEdit: 'group:message-edit',
  groupMessageEdited: 'group:message-edited',
  groupMessageDelete: 'group:message-delete',
  groupMessageDeleted: 'group:message-deleted',
  groupDisappearingUpdated: 'group:disappearing-updated',
  groupDiscoverUpdated: 'group:discover-updated',
  groupJoinRequestReceived: 'group:join-request-received',
  groupJoinRequestApproved: 'group:join-request-approved',
  groupJoinRequestRejected: 'group:join-request-rejected',
  groupJoinRequestCancelled: 'group:join-request-cancelled',
  // Call events
  callInitiate: 'call:initiate',
  callIncoming: 'call:incoming',
  callRinging: 'call:ringing',
  callAccept: 'call:accept',
  callAccepted: 'call:accepted',
  callStarted: 'call:started',
  callReject: 'call:reject',
  callRejected: 'call:rejected',
  callSignal: 'call:signal',
  callMediaState: 'call:media-state',
  callEnd: 'call:end',
  callEnded: 'call:ended',
  callBusy: 'call:busy',
  callUnavailable: 'call:unavailable',
  callError: 'call:error',
  // Group call events
  groupCallStart: 'group:call-start',
  groupCallStarted: 'group:call-started',
  groupCallIncoming: 'group:call-incoming',
  groupCallJoin: 'group:call-join',
  groupCallJoined: 'group:call-joined',
  groupCallReject: 'group:call-reject',
  groupCallParticipantJoined: 'group:call-participant-joined',
  groupCallParticipantLeft: 'group:call-participant-left',
  groupCallSignal: 'group:call-signal',
  groupCallMediaState: 'group:call-media-state',
  groupCallLeave: 'group:call-leave',
  groupCallEnded: 'group:call-ended',
};
