// Revisión periódica por docente con la API conectada: recupera pagos y reembolsos cuyo aviso no llegó y vuelve a comparar
// paquetes y cursos con Hotmart. No acredita por su cuenta: arma el mismo aviso que habría mandado Hotmart y lo pasa por
// classPayments.handleEvent (paquetes) o hotmartService.handleCourseEvent (cursos), así un pago recuperado y su aviso
// tardío nunca acreditan dos veces.
const { Op } = require('sequelize');
const sequelize = require('../config/database');
const { TeacherHotmartConnection: Connection, ClassPackageOrder: Order, ClassOffer: Offer, PaymentProviderEvent: Event, Order: CourseOrder, CourseCheckoutIntent: Intent, Course, OutboxJob: Job } = require('../models');
const courses = require('./hotmartService');
const courseHotmart = require('./courseHotmart');
const connection = require('./hotmartApiConnection');
const offerCheck = require('./hotmartOfferCheck');
const payments = require('./classPayments');
const rateLimit = require('./rateLimit');
const outbox = require('./outbox');

const TOPIC = 'hotmart.sync';
const HOUR = 3600000;
const EVERY = 10 * 60000; // cada cuánto se buscan pagos sin aviso
const KEEP_DONE_MS = 48 * HOUR;
const CONFIRM_WINDOW_MS = 48 * HOUR; // hasta cuándo se le pregunta a Hotmart por una compra recién empezada
const WATCH_DAYS = 120; // cubre garantía y contracargos
const EVENTS = { APPROVED: 'PURCHASE_APPROVED', COMPLETE: 'PURCHASE_COMPLETE', REFUNDED: 'PURCHASE_REFUNDED', CHARGEBACK: 'PURCHASE_CHARGEBACK', PARTIALLY_REFUNDED: 'PURCHASE_REFUNDED' };
const PAID = ['APPROVED', 'COMPLETE'];
const group = status => (PAID.includes(status) ? 'paid' : status);

/** Un trabajo por docente cada 10 minutos: la clave única evita cadenas duplicadas aunque se reconecte la cuenta. */
function schedule(teacherId, now = new Date()) {
  const slot = Math.floor(now.getTime() / EVERY) + 1;
  // La comparación de productos, precios y enlaces no apura: una vez por hora.
  const verify = (slot * EVERY) % HOUR === 0;
  return outbox.enqueue({ topic: TOPIC, aggregateType: 'users', aggregateId: teacherId, dedupeKey: `${TOPIC}:${teacherId}:${slot}`, payload: { verify }, runAt: new Date(slot * EVERY),
    // La siguiente vuelta ya es el reintento: con los ocho habituales, un fallo que dura apilaría decenas de trabajos.
    maxAttempts: 2 });
}

function bodyFrom(sale, status, price) {
  const { purchase } = sale;
  return { id: `api:${purchase.transaction}:${status}`, event: EVENTS[status], data: {
    product: { id: sale.product?.id }, buyer: { email: sale.buyer?.email, name: sale.buyer?.name },
    purchase: { transaction: purchase.transaction, status, approved_date: purchase.approved_date,
      // «base» es el precio de la oferta; el total del historial incluye recargos y no sirve para comparar.
      ...(price ? { price: { value: price.base?.value, currency_value: price.base?.currency_code } } : {}),
      offer: { code: purchase.offer?.code, ...(price?.coupon?.code ? { coupon_code: price.coupon.code } : {}) },
      origin: { sck: purchase.tracking?.source_sck } }
  } };
}

