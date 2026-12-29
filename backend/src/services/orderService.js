// Orders: fulfilment of a paid order (shared by the Stripe webhook and the fake payment mode).
const { Op, QueryTypes, Transaction } = require('sequelize');
const sequelize = require('../config/database');
const { Order, Enrollment, Course, User, LessonProgress, LessonAnswer, LessonReinforcement, UnitQuizAttempt, Certificate } = require('../models');
const { findOrCreateStudent, normalizeEmail } = require('./accounts');
const { createToken } = require('./passwordTokens');
const { sendMail } = require('./mailService');
const templates = require('./emailTemplates');
const { CouponError } = require('./couponService');
const affiliates = require('./affiliateService');
const { notifySaleReview } = require('./saleReview');

// READ COMMITTED: tras tomar el cerrojo del comprador, las lecturas ven lo que otra entrega ya confirmó.
const isolation = { isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED };
// Dos pagos de la misma persona que llegan a la vez se ordenan por este cerrojo.
const lockBuyer = (id, transaction) => User.findByPk(id, { attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE });

/**
 * Marks the order paid, gives the buyer access and emails them. Safe to call any number of times for the same order
 * (webhook retries, duplicated events, concurrent deliveries): only the first call does anything.
 *   1. already paid -> nothing
 *   2. finds the buyer: the account that pressed "Buy" (`payment.userId`), else by email, else a new student
 *   3. creates the enrollment (source 'purchase'), never a second one. An email of a teacher account gets no enrollment:
 *      the order is flagged 'buyer_is_teacher'. A second paid order of the same course is flagged 'duplicate_purchase'.
 *   4. marks the order paid and stores the receipt link when the provider gave one
 *   5. fixes the affiliate's commission, if the order came through one (see affiliateService.recordCommission)
 *   6. counts the coupon use (once per order: only the call that marks it paid gets here)
 *   7. confirmation email (with a set-password link when the account is new) and, when the order is flagged, a notice to
 *      the teacher who owns the course
 * `payment` may carry what the provider reported: { email, name, paymentId, receiptUrl, userId }. `email` is who paid; it
 * can differ from the account's email when `userId` is given.
 * `strictCoupon`: refuse (CouponError, nothing saved) when the coupon has no uses left. Used for orders that are fulfilled
 * in the same request that created them (100 % discount). A purchase already paid at the provider is always honoured
 * (the use is counted only while below maxRedemptions).
 * A refunded order is never fulfilled again (replayed webhooks).
 * Returns { order, alreadyPaid, user, enrollment, userCreated, emailSent }.
 */
async function fulfillOrder(orderOrId, payment = {}, { strictCoupon = false } = {}) {
  const orderId = typeof orderOrId === 'object' ? orderOrId.id : orderOrId;

  const outcome = await sequelize.transaction(isolation, async transaction => {
    // The row lock serializes concurrent fulfilments of the same order.
    const order = await Order.findByPk(orderId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!order) throw new Error(`Order ${orderId} not found`);
    if (order.status === 'paid' || order.status === 'refunded') return { order, alreadyPaid: true };

    const email = normalizeEmail(payment.email || order.email);
    if (!email) throw new Error(`Order ${order.id} has no buyer email`);

    let user = payment.userId ? await User.findOne({ where: { id: payment.userId, role: 'student' }, transaction }) : null;
    let userCreated = false;
    if (!user) ({ user, created: userCreated } = await findOrCreateStudent({ email, name: payment.name }, { transaction }));
    await lockBuyer(user.id, transaction);

    let enrollment = null;
    let reviewReason = order.reviewReason;
    if (user.role !== 'student') {
      reviewReason = 'buyer_is_teacher';
    } else {
      const paidBefore = await Order.count({
        where: { id: { [Op.ne]: order.id }, courseId: order.courseId, userId: user.id, status: 'paid', amount: { [Op.gt]: 0 } }, transaction
      });
      [enrollment] = await Enrollment.findOrCreate({
        where: { studentId: user.id, courseId: order.courseId },
        defaults: { studentId: user.id, courseId: order.courseId, source: 'purchase', orderId: order.id },
        transaction
      });
      if (order.amount > 0 && (paidBefore || enrollment.source === 'hotmart_import')) reviewReason = 'duplicate_purchase';
      if (!enrollment.orderId) await enrollment.update({ orderId: order.id }, { transaction });
    }

    await order.update({
      status: 'paid',
      paidAt: new Date(),
      userId: user.id,
      email,
      reviewReason,
      providerPaymentId: payment.paymentId || order.providerPaymentId,
      receiptUrl: payment.receiptUrl ? String(payment.receiptUrl).slice(0, 500) : order.receiptUrl
    }, { transaction });

    // Commission of the affiliate (if any), with the percentage of today, in the same transaction as the payment.
    await affiliates.recordCommission(order, [email, user.email], transaction);

    if (order.couponId) {
      // One atomic statement: the limit is checked and the use counted without a read-modify-write race.
      const [, used] = await sequelize.query(
        'UPDATE coupons SET redemptions = redemptions + 1 WHERE id = ? AND (maxRedemptions IS NULL OR redemptions < maxRedemptions)',
        { replacements: [order.couponId], type: QueryTypes.UPDATE, transaction }
      );
      if (strictCoupon && !used) throw new CouponError('coupon_exhausted', 'This coupon has no uses left');
    }

    // The invite token is created with the order, so it exists exactly when the email below is sent.
    const inviteToken = userCreated ? await createToken(user, 'invite', { transaction }) : null;
    return { order, alreadyPaid: false, user, enrollment, userCreated, inviteToken };
  });

  if (outcome.alreadyPaid) return { order: outcome.order, alreadyPaid: true };

  // Outside the transaction: a mail failure must not undo a payment that already happened.
  let emailSent = false;
  if (outcome.enrollment) {
    try {
      const course = await Course.findByPk(outcome.order.courseId);
      await sendMail({
        to: outcome.user.email,
        ...templates.purchaseConfirmation({
          name: outcome.user.name, course, amount: outcome.order.amount, currency: outcome.order.currency, inviteToken: outcome.inviteToken, locale: outcome.user.locale
        })
      });
      emailSent = true;
    } catch (error) {
      console.error(`Purchase email for order ${outcome.order.id} failed:`, error.message);
    }
  }
  if (outcome.order.reviewReason) await notifySaleReview(outcome.order);
  return { order: outcome.order, alreadyPaid: false, user: outcome.user, enrollment: outcome.enrollment, userCreated: outcome.userCreated, emailSent };
}

