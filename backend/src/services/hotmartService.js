// Courses sold on Hotmart: the checkout link "Buy now" opens, and the purchase webhook (version 2.0.0) that gives access.
// Hotmart charges the buyer; SpanishNow only learns about the purchase here and fulfils it like any other order.
const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const { Op } = require('sequelize');
const sequelize = require('../config/database');
const { Course, Order, User, TeacherHotmartConnection, CourseCheckoutIntent, CourseCheckoutSnapshot } = require('../models');
const { fulfillOrder, registerRefund } = require('./orderService');
const { normalizeEmail, isValidEmail } = require('./accounts');
const { PaymentError } = require('./paymentService');
const { notifySaleReview } = require('./saleReview');
const { amountOf } = require('./classPayments');

const FULFIL_EVENTS = new Set(['PURCHASE_APPROVED', 'PURCHASE_COMPLETE']);
const REFUND_EVENTS = new Set(['PURCHASE_REFUNDED', 'PURCHASE_CHARGEBACK']);
const CHECKOUT_HOSTS = new Set(['pay.hotmart.com', 'go.hotmart.com']);
const PRODUCT_PATTERN = /^[A-Za-z0-9-]{1,40}$/;
// Referencia propia de cada compra; no coincide con la de los paquetes (32 caracteres hexadecimales).
const REF_PATTERN = /^crs[0-9a-f]{30}$/;

const isHotmartCourse = course => Boolean(course && course.hotmartCheckoutUrl);

/** Course fields of a PUT body: { values } or { error, status? }. '' or null clears a field. */
async function parseCourseFields(body, course, { transaction } = {}) {
  const has = key => body[key] !== undefined;
  if (!has('hotmartProductId') && !has('hotmartCheckoutUrl') && !has('hotmartOwnAccount')) return { values: {} };
  const values = {};
  const text = key => (body[key] === null ? '' : String(body[key]).trim());

  if (has('hotmartProductId')) {
    const id = text('hotmartProductId');
    if (id && !PRODUCT_PATTERN.test(id)) return { error: 'hotmartProductId must be the Hotmart product id (letters, numbers and hyphens)' };
    if (id) {
      const read = transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {};
      const other = await Course.findOne({ where: { hotmartProductId: id, id: { [Op.ne]: course.id } }, attributes: ['id'], ...read });
      if (other) return { status: 409, error: 'Another course already uses this Hotmart product' };
      const packageVersion = await require('../models').ClassPackageTemplateVersion.findOne({ where: { hotmartProductId: id }, attributes: ['id'], ...read });
      if (packageVersion) return { status: 409, error: 'Este producto Hotmart ya pertenece a un paquete de clases' };
    }
    values.hotmartProductId = id || null;
  }
  if (has('hotmartCheckoutUrl')) {
    const raw = text('hotmartCheckoutUrl');
    if (raw) {
      let url;
      try { url = new URL(raw); } catch (error) { url = null; }
      if (!url || url.protocol !== 'https:' || !CHECKOUT_HOSTS.has(url.hostname) || raw.length > 500) {
        return { error: 'hotmartCheckoutUrl must be a Hotmart checkout link (https://pay.hotmart.com/...)' };
      }
    }
    values.hotmartCheckoutUrl = raw || null;
  }
  const productId = has('hotmartProductId') ? values.hotmartProductId : course.hotmartProductId;
  const checkoutUrl = has('hotmartCheckoutUrl') ? values.hotmartCheckoutUrl : course.hotmartCheckoutUrl;
  if (checkoutUrl && !productId) return { error: 'Set the Hotmart product id too: the webhook needs it to find the course' };
  if (has('hotmartOwnAccount')) {
    const flag = body.hotmartOwnAccount;
    if (![true, false, 'true', 'false'].includes(flag)) return { error: 'Invalid Hotmart account option' };
    values.hotmartOwnAccount = flag === true || flag === 'true';
  }
  if (productId && checkoutUrl && (values.hotmartOwnAccount ?? course.hotmartOwnAccount)) {
    const connection = await TeacherHotmartConnection.findByPk(course.teacherId, { transaction });
    if (!connection?.verifiedAt && !connection?.classVerifiedAt) {
      return { status: 409, code: 'hotmart_connection_unverified', error: 'Verify your Hotmart connection first' };
    }
  } else if (!productId || !checkoutUrl) {
    values.hotmartOwnAccount = false;
  }
  return { values };
}

