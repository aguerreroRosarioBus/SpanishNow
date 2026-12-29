const { DataTypes: D } = require('sequelize');
const sequelize = require('../config/database');

// Cada vez que alguien pulsa «Comprar» en un curso de Hotmart: quién era, quién lo trajo y qué vio. Su `ref` viaja en el
// enlace de pago (`sck`) y vuelve en el aviso de Hotmart, así la compra se acredita a la persona correcta aunque pague con
// otro correo.
module.exports = sequelize.define('CourseCheckoutIntent', {
  id: { type: D.INTEGER, primaryKey: true, autoIncrement: true },
  ref: { type: D.STRING(64), allowNull: false, unique: true },
  courseId: { type: D.INTEGER, allowNull: false },
  userId: D.INTEGER,
  affiliateId: D.INTEGER,
  snapshotId: D.INTEGER,
  productId: { type: D.STRING(40), allowNull: false },
  amount: { type: D.INTEGER, allowNull: false },
  currency: { type: D.STRING(3), allowNull: false },
  // Primera venta que usó esta referencia.
  paymentId: D.STRING(255)
}, { tableName: 'course_checkout_intents', timestamps: true });
