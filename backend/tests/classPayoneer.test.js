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

async function world({ enabled = true, link } = {}) {
  const w = await packageWorld();
  if (enabled) expect((await settings(w.teacher, { payoneerEnabled: true })).status).toBe(200);
  if (link) expect((await as(w.teacher).put(`/api/teacher/class-packages/${w.template.id}/payoneer`, { url: link, version: w.version.version })).status).toBe(200);
  const { offer } = await offers.send(w.teacher, w.conversation.id, { templateVersionId: w.version.id }, randomUUID());
  return { ...w, offer };
}
const start = (w, method = 'payoneer', key = randomUUID()) => as(w.buyer).post(`/api/class-offers/${w.offer.id}/checkout`, { method }).set('Idempotency-Key', key);
const reported = w => as(w.buyer).post(`/api/class-offers/${w.offer.id}/checkout/reported`, {});
const sale = (user, id, action, body = {}) => as(user).post(`/api/teacher/class-sales/${id}/payoneer-${action}`, body);
const state = async w => (await as(w.buyer).get(`/api/class-offers/${w.offer.id}/checkout`)).body;
const kinds = async id => (await OutboxJob.findAll({ where: { topic: 'email.payoneer', aggregateId: id }, order: [['id', 'ASC']] })).map(j => j.payload.kind);
async function paidWorld() {
  const w = await world({ link: LINK });
  const id = (await start(w)).body.order.id;
  await reported(w);
  expect((await sale(w.teacher, id, 'confirm')).status).toBe(200);
  return { ...w, id, purchase: await Purchase.findOne({ where: { orderId: id } }) };
}

test('sin link fijo: la docente lo manda, el alumno avisa y solo su confirmación acredita, una vez', async () => {
  const w = await world();
  const first = await start(w);
  expect(first.status).toBe(200);
  expect(first.body).toMatchObject({ checkoutUrl: null, order: { provider: 'payoneer', status: 'pending', amount: 9000, currency: 'USD', payoneerUrl: null, buyerReportedAt: null } });
  const id = first.body.order.id;
  expect((await reported(w)).body.code).toBe('offer_not_payable'); // todavía no tiene con qué pagar
  expect((await sale(w.teacher, id, 'link', { url: LINK })).body.payoneerUrl).toBe(LINK);
  expect((await state(w)).order.payoneerUrl).toBe(LINK);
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
  expect(await kinds(id)).toEqual(['requested', 'link', 'reported']);
  expect(await Message.count({ where: { offerId: w.offer.id, eventCode: 'package_payment_confirmed' } })).toBe(1);
  expect((await as(w.teacher).get('/api/teacher/class-sales')).body.waiting).toEqual([]);
});

test('link fijo del paquete: el alumno lo recibe al instante, salvo que haya cambiado el precio', async () => {
  const w = await world({ link: LINK });
  const r = await start(w);
  expect(r.body.order.payoneerUrl).toBe(LINK);
  expect(await kinds(r.body.order.id)).toEqual([]);
  const values = Object.fromEntries(catalog.FIELDS.map(k => [k, w.version[k]]));
  const changed = await catalog.newVersion(w.teacher, w.template.id, { ...values, version: w.version.version, priceAmount: 12000 });
  expect(changed.payoneer).toEqual({ url: LINK, stale: true });
  const { offer } = await offers.send(w.teacher, w.conversation.id, { templateVersionId: changed.current.id }, randomUUID());
  expect((await start({ ...w, offer })).body.order).toMatchObject({ amount: 12000, payoneerUrl: null });
});

test('nadie más que la docente de la venta puede confirmar, y el link nunca se publica', async () => {
  const w = await world({ link: LINK });
  const id = (await start(w)).body.order.id;
  const stranger = await createUser('teacher', 'payoneer-stranger');
  for (const user of [w.buyer, w.other, stranger]) for (const action of ['confirm', 'not-received', 'link']) expect((await sale(user, id, action, action === 'link' ? { url: LINK } : {})).status).toBe(404);
  expect((await as(w.other).post(`/api/class-offers/${w.offer.id}/checkout/reported`, {})).status).toBe(404);
  expect(await Purchase.count({ where: { offerId: w.offer.id } })).toBe(0);
  expect((await as(stranger).put(`/api/teacher/class-packages/${w.template.id}/payoneer`, { url: LINK, version: w.version.version })).status).toBe(404);
  expect(JSON.stringify(await catalog.publicCatalog(w.teacher.id))).not.toContain('payoneer');
});

test('solo se aceptan links https de Payoneer', async () => {
  const w = await world();
  const id = (await start(w)).body.order.id;
  for (const url of ['http://link.payoneer.com/a', 'https://payoneer.com.evil.test/a', 'https://evilpayoneer.com/a', 'https://user:x@payoneer.com/a', 'https://payoneer.com/', 'javascript:alert(1)', '', null, 5]) {
    expect((await sale(w.teacher, id, 'link', { url })).status).toBe(400);
  }
});

test('apagado no se ofrece; un medio desconocido se rechaza', async () => {
  const w = await world({ enabled: false });
  expect((await start(w)).body.code).toBe('payoneer_unavailable');
  expect((await start(w, 'paypal')).status).toBe(400);
  expect(await Order.count({ where: { offerId: w.offer.id } })).toBe(0);
  expect((await start(w, 'hotmart')).body.order.provider).toBe('fake');
});

test('cambiar de medio cierra el intento anterior; con el pago avisado ya no se puede, ni cancelar la oferta', async () => {
  const w = await world({ link: LINK });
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
  const w = await world({ link: LINK });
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
  const w = await world({ link: LINK });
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
  const w = await world({ link: LINK });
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
  const w = await world({ link: LINK });
  const id = (await start(w)).body.order.id;
  await reported(w);
  const mail = require('../src/services/mailService');
  const job = await OutboxJob.findOne({ where: { topic: 'email.payoneer', aggregateId: id } });
  await payoneer.deliver(job);
  await payoneer.deliver(job);
  expect(await AuditLog.count({ where: { action: 'payment.payoneer_email_delivered', entityId: id } })).toBe(1);
  const { payoneerNotice } = require('../src/services/emailTemplates');
  for (const locale of ['en', 'es']) for (const kind of ['requested', 'link', 'reported', 'not_received', 'refund_approved']) {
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
