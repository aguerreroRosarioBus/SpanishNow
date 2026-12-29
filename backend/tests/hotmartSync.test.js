// Comprobación de paquetes y recuperación de pagos con la API de Hotmart. Cuenta ficticia, sin red ni ventas reales.
const { randomUUID } = require('node:crypto');
const { as, createUser } = require('./helpers/fixtures');
const { packageWorld } = require('./helpers/classPackages');
const { ClassPackageTemplate: Template, ClassPackageOrder: Order, ClassPackagePurchase: Purchase, ClassPackageProviderVerification: Verification, OutboxJob, AuditLog } = require('../src/models');
const catalog = require('../src/services/classCatalog');
const offers = require('../src/services/classOffers');
const checkout = require('../src/services/classCheckout');
const payments = require('../src/services/classPayments');
const review = require('../src/services/classPaymentReview');
const sync = require('../src/services/hotmartSync');
const outbox = require('../src/services/outbox');
const sequelize = require('../src/config/database');
const fake = require('../src/services/hotmartApiFake');

const base = '/api/teacher/class-packages';
const keys = { clientId: 'cliente-ficticio', clientSecret: 'secreto-ficticio-1', basic: 'YmFzaWNvLWZpY3RpY2lv' };
const saved = {};
beforeEach(() => {
  for (const name of ['FEATURE_CHAT', 'FEATURE_CLASS_PACKAGES', 'PAYMENTS_FAKE', 'GOOGLE_TOKEN_ENCRYPTION_KEY']) saved[name] = process.env[name];
  Object.assign(process.env, { FEATURE_CHAT: '1', FEATURE_CLASS_PACKAGES: '1', PAYMENTS_FAKE: '1', GOOGLE_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') });
  fake.reset();
});
afterEach(async () => {
  for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  await Verification.destroy({ where: {} });
});

const usd = value => ({ value, currency_code: 'USD' });
/** Cuenta ficticia cuyo producto y oferta corresponden al paquete de `w`. */
function account(w, { price, product = {}, offer = {} } = {}) {
  const v = w.version;
  return fake.reset({
    products: [{ id: v.hotmartProductId, ucode: 'u-1', name: 'Clases', status: 'ACTIVE', is_subscription: false, warranty_period: 15, ...product }],
    offers: { 'u-1': [{ code: v.hotmartOfferCode, name: 'Oferta', price: price || usd(v.priceAmount / 100), is_currency_conversion_enabled: true, direct_offer_link_for_creator: `${v.hotmartCheckoutUrl}?off=${v.hotmartOfferCode}`, ...offer }] }
  });
}
async function world() {
  const w = await packageWorld();
  const state = account(w);
  expect((await as(w.teacher).put(`${base}/hotmart/api`, keys)).status).toBe(200);
  return { ...w, state };
}
/** Checkout real (no simulado) del paquete: queda una orden pendiente de Hotmart. */
async function pending(w) {
  await Verification.create({ provider: 'hotmart', verifiedById: w.teacher.id, verifiedAt: new Date(), guaranteeDays: 15, checks: {}, reason: 'Ficticia' });
  const { offer } = await offers.send(w.teacher, w.conversation.id, { templateVersionId: w.version.id }, randomUUID());
  process.env.PAYMENTS_FAKE = '0';
  const started = await as(w.buyer).post(`/api/class-offers/${offer.id}/checkout`, {}).set('Idempotency-Key', randomUUID());
  process.env.PAYMENTS_FAKE = '1';
  expect(started.status).toBe(200);
  return { offer, order: await Order.findByPk(started.body.order.id) };
}
function sell(w, order, { transaction = `HP${order.id}`, status = 'APPROVED', total = 999, price = usd(order.amount / 100), coupon, sck = order.checkoutRef } = {}) {
  w.state.sales = w.state.sales.filter(s => s.purchase.transaction !== transaction);
  w.state.sales.push({ product: { id: w.version.hotmartProductId }, buyer: { email: 'compra@fake.invalid' }, purchase: { transaction, status, approved_date: Date.now() - 1000, price: usd(total), tracking: { source_sck: sck }, offer: { code: w.version.hotmartOfferCode } } });
  w.state.prices[transaction] = { base: price, total: usd(total), ...(coupon ? { coupon: { code: coupon, value: 5 } } : {}) };
}
const granted = order => Purchase.findAll({ where: { orderId: order.id } });

describe('comprobar el paquete contra Hotmart', () => {
  test('vincula si producto, oferta, precio y enlace coinciden, y guarda el resultado', async () => {
    const w = await world();
    const body = { version: w.version.version, url: `${w.version.hotmartCheckoutUrl}?off=${w.version.hotmartOfferCode}`, productId: w.version.hotmartProductId };
    const linked = await as(w.teacher).put(`${base}/${w.template.id}/hotmart`, body);
    expect(linked.status).toBe(200);
    expect(linked.body.hotmartCheck).toMatchObject({ versionId: linked.body.current.id, issues: [], offerPrice: { amount: w.version.priceAmount, currency: 'USD' }, converts: true });
    const publicItem = (await as(null).get(`/api/public/teachers/${w.teacher.id}/class-packages`)).body.items[0];
    expect(publicItem).not.toHaveProperty('hotmartCheck');
  });

  test.each([
    ['otro precio', { price: usd(1) }, 'price_mismatch'],
    ['el mismo número en otra moneda', { sameNumber: 'EUR' }, 'price_mismatch'],
    ['producto pausado', { product: { status: 'PAUSED' } }, 'product_unavailable'],
    ['suscripción', { product: { is_subscription: true } }, 'product_subscription'],
    ['otra oferta', { offer: { code: 'OTRA' } }, 'offer_missing'],
    ['otro enlace', { offer: { direct_offer_link_for_creator: 'https://pay.hotmart.com/OTRO1?off=x' } }, 'link_mismatch'],
    ['otro producto', { product: { id: 'NO-ES' } }, 'product_missing']
  ])('rechaza %s al vincular y al activar', async (_name, change, issue) => {
    const w = await world();
    account(w, change.sameNumber ? { price: { value: w.version.priceAmount / 100, currency_code: change.sameNumber } } : change);
    const linked = await as(w.teacher).put(`${base}/${w.template.id}/hotmart`, { version: w.version.version, url: `${w.version.hotmartCheckoutUrl}?off=${w.version.hotmartOfferCode}`, productId: w.version.hotmartProductId });
    expect(linked.status).toBe(409);
    expect(linked.body).toMatchObject({ code: 'hotmart_offer_mismatch', params: { issues: expect.arrayContaining([issue]) } });
    await Template.update({ status: 'paused' }, { where: { id: w.template.id } });
    await expect(catalog.setStatus(w.teacher, w.template.id, { status: 'active', version: w.version.version })).rejects.toMatchObject({ statusCode: 409, code: 'hotmart_offer_mismatch' });
    expect((await Template.findByPk(w.template.id))).toMatchObject({ status: 'paused', currentVersionId: w.version.id });
  });

  test('sin API conectada se vincula como antes; con Hotmart caído no se vincula a ciegas', async () => {
    const w = await packageWorld();
    const body = { version: w.version.version, url: 'https://pay.hotmart.com/X1?off=AB7', productId: '1234' };
    expect((await as(w.teacher).put(`${base}/${w.template.id}/hotmart`, body)).status).toBe(200);
    account(w);
    await as(w.teacher).put(`${base}/hotmart/api`, keys);
    fake.reset({ unavailable: true });
    const failed = await as(w.teacher).put(`${base}/${w.template.id}/hotmart`, { ...body, version: body.version + 1 });
    expect(failed.status).toBe(503);
    expect(failed.body.code).toBe('hotmart_api_unavailable');
  });

  test('lista productos y ofertas de la cuenta, solo para la docente dueña', async () => {
    const w = await world();
    w.state.products.push({ id: 2, ucode: 'u-2', status: 'DRAFT' });
    expect((await as(w.teacher).get(`${base}/hotmart/api/products`)).body).toEqual([expect.objectContaining({ id: w.version.hotmartProductId, guaranteeDays: 15 })]);
    expect((await as(w.teacher).get(`${base}/hotmart/api/products/${w.version.hotmartProductId}/offers`)).body)
      .toEqual([{ code: w.version.hotmartOfferCode, name: 'Oferta', price: { amount: w.version.priceAmount, currency: 'USD' }, converts: true, url: w.version.hotmartCheckoutUrl }]);
    expect((await as(w.teacher).get(`${base}/hotmart/api/products/999/offers`)).status).toBe(404);
    const other = await createUser('teacher', 'w28-otra');
    expect((await as(other).get(`${base}/hotmart/api/products`)).body.code).toBe('hotmart_api_not_connected');
    expect((await as(w.buyer).get(`${base}/hotmart/api/products`)).status).toBe(403);
  });

  test('si Hotmart informa el enlace sin la ruta del producto, usa la de los paquetes ya vinculados y no marca diferencias', async () => {
    const w = await world(), short = { direct_offer_link_for_creator: `https://pay.hotmart.com?off=${w.version.hotmartOfferCode}` };
    const list = async () => (await as(w.teacher).get(`${base}/hotmart/api/products/${w.version.hotmartProductId}/offers`)).body[0].url;
    account(w, { offer: short });
    expect(await list()).toBe(w.version.hotmartCheckoutUrl);
    await sync.run(w.teacher.id);
    expect(await Template.findByPk(w.template.id)).toMatchObject({ status: 'active', hotmartCheck: { issues: [] } });
    await Template.update({ status: 'archived' }, { where: { id: w.template.id } });
    expect(await list()).toBeNull();
  });

  test('la revisión periódica pausa recién a la segunda diferencia seguida', async () => {
    const w = await world();
    account(w, { price: usd(1) });
    await sync.run(w.teacher.id);
    expect(await Template.findByPk(w.template.id)).toMatchObject({ status: 'active', hotmartCheck: { issues: ['price_mismatch'] } });
    account(w);
    await sync.run(w.teacher.id);
    account(w, { price: usd(1) });
    await sync.run(w.teacher.id);
    expect((await Template.findByPk(w.template.id)).status).toBe('active');
    await sync.run(w.teacher.id);
    expect((await Template.findByPk(w.template.id)).status).toBe('paused');
    expect(await AuditLog.count({ where: { action: 'class_package.auto_paused', entityId: w.template.id } })).toBe(1);
  });

  test('avisa si la garantía de Hotmart es más corta que la prometida, sin impedir la venta', async () => {
    const w = await world();
    account(w, { product: { warranty_period: 7 } });
    await sync.run(w.teacher.id); await sync.run(w.teacher.id);
    expect(await Template.findByPk(w.template.id)).toMatchObject({ status: 'active', hotmartCheck: { issues: [], warnings: ['guarantee_shorter'] } });
  });
});

describe('recuperar pagos sin aviso', () => {
  test('acredita una sola vez, aunque se repita la búsqueda y llegue tarde el aviso', async () => {
    const w = await world(); const { order, offer } = await pending(w);
    sell(w, order); // el total incluye recargos: no cuenta para comparar
    const response = await as(w.teacher).post(`${base}/hotmart/api/sync`, {});
    expect(response.body).toEqual({ reviewed: 1, recovered: 1, needsReview: 0 });
    expect(await granted(order)).toMatchObject([{ unitsAvailable: w.version.sessionsCount }]);
    expect(await sync.run(w.teacher.id)).toMatchObject({ recovered: 0, needsReview: 0 });
    const late = checkout.fakeBody(order, offer); late.data.purchase.transaction = `HP${order.id}`;
    await payments.handleEvent(late, { connectionId: order.hotmartConnectionId });
    expect(await granted(order)).toHaveLength(1);
    expect((await order.reload()).status).toBe('paid');
  });

  test('búsqueda y aviso a la vez acreditan una sola vez', async () => {
    const w = await world(); const { order, offer } = await pending(w);
    sell(w, order);
    const body = checkout.fakeBody(order, offer); body.data.purchase.transaction = `HP${order.id}`;
    await Promise.all([sync.run(w.teacher.id), payments.handleEvent(body, { connectionId: order.hotmartConnectionId })]);
    expect(await granted(order)).toMatchObject([{ unitsAvailable: w.version.sessionsCount }]);
  });

  test.each([
    ['otra moneda', { price: { value: 48000, currency_code: 'CRC' } }],
    ['otro importe', { price: usd(3) }],
    ['un cupón', { coupon: 'DESC' }],
    ['precio no informado', { price: null }]
  ])('con %s queda para revisar, sin pausar el paquete, y se puede acreditar a mano', async (_name, sale) => {
    const w = await world(); const { order } = await pending(w);
    sell(w, order, sale);
    expect(await sync.run(w.teacher.id)).toMatchObject({ recovered: 0, needsReview: 1 });
    expect(await order.reload()).toMatchObject({ status: 'paid_needs_review', reviewReason: 'price_recovered_review' });
    expect(await granted(order)).toHaveLength(0);
    expect((await Template.findByPk(w.template.id)).status).toBe('active');
    await review.resolve(w.teacher, order.id, { action: 'credit', reason: 'Comprobado en Hotmart' });
    await sync.run(w.teacher.id);
    expect(await granted(order)).toHaveLength(1);
  });

  test('un pago sin nuestra referencia o de otra docente no toca ninguna orden', async () => {
    const w = await world(); const { order } = await pending(w);
    sell(w, order, { sck: 'otra-referencia' });
    expect(await sync.run(w.teacher.id)).toEqual({ reviewed: 1, recovered: 0, needsReview: 0 });
    sell(w, order);
    const other = await createUser('teacher', 'w28-ajena');
    await as(other).put(`${base}/hotmart/api`, keys);
    expect(await sync.run(other.id)).toEqual({ reviewed: 0, recovered: 0, needsReview: 0 });
    expect((await order.reload()).status).toBe('pending');
  });

  test('recupera un reembolso sin aviso y retira el saldo', async () => {
    const w = await world(); const { order } = await pending(w);
    sell(w, order); await sync.run(w.teacher.id);
    sell(w, order, { status: 'REFUNDED' });
    expect(await sync.run(w.teacher.id)).toMatchObject({ recovered: 1 });
    expect(await order.reload()).toMatchObject({ status: 'refunded', refundedAmount: order.amount });
    expect(await granted(order)).toMatchObject([{ status: 'cancelled', unitsAvailable: 0 }]);
  });

  test('una falsa alarma ya resuelta a mano no se vuelve a congelar', async () => {
    const w = await world(); const { order, offer } = await pending(w);
    sell(w, order); await sync.run(w.teacher.id);
    const partial = checkout.fakeBody(order, offer, 'PURCHASE_REFUNDED', randomUUID());
    Object.assign(partial.data.purchase, { transaction: `HP${order.id}`, status: 'PARTIALLY_REFUNDED' });
    await payments.handleEvent(partial, { connectionId: order.hotmartConnectionId });
    await review.resolve(w.teacher, order.id, { action: 'unfreeze', reason: 'Falsa alarma' });
    sell(w, order, { status: 'PARTIALLY_REFUNDED' });
    await sync.run(w.teacher.id);
    expect((await order.reload()).status).toBe('paid');
  });
});

describe('trabajo periódico', () => {
  const jobs = teacher => OutboxJob.findAll({ where: { topic: sync.TOPIC, aggregateId: teacher.id }, order: [['id', 'ASC']] });

  test('conectar deja un solo trabajo por tramo de 10 minutos y cada corrida programa la siguiente', async () => {
    const w = await world();
    await as(w.teacher).put(`${base}/hotmart/api`, keys);
    const [first, ...rest] = await jobs(w.teacher);
    expect(rest).toHaveLength(0);
    await OutboxJob.update({ status: 'cancelled' }, { where: { id: { [require('sequelize').Op.ne]: first.id }, status: 'pending' } });
    await sync.schedule(w.teacher.id, new Date(Date.now() - 2 * 3600000));
    await outbox.runOnce({ limit: 1 });
    const all = await jobs(w.teacher);
    expect(all.map(job => job.status).sort()).toEqual(['done', 'pending']);
    expect(all.find(job => job.status === 'pending').runAt.getTime()).toBeGreaterThan(Date.now());
  });

  test('un fallo que dura no apila reintentos y los trabajos viejos se limpian', async () => {
    const w = await world();
    await OutboxJob.destroy({ where: { topic: sync.TOPIC } });
    await sync.schedule(w.teacher.id, new Date(Date.now() - 2 * 3600000));
    const [job] = await jobs(w.teacher);
    expect(job.maxAttempts).toBe(2);
    const old = await OutboxJob.create({ topic: sync.TOPIC, aggregateType: 'users', aggregateId: w.teacher.id, dedupeKey: `viejo:${randomUUID()}`, status: 'failed', runAt: new Date(0) });
    await sequelize.query('UPDATE outbox_jobs SET updatedAt = ? WHERE id = ?', { replacements: [new Date(Date.now() - 72 * 3600000), old.id] });
    await outbox.runOnce({ limit: 1 });
    expect(await OutboxJob.findByPk(old.id)).toBeNull();
  });

  test('desconectada corta la cadena; claves rechazadas quedan visibles sin reintentos inútiles', async () => {
    const w = await world();
    await OutboxJob.update({ status: 'cancelled' }, { where: { status: 'pending' } });
    fake.reset({ revoked: true });
    // El trabajo que cae en punto compara productos y precios: es el que nota las claves rechazadas.
    const onTheHour = hoursAgo => new Date(Math.floor(Date.now() / 3600000) * 3600000 - hoursAgo * 3600000 - 1);
    await sync.schedule(w.teacher.id, onTheHour(1));
    expect(await outbox.runOnce({ limit: 1 })).toMatchObject({ done: 1 });
    expect((await as(w.teacher).get(`${base}/hotmart/api`)).body.status).toBe('rejected');
    // Las vueltas intermedias no la vuelven a dar por buena.
    await OutboxJob.destroy({ where: { topic: sync.TOPIC } });
    await sync.schedule(w.teacher.id, new Date(onTheHour(2).getTime() + sync.EVERY));
    expect(await outbox.runOnce({ limit: 1 })).toMatchObject({ done: 1 });
    expect((await as(w.teacher).get(`${base}/hotmart/api`)).body.status).toBe('rejected');
    await as(w.teacher).delete(`${base}/hotmart/api`);
    await OutboxJob.destroy({ where: { topic: sync.TOPIC } });
    await sync.schedule(w.teacher.id, new Date(Date.now() - 3 * 3600000));
    await outbox.runOnce({ limit: 1 });
    expect((await jobs(w.teacher)).map(job => job.status)).toEqual(['done']);
  });
});
