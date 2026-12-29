const crypto = require('node:crypto');
const request = require('supertest');
const app = require('../src/app');
const M = require('../src/models');
const sessions = require('../src/services/classSessionService');
const zoom = require('../src/services/zoomService');
const adapter = require('../src/services/zoomAdapter');
const connection = require('../src/services/zoomConnection');
const cipher = require('../src/services/liveGoogleService');
const outbox = require('../src/services/outbox');
const { chain, uuid } = require('./helpers/classSessions');
const { as, createUser } = require('./helpers/fixtures');
const { connected } = require('./zoomFixtures');
beforeAll(() => {
  process.env.FEATURE_ZOOM = '1'; process.env.FEATURE_CLASS_SCHEDULING = '1'; process.env.FEATURE_CLASS_PACKAGES = '1'; process.env.INTEGRATIONS_FAKE = '1';
  process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 8).toString('base64'); process.env.ZOOM_WEBHOOK_SECRET_TOKEN = 'webhook-test-only';
});
afterAll(() => { for (const key of ['FEATURE_ZOOM', 'FEATURE_CLASS_SCHEDULING', 'FEATURE_CLASS_PACKAGES', 'INTEGRATIONS_FAKE', 'ZOOM_WEBHOOK_SECRET_TOKEN']) delete process.env[key]; });
const createdSessions = new Set();
const calendarConnections = new Set();
afterEach(async () => {
  jest.restoreAllMocks();
  // Estas fixtures no deben dejar jobs que agoten el lote de las pruebas compartidas W06.
  await M.OutboxJob.destroy({ where: { aggregateType: 'class_sessions', aggregateId: [...createdSessions] } });
  createdSessions.clear();
  await M.OutboxJob.destroy({ where: { aggregateType: 'external_connections', aggregateId: [...calendarConnections] } });
  calendarConnections.clear();
});
const refFor = sessionId => M.ExternalSyncRef.findOne({ where: { sessionId, provider: 'zoom' } });
const sync = sessionId => zoom.sync({ aggregateId: sessionId });
async function fixture() {
  const c = await chain(); await connected(c.teacher);
  const { session } = await sessions.create(c.teacher, c.body, uuid());
  createdSessions.add(session.id);
  const confirmed = await sessions.accept(c.students[0], session.id, 1);
  return { ...c, session: confirmed };
}
test('AC05: sync durable refleja UTC de NY y duración, configuración protegida sin grabación', async () => {
  const c = await fixture(); await sync(c.session.id);
  const ref = await refFor(c.session.id); const { tokens } = await connection.credentials(c.teacher.id);
  const meeting = await adapter.find(tokens, ref.correlationKey);
  expect(meeting).toMatchObject({ startsAt: c.session.startsAt.toISOString(), minutes: 50, timeZone: 'UTC',
    settings: { waitingRoom: true, passcodeRequired: true, autoRecording: 'none', joinBeforeHost: false } });
  expect(ref.status).toBe('ready'); expect(ref.syncedVersion).toBe(c.session.version);
  expect(await M.OutboxJob.count({ where: { aggregateId: c.session.id, topic: 'zoom.sync' } })).toBe(1);
});
// Zoom Basic corta cada reunión a los 40 min: la clase de 50 min se parte en tramos consecutivos (#98).
async function basicFixture() {
  const c = await chain(); await connected(c.teacher);
  const row = await connection.rowFor(c.teacher.id);
  await row.update({ capabilities: { ...row.capabilities, plan: 'basic', maxMinutes: 40 } });
  const { session } = await sessions.create(c.teacher, c.body, uuid());
  createdSessions.add(session.id);
  return { ...c, session: await sessions.accept(c.students[0], session.id, 1) };
}
test('cuenta Basic: una clase de 50 min se parte en dos reuniones consecutivas (40 + 10) con enlaces propios', async () => {
  const c = await basicFixture(); await sync(c.session.id);
  const ref = await refFor(c.session.id); const { tokens } = await connection.credentials(c.teacher.id);
  expect(ref.status).toBe('ready');
  const first = await adapter.find(tokens, ref.correlationKey);
  expect(first).toMatchObject({ startsAt: c.session.startsAt.toISOString(), minutes: 40 });
  expect(ref.parts).toHaveLength(1);
  const [second] = ref.parts;
  expect(second).toMatchObject({ index: 2, minutes: 10, startsAt: new Date(c.session.startsAt.getTime() + 40 * 60000).toISOString() });
  expect(await adapter.find(tokens, second.correlationKey)).toMatchObject({ startsAt: second.startsAt, minutes: 10, settings: { waitingRoom: true } });
  expect(second.joinUrl).not.toBe(ref.joinUrl);
  expect(JSON.stringify(ref.parts)).not.toMatch(/start_url|zak=/); // solo enlaces de participante
});
test('cuenta Basic: sincronizar de nuevo no duplica reuniones y la clase de un solo tramo no usa parts', async () => {
  const c = await basicFixture(); await sync(c.session.id); const before = await refFor(c.session.id);
  await sync(c.session.id);
  const after = await refFor(c.session.id); const { tokens } = await connection.credentials(c.teacher.id);
  expect(after.externalId).toBe(before.externalId); expect(after.parts[0].externalId).toBe(before.parts[0].externalId);
  expect(after.parts).toHaveLength(1);
  // Con licencia (tope alto) vuelve a ser una sola reunión y el tramo sobrante se borra de Zoom.
  const row = await connection.rowFor(c.teacher.id);
  await row.update({ capabilities: { ...row.capabilities, plan: 'licensed', maxMinutes: 1800 } });
  await sync(c.session.id);
  const licensed = await refFor(c.session.id);
  expect(licensed.parts).toBeNull();
  expect(await adapter.find(tokens, before.parts[0].correlationKey)).toBeNull();
  expect(await adapter.find(tokens, licensed.correlationKey)).toMatchObject({ minutes: 50 });
});
test('cuenta Basic: ingreso por tramo (participante ve todos los enlaces, docente pide el tramo) y cancelar borra todas las reuniones', async () => {
  const c = await basicFixture(); await sync(c.session.id);
  const ref = await refFor(c.session.id);
  const student = await zoom.join(c.students[0], c.session.id);
  expect(student.parts.map(p => [p.index, p.minutes])).toEqual([[1, 40], [2, 10]]);
  expect(student.parts.every(p => /^https:\/\/zoom\.fake\.invalid\/j\/\d{8,12}/.test(p.joinUrl))).toBe(true);
  expect(student.part).toBe(1); // aún falta para la clase: el primer tramo
  expect(student.joinUrl).toBe(student.parts[0].joinUrl);
  const status = await zoom.sessionStatus(c.students[0], c.session.id);
  expect(status.parts.map(p => [p.index, p.minutes])).toEqual([[1, 40], [2, 10]]);
  expect(JSON.stringify(status)).not.toMatch(/joinUrl|zak=|start_url/);
  const second = await zoom.join(c.students[0], c.session.id, 2);
  expect(second.joinUrl).toBe(ref.parts[0].joinUrl); expect(second.part).toBe(2);
  const host = await zoom.join(c.teacher, c.session.id, 2);
  expect(host.hostUrl).toMatch(/^https:\/\/zoom\.fake\.invalid\/s\//); expect(host.part).toBe(2);
  expect(JSON.stringify(host.parts)).not.toMatch(/hostUrl|zak=|start_url/); // la lista no lleva enlaces de anfitrión
  const { tokens } = await connection.credentials(c.teacher.id);
  await M.ClassSession.update({ status: 'cancelled' }, { where: { id: c.session.id } });
  await sync(c.session.id);
  expect(await adapter.find(tokens, ref.correlationKey)).toBeNull();
  expect(await adapter.find(tokens, ref.parts[0].correlationKey)).toBeNull();
  expect((await refFor(c.session.id)).parts).toBeNull();
});
test('docente con sala de espera desactivada por defecto: la reunión se crea con sala de espera', async () => {
  const c = await fixture();
  const row = await connection.rowFor(c.teacher.id);
  await row.update({ capabilities: { ...row.capabilities, waitingRoom: false } });
  await sync(c.session.id);
  const ref = await refFor(c.session.id); const { tokens } = await connection.credentials(c.teacher.id);
  expect(ref.status).toBe('ready');
  expect(await adapter.find(tokens, ref.correlationKey)).toMatchObject({ waitingRoom: true, settings: { waitingRoom: true } });
});
test('reunión devuelta sin sala de espera: zoom_waiting_room_disabled y ref en needs_attention', async () => {
  const c = await fixture();
  process.env.ZOOM_FAKE_FORCE_WAITING_ROOM_OFF = '1';
  try { await expect(sync(c.session.id)).rejects.toMatchObject({ code: 'zoom_waiting_room_disabled' }); }
  finally { delete process.env.ZOOM_FAKE_FORCE_WAITING_ROOM_OFF; }
  const ref = await refFor(c.session.id);
  expect(ref).toMatchObject({ status: 'needs_attention', lastError: 'zoom_waiting_room_disabled' });
  await sync(c.session.id);
  expect((await refFor(c.session.id)).status).toBe('ready');
});
test('AC15: respuesta perdida después de crear se reconcilia incluso al recargar el adaptador', async () => {
  const c = await fixture(); const create = adapter.create;
  const spy = jest.spyOn(adapter, 'create').mockImplementationOnce(async (...args) => { await create(...args); throw new Error('https://zoom.us/s/secret?zak=secret token=secret'); });
  await expect(sync(c.session.id)).rejects.toMatchObject({ code: 'zoom_provider_unavailable' });
  expect((await refFor(c.session.id)).lastError).toBe('zoom_provider_unavailable');
  // Un proceso nuevo lee el mismo proveedor fake en disco.
  let nextAdapter;
  jest.isolateModules(() => { nextAdapter = require('../src/services/zoomAdapter'); });
  const { tokens } = await connection.credentials(c.teacher.id);
  expect(await nextAdapter.find(tokens, `zoom:session:${c.session.id}`)).toBeTruthy();
  await sync(c.session.id); expect(spy).toHaveBeenCalledTimes(1);
  expect((await refFor(c.session.id)).status).toBe('ready');
});
test('reprogramar actualiza la misma reunión; cancelar dos veces no toca saldo ni crea otra', async () => {
  const c = await fixture(); await sync(c.session.id); const original = await refFor(c.session.id);
  const p = await sessions.reschedule(c.teacher, c.session.id, { version: c.session.version,
    intent: { ...c.body.intent, localStart: c.body.intent.localStart.replace('09:00', '12:00') } });
  await sessions.accept(c.students[0], c.session.id, p.version); await sync(c.session.id);
  const updated = await refFor(c.session.id); expect(updated.externalId).toBe(original.externalId);
  const { tokens } = await connection.credentials(c.teacher.id);
  expect((await adapter.find(tokens, updated.correlationKey)).startsAt).toBe((await M.ClassSession.findByPk(c.session.id)).startsAt.toISOString());
  await sessions.cancel(c.teacher, c.session.id, { version: p.version, reason: 'Cancelación docente de prueba' });
  const before = (await c.purchases[0].reload()).toJSON();
  await sync(c.session.id); await sync(c.session.id);
  expect((await refFor(c.session.id)).status).toBe('cancelled'); expect(await adapter.find(tokens, original.correlationKey)).toBeNull();
  expect((await c.purchases[0].reload()).unitsAvailable).toBe(before.unitsAvailable);
});
test('AC16: host efímero solo dueño; alumno/Calendar/soporte no reciben el secreto', async () => {
  const c = await fixture(); await sync(c.session.id);
  const host = await as(c.teacher).get(`/api/class-sessions/${c.session.id}/join`);
  expect(host.body.hostUrl).toContain('/s/'); expect(host.headers['cache-control']).toBe('no-store');
  const next = await zoom.join(c.teacher, c.session.id); expect(next.hostUrl).not.toBe(host.body.hostUrl);
  const student = await zoom.join(c.students[0], c.session.id); expect(student.joinUrl).toContain('/j/'); expect(student).not.toHaveProperty('hostUrl');
  const other = await createUser('teacher', 'zoom-soporte'); await other.update({ permissions: ['class_sessions.support'] });
  expect((await as(other).get(`/api/class-sessions/${c.session.id}/join`)).status).toBe(404);
  const persisted = JSON.stringify(await refFor(c.session.id)); expect(persisted).not.toMatch(/zak|hostUrl|start_url|\/s\//);
  expect(JSON.stringify((await as(c.students[0]).get(`/api/class-sessions/${c.session.id}`)).body)).not.toMatch(/zak|hostUrl|start_url/);
  process.env.FEATURE_ZOOM = '0'; expect((await zoom.join(c.teacher, c.session.id)).hostUrl).toContain('/s/'); process.env.FEATURE_ZOOM = '1';
  // También una ref heredada sin ID externo debe validar que el enlace sea de participante.
  await (await refFor(c.session.id)).update({ externalId: null, joinUrl: 'https://zoom.us/s/123456789?zak=no_exponer' });
  await expect(zoom.join(c.students[0], c.session.id)).rejects.toMatchObject({ code: 'zoom_invalid_link' });
});
test('capacidad antes de proponer, ofrecer o comprar; no modifica agenda ni saldo', async () => {
  const c = await chain(); await connected(c.teacher);
  const row = await connection.rowFor(c.teacher.id);
  // Un tope de 10 min partiría la clase de 50 en 5 tramos: más de los permitidos (MAX_PARTS), así que se rechaza.
  await row.update({ capabilities: { ...row.capabilities, maxMinutes: 10 } });
  const proposed = await as(c.teacher).post('/api/class-sessions').set('Idempotency-Key', uuid()).send(c.body);
  expect(proposed.body.code).toBe('zoom_capacity_exceeded');
  const offer = await as(c.teacher).post(`/api/conversations/${c.conversations[0].id}/offers`).set('Idempotency-Key', uuid()).send({ templateVersionId: c.terms.id });
  expect(offer.body.code).toBe('zoom_capacity_exceeded');
  const order = await M.ClassOffer.findOne({ where: { teacherId: c.teacher.id } });
  expect((await as(c.students[0]).post(`/api/class-offers/${order.id}/checkout`).set('Idempotency-Key', uuid()).send({})).body.code).toBe('zoom_capacity_exceeded');
  expect(await M.ClassSession.count({ where: { teacherId: c.teacher.id } })).toBe(0);
});
test('manual: solo dueño con versión, URL participante válida y auditoría sin URL', async () => {
  const c = await fixture(); await connection.disconnect(c.teacher);
  for (const link of ['https://zoom.fake.invalid/j/123456789', 'https://zoom.us/s/123456789?zak=secret', 'https://zoom.us.evil.test/j/123456789', 'https://x@zoom.us/j/123456789', 'http://zoom.us/j/123456789', 'https://zoom.us/j/123456789?zak=secret']) {
    await expect(zoom.manual(c.teacher, c.session.id, { version: 1, joinUrl: link })).rejects.toMatchObject({ code: 'zoom_invalid_link' });
  }
  await expect(zoom.manual(c.students[0], c.session.id, { version: 1, joinUrl: 'https://zoom.us/j/123456789' })).rejects.toMatchObject({ code: 'not_found' });
  await expect(zoom.manual(c.teacher, c.session.id, { version: 99, joinUrl: null })).rejects.toMatchObject({ code: 'version_conflict' });
  await zoom.manual(c.teacher, c.session.id, { version: c.session.version, joinUrl: 'https://zoom.us/j/123456789?pwd=protected' });
  expect(await zoom.join(c.students[0], c.session.id)).toEqual({ joinUrl: 'https://zoom.us/j/123456789?pwd=protected', manual: true });
  expect((await refFor(c.session.id)).status).toBe('needs_attention');
  expect(JSON.stringify(await M.AuditLog.findAll({ where: { action: 'zoom.manual_link', entityId: c.session.id } }))).not.toContain('pwd=');
});
test('revocación deja estado accionable, retry independiente de Calendar y conserva reservas', async () => {
  const c = await fixture(); await sync(c.session.id);
  await connection.disconnect(c.teacher);
  await expect(sync(c.session.id)).rejects.toMatchObject({ code: 'integration_not_connected' });
  expect((await refFor(c.session.id)).status).toBe('needs_attention');
  await connected(c.teacher); await zoom.retry(c.teacher, c.session.id); await sync(c.session.id);
  expect((await refFor(c.session.id)).status).toBe('ready'); expect((await c.purchases[0].reload()).unitsReserved).toBe(1);
});
function webhook(body, { timestamp = String(Math.floor(Date.now() / 1000)), signature } = {}) {
  const raw = JSON.stringify(body);
  const signed = signature || `v0=${crypto.createHmac('sha256', process.env.ZOOM_WEBHOOK_SECRET_TOKEN).update(`v0:${timestamp}:${raw}`).digest('hex')}`;
  return request(app).post('/api/integrations/zoom/webhook').set('Content-Type', 'application/json').set('x-zm-request-timestamp', timestamp).set('x-zm-signature', signed).send(raw);
}
test('webhooks: firma, antigüedad, challenge y dedupe durable sin completar ni consumir', async () => {
  const c = await fixture(); await sync(c.session.id); const ref = await refFor(c.session.id);
  const { tokens } = await connection.credentials(c.teacher.id);
  const body = { event: 'meeting.ended', event_ts: Date.now(), payload: { account_id: tokens.accountId, object: { id: ref.externalId } } };
  expect((await webhook(body, { signature: 'v0=bad' })).status).toBe(401);
  expect((await webhook(body, { signature: 'v0=' + 'ñ'.repeat(64) })).status).toBe(401);
  expect((await webhook(body, { timestamp: String(Math.floor(Date.now() / 1000) - 400) })).status).toBe(401);
  const challenge = await webhook({ event: 'endpoint.url_validation', payload: { plainToken: 'challenge' } });
  expect(challenge.body.encryptedToken).toBe(crypto.createHmac('sha256', process.env.ZOOM_WEBHOOK_SECRET_TOKEN).update('challenge').digest('hex'));
  await webhook(body); await webhook(body);
  expect(await M.AuditLog.count({ where: { action: 'zoom.webhook', entityType: 'external_connections', entityId: ref.connectionId } })).toBe(1);
  expect((await M.ClassSession.findByPk(c.session.id)).status).toBe('confirmed'); expect((await c.purchases[0].reload()).unitsConsumed).toBe(0);
  await webhook({ ...body, event: 'meeting.deleted', payload: { ...body.payload, account_id: 'foreign' } });
  expect((await refFor(c.session.id)).status).toBe('ready');
  await webhook({ ...body, event: 'meeting.deleted' }); expect((await refFor(c.session.id)).lastError).toBe('zoom_meeting_missing');
  await webhook({ ...body, event: 'app_deauthorized' });
  expect((await connection.rowFor(c.teacher.id)).status).toBe('needs_attention');
  expect((await M.ClassSession.findByPk(c.session.id)).status).toBe('confirmed');
  expect((await c.purchases[0].reload()).unitsReserved).toBe(1);
});

test('meeting.updated emitido por el sync no vuelve a encolar Zoom ni Calendar', async () => {
  const c = await fixture();
  try {
    await sync(c.session.id);
    const proposal = await sessions.reschedule(c.teacher, c.session.id, { version: c.session.version,
      intent: { ...c.body.intent, localStart: c.body.intent.localStart.replace('09:00', '12:00') } });
    await sessions.accept(c.students[0], c.session.id, proposal.version);
    await M.ExternalConnection.create({ userId: c.teacher.id, provider: 'google_calendar', status: 'connected' });
    process.env.FEATURE_GOOGLE_CALENDAR = '1';
    await sync(c.session.id);

    const ref = await refFor(c.session.id);
    const session = await M.ClassSession.findByPk(c.session.id);
    const { tokens } = await connection.credentials(c.teacher.id);
    const zoomJobsBefore = await M.OutboxJob.count({ where: { aggregateId: c.session.id, topic: 'zoom.sync' } });
    const calendarJobsBefore = await M.OutboxJob.count({ where: { aggregateId: c.session.id, topic: 'calendar.sync' } });
    const result = await webhook({ event: 'meeting.updated', event_ts: Date.now(), payload: { account_id: tokens.accountId,
      object: { id: ref.externalId, host_id: tokens.userId, start_time: session.startsAt.toISOString(), duration: session.minutes } } });

    expect(result.status).toBe(200);
    expect(await M.OutboxJob.count({ where: { aggregateId: c.session.id, topic: 'zoom.sync' } })).toBe(zoomJobsBefore);
    expect(await M.OutboxJob.count({ where: { aggregateId: c.session.id, topic: 'calendar.sync' } })).toBe(calendarJobsBefore);
    expect((await refFor(c.session.id)).status).toBe('ready');

    const partial = await webhook({ event: 'meeting.updated', event_ts: Date.now() + 1, payload: { account_id: tokens.accountId,
      object: { id: ref.externalId } } });
    expect(partial.status).toBe(200);
    expect(await M.OutboxJob.count({ where: { aggregateId: c.session.id, topic: 'zoom.sync' } })).toBe(zoomJobsBefore);
    expect(await M.OutboxJob.count({ where: { aggregateId: c.session.id, topic: 'calendar.sync' } })).toBe(calendarJobsBefore);
    expect((await refFor(c.session.id)).status).toBe('ready');
  } finally { delete process.env.FEATURE_GOOGLE_CALENDAR; }
});

test('webhook distingue dos docentes de una misma cuenta Zoom por user_id/host_id', async () => {
  const a = await fixture(); const b = await fixture();
  await sync(a.session.id); await sync(b.session.id);
  const rowA = await connection.rowFor(a.teacher.id); const rowB = await connection.rowFor(b.teacher.id);
  const ordered = [{ row: rowA, fixture: a }, { row: rowB, fixture: b }].sort((left, right) => left.row.id - right.row.id);
  const [first, second] = ordered;
  const firstTokens = cipher.decrypt(first.row.credentials); const secondTokens = cipher.decrypt(second.row.credentials);
  firstTokens.accountId = 'zoom-shared-account'; secondTokens.accountId = 'zoom-shared-account';
  firstTokens.userId = 'zoom-teacher-first'; secondTokens.userId = 'zoom-teacher-second';
  await first.row.update({ credentials: cipher.encrypt(firstTokens) });
  await second.row.update({ credentials: cipher.encrypt(secondTokens) });
  const findAll = M.ExternalConnection.findAll;
  jest.spyOn(M.ExternalConnection, 'findAll').mockImplementation(options => findAll.call(M.ExternalConnection,
    { ...options, order: [['id', 'ASC']] }));

  const firstRef = await refFor(first.fixture.session.id); const secondRef = await refFor(second.fixture.session.id);
  const jobsBeforeB = await M.OutboxJob.count({ where: { aggregateId: second.fixture.session.id, topic: 'zoom.sync' } });
  const update = await webhook({ event: 'meeting.updated', event_ts: Date.now(), payload: { account_id: 'zoom-shared-account',
    object: { id: secondRef.externalId, host_id: 'zoom-teacher-second', start_time: new Date(second.fixture.session.startsAt.getTime() + 60000).toISOString(), duration: second.fixture.session.minutes } } });
  expect(update.status).toBe(200);
  expect(await M.OutboxJob.count({ where: { aggregateId: second.fixture.session.id, topic: 'zoom.sync' } })).toBe(jobsBeforeB + 1);
  expect((await refFor(first.fixture.session.id)).status).toBe('ready');
  expect((await refFor(second.fixture.session.id)).status).toBe('pending');

  const revoked = await webhook({ event: 'app_deauthorized', event_ts: Date.now() + 1,
    payload: { account_id: 'zoom-shared-account', user_id: 'zoom-teacher-second' } });
  expect(revoked.status).toBe(200);
  expect((await connection.rowFor(first.fixture.teacher.id)).status).toBe('connected');
  expect((await connection.rowFor(second.fixture.teacher.id)).status).toBe('needs_attention');
  expect((await refFor(first.fixture.session.id)).status).toBe('ready');
  expect((await refFor(second.fixture.session.id)).status).toBe('needs_attention');
});
test('outbox backoff y reintento después de límite de proveedor', async () => {
  const c = await fixture();
  const job = await M.OutboxJob.findOne({ where: { aggregateId: c.session.id, topic: 'zoom.sync' } });
  await job.update({ runAt: new Date(0) });
  jest.spyOn(adapter, 'find').mockRejectedValueOnce(new adapter.ZoomError('zoom_rate_limited', 429));
  const first = await outbox.runOnce({ limit: 1 }); expect(first.retried).toBe(1);
  await job.reload(); expect(job.attempts).toBe(1); expect(job.runAt.getTime()).toBeGreaterThan(Date.now());
  await job.update({ runAt: new Date(0) }); expect((await outbox.runOnce({ limit: 1 })).done).toBe(1);
  expect((await refFor(c.session.id)).status).toBe('ready');
});
test('concurrencia entre jobs de la misma sesión excluye duplicados', async () => {
  const c = await fixture(); const spy = jest.spyOn(adapter, 'create');
  const results = await Promise.allSettled([sync(c.session.id), sync(c.session.id)]);
  expect(results.some(r => r.status === 'fulfilled')).toBe(true); expect(spy).toHaveBeenCalledTimes(1);
});

test('Calendar recibe solo participante: sync listo y cambios manuales encolan recuperación', async () => {
  const c = await fixture();
  await M.ExternalConnection.create({ userId: c.teacher.id, provider: 'google_calendar', status: 'connected' });
  process.env.FEATURE_GOOGLE_CALENDAR = '1';
  try {
    await sync(c.session.id);
    let jobs = await M.OutboxJob.findAll({ where: { aggregateId: c.session.id, topic: 'calendar.sync' } });
    expect(jobs).toHaveLength(1); expect(JSON.stringify(jobs)).not.toMatch(/zak|hostUrl|start_url/);
    await zoom.manual(c.teacher, c.session.id, { version: c.session.version, joinUrl: 'https://zoom.us/j/123456789?pwd=manual' });
    jobs = await M.OutboxJob.findAll({ where: { aggregateId: c.session.id, topic: 'calendar.sync' } });
    expect(jobs).toHaveLength(2); expect((await refFor(c.session.id)).manualJoinUrl).toContain('/j/');
  } finally { delete process.env.FEATURE_GOOGLE_CALENDAR; }
});
test('cambio interno durante create converge a cancelación sin otra reserva ni reunión', async () => {
  const c = await fixture(); const create = adapter.create;
  jest.spyOn(adapter, 'create').mockImplementationOnce(async (...args) => {
    const result = await create(...args);
    await sessions.cancel(c.teacher, c.session.id, { version: c.session.version, reason: 'Cancelada durante efecto de proveedor' });
    return result;
  });
  await sync(c.session.id); expect((await refFor(c.session.id)).status).toBe('pending');
  await sync(c.session.id); expect((await refFor(c.session.id)).status).toBe('cancelled');
  expect((await c.purchases[0].reload()).unitsReserved).toBe(0);
});
test('clase próxima sin reunión genera aviso seguro al dueño', async () => {
  const c = await fixture();
  await M.ClassSession.update({ startsAt: new Date(Date.now() + 7200000) }, { where: { id: c.session.id } });
  expect((await zoom.sessions(c.teacher)).items[0].upcomingWithoutMeeting).toBe(true);
  const read = await as(c.students[0]).get(`/api/integrations/zoom/sessions/${c.session.id}`);
  expect(read.status).toBe(200); expect(JSON.stringify(read.body)).not.toMatch(/credentials|joinUrl|hostUrl/);
});

test('P2: webhook saltea un grant ilegible y procesa revocación de otro docente', async () => {
  const bad = await fixture();
  await (await connection.rowFor(bad.teacher.id)).update({ credentials: 'ilegible' });
  const good = await fixture(); await sync(good.session.id);
  const { tokens } = await connection.credentials(good.teacher.id);
  const result = await webhook({ event: 'app_deauthorized', event_ts: Date.now(), payload: { account_id: tokens.accountId } });
  expect(result.status).toBe(200);
  expect((await connection.rowFor(bad.teacher.id)).status).toBe('needs_attention');
  expect((await connection.rowFor(good.teacher.id)).status).toBe('needs_attention');
  expect((await refFor(good.session.id)).lastError).toBe('zoom_revoked');
});

test.each(['refresh', 'connect', 'complete'])('P2: %s concurrente conserva la reunión válida en ready', async operation => {
  const c = await fixture(); const create = adapter.create;
  jest.spyOn(adapter, 'create').mockImplementationOnce(async (...args) => {
    const meeting = await create(...args);
    if (operation === 'refresh') {
      await (await connection.rowFor(c.teacher.id)).update({ tokenExpiresAt: new Date(0) });
      await connection.credentials(c.teacher.id);
    } else if (operation === 'connect') await connection.connect(c.teacher);
    else await connected(c.teacher);
    return meeting;
  });
  await sync(c.session.id);
  expect((await refFor(c.session.id)).status).toBe('ready');
  expect(await zoom.join(c.students[0], c.session.id)).toMatchObject({ manual: false, joinUrl: expect.stringContaining('/j/') });
});
test('P2: cambio de cuenta durante create reencola y reconcilia sin exponer la reunión anterior', async () => {
  const c = await fixture(); const create = adapter.create;
  jest.spyOn(adapter, 'create').mockImplementationOnce(async (...args) => {
    const meeting = await create(...args); const row = await connection.rowFor(c.teacher.id);
    const tokens = cipher.decrypt(row.credentials); tokens.accountId = 'otra-cuenta-fake';
    await row.update({ credentials: cipher.encrypt(tokens), version: row.version + 1 });
    return meeting;
  });
  await sync(c.session.id);
  expect((await refFor(c.session.id)).status).toBe('needs_attention');
  expect(await M.OutboxJob.count({ where: { topic: 'zoom.sync', aggregateId: c.session.id } })).toBe(2);
  await expect(zoom.join(c.students[0], c.session.id)).rejects.toMatchObject({ code: 'integration_not_connected' });
  await sync(c.session.id);
  expect((await refFor(c.session.id)).status).toBe('ready');
});

test.each(['absent', 'disconnected', 'needs_attention', 'refresh'])('P2: agenda/oferta/checkout continúan con Zoom %s y permiten contingencia', async state => {
  process.env.FEATURE_CHAT = '1'; process.env.PAYMENTS_FAKE = '1';
  try {
    const w = await require('./helpers/classPackages').packageWorld();
    const c = await chain({ teacher: w.teacher, students: [w.buyer] });
    if (state !== 'absent') {
      await connected(c.teacher);
      const row = await connection.rowFor(c.teacher.id);
      await row.update(state === 'refresh' ? { tokenExpiresAt: new Date(0), refreshLockedUntil: new Date(Date.now() + 30000) } : { status: state, credentials: null });
    }
    const refresh = jest.spyOn(adapter, 'refresh');
    const proposed = await as(c.teacher).post('/api/class-sessions').set('Idempotency-Key', uuid()).send(c.body);
    expect(proposed.status).toBe(201); createdSessions.add(proposed.body.id);
    const accept = await as(c.students[0]).post(`/api/class-sessions/${proposed.body.id}/proposals/1/accept`).send({});
    expect(accept.status).toBe(200);
    const offer = await as(c.teacher).post(`/api/conversations/${w.conversation.id}/offers`).set('Idempotency-Key', uuid()).send({ templateVersionId: w.version.id });
    expect(offer.status).toBe(201);
    const checkout = await as(w.buyer).post(`/api/class-offers/${offer.body.id}/checkout`).set('Idempotency-Key', uuid()).send({});
    expect(checkout.status).toBe(200); expect(checkout.body.order.provider).toBe('fake');
    expect(refresh).not.toHaveBeenCalled();
    const ref = await refFor(proposed.body.id);
    if (state !== 'refresh') expect(ref.status).toBe('needs_attention');
    else {
      await expect(sync(proposed.body.id)).rejects.toMatchObject({ code: 'zoom_busy' });
      expect((await refFor(proposed.body.id)).status).toBe('needs_attention');
    }
    await zoom.manual(c.teacher, proposed.body.id, { version: accept.body.version, joinUrl: 'https://zoom.us/j/123456789?pwd=manual' });
    expect(await zoom.join(w.buyer, proposed.body.id)).toMatchObject({ manual: true });
  } finally { delete process.env.FEATURE_CHAT; delete process.env.PAYMENTS_FAKE; }
});

test('P3: meeting.deleted propio conserva la ref cancelled y no vuelve a needs_attention', async () => {
  const c = await fixture(); await sync(c.session.id); const ref = await refFor(c.session.id);
  const { tokens } = await connection.credentials(c.teacher.id);
  await sessions.cancel(c.teacher, c.session.id, { version: c.session.version, reason: 'Cancelación de prueba' });
  await sync(c.session.id);
  const event = { event: 'meeting.deleted', event_ts: Date.now(), payload: { account_id: tokens.accountId, object: { id: ref.externalId } } };
  expect((await webhook(event)).status).toBe(200); expect((await webhook(event)).status).toBe(200);
  expect(await refFor(c.session.id)).toMatchObject({ status: 'cancelled', lastError: null });
  expect((await c.purchases[0].reload()).unitsReserved).toBe(0);
});

test('P3: join canónico W06 respeta feature, autenticación, impersonación y pertenencia; conserva ICS', async () => {
  const c = await fixture(); await sync(c.session.id);
  process.env.FEATURE_ZOOM = '0';
  try {
    const denied = await as(c.teacher).get(`/api/class-sessions/${c.session.id}/join`);
    expect(denied.status).toBe(404); expect(denied.body.code).toBe('feature_disabled');
  } finally { process.env.FEATURE_ZOOM = '1'; }
  expect((await request(app).get(`/api/class-sessions/${c.session.id}/join`)).status).toBe(401);
  const token = require('jsonwebtoken').sign({ id: c.teacher.id, impersonatedBy: 999 }, process.env.JWT_SECRET);
  expect((await request(app).get(`/api/class-sessions/${c.session.id}/join`).set('Authorization', `Bearer ${token}`)).status).toBe(403);
  const teacher = await as(c.teacher).get(`/api/class-sessions/${c.session.id}/join`);
  expect(teacher.status).toBe(200); expect(teacher.body.hostUrl).toContain('/s/'); expect(teacher.headers['cache-control']).toBe('no-store');
  const student = await as(c.students[0]).get(`/api/class-sessions/${c.session.id}/join`);
  expect(student.body.joinUrl).toMatch(/^https:\/\/zoom\.fake\.invalid\/j\//); expect(student.headers['cache-control']).toBe('no-store');
  const ics = await as(c.students[0]).get(`/api/class-sessions/${c.session.id}/calendar.ics`);
  expect(ics.status).toBe(200); expect(ics.text).toContain('/j/'); expect(ics.text).not.toMatch(/zak=|\/s\//);
});

test('W07/W08: jobs calendar.sync entregan automático/manual sin host y sobreviven timeout sin duplicar', async () => {
  const c = await fixture(); const calendar = require('../src/services/googleCalendarService');
  const { fake } = require('../src/services/googleCalendar');
  const { IntegrationError } = require('../src/services/externalConnections');
  fake.reset(); process.env.FEATURE_GOOGLE_CALENDAR = '1';
  try {
    const started = new URL((await calendar.connect(c.teacher)).url);
    const redirected = new URL(await calendar.callback({ state: started.searchParams.get('state'), code: 'fake-code' }));
    await calendar.complete(c.teacher, redirected.searchParams.get('token'));
    const grant = await M.ExternalConnection.findOne({ where: { userId: c.teacher.id, provider: 'google_calendar' } });
    calendarConnections.add(grant.id);
    await sync(c.session.id);
    const automatic = await M.OutboxJob.findOne({ where: { aggregateId: c.session.id, topic: 'calendar.sync', dedupeKey: { [require('sequelize').Op.startsWith]: 'calendar:zoom:' } } });
    const run = async job => {
      await job.update({ status: 'pending', runAt: new Date(0) });
      const result = await outbox.runOnce({ limit: 1 }); await job.reload(); return result;
    };
    fake.loseResponseNext('insertEvent', new IntegrationError(503, 'provider_unavailable', {}, { retryable: true }));
    expect((await run(automatic)).retried).toBe(1); expect(fake.eventCount(fake.DEDICATED_ID)).toBe(1);
    expect((await run(automatic)).done).toBe(1); expect((await run(automatic)).done).toBe(1);
    let event = fake.events()[0]; const eventId = event.id;
    expect(event.startsAt).toBe(c.session.startsAt.toISOString());
    expect(event.description).toContain((await refFor(c.session.id)).joinUrl);
    expect(JSON.stringify(event)).not.toMatch(/zak=|hostUrl|start_url|\/s\//);
    await connection.disconnect(c.teacher);
    const manual = 'https://zoom.us/j/123456789?pwd=contingencia';
    await zoom.manual(c.teacher, c.session.id, { version: c.session.version, joinUrl: manual });
    let job = await M.OutboxJob.findOne({ where: { aggregateId: c.session.id, topic: 'calendar.sync', dedupeKey: { [require('sequelize').Op.startsWith]: 'calendar:zoom-manual:' } }, order: [['id', 'DESC']] });
    expect((await run(job)).done).toBe(1);
    event = fake.events()[0]; expect(event.id).toBe(eventId); expect(event.description).toContain(manual);
    expect(fake.eventCount(fake.DEDICATED_ID)).toBe(1); expect((await refFor(c.session.id)).status).toBe('needs_attention');
    await zoom.manual(c.teacher, c.session.id, { version: c.session.version, joinUrl: null });
    job = await M.OutboxJob.findOne({ where: { aggregateId: c.session.id, topic: 'calendar.sync', dedupeKey: { [require('sequelize').Op.startsWith]: 'calendar:zoom-manual:' } }, order: [['id', 'DESC']] });
    expect((await run(job)).done).toBe(1); expect(fake.events()[0].description).not.toContain('zoom.us');
    expect(fake.eventCount(fake.DEDICATED_ID)).toBe(1);
  } finally { delete process.env.FEATURE_GOOGLE_CALENDAR; }
});

// W34: el evento se creaba antes que la reunión y Google mandaba dos invitaciones por la misma clase.
describe('una sola invitación de Google por clase', () => {
  const { Op } = require('sequelize');
  const { fake } = require('../src/services/googleCalendar');
  const byKey = (sessionId, prefix) => M.OutboxJob.findOne({ where: { aggregateId: sessionId, topic: 'calendar.sync', dedupeKey: { [Op.startsWith]: prefix } }, order: [['id', 'DESC']] });
  const run = async job => { await job.update({ status: 'pending', runAt: new Date(0) }); const result = await outbox.runOnce({ limit: 1 }); await job.reload(); return result; };
  beforeEach(() => { fake.reset(); process.env.FEATURE_GOOGLE_CALENDAR = '1'; });
  afterEach(() => { delete process.env.FEATURE_GOOGLE_CALENDAR; });
  async function booked() {
    const calendar = require('../src/services/googleCalendarService');
    const c = await chain(); await connected(c.teacher);
    const state = new URL((await calendar.connect(c.teacher)).url).searchParams.get('state');
    await calendar.complete(c.teacher, new URL(await calendar.callback({ state, code: 'fake-code' })).searchParams.get('token'));
    calendarConnections.add((await M.ExternalConnection.findOne({ where: { userId: c.teacher.id, provider: 'google_calendar' } })).id);
    const { session } = await sessions.create(c.teacher, c.body, uuid());
    createdSessions.add(session.id);
    return { ...c, session: await sessions.accept(c.students[0], session.id, 1) };
  }
  test('el evento se crea cuando la reunión está lista, ya con el enlace, y no se vuelve a escribir', async () => {
    const c = await booked(); const insert = jest.spyOn(fake, 'insertEvent'), patch = jest.spyOn(fake, 'patchEvent');
    expect((await run(await byKey(c.session.id, 'google_calendar.sync:'))).done).toBe(1);
    expect(insert).not.toHaveBeenCalled();
    await sync(c.session.id);
    expect((await run(await byKey(c.session.id, 'calendar:zoom:'))).done).toBe(1);
    expect(fake.events()[0].description).toContain((await refFor(c.session.id)).joinUrl);
    const backup = await byKey(c.session.id, 'calendar.sync:');
    expect(backup.runAt.getTime()).toBeGreaterThan(Date.now());
    expect((await run(backup)).done).toBe(1);
    expect(insert).toHaveBeenCalledTimes(1); expect(patch).not.toHaveBeenCalled();
  });
  test('si Zoom no puede crear la reunión, el evento sale igual, sin enlace', async () => {
    const c = await booked();
    await run(await byKey(c.session.id, 'google_calendar.sync:'));
    jest.spyOn(adapter, 'create').mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'zoom_provider_unavailable' }));
    await expect(sync(c.session.id)).rejects.toMatchObject({ code: 'zoom_provider_unavailable' });
    expect(fake.events()).toHaveLength(0);
    expect((await run(await byKey(c.session.id, 'calendar.sync:'))).done).toBe(1);
    expect(fake.events()).toHaveLength(1); expect(fake.events()[0].description).not.toContain('/j/');
  });
  test('sin Zoom trabajando no se espera a nadie', async () => {
    const c = await booked();
    await M.OutboxJob.update({ status: 'failed' }, { where: { aggregateId: c.session.id, topic: 'zoom.sync' } });
    expect((await run(await byKey(c.session.id, 'google_calendar.sync:'))).done).toBe(1);
    expect(fake.events()).toHaveLength(1);
  });
});

// W33: antes, la primera persona después de una hora recibía zoom_capacity_unknown al pagar, ofrecer o proponer.
const expire = async (teacherId, extra = {}) => {
  const row = await connection.rowFor(teacherId);
  await row.update({ capabilities: { ...row.capabilities, checkedAt: new Date(Date.now() - 61 * 60000).toISOString(), ...extra } });
  return row;
};
const capabilityJobs = row => M.OutboxJob.findAll({ where: { topic: 'zoom.capabilities', aggregateId: row.id } });
const dropJobs = row => M.OutboxJob.destroy({ where: { topic: 'zoom.capabilities', aggregateId: row.id } });

test('caché vencida: el preflight la actualiza en el momento y decide con el dato nuevo', async () => {
  const c = await chain(); await connected(c.teacher);
  const row = await expire(c.teacher.id, { maxParticipants: 9999 });
  const provider = jest.spyOn(adapter, 'capabilities').mockResolvedValue({ ...row.capabilities, maxParticipants: 2 });
  await expect(zoom.assertCapacity(c.teacher.id, 50, 2, { preflight: true })).rejects.toMatchObject({ code: 'zoom_capacity_exceeded' });
  await expect(zoom.assertCapacity(c.teacher.id, 50, 1, { preflight: true })).resolves.toBeUndefined();
  expect(provider).toHaveBeenCalledTimes(1);
  expect(await capabilityJobs(row)).toHaveLength(0);
});

test('caché vencida: solicitudes simultáneas comparten una sola consulta a Zoom', async () => {
  const c = await chain(); await connected(c.teacher); const row = await expire(c.teacher.id);
  const provider = jest.spyOn(adapter, 'capabilities').mockImplementation(async () => { await new Promise(r => setTimeout(r, 50)); return row.capabilities; });
  await Promise.all([1, 2, 3].map(() => zoom.assertCapacity(c.teacher.id, 50, 1, { preflight: true })));
  expect(provider).toHaveBeenCalledTimes(1);
});

test('caché vencida y Zoom caído: usa la última copia verificada, conserva sus límites y encola el refresco', async () => {
  const c = await chain(); await connected(c.teacher); const row = await expire(c.teacher.id, { maxParticipants: 2 });
  jest.spyOn(adapter, 'capabilities').mockRejectedValue(Object.assign(new Error('caído'), { code: 'zoom_provider_unavailable', statusCode: 503, retryable: true }));
  try {
    await expect(zoom.assertCapacity(c.teacher.id, 50, 1, { preflight: true })).resolves.toBeUndefined();
    await expect(zoom.assertCapacity(c.teacher.id, 50, 2, { preflight: true })).rejects.toMatchObject({ code: 'zoom_capacity_exceeded' });
    expect(await capabilityJobs(row)).toHaveLength(1);
    // Sin ninguna copia verificada no se supone una capacidad.
    await (await connection.rowFor(c.teacher.id)).update({ capabilities: null });
    await expect(zoom.assertCapacity(c.teacher.id, 50, 1, { preflight: true })).rejects.toMatchObject({ code: 'zoom_capacity_unknown' });
  } finally { await dropJobs(row); }
});

test('caché vencida y Zoom colgado: la persona espera como máximo el límite', async () => {
  const c = await chain(); await connected(c.teacher); const row = await expire(c.teacher.id);
  let release; jest.spyOn(adapter, 'capabilities').mockImplementation(() => new Promise(resolve => { release = () => resolve(row.capabilities); }));
  const started = Date.now();
  try {
    await expect(zoom.assertCapacity(c.teacher.id, 50, 1, { preflight: true })).resolves.toBeUndefined();
    expect(Date.now() - started).toBeLessThan(7500);
  } finally { release?.(); await new Promise(r => setTimeout(r, 100)); await dropJobs(row); }
}, 15000);

test('caché vencida: proponer, ofrecer y pagar funcionan al primer intento', async () => {
  process.env.FEATURE_CHAT = '1'; process.env.PAYMENTS_FAKE = '1';
  try {
    const w = await require('./helpers/classPackages').packageWorld();
    const c = await chain({ teacher: w.teacher, students: [w.buyer] }); await connected(w.teacher);
    await expire(w.teacher.id);
    const proposed = await as(w.teacher).post('/api/class-sessions').set('Idempotency-Key', uuid()).send(c.body);
    expect(proposed.status).toBe(201); createdSessions.add(proposed.body.id);
    await expire(w.teacher.id);
    const offer = await as(w.teacher).post(`/api/conversations/${w.conversation.id}/offers`).set('Idempotency-Key', uuid()).send({ templateVersionId: w.version.id });
    expect(offer.status).toBe(201);
    await expire(w.teacher.id);
    const checkout = await as(w.buyer).post(`/api/class-offers/${offer.body.id}/checkout`).set('Idempotency-Key', uuid()).send({});
    expect(checkout.status).toBe(200);
  } finally { delete process.env.FEATURE_CHAT; delete process.env.PAYMENTS_FAKE; }
});

test('sync actualiza caché heredada antes de crear y no resucita un grant desconectado durante el refresco', async () => {
  const c = await fixture(); const row = await connection.rowFor(c.teacher.id);
  await row.update({ capabilities: { maxMinutes: 120, maxParticipants: 100 } });
  const provider = jest.spyOn(adapter, 'capabilities');
  await sync(c.session.id);
  expect(provider).toHaveBeenCalledTimes(1);
  expect((await connection.rowFor(c.teacher.id)).capabilities).toMatchObject({ cacheVersion: 1, plan: 'fake' });
  provider.mockImplementationOnce(async () => { await connection.disconnect(c.teacher); return row.capabilities; });
  await expect(connection.refreshCapabilities(c.teacher.id)).rejects.toMatchObject({ code: 'integration_not_connected' });
  expect((await connection.rowFor(c.teacher.id)).capabilities).toBeNull();
});

test.each([null, 0, -1, 2.5, '100'])('preflight rechaza participantes inválidos si Zoom también los devuelve así (%s)', async maxParticipants => {
  const c = await chain(); await connected(c.teacher); const row = await connection.rowFor(c.teacher.id);
  await row.update({ capabilities: { ...row.capabilities, maxParticipants } });
  jest.spyOn(adapter, 'capabilities').mockResolvedValue({ ...row.capabilities, maxParticipants });
  try { await expect(zoom.assertCapacity(c.teacher.id, 50, 1, { preflight: true })).rejects.toMatchObject({ code: 'zoom_capacity_unknown' }); }
  finally { await M.OutboxJob.destroy({ where: { topic: 'zoom.capabilities', aggregateId: row.id } }); }
});

test.each([
  ['segundos', '7200', 7200000],
  ['fecha HTTP', 'Sat, 01 Jan 2000 14:00:00 GMT', 7200000],
  ['sin encabezado', null, 30000],
  ['inválido', 'no-es-fecha', 30000],
  ['menor al backoff', '1', 30000],
  ['supera el máximo local', '172800', 172800000]
])('429 extremo a extremo con reloj controlado (%s): adaptador → zoomService → outbox', async (_, header, delay) => {
  const c = await fixture();
  const job = await M.OutboxJob.findOne({ where: { aggregateId: c.session.id, topic: 'zoom.sync' } });
  await job.update({ runAt: new Date(0) });
  const now = Date.parse('2000-01-01T12:00:00Z');
  jest.spyOn(Date, 'now').mockReturnValue(now);
  // La fixture se conectó antes de fijar el reloj: alinear solo sus metadatos de caché.
  const row = await connection.rowFor(c.teacher.id);
  await row.update({ capabilities: { ...row.capabilities, checkedAt: new Date(now).toISOString() } });
  const real = require('../src/services/zoomRealAdapter').createZoomRealAdapter({ fetchImpl: async () => new Response('{}', {
    status: 429, headers: header === null ? {} : { 'Retry-After': header }
  }) });
  const find = jest.spyOn(adapter, 'find').mockImplementation((...args) => real.find(...args));
  // También comprobar explícitamente la información sanitizada que sale del servicio.
  await expect(sync(c.session.id)).rejects.toMatchObject({ code: 'zoom_rate_limited', retryable: true,
    retryAt: header === null || header === 'no-es-fecha' ? null : now + (header === '1' ? 1000 : delay) });
  expect((await outbox.runOnce({ limit: 1, now: new Date(now) })).retried).toBe(1);
  await job.reload();
  expect(job.runAt.getTime()).toBe(now + delay);
  expect(job.lastError).toBe('Zoom: zoom_rate_limited');
  expect(job.attempts).toBe(1);
  const attempts = find.mock.calls.length;
  await outbox.runOnce({ limit: 1, now: new Date(now + delay - 1000) });
  expect(find).toHaveBeenCalledTimes(attempts);
  const fakeFind = require('../src/services/zoomFakeAdapter').find;
  find.mockImplementation((...args) => fakeFind(...args));
  expect((await outbox.runOnce({ limit: 1, now: new Date(now + delay) })).done).toBe(1);
  expect((await job.reload()).status).toBe('done');
  expect((await refFor(c.session.id)).status).toBe('ready');
});

test.each([false, true])('dedupe indexado: copias simultáneas=%s, un solo recibo, auditoría y efecto', async concurrent => {
  const c = await fixture(); await sync(c.session.id);
  const ref = await refFor(c.session.id);
  const { tokens } = await connection.credentials(c.teacher.id);
  const body = { event: 'meeting.updated', event_id: uuid(), event_ts: Date.now(), payload: { account_id: tokens.accountId,
    object: { id: ref.externalId, start_time: new Date(c.session.startsAt.getTime() + 60000).toISOString() } } };
  const before = await M.OutboxJob.count({ where: { aggregateId: c.session.id, topic: 'zoom.sync' } });
  const audits = jest.spyOn(M.AuditLog, 'findAll'); const counts = jest.spyOn(M.AuditLog, 'count');
  if (concurrent) {
    // Las dos peticiones llegan al mismo grant antes de intentar su transacción.
    const read = connection.readTokens;
    let arrivals = 0, release;
    const barrier = new Promise(resolve => { release = resolve; });
    jest.spyOn(connection, 'readTokens').mockImplementation(async row => {
      const result = await read(row);
      if (row.id === ref.connectionId) { arrivals += 1; if (arrivals === 2) release(); await barrier; }
      return result;
    });
    const results = await Promise.all([webhook(body), webhook({ payload: body.payload, event_ts: body.event_ts, event_id: body.event_id, event: body.event })]);
    expect(results.map(r => r.status)).toEqual([200, 200]);
  } else {
    expect((await webhook(body)).status).toBe(200);
    expect((await webhook(body)).status).toBe(200);
  }
  expect(audits).not.toHaveBeenCalled(); expect(counts).not.toHaveBeenCalled();
  expect(await M.OutboxJob.count({ where: { aggregateId: c.session.id, topic: 'zoom.sync' } })).toBe(before + 1);
  expect(await M.AuditLog.count({ where: { action: 'zoom.webhook', entityId: ref.connectionId } })).toBe(1);
  const eventKey = adapter.hash(JSON.stringify([ref.connectionId, body.event_id]));
  expect(await M.ZoomWebhookReceipt.count({ where: { eventKey } })).toBe(1);
  expect((await M.ClassSession.findByPk(c.session.id)).status).toBe('confirmed');
  expect((await c.purchases[0].reload()).unitsConsumed).toBe(0);
});

test('sin event_id deduplica JSON con distinto orden; un fallo revierte recibo y permite reintento', async () => {
  const c = await fixture(); await sync(c.session.id); const ref = await refFor(c.session.id);
  const { tokens } = await connection.credentials(c.teacher.id);
  const body = { event: 'meeting.deleted', event_ts: Date.now(), payload: { account_id: tokens.accountId, object: { id: ref.externalId } } };
  jest.spyOn(M.AuditLog, 'create').mockRejectedValueOnce(new Error('fallo local simulado'));
  expect((await webhook(body)).status).toBe(500);
  expect((await refFor(c.session.id)).status).toBe('ready');
  expect((await webhook(body)).status).toBe(200);
  expect((await webhook({ payload: { object: { id: ref.externalId }, account_id: tokens.accountId }, event_ts: body.event_ts, event: body.event })).status).toBe(200);
  expect(await M.AuditLog.count({ where: { action: 'zoom.webhook', entityId: ref.connectionId } })).toBe(1);
  expect((await refFor(c.session.id)).lastError).toBe('zoom_meeting_missing');
});

test('recibos: limpieza temporal indexada en lotes acotados, conserva recientes', async () => {
  const c = await fixture(); await sync(c.session.id); const ref = await refFor(c.session.id);
  const { tokens } = await connection.credentials(c.teacher.id);
  const prefix = uuid();
  const oldKeys = Array.from({ length: 101 }, (_, i) => adapter.hash(`${prefix}:${i}`));
  const recentKey = adapter.hash(`${prefix}:recent`);
  await M.ZoomWebhookReceipt.bulkCreate([...oldKeys.map(eventKey => ({ eventKey, receivedAt: new Date(Date.now() - 8 * 86400000) })),
    { eventKey: recentKey, receivedAt: new Date() }]);
  const event = { event: 'meeting.ended', event_ts: Date.now(), payload: { account_id: tokens.accountId, object: { id: ref.externalId } } };
  expect((await webhook(event)).status).toBe(200);
  expect(await M.ZoomWebhookReceipt.count({ where: { eventKey: oldKeys } })).toBe(1);
  expect(await M.ZoomWebhookReceipt.findByPk(recentKey)).toBeTruthy();
  expect((await webhook(event)).status).toBe(200);
  expect(await M.ZoomWebhookReceipt.count({ where: { eventKey: oldKeys } })).toBe(0);
  await M.ZoomWebhookReceipt.destroy({ where: { eventKey: recentKey } });
});

test('capacidad desconocida persistente no multiplica jobs al cambiar checkedAt tras cada refresco', async () => {
  const c = await chain(); await connected(c.teacher); const row = await connection.rowFor(c.teacher.id);
  const now = Date.parse('2000-01-01T12:00:00Z');
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  await row.update({ capabilities: { ...row.capabilities, checkedAt: new Date(now - 3600000).toISOString() } });
  jest.spyOn(adapter, 'capabilities').mockResolvedValue({ ...row.capabilities, maxParticipants: null });
  try {
    for (let i = 0; i < 3; i += 1) {
      clock.mockReturnValue(now + i * 2);
      await expect(zoom.assertCapacity(c.teacher.id, 50, 1, { preflight: true })).rejects.toMatchObject({ code: 'zoom_capacity_unknown' });
      clock.mockReturnValue(now + i * 2 + 1); // el preflight ya guardó una copia en el instante anterior
      await expect(connection.refreshCapabilities(c.teacher.id)).rejects.toMatchObject({ code: 'zoom_capacity_unknown' });
    }
    expect(await M.OutboxJob.count({ where: { topic: 'zoom.capabilities', aggregateId: row.id } })).toBe(1);
  } finally { await M.OutboxJob.destroy({ where: { topic: 'zoom.capabilities', aggregateId: row.id } }); }
});
