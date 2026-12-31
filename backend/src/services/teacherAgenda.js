// Agenda de la docente (W39): su semana, su horario de trabajo y lo que anota a mano. Es privada: ningún
// alumno la ve ni reserva desde acá (D02). Las clases de la plataforma siguen gobernadas por classSessionService.
const { Op } = require('sequelize');
const { Temporal } = require('@js-temporal/polyfill');
const sequelize = require('../config/database');
const M = require('../models');
const time = require('../domain/classTime');

const DAY = 86400e3, MAX_DAYS = 42, DEFAULT_ZONE = 'America/Argentina/Cordoba';
class AgendaError extends Error {
  constructor(statusCode, code, params = {}) { super(`Agenda: ${code}`); this.statusCode = statusCode; this.code = code; this.params = params; }
}
const invalid = fields => { throw new AgendaError(400, 'validation_failed', { fields }); };
const missing = () => { throw new AgendaError(404, 'not_found'); };
const integer = (value, field) => { const n = Number(value); if (!Number.isSafeInteger(n) || n <= 0) invalid([field]); return n; };
const only = (body, keys) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid(['body']);
  const extra = Object.keys(body).filter(k => !keys.includes(k)); if (extra.length) invalid(extra);
};
const isDate = value => { try { return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Temporal.PlainDate.from(value).toString() === value; } catch { return false; } };
const isClock = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const zoneOf = user => time.isTimeZone(user.timeZone) ? user.timeZone : DEFAULT_ZONE;

/** Hora de pared → instante. Hora repetida: la primera. Hora inexistente: la siguiente válida, marcada `shifted` (TZ-12). */
function resolveWall(localStart, timeZone, minutes) {
  const local = Temporal.PlainDateTime.from(localStart), start = local.toZonedDateTime(timeZone, { disambiguation: 'compatible' });
  const startsAt = new Date(start.epochMilliseconds);
  return { startsAt, endsAt: new Date(startsAt.getTime() + minutes * 60e3), shifted: !start.toPlainDateTime().equals(local) };
}
/** Ocurrencias que tocan [from, to). La fecha identifica la ocurrencia en la zona que manda. */
function occurrences(entry, from, to) {
  const first = Temporal.PlainDateTime.from(entry.localStart), out = [], skipped = new Set(entry.skippedDates || []);
  const push = local => {
    const date = local.toPlainDate().toString();
    if (skipped.has(date)) return;
    const at = resolveWall(local.toString({ smallestUnit: 'minute' }), entry.anchorZone, entry.minutes);
    if (at.startsAt < to && at.endsAt > from) out.push({ date, ...at });
  };
  if (!entry.weekly) { push(first); return out; }
  // Un día de margen a cada lado cubre cualquier diferencia de zona; el filtro exacto es por instante.
  const low = Temporal.Instant.fromEpochMilliseconds(from.getTime() - 2 * DAY).toZonedDateTimeISO('UTC').toPlainDate();
  const high = Temporal.Instant.fromEpochMilliseconds(to.getTime() + 2 * DAY).toZonedDateTimeISO('UTC').toPlainDate();
  const elapsed = first.toPlainDate().until(low, { largestUnit: 'days' }).days;
  for (let week = Math.max(0, Math.floor(elapsed / 7)); ; week++) {
    const local = first.add({ days: week * 7 }), date = local.toPlainDate();
    if (Temporal.PlainDate.compare(date, high) > 0 || (entry.endsOn && date.toString() > entry.endsOn)) break;
    push(local);
  }
  return out;
}
const entriesOf = (teacherId, transaction) => M.TeacherAgendaEntry.findAll({ where: { teacherId }, order: [['id', 'ASC']], transaction });

/** ¿Hay algo anotado a mano en ese horario? La pausa entre clases se aplica a las clases, no a lo ocupado. */
async function occupied(teacherId, desired, bufferMinutes, transaction) {
  const from = new Date(Date.parse(desired.startsAt) - DAY), to = new Date(Date.parse(desired.endsAt) + DAY);
  return (await entriesOf(teacherId, transaction)).some(entry => occurrences(entry, from, to).some(o => time.intervalsConflict(desired,
    { startsAt: o.startsAt.toISOString(), endsAt: o.endsAt.toISOString() }, entry.kind === 'class' ? bufferMinutes : 0)));
}