// La validación previa puede quedar obsoleta durante una subida de imagen. Se repite bajo el mismo cerrojo que W05
// inmediatamente antes de escribir, sin mantener transacciones abiertas durante llamadas a Cloudinary.
async function saveCourseFields(course, fields) {
  if (fields.hotmartProductId === undefined && fields.hotmartCheckoutUrl === undefined && fields.hotmartOwnAccount === undefined) return course.update(fields);
  return sequelize.transaction(async transaction => {
    await require('./hotmartProductLocks').lock(fields.hotmartProductId || course.hotmartProductId, transaction);
    const fresh = await Course.findByPk(course.id, { transaction, lock: transaction.LOCK.UPDATE });
    const parsed = await parseCourseFields(fields, fresh, { transaction });
    if (parsed.error) throw Object.assign(new Error(parsed.error), { statusCode: parsed.status || 400, code: parsed.code || 'hotmart_product_conflict' });
    await fresh.update({ ...fields, ...parsed.values }, { transaction });
    course.set(fresh.toJSON());
    return course;
  });
}

/**
 * Saves who is about to buy (account, affiliate and what they accepted) and returns the intent. Its `ref` travels in the
 * payment link and comes back in Hotmart's notice.
 */
function createIntent(course, { user = null, affiliate = null, snapshot = null } = {}) {
  return CourseCheckoutIntent.create({
    ref: `crs${randomBytes(15).toString('hex')}`, courseId: course.id, userId: user?.id || null, affiliateId: affiliate?.id || null,
    snapshotId: snapshot?.id || null, productId: course.hotmartProductId, amount: course.price, currency: String(course.currency).toLowerCase()
  });
}

/** Hotmart checkout link of a course, with the logged-in buyer's email and name prefilled and the purchase reference. */
function checkoutUrlFor(course, user, ref) {
  const url = new URL(course.hotmartCheckoutUrl);
  if (ref) url.searchParams.set('sck', ref);
  if (user) {
    url.searchParams.set('email', user.email);
    if (user.name) url.searchParams.set('name', user.name);
  }
  return url.toString();
}

/** URL to paste in Hotmart. PUBLIC_API_URL (e.g. https://api.example.com) wins; otherwise the host the request came to. */
function webhookUrl(req, { trustedProtocol = false } = {}) {
  const configuredBase = (process.env.PUBLIC_API_URL || '').replace(/\/+$/, '');
  const proto = trustedProtocol ? req.protocol : String(req.get('x-forwarded-proto') || req.protocol).split(',')[0].trim();
  return `${configuredBase || `${proto}://${req.get('host')}`}/api/payments/hotmart/webhook`;
}
const configured = () => Boolean(process.env.HOTMART_HOTTOK);

/** Compares the hottok Hotmart sent (header in 2.0.0, body field in older versions) with ours. Throws PaymentError. */
function verifyHottok(headerToken, body) {
  const secret = process.env.HOTMART_HOTTOK;
  if (!secret) throw new PaymentError(503, 'Webhook is not configured');
  const sent = String(headerToken || (body && body.hottok) || '');
  const a = Buffer.from(sent);
  const b = Buffer.from(secret);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new PaymentError(401, 'Invalid hottok');
}

const reported = price => {
  const found = amountOf({ value: price?.value, currency_value: price?.currency_value }, { round: true });
  return found && { amount: found.amount, currency: found.currency.toLowerCase() };
};

/** Price paid, in the minor unit of its currency, from data.purchase.price (falls back to the course price). */
function priceOf(purchase, course) {
  return reported(purchase?.price || purchase?.full_price) || { amount: course.price, currency: String(course.currency).toLowerCase() };
}

// La venta se acepta igual; queda marcada cuando lo cobrado no es lo que SpanishNow mostraba. Un pago en la moneda del
// comprador solo se compara si Hotmart informa el precio original en la moneda del curso.
function amountDiffers(paid, purchase, course, intent) {
  const expected = intent ? { amount: intent.amount, currency: intent.currency } : { amount: course.price, currency: String(course.currency).toLowerCase() };
  if (!(expected.amount > 0)) return false;
  if (paid.currency === expected.currency) {
    // Los cupones de Hotmart se crean allí: con uno, cobrar de menos es lo esperado.
    if (purchase?.offer?.coupon_code && paid.amount < expected.amount) return false;
    return paid.amount !== expected.amount;
  }
  const original = reported(purchase?.original_offer_price);
  return Boolean(original && original.currency === expected.currency && original.amount !== expected.amount);
}

