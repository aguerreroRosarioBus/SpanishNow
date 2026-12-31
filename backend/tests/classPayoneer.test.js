const { randomUUID } = require('crypto');
const request = require('supertest');
const { app, as, createUser } = require('./helpers/fixtures');
const { packageWorld } = require('./helpers/classPackages');
const { ClassOffer: Offer, ClassPackageOrder: Order, TeacherClassSettings, ClassPackagePurchase: Purchase, ClassCreditLedger: Ledger, Message, AuditLog, OutboxJob } = require('../src/models');
const offers = require('../src/services/classOffers');
const checkout = require('../src/services/classCheckout');
const events = require('../src/services/classPayments');
const payoneer = require('../src/services/classPayoneer');
const catalog = require('../src/services/classCatalog');

const settings = (user, body) => request(app).patch('/api/teacher/class-settings').set('Authorization', `Bearer ${user.token}`).send(body);
const LINK = 'https://link.payoneer.com/Token?t=ABC123';
beforeEach(() => { process.env.FEATURE_CHAT = '1'; process.env.FEATURE_CLASS_PACKAGES = '1'; process.env.PAYMENTS_FAKE = '1'; });
afterEach(() => { delete process.env.FEATURE_CHAT; delete process.env.FEATURE_CLASS_PACKAGES; process.env.PAYMENTS_FAKE = '0'; });

const offerBody = (w, paymentMethod, payoneerUrl) => ({ templateVersionId: w.version.id, paymentMethod, ...(payoneerUrl === undefined ? {} : { payoneerUrl }) });
const post = (w, body, key = randomUUID()) => as(w.teacher).post(`/api/conversations/${w.conversation.id}/offers`, body).set('Idempotency-Key', key);
const setPackage = (user, w, body) => as(user).put(`/api/teacher/class-packages/${w.template.id}/payment`, { version: w.version.version, ...body });
async function world({ method = 'both' } = {}) {
  const w = await packageWorld();
  expect((await settings(w.teacher, { payoneerEnabled: true })).status).toBe(200);
  const sent = await post(w, offerBody(w, method, method === 'hotmart' ? undefined : LINK));
  expect(sent.status).toBe(201);
  return { ...w, offer: await Offer.findByPk(sent.body.id) };
}
const start = (w, method = 'payoneer', key = randomUUID()) => as(w.buyer).post(`/api/class-offers/${w.offer.id}/checkout`, { method }).set('Idempotency-Key', key);
const reported = w => as(w.buyer).post(`/api/class-offers/${w.offer.id}/checkout/reported`, {});
const sale = (user, id, action, body = {}) => as(user).post(`/api/teacher/class-sales/${id}/payoneer-${action}`, body);
const state = async w => (await as(w.buyer).get(`/api/class-offers/${w.offer.id}/checkout`)).body;
const kinds = async id => (await OutboxJob.findAll({ where: { topic: 'email.payoneer', aggregateId: id }, order: [['id', 'ASC']] })).map(j => j.payload.kind);
async function paidWorld() {
  const w = await world();
  const id = (await start(w)).body.order.id;
  await reported(w);
  expect((await sale(w.teacher, id, 'confirm')).status).toBe(200);
  return { ...w, id, purchase: await Purchase.findOne({ where: { orderId: id } }) };
}

test('la docente elige Payoneer con su link: el alumno avisa y solo la confirmación de ella acredita, una vez', async () => {
  const w = await world({ method: 'payoneer' });
  const first = await start(w);
  expect(first.status).toBe(200);
  expect(first.body).toMatchObject({ checkoutUrl: null, order: { provider: 'payoneer', status: 'pending', amount: 9000, currency: 'USD', payoneerUrl: LINK, buyerReportedAt: null } });
  const id = first.body.order.id;
  expect((await reported(w)).body.buyerReportedAt).toBeTruthy();
  await reported(w);
  expect(await Purchase.count({ where: { offerId: w.offer.id } })).toBe(0);
  const waiting = (await as(w.teacher).get('/api/teacher/class-sales')).body.waiting;
  expect(waiting).toEqual([expect.objectContaining({ id, canConfirm: true, buyerName: w.buyer.name })]);
  const both = await Promise.all([sale(w.teacher, id, 'confirm'), sale(w.teacher, id, 'confirm')]);
  expect(both.map(r => r.status)).toEqual([200, 200]);
  const purchase = await Purchase.findOne({ where: { offerId: w.offer.id } });
  expect(purchase).toMatchObject({ orderId: id, unitsAvailable: 4, status: 'active' });
  expect(await Ledger.count({ where: { purchaseId: purchase.id, operation: 'grant' } })).toBe(1);
  expect(await AuditLog.count({ where: { action: 'payment.payoneer_confirmed', entityId: id, actorId: w.teacher.id } })).toBe(1);
  expect(await kinds(id)).toEqual(['reported']);
  expect(await Message.count({ where: { offerId: w.offer.id, eventCode: 'package_payment_confirmed' } })).toBe(1);
  expect((await as(w.teacher).get('/api/teacher/class-sales')).body.waiting).toEqual([]);
});