function range(query) {
  let from, to;
  try { from = new Date(time.normalizeInstant(query.from)); to = new Date(time.normalizeInstant(query.to)); } catch { invalid(['from', 'to']); }
  if (to <= from || to - from > MAX_DAYS * DAY) invalid(['from', 'to']);
  return { from, to };
}
const presentHours = row => ({ weeklyHours: row?.weeklyHours || null, daysOff: row?.daysOff || [], offerMinutes: row?.offerMinutes ?? 30,
  sessionBufferMinutes: row?.sessionBufferMinutes ?? 10, minLeadTimeHours: row?.minLeadTimeHours ?? 24 });

/** Horario sugerido según las clases que ya tiene: por día, desde la primera hasta la última. */
function suggest(items, timeZone) {
  const days = {};
  for (const item of items) {
    const at = value => Temporal.Instant.fromEpochMilliseconds(value.getTime()).toZonedDateTimeISO(timeZone);
    const start = at(item.startsAt), end = at(item.endsAt), day = start.dayOfWeek;
    if (!start.toPlainDate().equals(end.toPlainDate())) continue;
    const a = Math.floor((start.hour * 60 + start.minute) / 30) * 30, b = Math.min(23 * 60 + 30, Math.ceil((end.hour * 60 + end.minute) / 30) * 30);
    const now = days[day] || (days[day] = [a, b]); now[0] = Math.min(now[0], a); now[1] = Math.max(now[1], b);
  }
  const clock = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const entries = Object.entries(days).filter(([, r]) => r[1] > r[0]);
  return entries.length ? Object.fromEntries(entries.map(([day, r]) => [day, [r.map(clock)]])) : null;
}

const BUSY = 'session.external_busy', SEEN = 'session.external_busy_seen';
/** Clases confirmadas sobre algo ocupado en Google, para su horario vigente y mientras la docente no lo descarte. */
async function googleBusy(sessions, transaction) {
  const active = sessions.filter(s => s.status === 'confirmed');
  if (!active.length) return new Set();
  const logs = await M.AuditLog.findAll({ where: { entityType: 'class_sessions', entityId: active.map(s => s.id), action: [BUSY, SEEN] }, order: [['id', 'ASC']], transaction });
  return new Set(active.filter(s => logs.filter(l => l.entityId === s.id && l.data?.startsAt === s.startsAt.toISOString()).at(-1)?.action === BUSY).map(s => s.id));
}
async function dismissGoogle(user, sessionId) {
  return sequelize.transaction(async transaction => {
    const session = await M.ClassSession.findOne({ where: { id: integer(sessionId, 'id'), teacherId: user.id }, transaction, lock: transaction.LOCK.UPDATE });
    if (!session) missing();
    if ((await googleBusy([session], transaction)).has(session.id)) await M.AuditLog.create({ actorId: user.id, action: SEEN, entityType: 'class_sessions', entityId: session.id, data: { startsAt: session.startsAt.toISOString() } }, { transaction });
    return { dismissed: true };
  });
}