async function recover(teacherId, api, token) {
  const orders = await Order.findAll({ where: { provider: 'hotmart', status: { [Op.ne]: 'refunded' }, createdAt: { [Op.gt]: new Date(Date.now() - WATCH_DAYS * 24 * HOUR) } },
    include: [{ association: 'offer', where: { teacherId }, attributes: ['id', 'hotmartProductId'] }] });
  const result = { reviewed: orders.length, recovered: 0, needsReview: 0 };
  const byProduct = new Map();
  for (const order of orders) byProduct.set(order.offer.hotmartProductId, [...(byProduct.get(order.offer.hotmartProductId) || []), order]);
  let failure = null;
  for (const [productId, watched] of byProduct) {
    const byRef = new Map(watched.map(order => [order.checkoutRef, order]));
    const range = { product_id: productId, start_date: Math.min(...watched.map(order => order.createdAt.getTime())) - 24 * HOUR, end_date: Date.now() };
    // Sin filtro de estado Hotmart devuelve solo aprobadas y completas. Los pagos van antes que los reembolsos.
    for (const transaction_status of [undefined, 'PARTIALLY_REFUNDED', 'REFUNDED', 'CHARGEBACK']) {
      for (const sale of await api.sales(token, { ...range, transaction_status })) {
        const status = sale.purchase?.status, transaction = sale.purchase?.transaction, order = byRef.get(sale.purchase?.tracking?.source_sck);
        if (!order || !transaction || !EVENTS[status]) continue;
        // Si ya entró un aviso equivalente, una decisión tomada a mano sobre él no se vuelve a abrir.
        const seen = await Event.findAll({ where: { orderId: order.id, providerTransactionId: transaction }, attributes: ['payload'] });
        if (seen.some(event => group(event.payload?.status) === group(status))) continue;
        try {
          const price = PAID.includes(status) ? (await api.priceDetails(token, { transaction })).find(item => item.transaction === transaction) || {} : null;
          const outcome = await payments.handleEvent(bodyFrom(sale, status, price), { connectionId: order.hotmartConnectionId ?? null, teacherId, reconciled: true });
          if (outcome.needsReview) result.needsReview += 1;
          else if (outcome.handled && !outcome.replayed) result.recovered += 1;
        } catch (error) {
          if (error.rejected || error.retryAt) throw error;
          failure = error; // una venta con problemas no frena la recuperación de las demás
        }
      }
    }
  }
  if (failure) throw failure;
  return result;
}

// Cursos: ventas que salieron de un «Comprar» nuestro (su referencia), que ya tienen orden, o hechas directo en Hotmart
// sobre el producto vinculado desde que se vinculó. Nunca ventas anteriores: a esos compradores no se les escribe solos.
const myCourse = teacherId => ({ association: 'course', where: { teacherId }, attributes: ['id', 'hotmartProductId'] });
const soldAt = purchase => Number(purchase?.approved_date || purchase?.order_date) || 0;

/** Pasa una venta del historial por el mismo camino que su aviso. */
async function deliver(teacherId, api, token, sale) {
  const { status, transaction } = sale.purchase;
  const price = PAID.includes(status) ? (await api.priceDetails(token, { transaction })).find(item => item.transaction === transaction) : null;
  const body = bodyFrom(sale, status, price);
  if (PAID.includes(status) && !price) body.data.purchase.price = { value: sale.purchase.price?.value, currency_value: sale.purchase.price?.currency_code };
  return courses.handleCourseEvent(body, teacherId);
}

async function recoverCourses(teacherId, api, token, result) {
  const horizon = Date.now() - WATCH_DAYS * 24 * HOUR;
  const since = { [Op.gt]: new Date(horizon) };
  const mine = myCourse(teacherId);
  const intents = await Intent.findAll({ where: { createdAt: since }, include: [mine] });
  const orders = await CourseOrder.findAll({ where: { provider: 'hotmart', createdAt: since }, include: [mine] });
  result.reviewed += orders.filter(order => order.status !== 'refunded').length;

  // Desde cuándo mirar cada producto de Hotmart (numérico: la consulta de ventas no admite otro).
  const starts = new Map();
  const watch = (productId, time) => {
    if (/^\d+$/.test(String(productId || ''))) starts.set(String(productId), Math.min(starts.get(String(productId)) ?? Infinity, time));
  };
  for (const intent of intents) watch(intent.productId, intent.createdAt.getTime());
  for (const order of orders) watch(order.hotmartProductId || order.course.hotmartProductId, order.createdAt.getTime());
  // Desde cuándo se aceptan compras hechas por fuera de SpanishNow, por producto vinculado.
  const linked = new Map();
  const onSale = await Course.findAll({ where: { teacherId, hotmartProductId: { [Op.ne]: null }, hotmartLinkedAt: { [Op.ne]: null } } });
  for (const course of onSale.filter(courses.isHotmartCourse)) {
    linked.set(String(course.hotmartProductId), course.hotmartLinkedAt.getTime());
    watch(course.hotmartProductId, Math.max(course.hotmartLinkedAt.getTime(), horizon));
  }

  const refs = new Set(intents.map(intent => intent.ref));
  let failure = null;
  for (const [productId, start] of starts) {
    const range = { product_id: productId, start_date: start - 24 * HOUR, end_date: Date.now() };
    for (const transaction_status of [undefined, 'PARTIALLY_REFUNDED', 'REFUNDED', 'CHARGEBACK']) {
      for (const sale of await api.sales(token, { ...range, transaction_status })) {
        const status = sale.purchase?.status, transaction = sale.purchase?.transaction;
        if (!transaction || !EVENTS[status]) continue;
        const known = await CourseOrder.findOne({ where: { provider: 'hotmart', providerPaymentId: String(transaction) }, include: [mine] });
        const direct = PAID.includes(status) && linked.has(String(sale.product?.id)) && soldAt(sale.purchase) >= linked.get(String(sale.product?.id));
        if (!known && !direct && !refs.has(sale.purchase.tracking?.source_sck)) continue;
        if (PAID.includes(status) && known && known.status !== 'pending') continue;
        if (!PAID.includes(status) && (known?.status === 'refunded' || (status === 'PARTIALLY_REFUNDED' && known?.reviewReason === 'partial_refund'))) continue;
        try {
          const outcome = await deliver(teacherId, api, token, sale);
          if (outcome.handled && !outcome.alreadyPaid) result.recovered += 1;
        } catch (error) {
          if (error.rejected || error.retryAt) throw error;
          failure = error;
        }
      }
    }
  }
  if (failure) throw failure;
  return result;
}

