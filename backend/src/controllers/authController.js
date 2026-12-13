import { User, BlockedUser } from '../models/index.js';
import { generateToken } from '../utils/jwt.js';
import { resolveUploadedFileUrl } from '../utils/mediaStorage.js';
import { Op } from 'sequelize';
import dotenv from 'dotenv';

dotenv.config();

export const register = async (req, res, next) => {
  try {
    // Check if new registrations are explicitly disabled (default: enabled)
    const isRegistrationDisabled = process.env.DISABLE_REGISTRATION === 'true';
    if (isRegistrationDisabled) {
      return res.status(403).json({
        message: 'New user registrations are temporarily closed. Please check back later.',
      });
    }

    const { username, email, password, confirmPassword } = req.body;

    if (!username || !email || !password || !confirmPassword) {
      return res.status(400).json({ message: 'All fields are required' });
    }

    if (password !== confirmPassword) {
      return res.status(400).json({ message: 'Passwords do not match' });
    }

    if (password.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters' });
    }

    let user = await User.findOne({ where: { email } });
    if (user) {
      return res.status(400).json({ message: 'Email already exists' });
    }

    user = await User.findOne({ where: { username } });
    if (user) {
      return res.status(400).json({ message: 'Username already exists' });
    }

    user = await User.create({
      username,
      email,
      password,
      status: 'offline',
    });

    const token = generateToken(user.id);

    res.status(201).json({
      message: 'User registered successfully',
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        profilePicture: user.profilePicture,
        bio: user.bio || '',
        status: user.status,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }

    const user = await User.findOne({ where: { email } });
    if (!user) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const isPasswordMatch = await user.comparePassword(password);
    if (!isPasswordMatch) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const token = generateToken(user.id);

    res.status(200).json({
      message: 'Login successful',
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        profilePicture: user.profilePicture,
        bio: user.bio || '',
        status: user.status,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const getProfile = async (req, res, next) => {
  try {
    const user = await User.findByPk(req.user.userId, {
      attributes: { exclude: ['password'] },
    });

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.status(200).json({
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        profilePicture: user.profilePicture,
        bio: user.bio || '',
        status: user.status,
        lastSeen: user.lastSeen,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const getAllUsers = async (req, res, next) => {
  try {
    const users = await User.findAll({
      where: {
        id: { [Op.ne]: req.user.userId },
      },
      attributes: { exclude: ['password'] },
    });

    res.status(200).json({
      users,
    });
  } catch (error) {
    next(error);
  }
};

export const logout = async (req, res, next) => {
  try {
    res.status(200).json({
      message: 'Logout successful',
    });
  } catch (error) {
    next(error);
  }
};

export const updateProfile = async (req, res, next) => {
  try {
    const { username, bio } = req.body;
    const userId = Number(req.user.userId);

    let profilePicture = null;
    if (req.file) {
      profilePicture = await resolveUploadedFileUrl(req.file);
    }

    const user = await User.findByPk(userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (username && username.trim()) {
      const trimmedUsername = username.trim();
      const existingUser = await User.findOne({ where: { username: trimmedUsername } });
      if (existingUser && Number(existingUser.id) !== userId) {
        return res.status(400).json({ message: 'Username already exists' });
      }
      user.username = trimmedUsername;
    }

    if (bio !== undefined) {
      user.bio = String(bio).slice(0, 255);
    }

    if (profilePicture) {
      user.profilePicture = profilePicture;
    }

    await user.save();

    const updatedUser = {
      id: user.id,
      username: user.username,
      email: user.email,
      profilePicture: user.profilePicture,
      bio: user.bio || '',
      status: user.status,
    };

    const io = req.app.get('io');
    if (io) {
      io.emit('user:profile-updated', updatedUser);
    }

    res.status(200).json({
      message: 'Profile updated successfully',
      user: updatedUser,
    });
  } catch (error) {
    next(error);
  }
};

export const blockUser = async (req, res, next) => {
  try {
    const blockerId = Number(req.user.userId);
    const blockedId = Number(req.params.userId);

    if (!blockedId || Number.isNaN(blockedId)) {
      return res.status(400).json({ message: 'Invalid user ID' });
    }

    if (blockerId === blockedId) {
      return res.status(400).json({ message: 'Cannot block yourself' });
    }

    const targetUser = await User.findByPk(blockedId);
    if (!targetUser) {
      return res.status(404).json({ message: 'User not found' });
    }

    await BlockedUser.findOrCreate({
      where: { blockerId, blockedId },
      defaults: { blockerId, blockedId },
    });

    const io = req.app.get('io');
    if (io) {
      io.to(`user:${blockerId}`).to(`user:${String(blockerId)}`).emit('user:block-status', {
        blockerId,
        blockedId,
        isBlocked: true,
      });
      io.to(`user:${blockedId}`).to(`user:${String(blockedId)}`).emit('user:block-status', {
        blockerId,
        blockedId,
        isBlocked: true,
      });
    }

    res.status(200).json({ message: 'User blocked successfully', blockedId });
  } catch (error) {
    next(error);
  }
};

export const unblockUser = async (req, res, next) => {
  try {
    const blockerId = Number(req.user.userId);
    const blockedId = Number(req.params.userId);

    if (!blockedId || Number.isNaN(blockedId)) {
      return res.status(400).json({ message: 'Invalid user ID' });
    }

    await BlockedUser.destroy({
      where: { blockerId, blockedId },
    });

    const io = req.app.get('io');
    if (io) {
      io.to(`user:${blockerId}`).to(`user:${String(blockerId)}`).emit('user:block-status', {
        blockerId,
        blockedId,
        isBlocked: false,
      });
      io.to(`user:${blockedId}`).to(`user:${String(blockedId)}`).emit('user:block-status', {
        blockerId,
        blockedId,
        isBlocked: false,
      });
    }

    res.status(200).json({ message: 'User unblocked successfully', blockedId });
  } catch (error) {
    next(error);
  }
};

export const getBlockedUsers = async (req, res, next) => {
  try {
    const userId = Number(req.user.userId);

    const records = await BlockedUser.findAll({
      where: {
        [Op.or]: [{ blockerId: userId }, { blockedId: userId }],
      },
      include: [
        { as: 'blocked', model: User, attributes: ['id', 'username', 'email', 'profilePicture'] },
      ],
    });

    const blockedByMe = [];
    const blockedMe = [];
    const blockedUsers = [];

    for (const r of records) {
      if (Number(r.blockerId) === userId) {
        blockedByMe.push(Number(r.blockedId));
        if (r.blocked) blockedUsers.push(r.blocked);
      } else {
        blockedMe.push(Number(r.blockerId));
      }
    }

    res.status(200).json({
      blockedByMe,
      blockedMe,
      blockedUsers,
    });
  } catch (error) {
    next(error);
  }
};
