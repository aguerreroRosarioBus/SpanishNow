const { DataTypes: D } = require('sequelize');
const sequelize = require('../config/database');
// Per-teacher class settings. The row is also the teacher's schedule lock (CONTRATO.md §6.4).
module.exports = sequelize.define('TeacherClassSettings', {
  userId: { type: D.INTEGER, primaryKey: true },
  // Set by an admin with class_teachers.manage; null = the teacher neither takes inquiries nor sells classes.
  classesEnabledAt: D.DATE,
  acceptsInquiries: { type: D.BOOLEAN, allowNull: false, defaultValue: false },
  salesPausedAt: D.DATE,
  sessionBufferMinutes: { type: D.SMALLINT.UNSIGNED, allowNull: false, defaultValue: 10 },
  minLeadTimeHours: { type: D.SMALLINT.UNSIGNED, allowNull: false, defaultValue: 24 },
  // Horario de trabajo (W39), en hora de la docente: { 1: [['16:00','21:00']], … } con 1 = lunes. null = sin configurar.
  weeklyHours: D.JSON,
  daysOff: D.JSON,
  offerMinutes: { type: D.SMALLINT.UNSIGNED, allowNull: false, defaultValue: 30 },
  // Puede ofrecer Payoneer en sus paquetes y ofertas nuevas.
  payoneerEnabled: { type: D.BOOLEAN, allowNull: false, defaultValue: false },
  // Presentación en las pantallas de compra (W37).
  photoUrl: D.STRING(500),
  websiteUrl: D.STRING(300)
}, { tableName: 'teacher_class_settings', timestamps: true });
