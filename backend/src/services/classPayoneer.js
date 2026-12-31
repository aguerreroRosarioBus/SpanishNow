// Cobro de paquetes con Payoneer. Payoneer no avisa a la plataforma: el alumno paga con un link de la docente, dice que pagó
// y las clases se acreditan solo cuando ella confirma que recibió el dinero. Nada de lo que hace el alumno acredita.
const { Op } = require('sequelize');
const sequelize = require('../config/database');
const { User, Conversation, ClassPackageTemplateVersion: Version, ClassOffer: Offer,
  ClassPackageOrder: Order, ClassPackagePurchase: Purchase, TeacherClassSettings, AuditLog } = require('../models');
const { frontendUrl } = require('../config/payments');
const { fail, invalid, only, validId, persistedSecond } = require('./legalDocuments');
const { payoneerNotice } = require('./emailTemplates');
const { sendMail } = require('./mailService');
const catalog = require('./classCatalog');
const offers = require('./classOffers');
const chat = require('./chatService');
const outbox = require('./outbox');

const EMAIL = 'email.payoneer';

/** Link de pago de Payoneer: https y de payoneer.com. */
function paymentUrl(value) {
  if (typeof value !== 'string' || value.length > 500) throw invalid(['payoneerUrl']);
  let url;
  try { url = new URL(value.trim()); } catch { throw invalid(['payoneerUrl']); }
  const known = url.hostname === 'payoneer.com' || url.hostname.endsWith('.payoneer.com');
  if (url.protocol !== 'https:' || !known || url.username || url.password || url.port || (url.pathname === '/' && !url.search)) throw invalid(['payoneerUrl']);
  return url.toString();
}

/** Cómo se paga una oferta, según eligió la docente. Con Payoneer el link es obligatorio. */
function chosenPayment(body) {
  const paymentMethod = body.paymentMethod === undefined ? 'hotmart' : body.paymentMethod;
  if (!['hotmart', 'payoneer', 'both'].includes(paymentMethod)) throw invalid(['paymentMethod']);
  if (paymentMethod === 'hotmart' && body.payoneerUrl != null) throw invalid(['payoneerUrl']);
  return { paymentMethod, payoneerUrl: paymentMethod === 'hotmart' ? null : paymentUrl(body.payoneerUrl) };
}

/** Cómo se paga hoy un paquete desde su enlace. Un link guardado para otro precio cobraría de más o de menos: se vuelve a Hotmart. */
function packagePayment(template, version, settings) {
  const usable = settings?.payoneerEnabled && template.payoneerUrl && template.payoneerAmount === version.priceAmount && template.payoneerCurrency === version.currency;
  return usable && template.paymentMethod !== 'hotmart' ? { paymentMethod: template.paymentMethod, payoneerUrl: template.payoneerUrl } : { paymentMethod: 'hotmart', payoneerUrl: null };
}

async function setPackagePayment(user, id, body) {
  if (user.role !== 'teacher') throw fail(403, 'forbidden');
  if (!only(body, ['paymentMethod', 'payoneerUrl', 'version']) || !Number.isInteger(body.version)) throw invalid(['version']);
  const { paymentMethod, payoneerUrl } = chosenPayment(body);
  return sequelize.transaction(async transaction => {
    const row = await catalog.owned(user, id, { transaction, lock: transaction.LOCK.UPDATE });
    if (row.teacherId !== user.id) throw fail(404, 'not_found');
    if (payoneerUrl && !(await TeacherClassSettings.findByPk(user.id, { transaction }))?.payoneerEnabled) throw fail(409, 'payment_method_unavailable');
    const current = row.currentVersionId ? await Version.findByPk(row.currentVersionId, { transaction }) : null;
    if (!current || current.version !== body.version) throw fail(409, 'version_conflict');
    await AuditLog.create({ actorId: user.id, action: 'class_package.payment_method', entityType: 'class_package_templates', entityId: row.id,
      data: { paymentMethod, payoneerUrl, previous: { paymentMethod: row.paymentMethod, payoneerUrl: row.payoneerUrl }, priceAmount: current.priceAmount, currency: current.currency } }, { transaction });
    await row.update({ paymentMethod, payoneerUrl, payoneerAmount: payoneerUrl ? current.priceAmount : null, payoneerCurrency: payoneerUrl ? current.currency : null }, { transaction });
    return catalog.present(row, { transaction });
  });
}