async function week(user, query, { now = new Date() } = {}) {
  const { from, to } = range(query), timeZone = zoneOf(user);
  const settings = await M.TeacherClassSettings.findByPk(user.id);
  const configured = Boolean(settings?.weeklyHours);
  const near = { [Op.gte]: new Date(now - 28 * DAY), [Op.lt]: new Date(now.getTime() + 28 * DAY) };
  const [rows, moves, entries, conversations, zones, purchases, recent] = await Promise.all([
    M.ClassSession.findAll({ where: { teacherId: user.id, startsAt: { [Op.lt]: to }, endsAt: { [Op.gt]: from } }, order: [['startsAt', 'ASC'], ['id', 'ASC']] }),
    M.ClassSessionProposal.findAll({ where: { status: 'pending', expiresAt: { [Op.gt]: now }, kind: 'reschedule', startsAt: { [Op.lt]: to }, endsAt: { [Op.gt]: from } },
      include: [{ model: M.ClassSession, as: 'session', where: { teacherId: user.id }, attributes: ['id'] }] }),
    entriesOf(user.id),
    M.Conversation.findAll({ where: { teacherId: user.id }, attributes: ['id', 'studentId'] }),
    M.TeacherStudentZone.findAll({ where: { teacherId: user.id } }),
    M.ClassPackagePurchase.findAll({ where: { teacherId: user.id, status: 'active', cohortId: null, expiresAt: { [Op.gt]: now } }, attributes: ['id'] }),
    configured ? [] : M.ClassSession.findAll({ where: { teacherId: user.id, status: ['confirmed', 'completed', 'proposed'], startsAt: near }, attributes: ['startsAt', 'endsAt'] })
  ]);
  const seats = await M.ClassSessionParticipant.findAll({ where: { sessionId: [...rows.map(r => r.id), ...moves.map(p => p.sessionId)], status: { [Op.ne]: 'cancelled' } } });
  const beneficiaries = await M.ClassPackageBeneficiary.findAll({ where: { purchaseId: purchases.map(p => p.id) }, attributes: ['userId'] });
  const pending = await M.ClassSessionProposal.findAll({ where: { sessionId: rows.map(r => r.id), status: 'pending', expiresAt: { [Op.gt]: now } }, attributes: ['sessionId', 'expiresAt'] });
  const people = await M.User.findAll({ where: { id: [...new Set([...conversations.map(c => c.studentId), ...seats.map(s => s.userId)])] }, attributes: ['id', 'name', 'timeZone', 'timeZoneConfirmedAt', 'suspendedAt'] });
  const students = people.map(p => {
    const account = p.timeZoneConfirmedAt && time.isTimeZone(p.timeZone) ? p.timeZone : null, noted = zones.find(z => z.studentId === p.id)?.timeZone || null;
    return { id: p.id, name: p.name, conversationId: conversations.find(c => c.studentId === p.id)?.id || null, timeZone: noted || account, notedTimeZone: noted,
      accountTimeZone: account, hasPackage: !p.suspendedAt && beneficiaries.some(b => b.userId === p.id) };
  }).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const overGoogle = await googleBusy(rows);
  const studentIds = id => seats.filter(s => s.sessionId === id).map(s => s.userId);
  const sessions = rows.map(s => ({ id: s.id, status: s.status, kind: s.kind, minutes: s.minutes, startsAt: s.startsAt, endsAt: s.endsAt, studentIds: studentIds(s.id),
    attendancePending: s.status === 'confirmed' && s.endsAt <= now, waiting: pending.some(p => p.sessionId === s.id), googleBusy: overGoogle.has(s.id) }));
  const near28 = configured ? [] : entries.filter(e => e.kind === 'class').flatMap(e => occurrences(e, near[Op.gte], near[Op.lt]));
  return {
    serverNow: now, timeZone, hours: presentHours(settings), suggestedHours: configured ? null : suggest([...recent, ...near28], timeZone), students, sessions,
    // Nuevo horario propuesto para una clase ya confirmada: también ocupa lugar mientras espera respuesta.
    moves: moves.map(p => ({ sessionId: p.sessionId, startsAt: p.startsAt, endsAt: p.endsAt, minutes: p.minutes, studentIds: studentIds(p.sessionId) })),
    entries: entries.flatMap(e => occurrences(e, from, to).map(o => ({ ...presentEntry(e), ...o }))).sort((a, b) => a.startsAt - b.startsAt)
  };
}

const presentEntry = e => ({ id: e.id, kind: e.kind, title: e.title, studentZone: e.studentZone, anchorZone: e.anchorZone, localStart: e.localStart, minutes: e.minutes, weekly: e.weekly, endsOn: e.endsOn });

