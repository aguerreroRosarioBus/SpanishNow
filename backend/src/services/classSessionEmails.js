// Correos de agenda. Cada cambio encola un trabajo por destinatario dentro de la misma transacción; al enviarlo se vuelve a
// leer la clase, así un correo demorado nunca informa un horario que ya no vale.
const M = require('../models');
const outbox = require('./outbox');
const { sendMail } = require('./mailService');
const { classSession } = require('./emailTemplates');
const { emailText } = require('./emailMessages');

const TOPIC = 'email.session';
// Quién recibe cada aviso. Un cambio de saldo (`session_adjusted`) se informa solo por el chat.
const TO = { session_proposed: ['student'], session_confirmed: ['student', 'teacher'], session_rescheduled: ['student', 'teacher'],
  session_declined: ['teacher'], session_cancelled: ['student', 'teacher'], session_expired: ['student', 'teacher'] };

const enqueue = (sessionId, version, eventCode, userId, dedupeKey, transaction) => outbox.enqueue({ topic: TOPIC, aggregateType: 'class_sessions', aggregateId: sessionId,
  aggregateVersion: version, dedupeKey, payload: { eventCode, userId, version } }, { transaction });

async function schedule(session, seats, eventCode, version, transaction) {
  const roles = TO[eventCode] || [];
  const users = [...(roles.includes('student') ? seats.map(s => s.userId) : []), ...(roles.includes('teacher') ? [session.teacherId] : [])];
  for (const userId of users) await enqueue(session.id, version, eventCode, userId, `email.session:${session.id}:v${version}:${eventCode}:${userId}`, transaction);
}
const scheduleReminder = (session, userId, reminderKey, transaction) =>
  enqueue(session.id, session.version, 'reminder', userId, `email.${reminderKey}`, transaction);

function writer(user) {
  const lang = user.locale === 'es' ? 'es' : 'en', locale = lang === 'es' ? 'es-AR' : 'en-US', timeZone = user.timeZone || 'UTC';
  const format = (date, options) => new Intl.DateTimeFormat(locale, { timeZone, ...options }).format(date);
  const hour = date => format(date, { hour: '2-digit', minute: '2-digit' });
  const day = date => format(date, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const offset = date => new Intl.DateTimeFormat('en', { timeZone, timeZoneName: 'longOffset' }).formatToParts(date).find(p => p.type === 'timeZoneName').value;
  const zone = date => `${timeZone}, ${offset(date)}`;
  return {
    lang, day, moment: date => `${day(date)} (${zone(date)})`,
    interval: ({ startsAt, endsAt }) => emailText(lang, 'email.session.when', { date: format(startsAt, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }), start: hour(startsAt), end: hour(endsAt), zone: zone(startsAt) })
  };
}

async function send(job, ctx = {}) {
  const { eventCode, userId, version } = job.payload || {};
  const session = await M.ClassSession.findByPk(job.aggregateId);
  if (!session) return;
  const seats = await M.ClassSessionParticipant.findAll({ where: { sessionId: session.id } });
  const confirmed = session.status === 'confirmed';
  let interval = session, kind = eventCode.replace('session_', ''), proposal = null;
  if (['session_proposed', 'session_declined', 'session_expired'].includes(eventCode)) {
    proposal = await M.ClassSessionProposal.findOne({ where: { sessionId: session.id, version } });
    if (!proposal) return;
    if (eventCode === 'session_proposed' && (proposal.status !== 'pending' || proposal.expiresAt <= new Date())) return;
    interval = proposal;
    if (kind === 'proposed' && proposal.kind === 'reschedule') kind = 'reschedule';
  } else if (eventCode === 'session_cancelled') {
    // De un grupo de 3 puede bajarse una sola persona: ella recibe la cancelación, la docente sabe que debe decidir y el resto no
    // recibe un «cancelada» que sería falso.
    if (session.status !== 'cancelled') {
      if (userId === session.teacherId) kind = 'left';
      else if (!seats.some(s => s.userId === userId && s.status === 'cancelled')) return;
    }
  } else if (!confirmed || session.version !== version) return;
  if (eventCode === 'reminder' && session.startsAt <= new Date()) return;
  if (userId !== session.teacherId && !seats.some(s => s.userId === userId && (s.status !== 'cancelled' || eventCode === 'session_cancelled'))) return;
  const people = new Map((await M.User.findAll({ where: { id: [session.teacherId, ...seats.map(s => s.userId)] }, attributes: ['id', 'name', 'email', 'locale', 'timeZone', 'suspendedAt'] })).map(u => [u.id, u]));
  const recipient = people.get(userId), teacher = people.get(session.teacherId);
  if (!recipient || recipient.suspendedAt) return;
  const write = writer(recipient);
  const names = (userId === session.teacherId ? seats.map(s => people.get(s.userId)?.name) : [teacher?.name]).filter(Boolean).join(', ');
  if (ctx.stillOwned && !(await ctx.stillOwned())) return;
  await sendMail({ to: recipient.email, ...classSession({ recipientName: recipient.name, teacherName: teacher?.name, kind, sessionId: session.id, names, locale: write.lang,
    day: write.day(interval.startsAt), when: write.interval(interval), deadline: proposal && write.moment(proposal.expiresAt),
    current: proposal?.kind === 'reschedule' && confirmed ? write.interval(session) : null }) });
}
outbox.register(TOPIC, send);

module.exports = { TOPIC, schedule, scheduleReminder, send };
