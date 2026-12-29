const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

// A purchase of a course. One row per checkout session.
const Order = sequelize.define('Order', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  courseId: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'courses', key: 'id' } },
  // Known only once the payment is confirmed (anonymous buyers).
  userId: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'users', key: 'id' } },
  // Null until the payment provider reports the buyer's email (anonymous buyers).
  email: { type: DataTypes.STRING(255), allowNull: true },
  // In cents.
  amount: { type: DataTypes.INTEGER, allowNull: false },
  currency: { type: DataTypes.STRING(3), allowNull: false },
  status: { type: DataTypes.ENUM('pending', 'paid', 'refunded', 'failed'), allowNull: false, defaultValue: 'pending' },
  // 'coupon': a 100 % discount, fulfilled without a payment provider. 'hotmart': paid on Hotmart, created by its webhook.
  provider: { type: DataTypes.ENUM('stripe', 'fake', 'coupon', 'hotmart'), allowNull: false },
  providerSessionId: { type: DataTypes.STRING(255), allowNull: false, unique: true },
  providerPaymentId: { type: DataTypes.STRING(255), allowNull: true },
  // Venta que la docente tiene que mirar: buyer_is_teacher, duplicate_purchase, amount_differs o partial_refund.
  reviewReason: { type: DataTypes.STRING(40), allowNull: true },
  // Producto de Hotmart de la venta, para volver a consultarla aunque el curso cambie de producto.
  hotmartProductId: { type: DataTypes.STRING(40), allowNull: true },
  // La migración 20261229 ajustó sus importes a la unidad mínima de la moneda.
  amountRescaled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  paidAt: { type: DataTypes.DATE, allowNull: true },
  couponId: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'coupons', key: 'id' } },
  // Price of the course before the coupon, in cents (null in orders that predate coupons). amount = originalAmount - discountAmount.
  originalAmount: { type: DataTypes.INTEGER, allowNull: true },
  discountAmount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  // Cumulative money returned, in cents (<= amount). The status becomes 'refunded' when all of it was returned.
  refundedAmount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  refundedAt: { type: DataTypes.DATE, allowNull: true },
  // Stripe's charge.receipt_url, when the provider gives one.
  receiptUrl: { type: DataTypes.STRING(500), allowNull: true },
  // Affiliate that brought the buyer (set when the checkout starts). The commission is computed when the order is fulfilled.
  affiliateId: { type: DataTypes.INTEGER, allowNull: true, references: { model: 'affiliates', key: 'id' } },
  // Affiliate's percentage at the time the order was fulfilled (kept so refunds recompute the commission with the same one).
  commissionPercent: { type: DataTypes.INTEGER, allowNull: true },
  // In cents, same currency as the order: floor((amount - refundedAmount) * commissionPercent / 100).
  commissionAmount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  // 'none': no commission (not fulfilled yet, 100 % coupon, self-referral). 'void': the order was fully refunded.
  commissionStatus: { type: DataTypes.ENUM('none', 'pending', 'void'), allowNull: false, defaultValue: 'none' }
}, {
  timestamps: true,
  tableName: 'orders'
});

module.exports = Order;
