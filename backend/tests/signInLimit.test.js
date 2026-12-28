// Límite de intentos con contraseña: ingreso, cambio de contraseña y pedido de enlace.
const { randomUUID } = require('node:crypto');
const { as, createUser } = require('./helpers/fixtures');
const { RateLimitBucket } = require('../src/models');

const login = (email, password) => as(null).post('/api/auth/login', { email, password });
beforeEach(async () => { await RateLimitBucket.destroy({ where: {} }); });

test('después de 10 contraseñas equivocadas hay que esperar, incluso con la correcta, y se avisa hasta cuándo', async () => {
  const user = await createUser('student', 'limite');
  for (let i = 0; i < 10; i += 1) expect((await login(user.email, 'equivocada')).status).toBe(401);
  const blocked = await login(user.email, 'jest-password-1');
  expect(blocked.status).toBe(429);
  expect(blocked.body.code).toBe('rate_limited');
  expect(new Date(blocked.body.params.retryAt).getTime()).toBeGreaterThan(Date.now());
  const other = await createUser('student', 'limite-otra');
  expect((await login(other.email, 'jest-password-1')).status).toBe(200);
});

test('varios intentos a la vez no pasan de largo y una cuenta inexistente responde igual', async () => {
  const email = `nadie-${randomUUID()}@jest.test`;
  const statuses = (await Promise.all(Array.from({ length: 16 }, () => login(email, 'x')))).map(r => r.status);
  expect(statuses.filter(s => s === 401)).toHaveLength(10);
  expect(statuses.filter(s => s === 429)).toHaveLength(6);
});

test('ingresar bien vuelve a empezar la cuenta', async () => {
  const user = await createUser('student', 'limite-ok');
  for (let round = 0; round < 2; round += 1) {
    for (let i = 0; i < 9; i += 1) expect((await login(user.email, 'equivocada')).status).toBe(401);
    expect((await login(user.email, 'jest-password-1')).status).toBe(200);
  }
  for (let i = 0; i < 15; i += 1) expect((await login(user.email, 'jest-password-1')).status).toBe(200);
  const stored = JSON.stringify(await RateLimitBucket.findAll({ raw: true }));
  expect(stored).not.toContain(user.email);
});

test('el cambio de contraseña y los correos de recuperación también tienen tope', async () => {
  const user = await createUser('student', 'limite-cambio');
  const change = currentPassword => as(user).post('/api/auth/change-password', { currentPassword, newPassword: 'nueva-clave-1' });
  for (let i = 0; i < 10; i += 1) expect((await change('equivocada')).status).toBe(401);
  expect((await change('jest-password-1')).status).toBe(429);
  for (let i = 0; i < 5; i += 1) expect((await as(null).post('/api/auth/forgot-password', { email: user.email })).status).toBe(200);
  expect((await as(null).post('/api/auth/forgot-password', { email: user.email })).status).toBe(429);
});
