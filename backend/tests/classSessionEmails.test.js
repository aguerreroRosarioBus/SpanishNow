// Correos de agenda (propuesta, confirmación, cambio, cancelación, vencimiento y recordatorio) y aviso de venta a la docente.
const M = require('../src/models');
const sessions = require('../src/services/classSessionService');
const outbox = require('../src/services/outbox');
const jobs = require('../src/services/classPackageJobs');
const emails = require('../src/services/classSessionEmails');
const chat = require('../src/services/chatService');
const { getOutbox, clearOutbox } = require('../src/services/mailService');
const { chain, uuid } = require('./helpers/classSessions');

const lifecycle = sessions;
beforeEach(() => { process.env.FEATURE_CHAT = '1'; process.env.FEATURE_CLASS_SCHEDULING = '1'; clearOutbox(); });
/** Envía los correos de agenda pendientes de esa clase y devuelve lo que salió. */
async function deliver(sessionId) {
  clearOutbox();
  for (const job of await M.OutboxJob.findAll({ where: { topic: emails.TOPIC, aggregateId: sessionId, status: 'pending' }, order: [['id', 'ASC']] })) {
    await emails.send(job); await job.update({ status: 'done' });
  }
  return [...getOutbox()];
}
async function world(options) {
  const w = await chain(options);
  const { session } = await sessions.create(w.teacher, w.body, uuid());
  return { ...w, session, student: w.students[0] };
}
const later = (body, hours) => ({ ...body.intent, localStart: body.intent.localStart.replace('T09', `T${String(9 + hours).padStart(2, '0')}`) });
const to = (mails, user) => mails.filter(m => m.to === user.email);

test('la propuesta llega solo a la alumna, con su hora y el plazo; la confirmación, a las dos', async () => {
  const w = await world();
  await w.student.update({ locale: 'es' });
  const proposed = await deliver(w.session.id);
  expect(proposed).toHaveLength(1);
  const [mail] = to(proposed, w.student);
  expect(mail.subject).toContain('te propuso una clase');
  expect(mail.text).toContain('America/Argentina/Cordoba');
  expect(mail.text).toContain('no queda confirmada hasta que la aceptes');
  expect(mail.text).toContain(`/schedule?sessionId=${w.session.id}`);
  await lifecycle.accept(w.student, w.session.id, 1, {});
  const confirmed = await deliver(w.session.id);
  expect(confirmed.map(m => m.to).sort()).toEqual([w.student.email, w.teacher.email].sort());
  expect(to(confirmed, w.teacher)[0].text).toContain('America/New_York');
  expect(to(confirmed, w.teacher)[0].text).toContain(w.student.name);
  expect(to(confirmed, w.student)[0].subject).toContain('Clase confirmada');
});

test('un cambio pendiente informa el horario nuevo y el que sigue vigente', async () => {
  const w = await world();
  await lifecycle.accept(w.student, w.session.id, 1, {}); await deliver(w.session.id);
  await lifecycle.reschedule(w.teacher, w.session.id, { version: 1, intent: later(w.body, 3) });
  const [mail, ...rest] = await deliver(w.session.id);
  expect(rest).toHaveLength(0);
  expect(mail.subject).toContain('proposed a new time');
  expect(mail.text).toContain('Until then the class stays at its current time');
  await lifecycle.decline(w.student, w.session.id, 2, {});
  const declined = await deliver(w.session.id);
  expect(declined.map(m => m.to)).toEqual([w.teacher.email]);
  expect(declined[0].text).toContain('The class stays at its current time');
});

test('un correo demorado no informa algo que ya no vale', async () => {
  const w = await world();
  await lifecycle.cancel(w.teacher, w.session.id, { version: 1, reason: 'Sin disponibilidad' });
  const mails = await deliver(w.session.id);
  expect(mails.map(m => m.subject).every(s => s.includes('cancelled'))).toBe(true);
  expect(mails).toHaveLength(2);
});

test('el recordatorio sale una sola vez por persona y no sale si la clase se canceló', async () => {
  const w = await world();
  await lifecycle.accept(w.student, w.session.id, 1, {}); await deliver(w.session.id);
  const reminders = await M.OutboxJob.findAll({ where: { topic: 'reminder.session', aggregateId: w.session.id, status: 'pending' } });
  const mine = reminders.find(j => j.payload.userId === w.student.id);
  await M.OutboxJob.update({ status: 'cancelled' }, { where: { status: 'pending', topic: 'reminder.session' } });
  await M.OutboxJob.update({ status: 'pending', runAt: new Date(Date.now() - 1000) }, { where: { id: mine.id } });
  for (let i = 0; i < 2; i += 1) { await outbox.runOnce({ limit: 200 }); await M.OutboxJob.update({ status: 'pending' }, { where: { id: mine.id } }); }
  expect(await M.OutboxJob.count({ where: { topic: emails.TOPIC, aggregateId: w.session.id, dedupeKey: `email.${mine.dedupeKey}` } })).toBe(1);
  expect(to(getOutbox(), w.student).filter(m => m.subject.startsWith('Reminder'))).toHaveLength(1);
  clearOutbox();
  await lifecycle.cancel(w.teacher, w.session.id, { version: 1, reason: 'Enfermedad' });
  await emails.send({ aggregateId: w.session.id, payload: { eventCode: 'reminder', userId: w.student.id, version: 1 } });
  expect(getOutbox()).toHaveLength(0);
});

test('los cambios de clase no se cuentan como mensajes sin leer de la otra persona', async () => {
  const w = await world();
  clearOutbox();
  const job = { payload: { conversationId: w.conversations[0].id, userId: w.student.id } };
  await chat.sendUnreadEmail(job);
  expect(getOutbox()).toHaveLength(0);
  await chat.sendMessage(w.teacher, w.conversations[0].id, { body: 'Hola', clientMessageId: require('node:crypto').randomUUID() });
  await chat.sendUnreadEmail(job);
  expect(to(getOutbox(), w.student)[0].subject).toContain('a new message');
});

test('si una persona se baja de un grupo de tres, nadie recibe una cancelación falsa', async () => {
  const w = await world({ size: 3 });
  for (const student of w.students) await lifecycle.accept(student, w.session.id, 1, {});
  await deliver(w.session.id);
  await lifecycle.cancel(w.students[0], w.session.id, { version: 1, reason: 'No puedo ir' });
  const mails = await deliver(w.session.id);
  expect(to(mails, w.students[0])[0].subject).toContain('Class cancelled');
  expect(to(mails, w.teacher)[0].text).toContain('The class is not cancelled');
  expect(mails).toHaveLength(2);
});

test('la docente recibe un correo por cada venta, una sola vez', async () => {
  const w = await chain();
  const job = { aggregateType: 'class_package_purchases', aggregateId: w.purchases[0].id, dedupeKey: `email:purchase:${w.purchases[0].id}:sold` };
  await jobs.sold(job); await jobs.sold(job);
  expect(to(getOutbox(), w.teacher)).toHaveLength(1);
  expect(getOutbox()[0].text).toContain(w.student?.name || w.students[0].name);
});
