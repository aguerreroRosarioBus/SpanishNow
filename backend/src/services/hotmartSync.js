// Revisión periódica por docente con la API conectada: recupera pagos y reembolsos cuyo aviso no llegó y vuelve a comparar
// los paquetes con Hotmart. No acredita por su cuenta: arma el mismo aviso que habría mandado Hotmart y lo pasa por
// classPayments.handleEvent, así un pago recuperado y su aviso tardío nunca acreditan dos veces.
const { Op } = require('sequelize');
const sequelize = require('../config/database');
const { TeacherHotmartConnection: Connection, ClassPackageOrder: Order, ClassOffer: Offer, PaymentProviderEvent: Event } = require('../models');
const connection = require('./hotmartApiConnection');
const offerCheck = require('./hotmartOfferCheck');
const payments = require('./classPayments');
const rateLimit = require('./rateLimit');
const outbox = require('./outbox');

const TOPIC = 'hotmart.sync';
const HOUR = 3600000;
const WATCH_DAYS = 120; // cubre garantía y contracargos
const EVENTS = { APPROVED: 'PURCHASE_APPROVED', COMPLETE: 'PURCHASE_COMPLETE', REFUNDED: 'PURCHASE_REFUNDED', CHARGEBACK: 'PURCHASE_CHARGEBACK', PARTIALLY_REFUNDED: 'PURCHASE_REFUNDED' };
const PAID = ['APPROVED', 'COMPLETE'];
const group = status => (PAID.includes(status) ? 'paid' : status);

/** Un trabajo por docente y por hora: la clave única evita cadenas duplicadas aunque se reconecte la cuenta. */
function schedule(teacherId, now = new Date()) {
  const slot = Math.floor(now.getTime() / HOUR) + 1;
  return outbox.enqueue({ topic: TOPIC, aggregateType: 'users', aggregateId: teacherId, dedupeKey: `${TOPIC}:${teacherId}:${slot}`, payload: {}, runAt: new Date(slot * HOUR) });
}

function bodyFrom(sale, status, price) {
  const { purchase } = sale;
  return { id: `api:${purchase.transaction}:${status}`, event: EVENTS[status], data: {
    product: { id: sale.product?.id }, buyer: { email: sale.buyer?.email },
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

const run = teacherId => connection.use(teacherId, async (api, token) => {
  const result = await recover(teacherId, api, token);
  await offerCheck.verifyAll(teacherId, api, token);
  return result;
});

/** Botón «Buscar pagos ahora». El límite cuida el cupo de consultas de la cuenta de Hotmart. */
async function runNow(teacherId) {
  await sequelize.transaction(transaction => rateLimit.hit({ bucketKey: `hotmart-sync:${teacherId}`, windowMs: HOUR, limit: 10, scope: 'hotmart_sync' }, { transaction }));
  return run(teacherId);
}

outbox.register(TOPIC, async job => {
  const row = await Connection.findByPk(job.aggregateId, { attributes: ['apiCredentials'] });
  if (!row?.apiCredentials) return; // desconectada: la cadena termina acá
  await schedule(job.aggregateId); // primero la próxima: un fallo de hoy no corta las siguientes
  try { await run(job.aggregateId); } catch (error) { if (!error.rejected) throw error; } // rechazada: ya quedó marcada para la docente
});

module.exports = { TOPIC, schedule, recover, run, runNow };
