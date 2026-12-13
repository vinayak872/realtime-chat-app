import { Op } from 'sequelize';
import { BlockedUser } from '../models/index.js';

export const isEitherBlocked = async (userAId, userBId) => {
  const a = Number(userAId);
  const b = Number(userBId);
  if (!a || !b) return false;

  const record = await BlockedUser.findOne({
    where: {
      [Op.or]: [
        { blockerId: a, blockedId: b },
        { blockerId: b, blockedId: a },
      ],
    },
  });

  return Boolean(record);
};

export const getBlockRelationship = async (viewerId, otherId) => {
  const viewer = Number(viewerId);
  const other = Number(otherId);
  if (!viewer || !other) return { blockedByMe: false, blockedMe: false };

  const records = await BlockedUser.findAll({
    where: {
      [Op.or]: [
        { blockerId: viewer, blockedId: other },
        { blockerId: other, blockedId: viewer },
      ],
    },
  });

  return {
    blockedByMe: records.some((r) => Number(r.blockerId) === viewer),
    blockedMe: records.some((r) => Number(r.blockerId) === other),
  };
};
