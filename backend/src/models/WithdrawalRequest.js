const { DataTypes: D } = require('sequelize');
const sequelize = require('../config/database');
// Pedido de arrepentimiento de una compra. `code` es lo que recibe la persona para seguirlo.
module.exports = sequelize.define('WithdrawalRequest', {
  id: { type: D.INTEGER, primaryKey: true, autoIncrement: true },
  code: { type: D.STRING(16), allowNull: false, unique: true },
  email: { type: D.STRING(100), allowNull: false },
  detail: D.STRING(1000),
  locale: { type: D.STRING(5), allowNull: false }
}, { tableName: 'withdrawal_requests', timestamps: true, updatedAt: false });
