const M = require('../src/models');
const agenda = require('../src/services/teacherAgenda');
const sessions = require('../src/services/classSessionService');
const { chain, uuid } = require('./helpers/classSessions');
const { as, createUser } = require('./helpers/fixtures');

const AR = 'America/Argentina/Cordoba', NY = 'America/New_York', LON = 'Europe/London';
beforeAll(() => { process.env.FEATURE_CLASS_SCHEDULING = '1'; process.env.CHAT_UNREAD_EMAIL = '0'; });
afterAll(() => { delete process.env.FEATURE_CLASS_SCHEDULING; delete process.env.CHAT_UNREAD_EMAIL; });

async function docente() {
  const teacher = await createUser('teacher', 'agenda-semana');
  await teacher.update({ timeZone: AR, timeZoneConfirmedAt: new Date() });
  return teacher;
}
const clase = (over = {}) => ({ kind: 'class', title: 'Emma', studentZone: NY, localStart: '2027-01-04T19:00', minutes: 30, weekly: true, ...over });
const semana = async (teacher, from, to) => {
  const res = await as(teacher).get(`/api/agenda?from=${from}T03:00:00Z&to=${to}T03:00:00Z`);
  expect(res.status).toBe(200); return res.body;
};
const horas = page => page.entries.map(e => e.startsAt.slice(0, 16));

test('clase semanal por fuera: el alumno conserva su hora y la docente se corre cuando cambia EE. UU.', async () => {
  const teacher = await docente();
  const made = await as(teacher).post('/api/agenda/entries', clase());
  expect(made.status).toBe(201);
  expect(made.body).toMatchObject({ anchorZone: NY, localStart: '2027-01-04T17:00', weekly: true });
  // 17:00 en Nueva York: 19:00 en Argentina en invierno, 18:00 desde el 14/3 y otra vez 19:00 desde el 7/11.
  expect(horas(await semana(teacher, '2027-03-08', '2027-03-22'))).toEqual(['2027-03-08T22:00', '2027-03-15T21:00']);
  expect(horas(await semana(teacher, '2027-11-01', '2027-11-15'))).toEqual(['2027-11-01T21:00', '2027-11-08T22:00']);
});

test('si la hora fija es la de la docente, se corre el alumno; Londres cambia dos semanas después que EE. UU.', async () => {
  const teacher = await docente();
  await as(teacher).post('/api/agenda/entries', clase({ keeps: 'teacher' }));
  expect(horas(await semana(teacher, '2027-03-08', '2027-03-22'))).toEqual(['2027-03-08T22:00', '2027-03-15T22:00']);
  const other = await docente();
  await as(other).post('/api/agenda/entries', clase({ title: 'Olivia', studentZone: LON, localStart: '2027-01-04T16:30' }));
  expect(horas(await semana(other, '2027-03-15', '2027-04-05'))).toEqual(['2027-03-15T19:30', '2027-03-22T19:30', '2027-03-29T18:30']);
});

test('saltear una fecha, cambiar desde una fecha y quitar desde una fecha no tocan las anteriores', async () => {
  const teacher = await docente();
  const { body: entry } = await as(teacher).post('/api/agenda/entries', clase());
  expect((await as(teacher).post(`/api/agenda/entries/${entry.id}/remove`, { date: '2027-01-11', scope: 'one' })).status).toBe(200);
  const moved = await as(teacher).put(`/api/agenda/entries/${entry.id}`, { date: '2027-01-25', scope: 'following', entry: clase({ localStart: '2027-01-25T20:00' }) });
  expect(moved.status).toBe(200);
  expect(horas(await semana(teacher, '2027-01-04', '2027-02-08'))).toEqual(['2027-01-04T22:00', '2027-01-18T22:00', '2027-01-25T23:00', '2027-02-01T23:00']);
  await as(teacher).put(`/api/agenda/entries/${moved.body.id}`, { date: '2027-02-01', scope: 'one', entry: clase({ localStart: '2027-02-02T16:00' }) });
  await as(teacher).post(`/api/agenda/entries/${moved.body.id}/remove`, { date: '2027-02-15', scope: 'following' });
  expect(horas(await semana(teacher, '2027-01-25', '2027-03-01'))).toEqual(['2027-01-25T23:00', '2027-02-02T19:00', '2027-02-08T23:00']);
  expect((await as(teacher).post(`/api/agenda/entries/${entry.id}/remove`, { date: '2027-01-12', scope: 'one' })).status).toBe(400);
});

test('una anotación ocupa su lugar al proponer una clase de la plataforma, sin cobrar ni avisar', async () => {
  const c = await chain();
  await c.teacher.update({ timeZone: NY });
  const { localStart } = c.body.intent, messages = await M.Message.count(), jobs = await M.OutboxJob.count();
  const made = await as(c.teacher).post('/api/agenda/entries', { kind: 'busy', title: 'Ocupado', localStart, minutes: 30 });
  expect(made.status).toBe(201);
  expect([await M.Message.count(), await M.OutboxJob.count()]).toEqual([messages, jobs]);
  const res = await as(c.teacher).post('/api/class-sessions').set('Idempotency-Key', uuid()).send(c.body);
  expect(res.status).toBe(409);
  expect(res.body).toMatchObject({ code: 'schedule_conflict', params: { reason: 'agenda_entry' } });
  await as(c.teacher).post(`/api/agenda/entries/${made.body.id}/remove`, {});
  expect((await as(c.teacher).post('/api/class-sessions').set('Idempotency-Key', uuid()).send(c.body)).status).toBe(201);
});