/**
 * Quien acaba de pagar está esperando y el aviso no llegó: se le pregunta a Hotmart por esa compra. La referencia es la
 * que viajó en su enlace de pago; no devuelve nada a quien llama, y tiene límites para cuidar el cupo de la cuenta.
 */
async function confirmPurchase(ref) {
  const intent = await Intent.findOne({ where: { ref: String(ref), createdAt: { [Op.gt]: new Date(Date.now() - CONFIRM_WINDOW_MS) } } });
  if (!intent || intent.paymentId || !/^\d+$/.test(intent.productId)) return;
  const course = await Course.findByPk(intent.courseId, { attributes: ['teacherId'] });
  const row = course && await Connection.findByPk(course.teacherId, { attributes: ['apiCredentials'] });
  if (!row?.apiCredentials) return;
  await sequelize.transaction(async transaction => {
    await rateLimit.hit({ bucketKey: `hotmart-confirm:${intent.id}`, windowMs: HOUR, limit: 8, scope: 'hotmart_confirm' }, { transaction });
    await rateLimit.hit({ bucketKey: `hotmart-confirm-teacher:${course.teacherId}`, windowMs: HOUR, limit: 300, scope: 'hotmart_confirm' }, { transaction });
  });
  await connection.use(course.teacherId, async (api, token) => {
    const range = { product_id: intent.productId, start_date: intent.createdAt.getTime() - 24 * HOUR, end_date: Date.now() };
    for (const sale of await api.sales(token, range)) {
      const { transaction, status, tracking } = sale.purchase || {};
      if (tracking?.source_sck !== intent.ref || !transaction || !PAID.includes(status)) continue;
      const known = await CourseOrder.findOne({ where: { provider: 'hotmart', providerPaymentId: String(transaction) }, attributes: ['status'] });
      if (!known || known.status === 'pending') await deliver(course.teacherId, api, token, sale);
    }
  });
}

const run = (teacherId, { verify = true } = {}) => connection.use(teacherId, async (api, token) => {
  const result = await recoverCourses(teacherId, api, token, await recover(teacherId, api, token));
  if (verify) {
    await offerCheck.verifyAll(teacherId, api, token);
    await courseHotmart.verifyAll(teacherId, api, token);
  }
  return result;
});

/** Botón «Buscar pagos ahora». El límite cuida el cupo de consultas de la cuenta de Hotmart. */
async function runNow(teacherId) {
  await sequelize.transaction(transaction => rateLimit.hit({ bucketKey: `hotmart-sync:${teacherId}`, windowMs: HOUR, limit: 10, scope: 'hotmart_sync' }, { transaction }));
  return run(teacherId);
}

outbox.register(TOPIC, async job => {
  const row = await Connection.findByPk(job.aggregateId, { attributes: ['apiCredentials', 'apiStatus'] });
  if (!row?.apiCredentials) return; // desconectada: la cadena termina acá
  await schedule(job.aggregateId); // primero la próxima: un fallo de hoy no corta las siguientes
  await Job.destroy({ where: { topic: TOPIC, aggregateId: job.aggregateId, status: { [Op.in]: ['done', 'failed', 'cancelled'] }, updatedAt: { [Op.lt]: new Date(Date.now() - KEEP_DONE_MS) } } });
  const verify = job.payload?.verify !== false;
  // Con las claves rechazadas solo se vuelve a probar en la revisión de cada hora (una vuelta sin nada que consultar
  // las daría por buenas sin haber preguntado).
  if (!verify && row.apiStatus === 'rejected') return;
  try { await run(job.aggregateId, { verify }); } catch (error) { if (!error.rejected) throw error; } // rechazada: ya quedó marcada para la docente
});

module.exports = { TOPIC, EVERY, schedule, recover, recoverCourses, confirmPurchase, run, runNow };
