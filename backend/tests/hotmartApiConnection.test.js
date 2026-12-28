// Conexión del docente con la API de Hotmart: claves cifradas, token reutilizado y rechazo visible. Todo con la cuenta ficticia.
const { as, createUser } = require('./helpers/fixtures');
const { TeacherHotmartConnection: Connection, AuditLog } = require('../src/models');
const connection = require('../src/services/hotmartApiConnection');
const fake = require('../src/services/hotmartApiFake');

const path = '/api/teacher/class-packages/hotmart/api';
const keys = { clientId: 'cliente-ficticio', clientSecret: 'secreto-ficticio-1', basic: 'Basic YmFzaWNvLWZpY3RpY2lv' };
const saved = {};
beforeEach(() => {
  for (const name of ['FEATURE_CLASS_PACKAGES', 'PAYMENTS_FAKE', 'GOOGLE_TOKEN_ENCRYPTION_KEY']) saved[name] = process.env[name];
  process.env.FEATURE_CLASS_PACKAGES = '1'; process.env.PAYMENTS_FAKE = '1';
  process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  fake.reset();
});
afterEach(() => { for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value; });

test('guarda las claves cifradas, muestra la cuenta y nunca devuelve las claves', async () => {
  const teacher = await createUser('teacher', 'w28-api');
  expect((await as(teacher).get(path)).body).toEqual({ connected: false, status: 'disconnected', account: null, checkedAt: null });
  const response = await as(teacher).put(path, keys);
  expect(response.status).toBe(200);
  expect(response.body).toMatchObject({ connected: true, status: 'connected', account: 'Cuenta ficticia' });
  const row = await Connection.findByPk(teacher.id);
  const stored = JSON.stringify(row.toJSON());
  for (const secret of [keys.clientId, keys.clientSecret, 'YmFzaWNvLWZpY3RpY2lv', 'token-ficticio']) {
    expect(stored).not.toContain(secret); expect(response.text).not.toContain(secret);
  }
  expect(row.classActiveDigest).toBeNull();
  expect(JSON.stringify(await AuditLog.findAll({ where: { actorId: teacher.id } }))).not.toContain(keys.clientSecret);
});

test('unas claves mal copiadas no reemplazan a las que funcionan', async () => {
  const teacher = await createUser('teacher', 'w28-api-mal');
  await as(teacher).put(path, keys);
  const before = (await Connection.findByPk(teacher.id)).apiCredentials;
  const rejected = await as(teacher).put(path, { ...keys, clientId: 'rechazada-ficticia' });
  expect(rejected.status).toBe(409);
  expect(rejected.body.code).toBe('hotmart_api_credentials_rejected');
  for (const body of [{ ...keys, basic: '' }, { ...keys, clientSecret: 'con espacio' }, { ...keys, extra: 1 }, {}]) expect((await as(teacher).put(path, body)).status).toBe(400);
  expect((await Connection.findByPk(teacher.id)).apiCredentials).toBe(before);
  expect((await as(teacher).get(path)).body.connected).toBe(true);
});

test('solo la docente dueña la maneja, y desconectar no toca la clave de los avisos', async () => {
  const teacher = await createUser('teacher', 'w28-api-duena');
  const other = await createUser('teacher', 'w28-api-otra');
  const student = await createUser('student', 'w28-api-alumno');
  await as(teacher).put(path, keys);
  await Connection.update({ classActiveDigest: 'a'.repeat(64) }, { where: { teacherId: teacher.id } });
  for (const response of [await as(student).get(path), await as(student).put(path, keys), await as(student).delete(path)]) expect(response.status).toBe(403);
  expect((await as(other).delete(path)).body.connected).toBe(false);
  expect((await as(teacher).get(path)).body.connected).toBe(true);
  expect((await as(teacher).delete(path)).body).toMatchObject({ connected: false, status: 'disconnected' });
  expect(await Connection.findByPk(teacher.id)).toMatchObject({ apiCredentials: null, apiToken: null, classActiveDigest: 'a'.repeat(64) });
});

test('reutiliza el token vigente y lo renueva cuando está por vencer', async () => {
  const teacher = await createUser('teacher', 'w28-api-token');
  await as(teacher).put(path, keys);
  const authorize = jest.spyOn(fake, 'authorize');
  try {
    const run = () => connection.use(teacher.id, (api, getToken) => api.me(getToken));
    await run();
    expect(authorize).not.toHaveBeenCalled();
    await Connection.update({ apiTokenExpiresAt: new Date(Date.now() + 60000) }, { where: { teacherId: teacher.id } });
    await run(); await run();
    expect(authorize).toHaveBeenCalledTimes(1);
  } finally { authorize.mockRestore(); }
});

test('claves borradas en Hotmart o ilegibles quedan marcadas; un corte de red no', async () => {
  const teacher = await createUser('teacher', 'w28-api-rechazo');
  await as(teacher).put(path, keys);
  const run = () => connection.use(teacher.id, (api, getToken) => api.me(getToken));
  fake.reset({ unavailable: true });
  await expect(run()).rejects.toMatchObject({ code: 'hotmart_api_unavailable' });
  expect((await as(teacher).get(path)).body.status).toBe('connected');
  fake.reset({ revoked: true });
  await expect(run()).rejects.toMatchObject({ code: 'hotmart_api_credentials_rejected' });
  expect((await as(teacher).get(path)).body).toMatchObject({ connected: false, status: 'rejected', account: 'Cuenta ficticia' });
  fake.reset();
  await run();
  expect((await as(teacher).get(path)).body.status).toBe('connected');
  process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 8).toString('base64');
  await expect(run()).rejects.toMatchObject({ code: 'hotmart_api_credentials_rejected' });
  await expect(connection.use(999999, () => null)).rejects.toMatchObject({ code: 'hotmart_api_not_connected' });
});

test('sin clave de cifrado en el servidor no consulta ni guarda nada', async () => {
  const teacher = await createUser('teacher', 'w28-api-sincifrado');
  delete process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
  expect((await as(teacher).put(path, keys)).status).toBe(503);
  expect(await Connection.findByPk(teacher.id)).toBeNull();
});