test('sin link no se puede enviar una oferta con Payoneer, y con Payoneer apagado tampoco', async () => {
  const w = await packageWorld();
  expect((await post(w, offerBody(w, 'payoneer', LINK))).body.code).toBe('payment_method_unavailable');
  await settings(w.teacher, { payoneerEnabled: true });
  for (const method of ['payoneer', 'both']) for (const url of [undefined, null, '', 'https://otro.test/a']) expect((await post(w, offerBody(w, method, url))).status).toBe(400);
  expect((await post(w, offerBody(w, 'hotmart', LINK))).status).toBe(400);
  expect((await post(w, offerBody(w, 'paypal', LINK))).status).toBe(400);
  expect(await Offer.count({ where: { conversationId: w.conversation.id } })).toBe(0);
});

test('el alumno solo puede pagar como eligió la docente; sin elegir nada, es Hotmart', async () => {
  const forced = await world({ method: 'payoneer' });
  expect((await start(forced, 'hotmart')).body.code).toBe('payment_method_unavailable');
  expect((await as(forced.buyer).post(`/api/class-offers/${forced.offer.id}/checkout`, {}).set('Idempotency-Key', randomUUID())).body.order.provider).toBe('payoneer');
  const hotmart = await world({ method: 'hotmart' });
  expect((await start(hotmart)).body.code).toBe('payment_method_unavailable');
  expect((await start(hotmart, 'paypal')).status).toBe(400);
  expect(await Order.count({ where: { offerId: hotmart.offer.id } })).toBe(0);
  expect((await start(hotmart, 'hotmart')).body.order.provider).toBe('fake');
  expect((await post(hotmart, { templateVersionId: hotmart.version.id })).body.paymentMethod).toBe('hotmart');
});

test('el alumno ve qué medio se eligió, pero el link recién al empezar a pagar', async () => {
  const w = await world({ method: 'both' });
  for (const user of [w.buyer, w.teacher]) {
    const body = (await as(user).get(`/api/class-offers/${w.offer.id}`)).body;
    expect(body.paymentMethod).toBe('both');
    expect(JSON.stringify(body)).not.toContain('payoneer.com');
  }
  expect(JSON.stringify((await as(w.buyer).get(`/api/conversations/${w.conversation.id}/offers`)).body)).not.toContain('payoneer.com');
});

test('apagar Payoneer no corta una oferta ya enviada', async () => {
  const w = await world({ method: 'payoneer' });
  await settings(w.teacher, { payoneerEnabled: false });
  expect((await start(w)).body.order.payoneerUrl).toBe(LINK);
});

test('repetir el envío con la misma clave no duplica; con otro medio o link avisa', async () => {
  const w = await world();
  const key = randomUUID();
  const first = await post(w, offerBody(w, 'payoneer', LINK), key);
  expect((await post(w, offerBody(w, 'payoneer', LINK), key)).body.id).toBe(first.body.id);
  expect((await post(w, offerBody(w, 'payoneer', `${LINK}9`), key)).body.code).toBe('operation_key_conflict');
  expect((await post(w, offerBody(w, 'both', LINK), key)).body.code).toBe('operation_key_conflict');
});

test('compra desde el enlace: vale lo que la docente eligió para el paquete, con link y para el precio vigente', async () => {
  const w = await world({ method: 'hotmart' });
  const page = async () => (await request(app).get(`/api/public/class-packages/${w.template.id}`)).body;
  const claim = async versionId => Offer.findByPk((await as(w.other).post(`/api/class-packages/${w.template.id}/claim`, { versionId })).body.id);
  expect((await page()).paymentMethod).toBe('hotmart');
  const old = await claim(w.version.id);
  expect(old.paymentMethod).toBe('hotmart');
  expect((await setPackage(w.teacher, w, { paymentMethod: 'payoneer' })).status).toBe(400);
  expect((await setPackage(w.teacher, w, { paymentMethod: 'payoneer', payoneerUrl: LINK })).body.payment).toEqual({ method: 'payoneer', url: LINK, stale: false });
  expect((await page()).paymentMethod).toBe('payoneer');
  expect(JSON.stringify(await page())).not.toContain('payoneer.com');
  expect(await claim(w.version.id)).toMatchObject({ id: old.id, paymentMethod: 'payoneer', payoneerUrl: LINK }); // la oferta sin empezar se actualiza
  const values = Object.fromEntries(catalog.FIELDS.map(k => [k, w.version[k]]));
  const changed = await catalog.newVersion(w.teacher, w.template.id, { ...values, version: w.version.version, priceAmount: 12000 });
  expect(changed.payment).toEqual({ method: 'payoneer', url: LINK, stale: true });
  await catalog.setStatus(w.teacher, w.template.id, { status: 'active', version: changed.current.version });
  expect((await page()).paymentMethod).toBe('hotmart'); // el link es de otro precio
});