/** Avisa por correo y en el chat. Cada aviso lleva la hora: el alumno puede volver a decir que pagó. */
async function notify(kind, order, offer, transaction) {
  const stamp = Date.now();
  await chat.appendSystemMessage(offer.conversationId, { eventCode: `package_payoneer_${kind}`, offerId: offer.id, eventParams: { offerId: offer.id },
    dedupeKey: `order:${order.id}:payoneer_${kind}:${stamp}` }, { transaction });
  await email(kind, order.id, transaction, stamp);
}
async function email(kind, orderId, transaction, stamp = Date.now()) {
  await outbox.enqueue({ topic: EMAIL, aggregateType: 'class_package_orders', aggregateId: orderId,
    dedupeKey: `${EMAIL}:${orderId}:${kind}:${stamp}`, payload: { kind }, runAt: new Date() }, { transaction });
}

// Mismo orden de bloqueo que el resto del cobro: docente, conversación, oferta y orden.
async function locked(ref, work) {
  return sequelize.transaction(async transaction => {
    const lock = transaction.LOCK.UPDATE;
    await offers.teacherSettings(ref.offer.teacherId, transaction);
    await Conversation.findByPk(ref.offer.conversationId, { transaction, lock });
    const offer = await Offer.findByPk(ref.offer.id, { transaction, lock });
    const order = await Order.findByPk(ref.order.id, { transaction, lock });
    return work({ offer, order, transaction });
  });
}
async function teacherOrder(user, id) {
  if (user.role !== 'teacher' || !validId(id)) throw fail(404, 'not_found');
  const order = await Order.findOne({ where: { id, provider: 'payoneer' } });
  const offer = order && await Offer.findOne({ where: { id: order.offerId, teacherId: user.id } });
  if (!offer) throw fail(404, 'not_found');
  return { order, offer };
}
const present = order => require('./classCheckout').present(order);

/** La docente cambia el link de un pago pendiente, por ejemplo si venció. */
async function sendUrl(user, id, body) {
  if (!only(body, ['url'])) throw invalid(['payoneerUrl']);
  const url = paymentUrl(body.url);
  return locked(await teacherOrder(user, id), async ({ order, offer, transaction }) => {
    if (order.status !== 'pending') throw fail(409, 'offer_not_payable');
    // Con un pago avisado no se cambia el link: el alumno podría pagar dos veces.
    if (order.buyerReportedAt) throw fail(409, 'payoneer_payment_reported');
    if (offer.expiresAt <= new Date()) throw fail(409, 'offer_expired');
    if (order.payoneerUrl === url) return present(order);
    await order.update({ payoneerUrl: url }, { transaction });
    await offer.update({ payoneerUrl: url }, { transaction });
    await AuditLog.create({ actorId: user.id, action: 'payment.payoneer_link', entityType: 'class_package_orders', entityId: order.id, data: { url } }, { transaction });
    await notify('link', order, offer, transaction);
    return present(order);
  });
}

/** El alumno dice que ya pagó. Queda anotado y la oferta no vence mientras la docente lo comprueba. */
async function report(user, offerId) {
  const offer = await require('./classCheckout').buyerOffer(user, offerId);
  const order = await Order.findOne({ where: { offerId: offer.id, buyerId: user.id, provider: 'payoneer' }, order: [['id', 'DESC']] });
  if (!order) throw fail(404, 'not_found');
  return locked({ order, offer }, async ({ order: row, offer: current, transaction }) => {
    if (row.status === 'paid' || (row.status === 'pending' && row.buyerReportedAt)) return present(row);
    if (row.status !== 'pending' || !row.payoneerUrl) throw fail(409, 'offer_not_payable');
    if (current.expiresAt <= new Date()) throw fail(409, 'offer_expired');
    await row.update({ buyerReportedAt: persistedSecond(new Date()) }, { transaction });
    await notify('reported', row, current, transaction);
    return present(row);
  });
}