/** Deletes an enrolment with the student's progress in it (same effect as the teacher removing the student). */
async function removeEnrollment(enrollment, transaction) {
  const rows = await LessonProgress.findAll({ where: { enrollmentId: enrollment.id }, attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE });
  const ids = rows.map(row => row.id);
  if (ids.length) {
    await LessonAnswer.destroy({ where: { lessonProgressId: ids }, transaction });
    await LessonReinforcement.destroy({ where: { lessonProgressId: ids }, transaction });
    await LessonProgress.destroy({ where: { id: ids }, transaction });
  }
  await UnitQuizAttempt.destroy({ where: { enrollmentId: enrollment.id }, transaction });
  await Certificate.destroy({ where: { enrollmentId: enrollment.id }, transaction });
  await enrollment.destroy({ transaction });
}

/**
 * Records that money of an order was returned. Idempotent and monotonic: `refundedAmount` is the CUMULATIVE amount the
 * provider reports (never an increment), so a replayed or out-of-order event cannot make the total grow or shrink.
 *   - partial (refundedAmount < order.amount): only the amount is stored; the order stays 'paid' and keeps its access
 *   - total (`full`, or refundedAmount >= amount): status 'refunded' and, with `revokeAccess`, the enrolment this order
 *     created (source 'purchase' and orderId = this order) is removed. Enrolments from other sources are never touched.
 *   - `closePending`: an order that never got paid is closed as 'refunded' instead of answering 'not_paid'. It happens
 *     under the same row lock as fulfillOrder, so a simultaneous payment either wins and is refunded or gives no access.
 * Returns { applied, reason?, order, status, accessRevoked }. `applied` is false when nothing changed.
 */
async function registerRefund(orderId, options) {
  const result = await applyRefund(orderId, options);
  // Fuera de la transacción: un correo que falla no deshace el reembolso. Solo se avisa cuando se quitó el acceso, una vez.
  if (result.applied && result.accessRevoked > 0 && result.order.userId) await notifyRefund(result.order);
  return result;
}

async function notifyRefund(order) {
  try {
    const [user, course] = await Promise.all([User.findByPk(order.userId), Course.findByPk(order.courseId)]);
    if (!user || !course) return;
    await sendMail({ to: user.email, ...templates.purchaseRefunded({ name: user.name, course, amount: order.amount, currency: order.currency, locale: user.locale }) });
  } catch (error) {
    console.error(`Refund email for order ${order.id} failed:`, error.message);
  }
}

async function applyRefund(orderId, { refundedAmount = 0, full = false, revokeAccess = true, closePending = false } = {}) {
  return sequelize.transaction(isolation, async transaction => {
    const order = await Order.findByPk(orderId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!order) return { applied: false, reason: 'not_found' };
    if (order.status !== 'paid' && order.status !== 'refunded') {
      if (!closePending) return { applied: false, reason: 'not_paid', order };
      await order.update({ status: 'refunded', refundedAmount: order.amount, refundedAt: new Date() }, { transaction });
      return { applied: true, order, total: true, accessRevoked: 0 };
    }
    if (order.status === 'refunded') return { applied: false, reason: 'already_refunded', order };

    const returned = Math.min(order.amount, Math.max(order.refundedAmount, Number(refundedAmount) || 0));
    const total = full || (order.amount > 0 && returned >= order.amount);
    const amount = total ? order.amount : returned;
    if (!total && amount === order.refundedAmount) return { applied: false, reason: 'unchanged', order };

    await order.update({ refundedAmount: amount, refundedAt: new Date(), ...(total ? { status: 'refunded' } : {}) }, { transaction });
    // The affiliate's commission follows the cumulative refunded amount (void on a total refund), so replays give the same result.
    await affiliates.adjustForRefund(order, { total }, transaction);

    let accessRevoked = 0;
    if (total && revokeAccess) {
      if (order.userId) await lockBuyer(order.userId, transaction);
      // Pagó dos veces y se devuelve uno: el acceso sigue, respaldado por el otro pago.
      const other = order.userId ? await Order.findOne({
        where: { id: { [Op.ne]: order.id }, courseId: order.courseId, userId: order.userId, status: 'paid' }, order: [['id', 'ASC']], transaction
      }) : null;
      const enrollments = await Enrollment.findAll({ where: { orderId: order.id, source: 'purchase' }, transaction, lock: transaction.LOCK.UPDATE });
      for (const enrollment of enrollments) {
        if (other) await enrollment.update({ orderId: other.id }, { transaction });
        else { await removeEnrollment(enrollment, transaction); accessRevoked += 1; }
      }
    }
    return { applied: true, order, total, accessRevoked };
  });
}

module.exports = { fulfillOrder, registerRefund, removeEnrollment };