test('nadie más que la docente de la venta puede confirmar, y el link nunca se publica', async () => {
  const w = await world();
  const id = (await start(w)).body.order.id;
  const stranger = await createUser('teacher', 'payoneer-stranger');
  for (const user of [w.buyer, w.other, stranger]) for (const action of ['confirm', 'not-received', 'link']) expect((await sale(user, id, action, action === 'link' ? { url: LINK } : {})).status).toBe(404);
  expect((await as(w.other).post(`/api/class-offers/${w.offer.id}/checkout/reported`, {})).status).toBe(404);
  expect(await Purchase.count({ where: { offerId: w.offer.id } })).toBe(0);
  expect((await setPackage(stranger, w, { paymentMethod: 'payoneer', payoneerUrl: LINK })).status).toBe(404);
  await setPackage(w.teacher, w, { paymentMethod: 'both', payoneerUrl: LINK });
  expect(JSON.stringify(await catalog.publicCatalog(w.teacher.id))).not.toContain('payoneer.com');
});

test('solo se aceptan links https de Payoneer', async () => {
  const w = await world();
  const id = (await start(w)).body.order.id;
  for (const url of ['http://link.payoneer.com/a', 'https://payoneer.com.evil.test/a', 'https://evilpayoneer.com/a', 'https://user:x@payoneer.com/a', 'https://payoneer.com/', 'javascript:alert(1)', '', null, 5]) {
    expect((await sale(w.teacher, id, 'link', { url })).status).toBe(400);
  }
});

test('la docente puede cambiar el link de un pago pendiente y el alumno recibe el nuevo', async () => {
  const w = await world();
  const id = (await start(w)).body.order.id;
  expect((await sale(w.teacher, id, 'link', { url: `${LINK}9` })).body.payoneerUrl).toBe(`${LINK}9`);
  expect((await state(w)).order.payoneerUrl).toBe(`${LINK}9`);
  await start(w, 'hotmart');
  expect((await start(w)).body.order.payoneerUrl).toBe(`${LINK}9`); // vuelve a Payoneer con el link nuevo
  expect(await kinds(id)).toEqual(['link']);
});

test('cambiar de medio cierra el intento anterior; con el pago avisado ya no se puede, ni cancelar la oferta', async () => {
  const w = await world();
  const hotmart = (await start(w, 'hotmart')).body.order.id;
  const id = (await start(w)).body.order.id;
  expect((await Order.findByPk(hotmart))).toMatchObject({ status: 'failed', reviewReason: 'payment_method_changed' });
  await reported(w);
  expect((await start(w, 'hotmart')).body.code).toBe('payoneer_payment_reported');
  expect((await sale(w.teacher, id, 'link', { url: `${LINK}9` })).body.code).toBe('payoneer_payment_reported');
  expect((await as(w.teacher).post(`/api/class-offers/${w.offer.id}/cancel`, { reason: 'Prueba' })).body.code).toBe('payoneer_payment_reported');
  expect(await Order.count({ where: { offerId: w.offer.id, status: 'pending' } })).toBe(1);
});

test('un cobro de Hotmart que llega igual queda en revisión y frena la confirmación de Payoneer', async () => {
  const w = await world();
  const old = await Order.findByPk((await start(w, 'hotmart')).body.order.id);
  const id = (await start(w)).body.order.id;
  expect((await events.handleEvent(checkout.fakeBody(old, w.offer), { provider: 'fake' })).needsReview).toBe(true);
  expect((await sale(w.teacher, id, 'confirm')).body.code).toBe('offer_payment_in_review');
  const admin = await createUser('student', 'payoneer-admin');
  await admin.update({ permissions: ['class_payments.review'] });
  expect((await as(admin).post(`/api/admin/class-payments/${old.id}/resolve`, { action: 'credit', reason: 'Prueba' })).status).toBe(200);
  expect(await Order.findByPk(id)).toMatchObject({ status: 'failed', reviewReason: 'paid_with_other_method' });
  expect((await sale(w.teacher, id, 'confirm')).body.code).toBe('offer_not_payable');
  expect(await Purchase.count({ where: { offerId: w.offer.id } })).toBe(1);
});