const productKeys = product => [product?.id, product?.ucode].filter(value => value !== undefined && value !== null && value !== '').map(String);

async function courseOf(product, teacherId) {
  const keys = productKeys(product);
  if (!keys.length) return null;
  return Course.findOne({ where: { hotmartProductId: keys, ...(teacherId == null ? {} : { teacherId }) } });
}

/** The "Buy" press this sale comes from, only if it matches the product and the account that reports the sale. */
async function intentOf(data, teacherId) {
  const origin = data.purchase?.origin || {};
  const ref = [origin.sck, origin.xcod].find(value => typeof value === 'string' && REF_PATTERN.test(value));
  if (!ref) return null;
  const intent = await CourseCheckoutIntent.findOne({ where: { ref } });
  if (!intent || !productKeys(data.product).includes(intent.productId)) return null;
  const course = await Course.findByPk(intent.courseId);
  if (!course || (teacherId != null ? course.teacherId !== teacherId : course.hotmartOwnAccount)) return null;
  return { intent, course };
}

// Un enlace ya usado y luego compartido no le regala a su dueño las compras de otras personas: desde la segunda venta
// con la misma referencia, la cuenta solo vale si quien paga usa el mismo correo.
async function accountOf(intent, email, paymentId) {
  if (!intent?.userId) return null;
  await CourseCheckoutIntent.update({ paymentId }, { where: { id: intent.id, paymentId: null } });
  await intent.reload();
  if (intent.paymentId === paymentId) return intent.userId;
  const user = await User.findByPk(intent.userId, { attributes: ['email'] });
  return user?.email === email ? intent.userId : null;
}

/** The order of a Hotmart transaction, created on first sight (the transaction code is the idempotency key). */
async function orderFor(course, purchase, buyer, status, teacherId, { intent = null, product = null } = {}) {
  const paymentId = String(purchase.transaction).slice(0, 255);
  const legacySessionId = `hotmart_${purchase.transaction}`.slice(0, 255);
  const ownAccount = teacherId != null;
  const sessionId = ownAccount
    ? `hotmart_course_${course.id}_${createHash('sha256').update(String(purchase.transaction)).digest('hex')}`
    : legacySessionId;
  return sequelize.transaction(async transaction => {
    // La elección de cuenta y la creación de la orden se serializan con el guardado del curso.
    const current = await Course.findByPk(course.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!current || (ownAccount && current.teacherId !== teacherId)) return null;
    // Con referencia propia el producto ya se comprobó contra el que tenía el curso al pulsar «Comprar».
    if (!intent && current.hotmartProductId !== course.hotmartProductId) return null;

    const existing = await Order.findOne({
      where: { courseId: current.id, provider: 'hotmart', [Op.or]: [{ providerPaymentId: paymentId }, { providerSessionId: legacySessionId }] },
      transaction
    });
    // Tras cambiar de cuenta, el webhook compartido puede conciliar ventas anteriores de este curso, no crear nuevas.
    if (!ownAccount && current.hotmartOwnAccount) return existing?.providerSessionId === legacySessionId ? existing : null;
    if (existing) return existing;

    const paid = priceOf(purchase, current);
    const email = normalizeEmail(buyer && buyer.email);
    let order;
    try {
      order = await Order.create({
        courseId: current.id, email: isValidEmail(email) ? email : null, amount: paid.amount, currency: paid.currency,
        originalAmount: paid.amount, provider: 'hotmart', providerSessionId: sessionId, providerPaymentId: paymentId,
        hotmartProductId: productKeys(product)[0]?.slice(0, 40) || null, affiliateId: intent?.affiliateId || null,
        reviewReason: status !== 'refunded' && amountDiffers(paid, purchase, current, intent) ? 'amount_differs' : null,
        status, ...(status === 'refunded' ? { refundedAmount: paid.amount, refundedAt: new Date() } : {})
      }, { transaction });
    } catch (error) {
      // Una colisión con un código de otro curso nunca permite operar sobre su orden.
      if (error.name === 'SequelizeUniqueConstraintError') return null;
      throw error;
    }
    if (intent?.snapshotId) await CourseCheckoutSnapshot.update({ orderId: order.id }, { where: { id: intent.snapshotId, orderId: null }, transaction });
    return order;
  });
}