test('la pausa entre clases permite clases pegadas cuando es cero', async () => {
  const c = await chain(); await c.teacher.update({ timeZone: NY });
  const localStart = c.body.intent.localStart.replace('09:00', '08:30');
  await as(c.teacher).post('/api/agenda/entries', { kind: 'class', title: 'Oscar', studentZone: NY, localStart, minutes: 30 });
  await expect(sessions.create(c.teacher, c.body, uuid())).rejects.toMatchObject({ code: 'schedule_conflict' });
  expect((await as(c.teacher).put('/api/agenda/hours', { sessionBufferMinutes: 0 })).body.sessionBufferMinutes).toBe(0);
  expect((await sessions.create(c.teacher, c.body, uuid())).created).toBe(true);
});

test('la zona que anota la docente vale solo en su agenda; quitarla vuelve a la de la cuenta', async () => {
  const c = await chain(), student = c.students[0], day = c.body.intent.localStart.slice(0, 10);
  await sessions.create(c.teacher, c.body, uuid());
  const ver = async () => (await semana(c.teacher, day, new Date(Date.parse(day) + 86400e3).toISOString().slice(0, 10)));
  expect((await ver()).students[0]).toMatchObject({ timeZone: AR, notedTimeZone: null, hasPackage: true });
  expect((await as(c.teacher).put(`/api/agenda/students/${student.id}/time-zone`, { timeZone: 'America/Denver' })).status).toBe(200);
  const page = await ver();
  expect(page.students[0]).toMatchObject({ timeZone: 'America/Denver', accountTimeZone: AR });
  expect(page.sessions[0]).toMatchObject({ status: 'proposed', waiting: true, studentIds: [student.id] });
  expect((await M.User.findByPk(student.id)).timeZone).toBe(AR);
  await as(c.teacher).put(`/api/agenda/students/${student.id}/time-zone`, { timeZone: null });
  expect((await ver()).students[0].timeZone).toBe(AR);
  const stranger = await createUser('student', 'ajeno');
  expect((await as(c.teacher).put(`/api/agenda/students/${stranger.id}/time-zone`, { timeZone: NY })).status).toBe(404);
});

test('horario: se sugiere según las clases, se valida y se guarda', async () => {
  const teacher = await docente(), day = new Date(Date.now() + 2 * 86400e3).toISOString().slice(0, 10), weekday = new Date(`${day}T12:00Z`).getUTCDay() || 7;
  await as(teacher).post('/api/agenda/entries', clase({ weekly: false, localStart: `${day}T16:00` }));
  await as(teacher).post('/api/agenda/entries', clase({ weekly: false, localStart: `${day}T20:10`, minutes: 50 }));
  expect((await semana(teacher, '2027-01-04', '2027-01-11')).suggestedHours).toEqual({ [weekday]: [['16:00', '21:00']] });
  for (const weeklyHours of [{ 1: [['16:00', '15:00']] }, { 8: [] }, { 1: [['09:00', '12:00'], ['11:00', '13:00']] }, []]) {
    expect((await as(teacher).put('/api/agenda/hours', { weeklyHours })).status).toBe(400);
  }
  const saved = await as(teacher).put('/api/agenda/hours', { weeklyHours: { 1: [['16:00', '21:00'], ['09:30', '10:30']], 3: [] }, daysOff: ['2027-01-20', '2027-01-20'], offerMinutes: 50 });
  expect(saved.body).toMatchObject({ weeklyHours: { 1: [['09:30', '10:30'], ['16:00', '21:00']] }, daysOff: ['2027-01-20'], offerMinutes: 50 });
  expect((await semana(teacher, '2027-01-04', '2027-01-11')).suggestedHours).toBeNull();
});

test('es privada: alumnos y otras docentes no entran; datos inválidos → 400', async () => {
  const teacher = await docente(), other = await docente(), student = await createUser('student', 'curioso');
  const { body: entry } = await as(teacher).post('/api/agenda/entries', clase());
  expect((await as(student).get('/api/agenda?from=2027-01-04T00:00:00Z&to=2027-01-05T00:00:00Z')).status).toBe(403);
  expect((await as(null).get('/api/agenda')).status).toBe(401);
  expect((await semana(other, '2027-01-04', '2027-01-11')).entries).toEqual([]);
  expect((await as(other).post(`/api/agenda/entries/${entry.id}/remove`, { date: '2027-01-04', scope: 'one' })).status).toBe(404);
  for (const over of [{ studentZone: 'EST5' }, { studentZone: undefined }, { title: ' ' }, { minutes: 0 }, { localStart: '2027-02-30T10:00' }, { kind: 'x' }, { teacherId: 1 }]) {
    expect((await as(teacher).post('/api/agenda/entries', clase(over))).status).toBe(400);
  }
  expect((await as(teacher).get('/api/agenda?from=2027-01-04T00:00:00Z&to=2027-06-04T00:00:00Z')).status).toBe(400);
});

test('hora inexistente en la zona que manda: se corre y se marca, nunca en silencio', () => {
  const [o] = agenda.occurrences({ weekly: false, anchorZone: NY, localStart: '2027-03-14T02:30', minutes: 30 }, new Date('2027-03-14T00:00Z'), new Date('2027-03-15T00:00Z'));
  expect(o).toMatchObject({ shifted: true, startsAt: new Date('2027-03-14T07:30Z') });
});
