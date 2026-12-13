import User from './User.js';
import Chat from './Chat.js';
import Message from './Message.js';
import BlockedUser from './BlockedUser.js';
import Group from './Group.js';
import GroupMember from './GroupMember.js';
import GroupMessage from './GroupMessage.js';
import GroupJoinRequest from './GroupJoinRequest.js';

// User associations
User.hasMany(Chat, { as: 'initiatedChats', foreignKey: 'user1Id' });
User.hasMany(Chat, { as: 'receivedChats', foreignKey: 'user2Id' });
User.hasMany(Message, { as: 'sentMessages', foreignKey: 'senderId' });
User.hasMany(BlockedUser, { as: 'blockedUsers', foreignKey: 'blockerId' });
User.hasMany(BlockedUser, { as: 'blockedByUsers', foreignKey: 'blockedId' });

// Chat associations
Chat.belongsTo(User, { as: 'user1', foreignKey: 'user1Id' });
Chat.belongsTo(User, { as: 'user2', foreignKey: 'user2Id' });
Chat.belongsTo(User, { as: 'requester', foreignKey: 'requesterId' });
Chat.hasMany(Message, { as: 'messages', foreignKey: 'chatId', onDelete: 'CASCADE' });

// Message associations
Message.belongsTo(Chat, { as: 'chat', foreignKey: 'chatId' });
Message.belongsTo(User, { as: 'sender', foreignKey: 'senderId' });

// BlockedUser associations
BlockedUser.belongsTo(User, { as: 'blocker', foreignKey: 'blockerId' });
BlockedUser.belongsTo(User, { as: 'blocked', foreignKey: 'blockedId' });

// Group associations
Group.belongsTo(User, { as: 'admin', foreignKey: 'adminId' });
Group.hasMany(GroupMember, { as: 'members', foreignKey: 'groupId', onDelete: 'CASCADE' });
Group.hasMany(GroupMessage, { as: 'messages', foreignKey: 'groupId', onDelete: 'CASCADE' });
Group.hasMany(GroupJoinRequest, { as: 'joinRequests', foreignKey: 'groupId', onDelete: 'CASCADE' });

GroupMember.belongsTo(Group, { as: 'group', foreignKey: 'groupId' });
GroupMember.belongsTo(User, { as: 'user', foreignKey: 'userId' });

GroupMessage.belongsTo(Group, { as: 'group', foreignKey: 'groupId' });
GroupMessage.belongsTo(User, { as: 'sender', foreignKey: 'senderId' });

GroupJoinRequest.belongsTo(Group, { as: 'group', foreignKey: 'groupId' });
GroupJoinRequest.belongsTo(User, { as: 'user', foreignKey: 'userId' });
User.hasMany(GroupJoinRequest, { as: 'groupJoinRequests', foreignKey: 'userId' });

export { User, Chat, Message, BlockedUser, Group, GroupMember, GroupMessage, GroupJoinRequest };
