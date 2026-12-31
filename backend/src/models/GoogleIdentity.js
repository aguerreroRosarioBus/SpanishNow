const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');
module.exports = sequelize.define('GoogleIdentity', {
  subject: { type: DataTypes.STRING(64), primaryKey: true },
  userId: { type: DataTypes.INTEGER, allowNull: false, unique: true }
}, { tableName: 'google_identities', timestamps: false });
