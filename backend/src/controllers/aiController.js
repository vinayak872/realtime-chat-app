import axios from 'axios';
import { Op } from 'sequelize';
import { Chat, Group, GroupMember, GroupMessage, Message, User } from '../models/index.js';

const loadConversationMessages = async ({ chatId, groupId, userId, limit = 30 }) => {
  const now = new Date();

  if (groupId) {
    const membership = await GroupMember.findOne({ where: { groupId, userId } });
    if (!membership) return { error: 'Unauthorized', status: 403 };

    const whereConditions = [
      { groupId },
      { isDeleted: false },
      { [Op.or]: [{ expiresAt: null }, { expiresAt: { [Op.gt]: now } }] },
    ];
    if (membership.clearedAt) {
      whereConditions.push({ createdAt: { [Op.gt]: new Date(membership.clearedAt) } });
    }

    const rows = await GroupMessage.findAll({
      where: { [Op.and]: whereConditions },
      include: [{ as: 'sender', model: User, attributes: ['id', 'username'] }],
      order: [['id', 'DESC']],
      limit,
    });

    return { messages: rows.reverse() };
  }

  const chat = await Chat.findByPk(chatId);
  if (!chat) return { error: 'Chat not found', status: 404 };
  if (Number(chat.user1Id) !== userId && Number(chat.user2Id) !== userId) {
    return { error: 'Unauthorized', status: 403 };
  }
  if (chat.status !== 'accepted') {
    return { error: 'Chat request must be accepted first', status: 403 };
  }

  const clearedAt = Number(chat.user1Id) === userId ? chat.user1ClearedAt : chat.user2ClearedAt;
  const whereConditions = [
    { chatId },
    { isDeleted: false },
    { [Op.or]: [{ expiresAt: null }, { expiresAt: { [Op.gt]: now } }] },
  ];
  if (clearedAt) {
    whereConditions.push({ createdAt: { [Op.gt]: new Date(clearedAt) } });
  }

  const rows = await Message.findAll({
    where: { [Op.and]: whereConditions },
    include: [{ as: 'sender', model: User, attributes: ['id', 'username'] }],
    order: [['id', 'DESC']],
    limit,
  });

  return { messages: rows.reverse() };
};

