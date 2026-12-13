import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';

const BlockedUser = sequelize.define(
  'BlockedUser',
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    blockerId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: 'Users',
        key: 'id',
      },
    },
    blockedId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: 'Users',
        key: 'id',
      },
    },
    createdAt: {
      type: DataTypes.DATE,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    updatedAt: false,
    indexes: [
      {
        fields: ['blockerId', 'blockedId'],
        unique: true,
      },
    ],
  }
);

export default BlockedUser;