test('un pago avisado no deja vencer la oferta; «no lo recibí» la cierra y el dinero tardío se puede confirmar', async () => {
  const w = await world();
  const id = (await start(w)).body.order.id;
  await reported(w);
  await Offer.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { id: w.offer.id } });
  await offers.expire({ aggregateId: w.offer.id });
  expect((await state(w)).offer.status).toBe('checkout_pending');
  expect((await sale(w.teacher, id, 'not-received')).body.status).toBe('failed');
  expect((await Offer.findByPk(w.offer.id)).status).toBe('expired');
  expect((await sale(w.teacher, id, 'not-received')).status).toBe(409);
  expect((await reported(w)).status).toBe(409);
  expect((await sale(w.teacher, id, 'confirm')).body.status).toBe('paid');
  expect((await Purchase.findOne({ where: { orderId: id } })).unitsAvailable).toBe(4);
});

test('«no lo recibí» con la oferta vigente deja volver a avisar', async () => {
  const w = await world();
  const id = (await start(w)).body.order.id;
  await reported(w);
  expect((await sale(w.teacher, id, 'not-received')).body).toMatchObject({ status: 'pending', buyerReportedAt: null });
  expect((await reported(w)).body.buyerReportedAt).toBeTruthy();
  expect(await kinds(id)).toEqual(['reported', 'not_received', 'reported']);
});

test('devolución: se aprueba, la docente la hace en Payoneer y administración la registra', async () => {
  const w = await paidWorld();
  const preview = (await as(w.buyer).get(`/api/me/class-packages/${w.purchase.id}/refund-preview`)).body;
  expect((await as(w.buyer).post(`/api/me/class-packages/${w.purchase.id}/refund-requests`, { version: preview.version, type: 'voluntary', quote: preview.quote, reason: 'Prueba' }).set('Idempotency-Key', randomUUID())).status).toBe(200);
  const admin = await createUser('student', 'payoneer-refunds');
  await admin.update({ permissions: ['class_payments.review'] });
  const item = (await as(admin).get('/api/admin/class-refund-requests')).body.find(v => v.purchaseId === w.purchase.id);
  const approved = await as(admin).post(`/api/admin/class-refund-requests/${item.requests[0].id}/review`, { action: 'approve', reason: 'Prueba', quote: item.quote });
  expect(approved.body.requests[0].status).toBe('manual_payoneer');
  expect((await Order.findByPk(w.id)).status).toBe('paid'); // todavía no se devolvió nada
  expect((await kinds(w.id)).at(-1)).toBe('refund_approved');
  expect((await as(w.teacher).post(`/api/admin/class-payments/${w.id}/resolve`, { action: 'confirm_refund', reason: 'x' })).status).toBe(403);
  const done = await as(admin).post(`/api/admin/class-payments/${w.id}/resolve`, { action: 'confirm_refund', reason: 'Devuelto en Payoneer' });
  expect(done.body.order).toMatchObject({ status: 'refunded', refundedAmount: 9000 });
  expect(await w.purchase.reload()).toMatchObject({ status: 'cancelled', unitsAvailable: 0 });
});

test('los correos van a quien corresponde, con su idioma y una sola vez', async () => {
  const w = await world();
  const id = (await start(w)).body.order.id;
  await reported(w);
  const mail = require('../src/services/mailService');
  const job = await OutboxJob.findOne({ where: { topic: 'email.payoneer', aggregateId: id } });
  await payoneer.deliver(job);
  await payoneer.deliver(job);
  expect(await AuditLog.count({ where: { action: 'payment.payoneer_email_delivered', entityId: id } })).toBe(1);
  const { payoneerNotice } = require('../src/services/emailTemplates');
  for (const locale of ['en', 'es']) for (const kind of ['link', 'reported', 'not_received', 'refund_approved']) {
    const m = payoneerNotice({ kind, name: 'Ana', other: 'Luz', packageName: 'P', amount: 9000, currency: 'USD', locale, url: 'https://x.test' });
    expect(`${m.subject}${m.text}`).not.toMatch(/email\.payoneer|\{\w+\}/);
    expect(m.text).toContain('90');
  }
  expect(typeof mail.sendMail).toBe('function');
});

test('la configuración solo acepta un sí o un no', async () => {
  const w = await world();
  expect((await settings(w.teacher, { payoneerEnabled: 'si' })).status).toBe(400);
  expect((await TeacherClassSettings.findByPk(w.teacher.id)).payoneerEnabled).toBe(true);
});