const callExternalLLM = async (prompt) => {
  if (process.env.GEMINI_API_KEY) {
    const res = await axios.post(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${process.env.GEMINI_API_KEY}`,
      { contents: [{ parts: [{ text: prompt }] }] },
      { timeout: 10000 }
    );
    const text = res.data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (text) return { text, source: 'gemini' };
  }

  if (process.env.OPENAI_API_KEY) {
    const res = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      {
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 300,
      },
      {
        headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
        timeout: 10000,
      }
    );
    const text = res.data?.choices?.[0]?.message?.content;
    if (text) return { text, source: 'openai' };
  }

  return null;
};

const buildLocalSummary = (messages) => {
  if (!messages.length) {
    return {
      summary: 'No messages to summarize yet.',
      highlights: [],
      actionItems: [],
      source: 'smart-local',
    };
  }

  const participants = [...new Set(messages.map((m) => m.sender?.username || 'User'))];
  const textMessages = messages.filter((m) => m.content && !m.fileType?.startsWith('call'));
  const mediaCount = messages.filter((m) => m.fileUrl).length;
  const callCount = messages.filter((m) => m.fileType?.startsWith('call')).length;

  const questions = textMessages
    .filter((m) => m.content.includes('?'))
    .slice(-3)
    .map((m) => `${m.sender?.username || 'User'}: "${m.content.slice(0, 90)}"`);

  const actionKeywords = /\b(let's|please|need to|will|todo|send|check|call|meet|tomorrow|today|fix|share)\b/i;
  const actionItems = textMessages
    .filter((m) => actionKeywords.test(m.content))
    .slice(-3)
    .map((m) => `${m.sender?.username || 'User'}: ${m.content.slice(0, 90)}`);

  const latestTopic = textMessages.length
    ? textMessages[textMessages.length - 1].content.slice(0, 100)
    : 'Media or call activity';

  const highlights = [
    `${messages.length} recent messages between ${participants.join(', ')}`,
    ...(mediaCount ? [`${mediaCount} file/voice attachment(s) shared`] : []),
    ...(callCount ? [`${callCount} call event(s) logged`] : []),
    ...questions.map((q) => `Question asked — ${q}`),
  ];

  return {
    summary: `Conversation among ${participants.join(', ')} covering ${textMessages.length} text messages. Most recent focus: "${latestTopic}".`,
    highlights: highlights.slice(0, 5),
    actionItems,
    source: 'smart-local',
  };
};

const buildLocalSmartReplies = (messages, currentUserId) => {
  const lastIncoming = [...messages]
    .reverse()
    .find((m) => Number(m.senderId) !== Number(currentUserId));

  if (!lastIncoming) {
    return ['Hey! How is it going?', 'Just checking in!', 'Let me know when you are free.'];
  }

  const text = (lastIncoming.content || '').toLowerCase();

  if (lastIncoming.fileType === 'audio') {
    return ['Got your voice note, listening now!', 'Makes total sense 👍', 'Can we hop on a quick call?'];
  }
  if (lastIncoming.fileUrl) {
    return ['Thanks for sharing!', 'Received, checking this out now.', 'Looks great!'];
  }
  if (/\b(hi|hello|hey|morning|evening)\b/.test(text)) {
    return ['Hey! How are you doing?', 'Hi there! What is up?', 'Hello! Good to hear from you.'];
  }
  if (text.includes('?')) {
    return ['Yes, sounds good to me!', 'Let me check and get back to you shortly.', 'Could you share a bit more detail?'];
  }
  if (/\b(thanks|thank you|thx)\b/.test(text)) {
    return ["You're welcome! 😊", 'Anytime! Happy to help.', 'No problem at all!'];
  }
  if (/\b(call|meet|meeting|time|schedule)\b/.test(text)) {
    return ['Sure, I am free now!', 'Let us connect in 10 minutes.', 'Works for me — ping when ready.'];
  }

  return ['Sounds good! 👍', 'Got it, thanks for the update.', 'Let us discuss this further!'];
};

export const summarizeConversation = async (req, res, next) => {
  try {
    const userId = Number(req.user.userId);
    const { chatId, groupId } = req.body;

    if (!chatId && !groupId) {
      return res.status(400).json({ message: 'chatId or groupId is required' });
    }

    const loaded = await loadConversationMessages({
      chatId: chatId ? Number(chatId) : null,
      groupId: groupId ? Number(groupId) : null,
      userId,
      limit: 30,
    });

    if (loaded.error) {
      return res.status(loaded.status).json({ message: loaded.error });
    }

    const messages = loaded.messages;
    if (messages.length === 0) {
      return res.status(200).json({
        summary: 'No messages available to summarize yet.',
        highlights: [],
        actionItems: [],
        source: 'smart-local',
      });
    }

    const transcript = messages
      .map((m) => `${m.sender?.username || 'User'}: ${m.content || `[${m.fileType || 'file'}]`}`)
      .join('\n');

    try {
      const llm = await callExternalLLM(
        `Summarize this chat conversation concisely in JSON with keys "summary" (1-2 sentences), "highlights" (array of up to 4 short bullet strings), and "actionItems" (array of up to 3 short strings). Return ONLY valid JSON.\n\nTranscript:\n${transcript}`
      );
      if (llm) {
        const cleaned = llm.text.replace(/```json|```/g, '').trim();
        const parsed = JSON.parse(cleaned);
        return res.status(200).json({
          summary: parsed.summary || '',
          highlights: Array.isArray(parsed.highlights) ? parsed.highlights : [],
          actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : [],
          source: llm.source,
        });
      }
    } catch (err) {
      console.warn('[AI Summarize] Falling back to local summarizer:', err.message);
    }

    return res.status(200).json(buildLocalSummary(messages));
  } catch (error) {
    next(error);
  }
};

export const getSmartReplies = async (req, res, next) => {
  try {
    const userId = Number(req.user.userId);
    const { chatId, groupId } = req.body;

    if (!chatId && !groupId) {
      return res.status(400).json({ message: 'chatId or groupId is required' });
    }

    const loaded = await loadConversationMessages({
      chatId: chatId ? Number(chatId) : null,
      groupId: groupId ? Number(groupId) : null,
      userId,
      limit: 8,
    });

    if (loaded.error) {
      return res.status(loaded.status).json({ message: loaded.error });
    }

    const messages = loaded.messages;
    const transcript = messages
      .map((m) => `${m.sender?.username || 'User'}: ${m.content || `[${m.fileType || 'file'}]`}`)
      .join('\n');

    if (transcript) {
      try {
        const llm = await callExternalLLM(
          `Suggest 3 short natural chat replies (under 10 words each) for the user based on this conversation. Return ONLY a JSON array of 3 strings.\n\nTranscript:\n${transcript}`
        );
        if (llm) {
          const cleaned = llm.text.replace(/```json|```/g, '').trim();
          const parsed = JSON.parse(cleaned);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return res.status(200).json({ replies: parsed.slice(0, 3), source: llm.source });
          }
        }
      } catch (err) {
        console.warn('[AI SmartReplies] Falling back to local generator:', err.message);
      }
    }

    return res.status(200).json({
      replies: buildLocalSmartReplies(messages, userId),
      source: 'smart-local',
    });
  } catch (error) {
    next(error);
  }
};