function hoursOf(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !/^[1-7]$/.test(k))) invalid(['weeklyHours']);
  const out = {};
  for (const [day, ranges] of Object.entries(value)) {
    if (!Array.isArray(ranges) || ranges.length > 6 || !ranges.every(r => Array.isArray(r) && r.length === 2 && r.every(isClock) && r[0] < r[1])) invalid(['weeklyHours']);
    const sorted = [...ranges].sort((a, b) => a[0].localeCompare(b[0]));
    if (sorted.some((r, i) => i && r[0] < sorted[i - 1][1])) invalid(['weeklyHours']);
    if (sorted.length) out[day] = sorted;
  }
  return out;
}
async function saveHours(user, body) {
  only(body, ['weeklyHours', 'daysOff', 'offerMinutes', 'sessionBufferMinutes']);
  const values = {};
  if (body.weeklyHours !== undefined) values.weeklyHours = hoursOf(body.weeklyHours);
  if (body.daysOff !== undefined) {
    if (!Array.isArray(body.daysOff) || body.daysOff.length > 366 || !body.daysOff.every(isDate)) invalid(['daysOff']);
    values.daysOff = [...new Set(body.daysOff)].sort();
  }
  if (body.offerMinutes !== undefined) { if (!Number.isInteger(body.offerMinutes) || body.offerMinutes < 15 || body.offerMinutes > 180) invalid(['offerMinutes']); values.offerMinutes = body.offerMinutes; }
  if (body.sessionBufferMinutes !== undefined) { if (!Number.isInteger(body.sessionBufferMinutes) || body.sessionBufferMinutes < 0 || body.sessionBufferMinutes > 120) invalid(['sessionBufferMinutes']); values.sessionBufferMinutes = body.sessionBufferMinutes; }
  await require('./classCatalog').settings(user); // crea la fila la primera vez, con las ventas pausadas
  return sequelize.transaction(async transaction => {
    const row = await M.TeacherClassSettings.findByPk(user.id, { transaction, lock: transaction.LOCK.UPDATE });
    await row.update(values, { transaction });
    return presentHours(row);
  });
}

async function saveZone(user, studentId, body) {
  only(body, ['timeZone']); const id = integer(studentId, 'id');
  const own = await M.Conversation.count({ where: { teacherId: user.id, studentId: id } })
    || await M.ClassSessionParticipant.count({ where: { userId: id }, include: [{ model: M.ClassSession, as: 'session', where: { teacherId: user.id }, required: true }] });
  if (!own) missing();
  if (body.timeZone === null) await M.TeacherStudentZone.destroy({ where: { teacherId: user.id, studentId: id } });
  else { if (!time.isTimeZone(body.timeZone)) throw new AgendaError(400, 'time_zone_invalid', { fields: ['timeZone'] }); await M.TeacherStudentZone.upsert({ teacherId: user.id, studentId: id, timeZone: body.timeZone }); }
  return { studentId: id, notedTimeZone: body.timeZone };
}