/**
 * Orders of a Hotmart transaction, found by its code and not by the product: the teacher may have changed or removed the
 * product of the course since the sale. A teacher's connection only reaches that teacher's courses.
 */
async function ordersOfTransaction(transactionCode, teacherId) {
  const paymentId = String(transactionCode).slice(0, 255);
  const legacySessionId = `hotmart_${transactionCode}`.slice(0, 255);
  const orders = await Order.findAll({
    where: { provider: 'hotmart', [Op.or]: [{ providerPaymentId: paymentId }, { providerSessionId: legacySessionId }] },
    include: [{ model: Course, as: 'course', required: true, ...(teacherId == null ? {} : { where: { teacherId } }) }]
  });
  return teacherId != null ? orders : orders.filter(order => !order.course.hotmartOwnAccount || order.providerSessionId === legacySessionId);
}

async function refundOrder(order) {
  // An approval that has not given access yet (still pending) is closed too, so a late or simultaneous one gives none.
  const result = await registerRefund(order.id, { full: true, revokeAccess: true, closePending: true });
  return result.applied;
}

/**
 * Applies a verified webhook body. Never throws for events or products SpanishNow does not handle: Hotmart turns the
 * webhook off when it gets errors. Returns { handled, reason? }.
 */
async function handleEvent(body) {
  const classResult = await require('./classPayments').handleEvent(body);
  if (classResult.handled) return classResult;
  return handleCourseEvent(body);
}

async function handleCourseEvent(body, teacherId) {
  const event = body && body.event;
  const data = (body && body.data) || {};
  const purchase = data.purchase || {};
  const partial = purchase.status === 'PARTIALLY_REFUNDED';
  if (!FULFIL_EVENTS.has(event) && !REFUND_EVENTS.has(event)) return { handled: false, reason: 'event' };
  if (!purchase.transaction) return { handled: false, reason: 'no_transaction' };
  const ownAccount = teacherId != null;
  const refund = partial || REFUND_EVENTS.has(event);

  if (refund) {
    const orders = await ordersOfTransaction(purchase.transaction, teacherId);
    if (partial) {
      // El acceso se mantiene: la docente decide. El aviso se manda una sola vez.
      for (const order of orders) {
        const [changed] = await Order.update({ reviewReason: 'partial_refund' },
          { where: { id: order.id, status: 'paid', [Op.or]: [{ reviewReason: null }, { reviewReason: { [Op.ne]: 'partial_refund' } }] } });
        if (changed) await notifySaleReview(await order.reload());
      }
      return orders.length ? { handled: true, applied: false } : { handled: false, reason: 'unknown_transaction' };
    }
    if (orders.length) {
      let applied = false;
      for (const order of orders) applied = await refundOrder(order) || applied;
      return { handled: true, applied };
    }
  }

  const sale = await intentOf(data, teacherId);
  const course = sale?.course || await courseOf(data.product, teacherId);
  if (!course) {
    if (!ownAccount) console.warn(`Hotmart ${event} for unknown product ${data.product && data.product.id}; ignored`);
    return { handled: false, reason: 'unknown_product' };
  }
  const context = { intent: sale?.intent, product: data.product };

  if (!refund) {
    const buyer = data.buyer || {};
    const email = normalizeEmail(buyer.email);
    if (!isValidEmail(email)) {
      if (!ownAccount) console.warn(`Hotmart ${purchase.transaction} has no valid buyer email; ignored`);
      return { handled: false, reason: 'no_email' };
    }
    const order = await orderFor(course, purchase, buyer, 'pending', teacherId, context);
    if (!order) return { handled: false };
    const userId = await accountOf(sale?.intent, email, String(purchase.transaction).slice(0, 255));
    const result = await fulfillOrder(order, { email, name: buyer.name, userId, paymentId: String(purchase.transaction) });
    return { handled: true, alreadyPaid: result.alreadyPaid };
  }

  // Refund or chargeback seen before the approval: the order is stored as refunded so a late approval gives no access.
  const order = await orderFor(course, purchase, data.buyer, 'refunded', teacherId, context);
  if (!order) return { handled: false };
  return { handled: true, applied: await refundOrder(order) };
}

module.exports = { isHotmartCourse, parseCourseFields, saveCourseFields, createIntent, checkoutUrlFor, verifyHottok, handleEvent, handleCourseEvent, webhookUrl, configured };