/** ¿Puede la docente confirmar este pago? También uno cerrado: el dinero puede llegar después de que venció la oferta. */
const confirmable = (order, offer) => order.provider === 'payoneer' && ['pending', 'failed'].includes(order.status) && offer.status !== 'paid';

async function confirm(user, id) {
  return locked(await teacherOrder(user, id), async ({ order, offer, transaction }) => {
    if (order.status === 'paid') return present(order);
    if (!confirmable(order, offer) || await Purchase.findOne({ where: { offerId: offer.id }, transaction })) throw fail(409, 'offer_not_payable');
    // Otro pago de la misma oferta ya recibido (por ejemplo, por Hotmart) lo resuelve primero administración.
    if (await Order.findOne({ where: { offerId: offer.id, id: { [Op.ne]: order.id }, status: 'paid_needs_review' }, transaction })) throw fail(409, 'offer_payment_in_review');
    const previousStatus = order.status;
    await order.update({ status: 'paid', paidAt: persistedSecond(new Date()), failedAt: null, reviewReason: null, reportedAmount: order.amount, reportedCurrency: order.currency }, { transaction });
    await require('./classPayments').grant(order, offer, transaction);
    await AuditLog.create({ actorId: user.id, action: 'payment.payoneer_confirmed', entityType: 'class_package_orders', entityId: order.id,
      data: { amount: order.amount, currency: order.currency, previousStatus, buyerReportedAt: order.buyerReportedAt } }, { transaction });
    return present(order);
  });
}

/** La docente no encuentra el pago avisado: el alumno puede volver a avisar, o la oferta se cierra si ya había vencido. */
async function notReceived(user, id) {
  return locked(await teacherOrder(user, id), async ({ order, offer, transaction }) => {
    if (order.status !== 'pending' || !order.buyerReportedAt) throw fail(409, 'offer_not_payable');
    await AuditLog.create({ actorId: user.id, action: 'payment.payoneer_not_received', entityType: 'class_package_orders', entityId: order.id, data: { buyerReportedAt: order.buyerReportedAt } }, { transaction });
    await order.update({ buyerReportedAt: null }, { transaction });
    await notify('not_received', order, offer, transaction);
    if (offer.expiresAt <= new Date()) {
      await offers.closePending(offer, 'expired', null, transaction, persistedSecond(new Date()));
      await order.reload({ transaction });
    }
    return present(order);
  });
}

const TO_TEACHER = ['reported', 'refund_approved'];
async function deliver(job, ctx = {}) {
  const kind = job.payload?.kind;
  const order = await Order.findByPk(job.aggregateId);
  const offer = order && await Offer.findByPk(order.offerId);
  if (!offer) return;
  const done = { action: 'payment.payoneer_email_delivered', entityType: job.aggregateType, entityId: job.aggregateId, reason: job.dedupeKey };
  if (await AuditLog.findOne({ where: done })) return;
  const [teacher, buyer] = await Promise.all([User.findByPk(offer.teacherId), User.findByPk(offer.buyerId)]);
  const [to, other] = TO_TEACHER.includes(kind) ? [teacher, buyer] : [buyer, teacher];
  if (!to || to.suspendedAt) return;
  if (ctx.stillOwned && !(await ctx.stillOwned())) return;
  await sendMail({ to: to.email, ...payoneerNotice({ kind, name: to.name, other: other?.name || '', locale: to.locale, amount: order.amount, currency: order.currency,
    packageName: to.locale === 'es' ? offer.snapshot.nameEs : offer.snapshot.nameEn,
    url: `${frontendUrl()}${TO_TEACHER.includes(kind) ? '/teacher/class-commerce?tab=sales' : `/class-offers/${offer.id}`}` }) });
  await AuditLog.create(done);
}
outbox.register(EMAIL, deliver);

module.exports = { paymentUrl, chosenPayment, packagePayment, setPackagePayment, sendUrl, report, confirmable, confirm, notReceived, email, deliver };