/** La docente elige día y hora en su zona; si manda la hora del alumno, se guarda la hora de pared equivalente en la de él. */
function entryValues(user, body) {
  only(body, ['kind', 'title', 'studentZone', 'keeps', 'localStart', 'minutes', 'weekly', 'endsOn']);
  if (!['class', 'busy'].includes(body.kind)) invalid(['kind']);
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title || title.length > 80) invalid(['title']);
  if (!Number.isInteger(body.minutes) || body.minutes < 5 || body.minutes > 720) invalid(['minutes']);
  if (body.weekly !== undefined && typeof body.weekly !== 'boolean') invalid(['weekly']);
  if (body.keeps !== undefined && !['student', 'teacher'].includes(body.keeps)) invalid(['keeps']);
  const own = zoneOf(user), studentZone = body.kind === 'class' ? body.studentZone : null;
  if (body.kind === 'class' && !time.isTimeZone(studentZone)) throw new AgendaError(400, 'time_zone_invalid', { fields: ['studentZone'] });
  if (typeof body.localStart !== 'string' || !isDate(body.localStart.slice(0, 10)) || body.localStart[10] !== 'T' || !isClock(body.localStart.slice(11))) invalid(['localStart']);
  const anchorZone = body.kind === 'class' && body.keeps !== 'teacher' ? studentZone : own;
  const at = resolveWall(body.localStart, own, body.minutes);
  if (at.shifted) throw new AgendaError(400, 'local_time_nonexistent', { alternatives: [] });
  const localStart = time.inTimeZone(at.startsAt.toISOString(), anchorZone).localStart.slice(0, 16);
  const endsOn = body.weekly && body.endsOn ? body.endsOn : null;
  if (endsOn && (!isDate(endsOn) || endsOn < localStart.slice(0, 10))) invalid(['endsOn']);
  return { kind: body.kind, title, studentZone, anchorZone, localStart, minutes: body.minutes, weekly: Boolean(body.weekly), endsOn };
}
async function createEntry(user, body) {
  const values = entryValues(user, body);
  if (await M.TeacherAgendaEntry.count({ where: { teacherId: user.id } }) >= 2000) invalid(['entries']);
  return presentEntry(await M.TeacherAgendaEntry.create({ ...values, teacherId: user.id }));
}
async function ownEntry(user, id, transaction) {
  return await M.TeacherAgendaEntry.findOne({ where: { id: integer(id, 'id'), teacherId: user.id }, transaction, lock: transaction.LOCK.UPDATE }) || missing();
}
/**
 * Cambia una anotación. En una semanal, `scope` dice qué cambia: `one` (solo esa fecha) o `following` (esa y las que siguen).
 * Las anteriores quedan como estaban: el historial no se reescribe.
 */
async function updateEntry(user, id, body) {
  only(body, ['date', 'scope', 'entry']); const values = entryValues(user, body.entry);
  return sequelize.transaction(async transaction => {
    const entry = await ownEntry(user, id, transaction);
    if (!entry.weekly) { await entry.update({ ...values, skippedDates: null }, { transaction }); return presentEntry(entry); }
    // Los salteos posteriores siguen valiendo si la fecha de la serie no se corrió de día.
    const later = (entry.skippedDates || []).filter(d => d > body.date);
    const until = entry.endsOn;
    await cut(entry, body, transaction);
    const same = body.scope === 'following' && Temporal.PlainDate.from(values.localStart.slice(0, 10)).dayOfWeek === Temporal.PlainDate.from(body.date).dayOfWeek;
    const next = body.scope === 'one' ? { ...values, weekly: false, endsOn: null } : { ...values, endsOn: values.endsOn || (until && until >= values.localStart.slice(0, 10) ? until : null) };
    return presentEntry(await M.TeacherAgendaEntry.create({ ...next, teacherId: user.id, skippedDates: same && later.length ? later : null }, { transaction }));
  });
}
async function cut(entry, { date, scope }, transaction) {
  if (!['one', 'following'].includes(scope)) invalid(['scope']);
  const first = entry.localStart.slice(0, 10);
  if (!isDate(date) || date < first || (entry.endsOn && date > entry.endsOn) || Temporal.PlainDate.from(first).until(date, { largestUnit: 'days' }).days % 7) invalid(['date']);
  if (scope === 'one') return entry.update({ skippedDates: [...new Set([...(entry.skippedDates || []), date])].sort() }, { transaction });
  if (date === first) return entry.destroy({ transaction });
  return entry.update({ endsOn: Temporal.PlainDate.from(date).subtract({ days: 1 }).toString() }, { transaction });
}
async function removeEntry(user, id, body) {
  only(body, ['date', 'scope']);
  return sequelize.transaction(async transaction => {
    const entry = await ownEntry(user, id, transaction);
    if (entry.weekly) await cut(entry, body, transaction); else await entry.destroy({ transaction });
    return { removed: true };
  });
}
module.exports = { dismissGoogle, week, saveHours, saveZone, createEntry, updateEntry, removeEntry, occupied, occurrences, suggest };
