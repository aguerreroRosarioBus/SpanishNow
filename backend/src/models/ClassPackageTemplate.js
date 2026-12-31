const { DataTypes: D } = require('sequelize');
const sequelize = require('../config/database');
// A teacher's package in the catalog. Its terms live in immutable versions; editing = new version.
module.exports = sequelize.define('ClassPackageTemplate', {
  id: { type: D.INTEGER, primaryKey: true, autoIncrement: true },
  teacherId: { type: D.INTEGER, allowNull: false },
  templateKey: { type: D.STRING(64), allowNull: false },
  status: { type: D.ENUM('draft', 'active', 'paused', 'archived'), allowNull: false, defaultValue: 'draft' },
  currentVersionId: D.INTEGER,
  // Última comparación con la oferta de Hotmart (services/hotmartOfferCheck.js); vale solo para su versionId.
  hotmartCheck: D.JSON,
  // Cómo se paga al comprar desde el enlace público; en una oferta del chat es solo la opción inicial.
  paymentMethod: { type: D.ENUM('hotmart', 'payoneer', 'both'), allowNull: false, defaultValue: 'hotmart' },
  // Link fijo de Payoneer y el precio con el que se guardó: si el precio cambia, deja de usarse.
  payoneerUrl: D.STRING(500), payoneerAmount: D.INTEGER, payoneerCurrency: D.CHAR(3)
}, { tableName: 'class_package_templates', timestamps: true });
