const request = require('supertest');
const jwt = require('jsonwebtoken');
const { randomUUID } = require('crypto');
const { app, as } = require('./helpers/fixtures');
const { packageWorld } = require('./helpers/classPackages');
const { TeacherClassSettings, ClassPackageOrder: Order } = require('../src/models');
const cloudinary = require('../src/config/cloudinary');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const pause = (w, paused) => TeacherClassSettings.update({ salesPausedAt: paused ? new Date() : null }, { where: { userId: w.teacher.id } });
const photo = (user, buffer, name = 'foto.png') => request(app).post('/api/teacher/class-settings/photo')
  .set('Authorization', 'Bearer ' + jwt.sign({ id: user.id }, process.env.JWT_SECRET)).attach('photo', buffer, name);
const settings = (user, body) => request(app).patch('/api/teacher/class-settings')
  .set('Authorization', 'Bearer ' + jwt.sign({ id: user.id }, process.env.JWT_SECRET)).send(body);
const claim = (w, user = w.buyer) => as(user).post(`/api/class-packages/${w.template.id}/claim`, { versionId: w.version.id });

beforeEach(() => { Object.assign(process.env, { FEATURE_CHAT: '1', FEATURE_CLASS_PACKAGES: '1', PAYMENTS_FAKE: '1' }); });
afterEach(() => { jest.restoreAllMocks(); delete process.env.FEATURE_CHAT; delete process.env.FEATURE_CLASS_PACKAGES; });

test('la landing puede leer los paquetes desde otro dominio, y nada más', async () => {
  const w = await packageWorld();
  const landing = { Origin: 'https://spanishnow.example' };
  const open = await request(app).get(`/api/public/teachers/${w.teacher.id}/class-packages`).set(landing).expect(200);
  expect(open.headers['access-control-allow-origin']).toBe('*');
  expect(open.headers['access-control-allow-credentials']).toBeUndefined();
  expect(open.headers['cache-control']).toBe('no-store');
  expect(open.body.items[0].current).toMatchObject({ priceAmount: 9000, currency: 'USD', sessionsCount: 4, minutesPerSession: 50 });
  expect(open.text).not.toMatch(/hotmartProductId|hotmartOfferCode|hotmartCheckoutUrl|email/);
  const other = await request(app).get(`/api/public/class-packages/${w.template.id}`).set(landing).expect(200);
  expect(other.headers['access-control-allow-origin']).toBeUndefined();
  // La propia plataforma conserva su permiso de siempre.
  const own = await request(app).get(`/api/public/teachers/${w.teacher.id}/class-packages`).set('Origin', 'http://localhost:4200').expect(200);
  expect(own.headers['access-control-allow-origin']).toBe('http://localhost:4200');
});

test('en pausa: la landing ve los precios, el enlace explica la pausa y no se puede comprar', async () => {
  const w = await packageWorld();
  await settings(w.teacher, { websiteUrl: 'https://spanishnow.example/packages/' }).expect(200);
  await pause(w, true);
  const catalog = await request(app).get(`/api/public/teachers/${w.teacher.id}/class-packages`).expect(200);
  expect(catalog.body).toMatchObject({ salesPaused: true, items: [{ id: w.template.id }] });
  const page = await request(app).get(`/api/public/class-packages/${w.template.id}`).expect(409);
  expect(page.body).toMatchObject({ code: 'sales_paused', params: { teacher: w.teacher.name, websiteUrl: 'https://spanishnow.example/packages/' } });
  expect((await claim(w).expect(409)).body.code).toBe('sales_paused');
  await pause(w, false);
  const preview = (await request(app).get(`/api/public/class-packages/${w.template.id}`).expect(200)).body;
  expect(preview).toMatchObject({ refundWindowHours: 360, teacher: { photoUrl: null, websiteUrl: 'https://spanishnow.example/packages/' } });
  await claim(w).expect(201);
});

test('la página web se valida y se puede quitar', async () => {
  const w = await packageWorld();
  const save = websiteUrl => settings(w.teacher, { websiteUrl });
  for (const bad of ['http://spanishnow.example', 'javascript:alert(1)', 'https://user:pass@spanishnow.example', 'spanishnow', 7, 'https://a.example/' + 'x'.repeat(300)]) await save(bad).expect(400);
  expect((await save('https://spanishnow.example').expect(200)).body.websiteUrl).toBe('https://spanishnow.example/');
  expect((await save('').expect(200)).body.websiteUrl).toBeNull();
  await settings(w.buyer, { websiteUrl: 'https://a.example' }).expect(403);
});

test('la foto se sube, la ve el alumno en su oferta y se puede quitar', async () => {
  const w = await packageWorld();
  jest.spyOn(cloudinary, 'canUpload').mockReturnValue(true);
  const upload = jest.spyOn(cloudinary, 'uploadFromBuffer').mockResolvedValue({ secure_url: 'https://media.example/solange.png' });
  await photo(w.buyer, PNG).expect(403);
  await photo(w.teacher, Buffer.from('<svg onload="x"/>'), 'foto.png').expect(400);
  await as(w.teacher).post('/api/teacher/class-settings/photo', {}).expect(400);
  expect((await photo(w.teacher, Buffer.alloc(5 * 1024 * 1024 + 1)).expect(413)).body.code).toBe('photo_too_large');
  expect(upload).not.toHaveBeenCalled();
  expect((await photo(w.teacher, PNG).expect(200)).body.photoUrl).toBe('https://media.example/solange.png');
  const offer = (await claim(w).expect(201)).body;
  expect((await as(w.buyer).get('/api/class-offers/' + offer.id).expect(200)).body.teacher.photoUrl).toBe('https://media.example/solange.png');
  upload.mockRejectedValueOnce(new Error('sin red'));
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  expect((await photo(w.teacher, PNG).expect(502)).body.code).toBe('photo_upload_failed');
  expect((await TeacherClassSettings.findByPk(w.teacher.id)).photoUrl).toBe('https://media.example/solange.png');
  expect((await as(w.teacher).delete('/api/teacher/class-settings/photo').expect(200)).body.photoUrl).toBeNull();
});

test('totales de ventas: separan moneda, descuentan reembolsos y no cuentan ventas ajenas', async () => {
  const w = await packageWorld();
  const { id: offerId } = (await claim(w).expect(201)).body;
  const order = (status, amount, currency = 'USD', refundedAmount = 0) => Order.create({ offerId, buyerId: w.buyer.id, amount, currency, provider: 'fake', status, refundedAmount, checkoutRef: randomUUID().replaceAll('-', '') });
  await order('paid', 10000); await order('partially_refunded', 6000, 'USD', 2000); await order('paid', 5000, 'EUR');
  await order('refunded', 9000, 'USD', 9000); await order('failed', 9000); await order('paid_needs_review', 9000); await order('pending', 6000);
  const other = await packageWorld();
  const mine = (await as(w.teacher).get('/api/teacher/class-sales').expect(200)).body;
  expect(mine.items[0]).toMatchObject({ sessionsCount: expect.any(Number), minutesPerSession: expect.any(Number) }); // la pantalla arma «4 clases de 50 minutos»
  expect(mine.summary).toEqual({ paid: 3, pending: 1, totals: [{ currency: 'EUR', amount: 5000 }, { currency: 'USD', amount: 14000 }] });
  expect((await as(w.teacher).get('/api/teacher/class-sales?before=' + mine.items[0].id).expect(200)).body.summary).toBeUndefined();
  expect((await as(other.teacher).get('/api/teacher/class-sales').expect(200)).body.summary).toEqual({ paid: 0, pending: 0, totals: [] });
});
