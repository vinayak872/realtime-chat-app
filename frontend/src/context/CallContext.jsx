import React, { createContext, useState, useEffect, useRef, useContext, useCallback } from 'react';
import { AuthContext } from './AuthContext';
import { getSocket, initializeSocket, socketEvents } from '../services/socket';
import {
  playIncomingRingtone,
  playOutgoingDialTone,
  playCallConnected,
  playCallEnded,
  stopAllCallSounds,
} from '../utils/callSounds';

export const CallContext = createContext();

const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ],
};

export const CallProvider = ({ children }) => {
  const { user, token } = useContext(AuthContext);

  const [callStatus, setCallStatus] = useState('idle'); // 'idle' | 'calling' | 'incoming' | 'connected' | 'ended'
  const [callType, setCallType] = useState('audio'); // 'audio' | 'video'
  const [activeCallId, setActiveCallId] = useState(null);
  const [targetChatId, setTargetChatId] = useState(null);

  const [caller, setCaller] = useState(null);
  const [callee, setCallee] = useState(null);

  // Group Call State
  const [isGroupCall, setIsGroupCall] = useState(false);
  const [groupCallInfo, setGroupCallInfo] = useState(null); // { groupId, groupName }
  const [groupParticipants, setGroupParticipants] = useState([]); // [{ id, username, profilePicture, mediaState }]
  const [groupRemoteStreams, setGroupRemoteStreams] = useState({}); // { [userId]: MediaStream }

  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);

  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [screenStream, setScreenStream] = useState(null);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState(false);
  const [callDuration, setCallDuration] = useState(0);
  const [callError, setCallError] = useState(null);

  const [remoteMediaState, setRemoteMediaState] = useState({
    audio: true,
    video: true,
    screen: false,
  });

  // 1-on-1 refs
  const peerConnectionRef = useRef(null);
  const pendingCandidatesRef = useRef([]);

  // Group mesh refs
  const groupPeerConnectionsRef = useRef(new Map()); // userId -> RTCPeerConnection
  const groupPendingCandidatesRef = useRef(new Map()); // userId -> candidate[]
  const isGroupCallRef = useRef(false);
  const groupCallInfoRef = useRef(null);
  const activeCallIdRef = useRef(null);
  const callStatusRef = useRef('idle');

  const localStreamRef = useRef(null);
  const screenTrackRef = useRef(null);
  const screenStreamRef = useRef(null);
  const timerRef = useRef(null);

  useEffect(() => {
    isGroupCallRef.current = isGroupCall;
  }, [isGroupCall]);

  useEffect(() => {
    groupCallInfoRef.current = groupCallInfo;
  }, [groupCallInfo]);

  useEffect(() => {
    activeCallIdRef.current = activeCallId;
  }, [activeCallId]);

  useEffect(() => {
    callStatusRef.current = callStatus;
  }, [callStatus]);

  const stopMediaTracks = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch (e) {}
      });
      localStreamRef.current = null;
      setLocalStream(null);
    }
    if (screenTrackRef.current) {
      try {
        screenTrackRef.current.stop();
      } catch (e) {}
      screenTrackRef.current = null;
      setIsScreenSharing(false);
    }
    if (screenStreamRef.current) {
      try {
        screenStreamRef.current.getTracks().forEach((track) => track.stop());
      } catch (e) {}
      screenStreamRef.current = null;
      setScreenStream(null);
    }
    setRemoteStream(null);
  }, []);

  const cleanupCall = useCallback(
    (playEndSound = true) => {
      if (playEndSound) {
        playCallEnded();
      } else {
        stopAllCallSounds();
      }

      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }

      if (peerConnectionRef.current) {
        peerConnectionRef.current.onicecandidate = null;
        peerConnectionRef.current.ontrack = null;
        peerConnectionRef.current.close();
        peerConnectionRef.current = null;
      }

      // Close all group peer connections
      for (const pc of groupPeerConnectionsRef.current.values()) {
        try {
          pc.onicecandidate = null;
          pc.ontrack = null;
          pc.close();
        } catch (e) {}
      }
      groupPeerConnectionsRef.current.clear();
      groupPendingCandidatesRef.current.clear();

      pendingCandidatesRef.current = [];
      stopMediaTracks();

      setCallStatus('idle');
      setActiveCallId(null);
      setTargetChatId(null);
      setCaller(null);
      setCallee(null);
      setIsGroupCall(false);
      setGroupCallInfo(null);
      setGroupParticipants([]);
      setGroupRemoteStreams({});
      setIsMuted(false);
      setIsVideoOff(false);
      setIsScreenSharing(false);
      setScreenStream(null);
      setIsSpeakerMuted(false);
      setCallDuration(0);
      setRemoteMediaState({ audio: true, video: true, screen: false });
    },
    [stopMediaTracks]
  );

  // 1-on-1 Peer Connection
  const createPeerConnection = useCallback((otherUserId, currentCallId) => {
    const pc = new RTCPeerConnection(RTC_CONFIG);
    peerConnectionRef.current = pc;

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        const socket = getSocket();
        if (socket) {
          socket.emit(socketEvents.callSignal, {
            toUserId: otherUserId,
            callId: currentCallId,
            signal: { type: 'candidate', candidate: event.candidate },
          });
        }
      }
    };

    pc.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        setRemoteStream(new MediaStream(event.streams[0].getTracks()));
      } else if (event.track) {
        setRemoteStream((prev) => {
          if (prev) {
            const tracks = prev.getTracks().filter((t) => t.id !== event.track.id);
            return new MediaStream([...tracks, event.track]);
          }
          return new MediaStream([event.track]);
        });
      }

      event.track.onunmute = () => {
        if (event.streams && event.streams[0]) {
          setRemoteStream(new MediaStream(event.streams[0].getTracks()));
        }
      };

      event.track.onended = () => {
        if (event.streams && event.streams[0]) {
          setRemoteStream(new MediaStream(event.streams[0].getTracks()));
        }
      };
    };

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        pc.addTrack(track, localStreamRef.current);
      });
    }

    return pc;
  }, []);

  // Group Mesh Peer Connection
  const createGroupPeerConnection = useCallback((peerUserId, groupId, callId) => {
    const peerId = Number(peerUserId);
    const existing = groupPeerConnectionsRef.current.get(peerId);
    if (existing) {
      try {
        existing.close();
      } catch {}
    }

    const pc = new RTCPeerConnection(RTC_CONFIG);
    groupPeerConnectionsRef.current.set(peerId, pc);

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        const socket = getSocket();
        if (socket) {
          socket.emit(socketEvents.groupCallSignal, {
            groupId,
            callId,
            toUserId: peerId,
            signal: { type: 'candidate', candidate: event.candidate },
          });
        }
      }
    };

    pc.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        setGroupRemoteStreams((prev) => ({
          ...prev,
          [peerId]: new MediaStream(event.streams[0].getTracks()),
        }));
      } else if (event.track) {
        setGroupRemoteStreams((prev) => {
          const cur = prev[peerId];
          const tracks = cur ? cur.getTracks().filter((t) => t.id !== event.track.id) : [];
          return {
            ...prev,
            [peerId]: new MediaStream([...tracks, event.track]),
          };
        });
      }

      event.track.onunmute = () => {
        if (event.streams && event.streams[0]) {
          setGroupRemoteStreams((prev) => ({
            ...prev,
            [peerId]: new MediaStream(event.streams[0].getTracks()),
          }));
        }
      };
    };

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        if (track.kind === 'video' && screenTrackRef.current) {
          pc.addTrack(screenTrackRef.current, localStreamRef.current);
        } else {
          pc.addTrack(track, localStreamRef.current);
        }
      });
    }

    return pc;
  }, []);

  const processPendingCandidates = useCallback(async () => {
    const pc = peerConnectionRef.current;
    if (!pc || !pc.remoteDescription) return;

    while (pendingCandidatesRef.current.length > 0) {
      const candidate = pendingCandidatesRef.current.shift();
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.error('Error adding queued ICE candidate:', err);
      }
    }
  }, []);

  const processGroupPendingCandidates = useCallback(async (peerId) => {
    const pc = groupPeerConnectionsRef.current.get(Number(peerId));
    const queue = groupPendingCandidatesRef.current.get(Number(peerId));
    if (!pc || !pc.remoteDescription || !queue) return;

    while (queue.length > 0) {
      const candidate = queue.shift();
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.error('Error adding queued group ICE candidate:', err);
      }
    }
  }, []);

  const requestLocalMedia = async (requestedType) => {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: requestedType === 'video' ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false,
      });
    } catch {
      return await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: requestedType === 'video',
      });
    }
  };

  // Start 1-on-1 Call
  const startCall = useCallback(
    async ({ targetUser, callType: requestedType = 'audio', chatId }) => {
      try {
        setCallError(null);
        const socket = getSocket();
        if (!socket) {
          setCallError('Socket connection not established');
          return;
        }

        setIsGroupCall(false);
        setGroupCallInfo(null);
        setCallType(requestedType);
        setCallee(targetUser);
        setCaller(user);
        setTargetChatId(chatId);
        setCallStatus('calling');
        setIsVideoOff(requestedType === 'audio');

        const stream = await requestLocalMedia(requestedType);
        localStreamRef.current = stream;
        setLocalStream(stream);
        playOutgoingDialTone();

        const targetUserId = Number(targetUser.id || targetUser.userId || targetUser._id);
        socket.emit(socketEvents.callInitiate, {
          toUserId: targetUserId,
          callType: requestedType,
          chatId,
        });
      } catch (err) {
        console.error('Error starting call:', err);
        stopAllCallSounds();
        stopMediaTracks();
        setCallStatus('idle');
        const errorMsg =
          err.name === 'NotAllowedError'
            ? 'Microphone/Camera permission denied. Please allow permissions in your browser.'
            : err.name === 'NotFoundError'
            ? 'No microphone found on this device.'
            : err.message || 'Could not access microphone/camera';
        setCallError(errorMsg);
      }
    },
    [user, stopMediaTracks]
  );

  // Start / Join Group Call
  const startGroupCall = useCallback(
    async ({ group, callType: requestedType = 'video' }) => {
      try {
        setCallError(null);
        const socket = getSocket();
        if (!socket || !group) {
          setCallError('Socket connection not established');
          return;
        }

        setIsGroupCall(true);
        setGroupCallInfo({ groupId: Number(group.id), groupName: group.name });
        setGroupParticipants([]);
        setGroupRemoteStreams({});
        setCallType(requestedType);
        setCaller(user);
        setCallee(null);
        setTargetChatId(null);
        setCallStatus('calling');
        setIsVideoOff(requestedType === 'audio');

        const stream = await requestLocalMedia(requestedType);
        localStreamRef.current = stream;
        setLocalStream(stream);
        playOutgoingDialTone();

        socket.emit(socketEvents.groupCallStart, {
          groupId: Number(group.id),
          callType: requestedType,
        });
      } catch (err) {
        console.error('Error starting group call:', err);
        stopAllCallSounds();
        stopMediaTracks();
        setIsGroupCall(false);
        setGroupCallInfo(null);
        setCallStatus('idle');
        setCallError(
          err.name === 'NotAllowedError'
            ? 'Microphone/Camera permission denied.'
            : err.message || 'Could not start group call'
        );
      }
    },
    [user, stopMediaTracks]
  );

  // Accept Incoming Call (1-on-1 or Group)
  const acceptCall = useCallback(async () => {
    try {
      setCallError(null);
      stopAllCallSounds();

      const socket = getSocket();
      if (!socket || !activeCallId) return;

      if (isGroupCallRef.current && groupCallInfoRef.current) {
        const stream = await requestLocalMedia(callType);
        localStreamRef.current = stream;
        setLocalStream(stream);

        socket.emit(socketEvents.groupCallJoin, {
          groupId: groupCallInfoRef.current.groupId,
          callId: activeCallId,
        });
        return;
      }

      if (!caller) return;

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: callType === 'video',
      });

      localStreamRef.current = stream;
      setLocalStream(stream);

      createPeerConnection(Number(caller.id), activeCallId);

      socket.emit(socketEvents.callAccept, {
        callId: activeCallId,
      });

      setCallStatus('connected');
      playCallConnected();

      setCallDuration(0);
      timerRef.current = setInterval(() => {
        setCallDuration((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      console.error('Error accepting call:', err);
      stopAllCallSounds();
      cleanupCall(false);
      setCallError(
        err.name === 'NotAllowedError'
          ? 'Permission denied for camera/microphone'
          : 'Failed to access audio/video'
      );
    }
  }, [activeCallId, caller, callType, cleanupCall, createPeerConnection]);

  // Reject Incoming Call
  const rejectCall = useCallback(
    (reason = 'Call declined') => {
      stopAllCallSounds();
      const socket = getSocket();

      if (isGroupCallRef.current && groupCallInfoRef.current) {
        if (socket && activeCallId) {
          socket.emit(socketEvents.groupCallReject, {
            groupId: groupCallInfoRef.current.groupId,
            callId: activeCallId,
          });
        }
        cleanupCall(false);
        return;
      }

      if (socket && activeCallId) {
        socket.emit(socketEvents.callReject, {
          callId: activeCallId,
          reason,
        });
      }
      cleanupCall(false);
    },
    [activeCallId, cleanupCall]
  );

  // End / Leave active call
  const endCall = useCallback(() => {
    const socket = getSocket();
    if (isGroupCallRef.current && groupCallInfoRef.current) {
      if (socket) {
        socket.emit(socketEvents.groupCallLeave, {
          groupId: groupCallInfoRef.current.groupId,
          callId: activeCallId,
        });
      }
      cleanupCall(true);
      return;
    }

    if (socket && activeCallId) {
      socket.emit(socketEvents.callEnd, {
        callId: activeCallId,
      });
    }
    cleanupCall(true);
  }, [activeCallId, cleanupCall]);

  // Toggle Microphone Mute
  const toggleMute = useCallback(() => {
    if (!localStreamRef.current) return;
    const audioTracks = localStreamRef.current.getAudioTracks();
    if (audioTracks.length === 0) return;

    const newMuted = !isMuted;
    audioTracks.forEach((track) => {
      track.enabled = !newMuted;
    });
    setIsMuted(newMuted);

    const socket = getSocket();
    if (!socket || !activeCallId) return;

    if (isGroupCallRef.current && groupCallInfoRef.current) {
      socket.emit(socketEvents.groupCallMediaState, {
        groupId: groupCallInfoRef.current.groupId,
        callId: activeCallId,
        mediaType: 'audio',
        enabled: !newMuted,
      });
      return;
    }

    const otherUser = user?.id === caller?.id ? callee : caller;
    if (otherUser) {
      socket.emit(socketEvents.callMediaState, {
        toUserId: otherUser.id,
        mediaType: 'audio',
        enabled: !newMuted,
        callId: activeCallId,
      });
    }
  }, [isMuted, user, caller, callee, activeCallId]);

  // Toggle Camera On / Off
  const toggleVideo = useCallback(async () => {
    if (!localStreamRef.current) return;
    const videoTracks = localStreamRef.current.getVideoTracks();
    const socket = getSocket();

    if (videoTracks.length === 0) {
      try {
        const videoStream = await navigator.mediaDevices.getUserMedia({ video: true });
        const newVideoTrack = videoStream.getVideoTracks()[0];
        localStreamRef.current.addTrack(newVideoTrack);

        if (isGroupCallRef.current && groupCallInfoRef.current) {
          for (const [peerId, pc] of groupPeerConnectionsRef.current.entries()) {
            pc.addTrack(newVideoTrack, localStreamRef.current);
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socket?.emit(socketEvents.groupCallSignal, {
              groupId: groupCallInfoRef.current.groupId,
              callId: activeCallId,
              toUserId: peerId,
              signal: { type: 'offer', sdp: offer },
            });
          }
          socket?.emit(socketEvents.groupCallMediaState, {
            groupId: groupCallInfoRef.current.groupId,
            callId: activeCallId,
            mediaType: 'video',
            enabled: true,
          });
        } else if (peerConnectionRef.current) {
          peerConnectionRef.current.addTrack(newVideoTrack, localStreamRef.current);
          const offer = await peerConnectionRef.current.createOffer();
          await peerConnectionRef.current.setLocalDescription(offer);
          const otherUser = user?.id === caller?.id ? callee : caller;
          if (socket && otherUser) {
            socket.emit(socketEvents.callSignal, {
              toUserId: otherUser.id,
              callId: activeCallId,
              signal: { type: 'offer', sdp: offer },
            });
          }
        }

        setCallType('video');
        setIsVideoOff(false);
      } catch (err) {
        console.error('Error enabling camera:', err);
      }
      return;
    }

    const newVideoOff = !isVideoOff;
    videoTracks.forEach((track) => {
      track.enabled = !newVideoOff;
    });
    setIsVideoOff(newVideoOff);

    if (!socket || !activeCallId) return;

    if (isGroupCallRef.current && groupCallInfoRef.current) {
      socket.emit(socketEvents.groupCallMediaState, {
        groupId: groupCallInfoRef.current.groupId,
        callId: activeCallId,
        mediaType: 'video',
        enabled: !newVideoOff,
      });
      return;
    }

    const otherUser = user?.id === caller?.id ? callee : caller;
    if (otherUser) {
      socket.emit(socketEvents.callMediaState, {
        toUserId: otherUser.id,
        mediaType: 'video',
        enabled: !newVideoOff,
        callId: activeCallId,
      });
    }
  }, [isVideoOff, user, caller, callee, activeCallId]);

  const replaceVideoTrackOnPc = async (pc, newTrack, fallbackStream) => {
    const transceivers = pc.getTransceivers ? pc.getTransceivers() : [];
    const videoTransceiver = transceivers.find(
      (t) => t.receiver?.track?.kind === 'video' || t.sender?.track?.kind === 'video'
    );
    const videoSender =
      videoTransceiver?.sender || pc.getSenders().find((s) => s.track?.kind === 'video');

    if (videoSender) {
      await videoSender.replaceTrack(newTrack);
      return false; // no renegotiation needed
    }
    if (newTrack) {
      pc.addTrack(newTrack, localStreamRef.current || fallbackStream);
      return true; // renegotiation needed
    }
    return false;
  };

  // Stop screen share
  const stopScreenShare = useCallback(async () => {
    if (screenTrackRef.current) {
      try {
        screenTrackRef.current.stop();
      } catch (e) {}
      screenTrackRef.current = null;
    }
    if (screenStreamRef.current) {
      try {
        screenStreamRef.current.getTracks().forEach((track) => track.stop());
      } catch (e) {}
      screenStreamRef.current = null;
    }

    setScreenStream(null);
    setIsScreenSharing(false);

    const socket = getSocket();
    const cameraTrack = localStreamRef.current?.getVideoTracks()[0];
    const restoreTrack = cameraTrack && !isVideoOff ? cameraTrack : null;

    if (isGroupCallRef.current && groupCallInfoRef.current) {
      for (const pc of groupPeerConnectionsRef.current.values()) {
        try {
          await replaceVideoTrackOnPc(pc, restoreTrack);
        } catch (e) {}
      }
      if (socket && activeCallId) {
        socket.emit(socketEvents.groupCallMediaState, {
          groupId: groupCallInfoRef.current.groupId,
          callId: activeCallId,
          mediaType: 'screen',
          enabled: false,
        });
      }
      return;
    }

    if (peerConnectionRef.current) {
      try {
        await replaceVideoTrackOnPc(peerConnectionRef.current, restoreTrack);
      } catch (e) {}
    }

    const otherUser = user?.id === caller?.id ? callee : caller;
    const otherUserId = Number(otherUser?.id || otherUser?.userId || otherUser?._id);
    if (socket && otherUserId && activeCallId) {
      socket.emit(socketEvents.callMediaState, {
        toUserId: otherUserId,
        mediaType: 'screen',
        enabled: false,
        callId: activeCallId,
      });
    }
  }, [user, caller, callee, activeCallId, isVideoOff]);

  // Start screen sharing
  const startScreenShare = useCallback(async () => {
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        alert('Screen sharing is not supported on this browser or device.');
        return;
      }

      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { cursor: 'always' },
        audio: false,
      });

      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return;

      screenTrackRef.current = screenTrack;
      screenStreamRef.current = displayStream;
      setScreenStream(displayStream);
      setIsScreenSharing(true);
      setCallType('video');

      const socket = getSocket();

      if (isGroupCallRef.current && groupCallInfoRef.current) {
        for (const [peerId, pc] of groupPeerConnectionsRef.current.entries()) {
          const needsOffer = await replaceVideoTrackOnPc(pc, screenTrack, displayStream);
          if (needsOffer) {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socket?.emit(socketEvents.groupCallSignal, {
              groupId: groupCallInfoRef.current.groupId,
              callId: activeCallId,
              toUserId: peerId,
              signal: { type: 'offer', sdp: offer },
            });
          }
        }
        if (socket && activeCallId) {
          socket.emit(socketEvents.groupCallMediaState, {
            groupId: groupCallInfoRef.current.groupId,
            callId: activeCallId,
            mediaType: 'screen',
            enabled: true,
          });
        }
      } else {
        const otherUser = user?.id === caller?.id ? callee : caller;
        const otherUserId = Number(otherUser?.id || otherUser?.userId || otherUser?._id);
        const pc = peerConnectionRef.current;

        if (pc) {
          const needsOffer = await replaceVideoTrackOnPc(pc, screenTrack, displayStream);
          if (needsOffer) {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            if (socket && otherUserId && activeCallId) {
              socket.emit(socketEvents.callSignal, {
                toUserId: otherUserId,
                callId: activeCallId,
                signal: { type: 'offer', sdp: offer },
              });
            }
          }
        }

        if (socket && otherUserId && activeCallId) {
          socket.emit(socketEvents.callMediaState, {
            toUserId: otherUserId,
            mediaType: 'screen',
            enabled: true,
            callId: activeCallId,
          });
        }
      }

      screenTrack.onended = () => {
        stopScreenShare();
      };
    } catch (err) {
      if (err.name !== 'NotAllowedError') {
        console.error('Error starting screen share:', err);
      }
      setIsScreenSharing(false);
      setScreenStream(null);
    }
  }, [user, caller, callee, activeCallId, stopScreenShare]);

  const toggleScreenShare = useCallback(async () => {
    if (isScreenSharing) {
      await stopScreenShare();
    } else {
      await startScreenShare();
    }
  }, [isScreenSharing, stopScreenShare, startScreenShare]);

  const toggleSpeakerMuted = useCallback(() => {
    setIsSpeakerMuted((prev) => !prev);
  }, []);

  // Socket event listener bindings
  useEffect(() => {
    if (!token) return;
    const socket = getSocket() || initializeSocket(token);
    if (!socket) return;

    // 1-on-1 Handlers
    const handleCallRinging = (data) => setActiveCallId(data.callId);

    const handleCallIncoming = (data) => {
      setIsGroupCall(false);
      setGroupCallInfo(null);
      setActiveCallId(data.callId);
      setCaller(data.caller || { id: data.fromUserId, username: 'Caller' });
      setCallee(user);
      setCallType(data.callType || 'audio');
      setTargetChatId(data.chatId);
      setCallStatus('incoming');
      setIsVideoOff((data.callType || 'audio') === 'audio');
      try {
        playIncomingRingtone();
      } catch {}
    };

    const handleCallAccepted = async (data) => {
      try {
        stopAllCallSounds();
        playCallConnected();
        setCallStatus('connected');
        setCallee(data.callee);

        setCallDuration(0);
        timerRef.current = setInterval(() => {
          setCallDuration((prev) => prev + 1);
        }, 1000);

        const calleeId = Number(data.callee.id);
        const pc = createPeerConnection(calleeId, data.callId);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        socket.emit(socketEvents.callSignal, {
          toUserId: calleeId,
          callId: data.callId,
          signal: { type: 'offer', sdp: offer },
        });
      } catch (err) {
        console.error('Error in handleCallAccepted:', err);
      }
    };

    const handleCallStarted = (data) => setCaller(data.caller);

    const handleCallRejected = (data) => {
      stopAllCallSounds();
      setCallError(data.reason || 'Call was declined');
      setTimeout(() => cleanupCall(false), 1500);
    };

    const handleCallBusy = (data) => {
      stopAllCallSounds();
      setCallError(data.reason || 'User is on another call');
      setTimeout(() => cleanupCall(false), 2000);
    };

    const handleCallUnavailable = (data) => {
      stopAllCallSounds();
      setCallError(data.reason || 'User is offline');
      setTimeout(() => cleanupCall(false), 2000);
    };

    const handleCallError = (data) => {
      stopAllCallSounds();
      setCallError(data.message || 'Call failed');
      setTimeout(() => cleanupCall(false), 2000);
    };

    const handleCallEnded = () => cleanupCall(true);

    const handleMediaState = (data) => {
      setRemoteMediaState((prev) => ({ ...prev, [data.mediaType]: data.enabled }));
      if (data.mediaType === 'screen' && data.enabled) setCallType('video');
    };

    const handleCallSignal = async (data) => {
      try {
        const { fromUserId, signal, callId } = data;
        const peerId = Number(fromUserId);
        let pc = peerConnectionRef.current;

        if (!pc) pc = createPeerConnection(peerId, callId);

        if (signal.type === 'offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          await processPendingCandidates();
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit(socketEvents.callSignal, {
            toUserId: peerId,
            callId,
            signal: { type: 'answer', sdp: answer },
          });
        } else if (signal.type === 'answer') {
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          await processPendingCandidates();
        } else if (signal.type === 'candidate' && signal.candidate) {
          if (pc.remoteDescription && pc.remoteDescription.type) {
            await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
          } else {
            pendingCandidatesRef.current.push(signal.candidate);
          }
        }
      } catch (err) {
        console.error('Error handling call:signal:', err);
      }
    };

    // Group Call Handlers
    const handleGroupCallStarted = (data) => {
      setActiveCallId(data.callId);
      setGroupCallInfo({ groupId: Number(data.groupId), groupName: data.groupName });
    };

    const handleGroupCallIncoming = (data) => {
      if (callStatusRef.current !== 'idle') return;
      setIsGroupCall(true);
      setGroupCallInfo({ groupId: Number(data.groupId), groupName: data.groupName });
      setActiveCallId(data.callId);
      setCaller(data.caller || { id: data.fromUserId, username: 'Member' });
      setCallee(null);
      setCallType(data.callType || 'video');
      setCallStatus('incoming');
      setIsVideoOff((data.callType || 'video') === 'audio');
      try {
        playIncomingRingtone();
      } catch {}
    };

    const handleGroupCallJoined = async (data) => {
      try {
        stopAllCallSounds();
        playCallConnected();
        setIsGroupCall(true);
        setActiveCallId(data.callId);
        setGroupCallInfo({ groupId: Number(data.groupId), groupName: data.groupName });
        setCallType(data.callType || 'video');
        setCallStatus('connected');

        if (!timerRef.current) {
          setCallDuration(0);
          timerRef.current = setInterval(() => {
            setCallDuration((prev) => prev + 1);
          }, 1000);
        }

        const existingList = data.participants || [];
        setGroupParticipants(existingList);

        // Send WebRTC offers to all existing participants
        for (const p of existingList) {
          const pc = createGroupPeerConnection(p.id, data.groupId, data.callId);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socket.emit(socketEvents.groupCallSignal, {
            groupId: data.groupId,
            callId: data.callId,
            toUserId: Number(p.id),
            signal: { type: 'offer', sdp: offer },
          });
        }
      } catch (err) {
        console.error('Error in handleGroupCallJoined:', err);
      }
    };

    const handleGroupParticipantJoined = (data) => {
      stopAllCallSounds();
      if (callStatusRef.current !== 'connected') {
        playCallConnected();
        setCallStatus('connected');
        if (!timerRef.current) {
          setCallDuration(0);
          timerRef.current = setInterval(() => {
            setCallDuration((prev) => prev + 1);
          }, 1000);
        }
      }

      const newUser = data.user;
      if (!newUser) return;
      setGroupParticipants((prev) =>
        prev.some((p) => Number(p.id) === Number(newUser.id)) ? prev : [...prev, newUser]
      );
    };

    const handleGroupParticipantLeft = (data) => {
      const leftId = Number(data.userId);
      const pc = groupPeerConnectionsRef.current.get(leftId);
      if (pc) {
        try {
          pc.close();
        } catch {}
        groupPeerConnectionsRef.current.delete(leftId);
      }
      groupPendingCandidatesRef.current.delete(leftId);

      setGroupParticipants((prev) => prev.filter((p) => Number(p.id) !== leftId));
      setGroupRemoteStreams((prev) => {
        const next = { ...prev };
        delete next[leftId];
        return next;
      });
    };

    const handleGroupCallSignal = async (data) => {
      try {
        const { fromUserId, signal, callId, groupId } = data;
        const peerId = Number(fromUserId);
        let pc = groupPeerConnectionsRef.current.get(peerId);

        if (!pc) {
          pc = createGroupPeerConnection(peerId, groupId, callId);
        }

        if (signal.type === 'offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          await processGroupPendingCandidates(peerId);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit(socketEvents.groupCallSignal, {
            groupId,
            callId,
            toUserId: peerId,
            signal: { type: 'answer', sdp: answer },
          });
        } else if (signal.type === 'answer') {
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          await processGroupPendingCandidates(peerId);
        } else if (signal.type === 'candidate' && signal.candidate) {
          if (pc.remoteDescription && pc.remoteDescription.type) {
            await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
          } else {
            const q = groupPendingCandidatesRef.current.get(peerId) || [];
            q.push(signal.candidate);
            groupPendingCandidatesRef.current.set(peerId, q);
          }
        }
      } catch (err) {
        console.error('Error handling group:call-signal:', err);
      }
    };

    const handleGroupMediaState = (data) => {
      const fromId = Number(data.fromUserId);
      setGroupParticipants((prev) =>
        prev.map((p) =>
          Number(p.id) === fromId
            ? { ...p, mediaState: { ...(p.mediaState || {}), [data.mediaType]: data.enabled } }
            : p
        )
      );
      if (data.mediaType === 'screen' && data.enabled) {
        setCallType('video');
      }
    };

    const handleGroupCallEnded = (data) => {
      if (
        isGroupCallRef.current &&
        groupCallInfoRef.current &&
        Number(groupCallInfoRef.current.groupId) === Number(data.groupId)
      ) {
        cleanupCall(callStatusRef.current === 'connected');
      }
    };

    socket.on(socketEvents.callRinging, handleCallRinging);
    socket.on(socketEvents.callIncoming, handleCallIncoming);
    socket.on(socketEvents.callAccepted, handleCallAccepted);
    socket.on(socketEvents.callStarted, handleCallStarted);
    socket.on(socketEvents.callRejected, handleCallRejected);
    socket.on(socketEvents.callBusy, handleCallBusy);
    socket.on(socketEvents.callUnavailable, handleCallUnavailable);
    socket.on(socketEvents.callError, handleCallError);
    socket.on(socketEvents.callEnded, handleCallEnded);
    socket.on(socketEvents.callMediaState, handleMediaState);
    socket.on(socketEvents.callSignal, handleCallSignal);

    socket.on(socketEvents.groupCallStarted, handleGroupCallStarted);
    socket.on(socketEvents.groupCallIncoming, handleGroupCallIncoming);
    socket.on(socketEvents.groupCallJoined, handleGroupCallJoined);
    socket.on(socketEvents.groupCallParticipantJoined, handleGroupParticipantJoined);
    socket.on(socketEvents.groupCallParticipantLeft, handleGroupParticipantLeft);
    socket.on(socketEvents.groupCallSignal, handleGroupCallSignal);
    socket.on(socketEvents.groupCallMediaState, handleGroupMediaState);
    socket.on(socketEvents.groupCallEnded, handleGroupCallEnded);

    return () => {
      socket.off(socketEvents.callRinging, handleCallRinging);
      socket.off(socketEvents.callIncoming, handleCallIncoming);
      socket.off(socketEvents.callAccepted, handleCallAccepted);
      socket.off(socketEvents.callStarted, handleCallStarted);
      socket.off(socketEvents.callRejected, handleCallRejected);
      socket.off(socketEvents.callBusy, handleCallBusy);
      socket.off(socketEvents.callUnavailable, handleCallUnavailable);
      socket.off(socketEvents.callError, handleCallError);
      socket.off(socketEvents.callEnded, handleCallEnded);
      socket.off(socketEvents.callMediaState, handleMediaState);
      socket.off(socketEvents.callSignal, handleCallSignal);

      socket.off(socketEvents.groupCallStarted, handleGroupCallStarted);
      socket.off(socketEvents.groupCallIncoming, handleGroupCallIncoming);
      socket.off(socketEvents.groupCallJoined, handleGroupCallJoined);
      socket.off(socketEvents.groupCallParticipantJoined, handleGroupParticipantJoined);
      socket.off(socketEvents.groupCallParticipantLeft, handleGroupParticipantLeft);
      socket.off(socketEvents.groupCallSignal, handleGroupCallSignal);
      socket.off(socketEvents.groupCallMediaState, handleGroupMediaState);
      socket.off(socketEvents.groupCallEnded, handleGroupCallEnded);
    };
  }, [
    user,
    token,
    createPeerConnection,
    createGroupPeerConnection,
    processPendingCandidates,
    processGroupPendingCandidates,
    cleanupCall,
  ]);

  return (
    <CallContext.Provider
      value={{
        callStatus,
        callType,
        activeCallId,
        targetChatId,
        caller,
        callee,
        isGroupCall,
        groupCallInfo,
        groupParticipants,
        groupRemoteStreams,
        localStream,
        remoteStream,
        screenStream,
        isMuted,
        isVideoOff,
        isScreenSharing,
        isSpeakerMuted,
        callDuration,
        callError,
        clearCallError: () => setCallError(null),
        remoteMediaState,
        startCall,
        startGroupCall,
        acceptCall,
        rejectCall,
        endCall,
        toggleMute,
        toggleVideo,
        toggleScreenShare,
        toggleSpeakerMuted,
      }}
    >
      {children}
    </CallContext.Provider>
  );
};
