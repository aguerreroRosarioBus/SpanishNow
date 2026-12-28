const { DataTypes: D } = require('sequelize');
const sequelize = require('../config/database');

module.exports = sequelize.define('TeacherHotmartConnection', {
  teacherId: { type: D.INTEGER, primaryKey: true, references: { model: 'users', key: 'id' } },
  publicId: { type: D.UUID, allowNull: false, unique: true },
  activeDigest: D.STRING(64),
  pendingDigest: D.STRING(64),
  verifiedAt: D.DATE,
  classActiveDigest: D.STRING(64),
  classPendingDigest: D.STRING(64),
  classVerifiedAt: D.DATE,
  // API de Hotmart (consulta): credenciales y token cifrados; nunca salen del servidor.
  apiCredentials: D.TEXT,
  apiToken: D.TEXT,
  apiTokenExpiresAt: D.DATE,
  apiStatus: D.STRING(20),
  apiAccount: D.STRING(254),
  apiCheckedAt: D.DATE
}, { tableName: 'teacher_hotmart_connections', timestamps: true });
