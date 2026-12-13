import React, { useContext, forwardRef, useState } from 'react';
import { ChatContext } from '../context/ChatContext';
import { AuthContext } from '../context/AuthContext';
import { getSocket, socketEvents } from '../services/socket';
import { getFullUrl, isImageFile, isVideoFile } from '../utils/mediaUrl';
import VoiceMessage from './VoiceMessage';
import UserAvatar from './UserAvatar';
import {
  PhoneCall,
  PhoneMissed,
  PhoneOff,
  Video,
  CheckCheck,
  Check,
  Paperclip,
  Reply,
  Pencil,
  Trash2,
  Smile,
  Ban,
  CornerDownRight,
  Clock,
  X,
  Download,
  ZoomIn,
  ArrowUp,
} from 'lucide-react';

const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🔥'];

const CallMessageCard = ({ message, isMe }) => {
  const isMissed = message.fileType === 'call_missed';
  const isDeclined = message.fileType === 'call_declined';
  const isVideo = message.content?.toLowerCase().includes('video');

  return (
    <div className="flex items-center gap-3 py-1">
      <div
        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
          isMissed || isDeclined
            ? 'bg-rose-500/20 text-rose-400'
            : isMe
            ? 'bg-white/20 text-white'
            : 'bg-emerald-500/20 text-emerald-400'
        }`}
      >
        {isMissed ? (
          <PhoneMissed className="w-4 h-4" />
        ) : isDeclined ? (
          <PhoneOff className="w-4 h-4" />
        ) : isVideo ? (
          <Video className="w-4 h-4" />
        ) : (
          <PhoneCall className="w-4 h-4" />
        )}
      </div>
      <div>
        <p className="text-sm font-medium leading-tight">{message.content}</p>
        <span className={`text-[11px] ${isMe ? 'text-emerald-100/70' : 'text-slate-400'}`}>
          {isMissed ? 'Missed call' : isDeclined ? 'Declined' : 'Call ended'}
        </span>
      </div>
    </div>
  );
};

const QuotedMessage = ({ replyTo, onScrollTo }) => {
  if (!replyTo) return null;

  let parsed = replyTo;
  if (typeof replyTo === 'string') {
    try {
      parsed = JSON.parse(replyTo);
    } catch (e) {
      return null;
    }
  }

  if (!parsed || !parsed.id) return null;

  return (
    <div
      onClick={() => onScrollTo(parsed.id)}
      className="mb-1.5 p-2 rounded-xl bg-black/25 hover:bg-black/40 border-l-3 border-emerald-400 cursor-pointer transition text-left flex items-start gap-2"
    >
      <CornerDownRight className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-semibold text-emerald-300 truncate">
          {parsed.senderName || 'Message'}
        </p>
        <p className="text-xs text-slate-200/90 truncate">
          {parsed.content || (parsed.fileName ? `📎 ${parsed.fileName}` : 'Voice note')}
        </p>
      </div>
    </div>
  );
};

const MessageList = forwardRef(({ loading, hasMore, loadingOlder, onLoadOlder }, ref) => {
  const {
    messages,
    currentChat,
    setReplyingTo,
    setEditingMessage,
    searchQuery,
  } = useContext(ChatContext);
  const { user } = useContext(AuthContext);
  const [activePickerId, setActivePickerId] = useState(null);
  const [activeToolbarId, setActiveToolbarId] = useState(null);
  const [lightboxImage, setLightboxImage] = useState(null);

  const isGroup = Boolean(currentChat?.isGroup);

  const handleToggleReaction = (messageId, emoji) => {
    const socket = getSocket();
    if (!socket || !currentChat) return;

    if (isGroup) {
      socket.emit(socketEvents.groupMessageReaction, {
        messageId,
        groupId: currentChat.id,
        emoji,
      });
    } else {
      socket.emit(socketEvents.messageReaction, {
        messageId,
        chatId: currentChat.id,
        emoji,
      });
    }
    setActivePickerId(null);
    setActiveToolbarId(null);
  };

  const handleDeleteMessage = (messageId) => {
    setActiveToolbarId(null);
    if (!window.confirm('Delete this message for everyone?')) return;
    const socket = getSocket();
    if (!socket || !currentChat) return;

    if (isGroup) {
      socket.emit(socketEvents.groupMessageDelete, {
        messageId,
        groupId: currentChat.id,
      });
    } else {
      socket.emit(socketEvents.messageDelete, {
        messageId,
        chatId: currentChat.id,
      });
    }
  };

  const handleScrollToMessage = (messageId) => {
    const el = document.getElementById(`message-${messageId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('ring-2', 'ring-emerald-400', 'ring-offset-2', 'ring-offset-[#0B0F19]');
      setTimeout(() => {
        el.classList.remove('ring-2', 'ring-emerald-400', 'ring-offset-2', 'ring-offset-[#0B0F19]');
      }, 2000);
    }
  };

  const renderContentWithHighlights = (content, query) => {
    if (!query || !query.trim() || !content) return content;

    const parts = content.split(new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'));
    return parts.map((part, i) =>
      part.toLowerCase() === query.toLowerCase() ? (
        <mark key={i} className="bg-amber-400 text-slate-950 font-semibold px-0.5 rounded">
          {part}
        </mark>
      ) : (
        part
      )
    );
  };

  if (loading) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-slate-400">
        <div className="w-6 h-6 border-2 border-emerald-500/30 border-t-emerald-400 rounded-full animate-spin mb-2" />
        <p className="text-xs">Loading message history...</p>
      </div>
    );
  }

  return (
    <>
      <div
        onClick={() => {
          setActiveToolbarId(null);
          setActivePickerId(null);
        }}
        className="flex-1 overflow-y-auto p-3 sm:p-6 space-y-3.5 messages-list"
      >
        {/* Load Older Messages Pagination Button */}
        {hasMore && (
          <div className="flex justify-center pb-2">
            <button
              onClick={onLoadOlder}
              disabled={loadingOlder}
              className="px-3.5 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-300 flex items-center gap-1.5 transition disabled:opacity-50"
            >
              <ArrowUp className="w-3.5 h-3.5 text-cyan-400" />
              <span>{loadingOlder ? 'Loading...' : 'Load older messages'}</span>
            </button>
          </div>
        )}

        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center p-8 text-slate-400 animate-fade-in">
            <div className="w-14 h-14 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mb-3 text-2xl">
              👋
            </div>
            <h4 className="text-base font-semibold text-white mb-1">
              {isGroup
                ? `Welcome to ${currentChat?.name}!`
                : `Say hello to ${currentChat?.otherUser?.username}!`}
            </h4>
            <p className="text-xs text-slate-400 max-w-xs">
              Start the conversation with a message, photo, video, or voice note.
            </p>
          </div>
        ) : (
          messages.map((message) => {
            const isMe = Number(message.senderId) === Number(user?.id);
            const isCall =
              message.fileType === 'call_ended' ||
              message.fileType === 'call_missed' ||
              message.fileType === 'call_declined';
            const isDeleted = Boolean(message.isDeleted);
            const senderName =
              message.sender?.username ||
              (isMe ? 'You' : currentChat?.otherUser?.username || 'User');

            let reactionsList = [];
            if (message.reactions) {
              try {
                reactionsList =
                  typeof message.reactions === 'string'
                    ? JSON.parse(message.reactions)
                    : message.reactions;
              } catch {
                reactionsList = [];
              }
            }

            const reactionsByEmoji = {};
            reactionsList.forEach((r) => {
              if (!reactionsByEmoji[r.emoji]) {
                reactionsByEmoji[r.emoji] = { count: 0, hasMine: false, users: [] };
              }
              reactionsByEmoji[r.emoji].count += 1;
              reactionsByEmoji[r.emoji].users.push(r.username);
              if (Number(r.userId) === Number(user?.id)) {
                reactionsByEmoji[r.emoji].hasMine = true;
              }
            });

            const fullMediaUrl = message.fileUrl ? getFullUrl(message.fileUrl) : '';
            const showImage = !isDeleted && message.fileUrl && isImageFile(message.fileType, message.fileName, message.fileUrl);
            const showVideo = !isDeleted && message.fileUrl && isVideoFile(message.fileType, message.fileName, message.fileUrl);

            return (
              <div
                key={message.id}
                id={`message-${message.id}`}
                className={`group relative flex w-full gap-2 ${isMe ? 'justify-end' : 'justify-start'} transition-all`}
              >
                {/* Sender avatar in group chats */}
                {isGroup && !isMe && (
                  <div className="self-end mb-1 shrink-0">
                    <UserAvatar
                      src={message.sender?.profilePicture}
                      name={senderName}
                      sizeClass="w-7 h-7"
                      outerRadius="rounded-lg"
                      innerRadius="rounded-[6px]"
                      textSize="text-[11px]"
                    />
                  </div>
                )}

                <div className="relative max-w-[85%] sm:max-w-md">
                  {/* Floating Quick Action Toolbar (desktop hover + mobile tap-to-toggle) */}
                  {!isCall && !isDeleted && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className={`absolute -top-4 z-20 ${
                        activeToolbarId === message.id ? 'flex' : 'hidden group-hover:flex'
                      } items-center gap-1 bg-[#1E293B]/95 border border-white/15 backdrop-blur-md rounded-full px-2 py-1 sm:px-1.5 sm:py-0.5 shadow-xl transition-all ${
                        isMe ? 'right-2' : 'left-2'
                      }`}
                    >
                      <div className="relative">
                        <button
                          onClick={() =>
                            setActivePickerId(activePickerId === message.id ? null : message.id)
                          }
                          className="p-1.5 sm:p-1 text-slate-300 hover:text-amber-400 rounded-full hover:bg-white/10 transition active:scale-95"
                          title="React"
                        >
                          <Smile className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        </button>

                        {activePickerId === message.id && (
                          <div className="absolute bottom-full mb-1 left-0 flex items-center gap-1 bg-slate-900 border border-white/20 p-1.5 rounded-2xl shadow-2xl z-30 animate-scale-in">
                            {QUICK_EMOJIS.map((emoji) => (
                              <button
                                key={emoji}
                                onClick={() => handleToggleReaction(message.id, emoji)}
                                className="text-lg sm:text-base p-1.5 sm:p-1 hover:scale-125 transition active:scale-95"
                              >
                                {emoji}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <button
                        onClick={() => {
                          setReplyingTo({
                            id: message.id,
                            senderName,
                            content: message.content,
                            fileName: message.fileName,
                            fileType: message.fileType,
                          });
                          setActiveToolbarId(null);
                        }}
                        className="p-1.5 sm:p-1 text-slate-300 hover:text-cyan-400 rounded-full hover:bg-white/10 transition active:scale-95"
                        title="Reply"
                      >
                        <Reply className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                      </button>

                      {isMe && !message.fileUrl && (
                        <button
                          onClick={() => {
                            setEditingMessage({
                              id: message.id,
                              content: message.content,
                            });
                            setActiveToolbarId(null);
                          }}
                          className="p-1.5 sm:p-1 text-slate-300 hover:text-emerald-400 rounded-full hover:bg-white/10 transition active:scale-95"
                          title="Edit message"
                        >
                          <Pencil className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        </button>
                      )}

                      {isMe && (
                        <button
                          onClick={() => handleDeleteMessage(message.id)}
                          className="p-1.5 sm:p-1 text-slate-300 hover:text-rose-400 rounded-full hover:bg-white/10 transition active:scale-95"
                          title="Delete for everyone"
                        >
                          <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        </button>
                      )}
                    </div>
                  )}

                  {/* Message Bubble */}
                  <div
                    onClick={(e) => {
                      if (isCall || isDeleted) return;
                      if (e.target.closest('a, button, video, img, audio')) return;
                      e.stopPropagation();
                      setActivePickerId(null);
                      setActiveToolbarId((prev) => (prev === message.id ? null : message.id));
                    }}
                    className={`relative px-3.5 sm:px-4 py-2.5 shadow-md ${
                      isMe
                        ? 'bg-emerald-600 text-white rounded-2xl rounded-br-xs shadow-emerald-950/20'
                        : 'bg-[#1E293B] text-slate-100 rounded-2xl rounded-bl-xs border border-white/5'
                    } ${isDeleted ? 'opacity-75 italic' : ''}`}
                  >
                    {/* Group Sender Name */}
                    {isGroup && !isMe && !isDeleted && (
                      <p className="text-[11px] font-semibold text-cyan-300 mb-1">{senderName}</p>
                    )}

                    {/* Quoted Reply */}
                    {message.replyTo && !isDeleted && (
                      <QuotedMessage replyTo={message.replyTo} onScrollTo={handleScrollToMessage} />
                    )}

                    {/* Message Body */}
                    {isDeleted ? (
                      <div className="flex items-center gap-1.5 py-1 text-slate-300 text-xs sm:text-sm">
                        <Ban className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>This message was deleted</span>
                      </div>
                    ) : isCall ? (
                      <CallMessageCard message={message} isMe={isMe} />
                    ) : message.fileType === 'audio' ? (
                      <VoiceMessage fileUrl={message.fileUrl} />
                    ) : showImage ? (
                      <div className="space-y-1.5">
                        <div
                          onClick={() => setLightboxImage({ url: fullMediaUrl, name: message.fileName })}
                          className="relative group/img cursor-pointer rounded-xl overflow-hidden bg-black/20"
                        >
                          <img
                            src={fullMediaUrl}
                            alt={message.fileName || 'Shared image'}
                            className="max-h-64 w-auto rounded-xl object-cover"
                            loading="lazy"
                          />
                          <div className="absolute inset-0 bg-black/40 opacity-0 group-hover/img:opacity-100 flex items-center justify-center transition">
                            <ZoomIn className="w-6 h-6 text-white" />
                          </div>
                        </div>
                        {message.content && (
                          <p className="break-words text-sm leading-relaxed whitespace-pre-wrap">
                            {renderContentWithHighlights(message.content, searchQuery)}
                          </p>
                        )}
                      </div>
                    ) : showVideo ? (
                      <div className="space-y-1.5">
                        <video
                          src={fullMediaUrl}
                          controls
                          playsInline
                          className="max-h-64 rounded-xl bg-black w-full"
                        />
                        {message.content && (
                          <p className="break-words text-sm leading-relaxed whitespace-pre-wrap">
                            {renderContentWithHighlights(message.content, searchQuery)}
                          </p>
                        )}
                      </div>
                    ) : message.fileUrl ? (
                      <div className="space-y-1.5">
                        <a
                          href={fullMediaUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-2 text-cyan-200 hover:text-white hover:underline py-1 text-sm font-medium"
                        >
                          <Paperclip className="w-4 h-4 shrink-0" />
                          <span className="truncate">{message.fileName || 'Download attachment'}</span>
                        </a>
                        {message.content && (
                          <p className="break-words text-sm leading-relaxed whitespace-pre-wrap">
                            {renderContentWithHighlights(message.content, searchQuery)}
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="break-words text-sm sm:text-base leading-relaxed whitespace-pre-wrap">
                        {renderContentWithHighlights(message.content, searchQuery)}
                      </p>
                    )}

                    {/* Metadata */}
                    <div
                      className={`text-[10px] mt-1 flex items-center justify-end gap-1.5 font-medium select-none ${
                        isMe ? 'text-emerald-100/70' : 'text-slate-400'
                      }`}
                    >
                      {message.expiresAt && !isDeleted && (
                        <Clock className="w-2.5 h-2.5 text-amber-300" title="Disappearing message" />
                      )}
                      {message.isEdited && !isDeleted && (
                        <span className="italic text-[9px] opacity-80">(edited)</span>
                      )}
                      <span>
                        {new Date(message.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {!isGroup && isMe && !isDeleted && (
                        message.isRead ? (
                          <CheckCheck className="w-3.5 h-3.5 text-cyan-200" title="Read" />
                        ) : (
                          <Check className="w-3.5 h-3.5 text-emerald-200/80" title="Sent" />
                        )
                      )}
                    </div>
                  </div>

                  {/* Reactions */}
                  {Object.keys(reactionsByEmoji).length > 0 && !isDeleted && (
                    <div className={`flex flex-wrap gap-1 mt-1 ${isMe ? 'justify-end' : 'justify-start'}`}>
                      {Object.entries(reactionsByEmoji).map(([emoji, data]) => (
                        <button
                          key={emoji}
                          onClick={() => handleToggleReaction(message.id, emoji)}
                          title={data.users.join(', ')}
                          className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border transition-all active:scale-95 ${
                            data.hasMine
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                              : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/10'
                          }`}
                        >
                          <span>{emoji}</span>
                          <span className="text-[10px] font-semibold">{data.count}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
        <div ref={ref} />
      </div>

      {/* Lightbox Image Modal */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4 animate-fade-in"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl max-h-[90vh] flex flex-col items-center"
          >
            <div className="w-full flex items-center justify-between mb-3 text-white">
              <span className="text-sm font-medium truncate max-w-md">
                {lightboxImage.name || 'Image preview'}
              </span>
              <div className="flex items-center gap-2">
                <a
                  href={lightboxImage.url}
                  download={lightboxImage.name || 'image'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition"
                  title="Download"
                >
                  <Download className="w-4 h-4" />
                </a>
                <button
                  onClick={() => setLightboxImage(null)}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition"
                  title="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <img
              src={lightboxImage.url}
              alt={lightboxImage.name || 'Preview'}
              className="max-h-[80vh] max-w-full rounded-2xl object-contain shadow-2xl"
            />
          </div>
        </div>
      )}
    </>
  );
});

MessageList.displayName = 'MessageList';

export default MessageList;
