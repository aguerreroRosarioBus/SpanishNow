// Agenda de demostración para trabajar en local: la docente Solange con alumnos, paquetes y muchas clases pasadas y próximas.
//
//   DB_NAME=<base local terminada en _test> node scripts/seed-agenda-demo.js
//
// Solo corre en un host local y en una base cuyo nombre termina en `_test`, y solo una vez por base (si Solange ya existe, se detiene).
// Requisito: base migrada (`scripts/db-rebuild.sh --target local --db NOMBRE --yes`).
// Las clases no se insertan a mano: pasan por classSessionService con un «ahora» simulado, así versiones, saldos y auditoría son coherentes.
// Todas las cuentas usan la contraseña de seeds/local-test-accounts.json. Personas y correos ficticios.
require('dotenv').config({ quiet: true });
const { randomUUID } = require('node:crypto');
const { Op } = require('sequelize');
const { Temporal } = require('@js-temporal/polyfill');
const sequelize = require('../src/config/database');
const M = require('../src/models');
const sessions = require('../src/services/classSessionService');
const credits = require('../src/services/classCredits');
const { DEFAULT_POLICY_V1 } = require('../src/domain/classPolicy');
const { loadAccounts } = require('../seeds/curated/lib/content');

const HOUR = 3600e3, DAY = 24 * HOUR;
const ZONE = 'America/Argentina/Cordoba';
const PAST_WEEKS = 10, FUTURE_WEEKS = 8;
const REAL_NOW = new Date();
const TEACHER_EMAIL = 'solange@example.test';

// slots: [día ISO (1 = lunes), hora de la docente]. units: clases del paquete.
const PLAN = [
  { people: [['Emma Johnson', 'America/New_York']], slots: [[1, '09:00'], [4, '09:00']], minutes: 50, units: 60 },
  { people: [['Liam Carter', 'America/Chicago']], slots: [[1, '10:15'], [3, '10:15']], minutes: 50, units: 60 },
  { people: [['Olivia Bennett', 'Europe/London']], slots: [[1, '15:00']], minutes: 50, units: 25 },
  { people: [['Noah Williams', 'America/Los_Angeles']], slots: [[2, '14:00'], [5, '14:00']], minutes: 50, units: 60 },
  { people: [['Sophie Martin', 'Europe/Paris']], slots: [[2, '09:00']], minutes: 50, units: 25 },
  { people: [['Lukas Weber', 'Europe/Berlin']], slots: [[2, '10:15'], [4, '10:15']], minutes: 30, units: 60 },
  { people: [['Grace Kim', 'America/Toronto']], slots: [[3, '11:30']], minutes: 50, units: 25 },
  { people: [['Ethan Brooks', 'America/Denver']], slots: [[3, '16:00']], minutes: 50, units: 25 },
  { people: [['Mia Rossi', 'Europe/Rome']], slots: [[4, '11:30']], minutes: 50, units: 25 },
  { people: [['Jack Thompson', 'Australia/Sydney']], slots: [[4, '19:00']], minutes: 50, units: 25 },
  // Paquetes cortos: se quedan sin saldo dentro del período.
  { people: [['Nina Davis', 'America/New_York']], slots: [[5, '09:00']], minutes: 50, units: 15 },
  { people: [['Daniel Novak', 'Europe/Prague']], slots: [[5, '10:15']], minutes: 30, units: 15 },
  { people: [['Hannah Miller', 'America/Chicago'], ['Tom Miller', 'America/Chicago']], slots: [[3, '18:00']], minutes: 50, units: 25 },
  { people: [['Ava Clark', 'America/New_York'], ['Ben Foster', 'America/Chicago'], ['Zoe Turner', 'America/Denver']], slots: [[6, '10:00']], minutes: 60, units: 25 }
];

const uuid = () => randomUUID().replaceAll('-', '');
const at = (base, ms) => new Date(base.getTime() + ms);

function guard() {
  const { host, database } = sequelize.config;
  if (!['localhost', '127.0.0.1', '::1'].includes(String(host))) throw new Error(`Solo en un host local (host actual: ${host})`);
  if (!/_test$/.test(database)) throw new Error(`Solo en una base cuyo nombre termina en _test (base actual: ${database})`);
}

async function createUser(name, email, role, timeZone, password, extra = {}) {
  return M.User.create({ name, email, role, password, timeZone, timeZoneConfirmedAt: at(REAL_NOW, -90 * DAY), locale: role === 'teacher' ? 'es' : 'en', ...extra });
}

/** Alumnos + paquete pagado (+ grupo) de una fila del plan. */
async function createPackage(row, teacher, policy, password, paidAt) {
  const size = row.people.length;
  const billing = size === 1 ? 'per_buyer' : size === 2 ? 'per_group' : 'per_seat';
  const students = [];
  for (const [name, zone] of row.people) students.push(await createUser(name, `${name.toLowerCase().replace(' ', '.')}@example.test`, 'student', zone, password));

  const template = await M.ClassPackageTemplate.create({ teacherId: teacher.id, templateKey: `agenda-demo-${uuid()}` });
  const label = size === 1 ? ['individual classes', 'clases individuales'] : [`classes for a group of ${size}`, `clases para grupo de ${size}`];
  const terms = await M.ClassPackageTemplateVersion.create({ templateId: template.id, version: 1, nameEn: `${row.units} ${label[0]}`, nameEs: `${row.units} ${label[1]}`,
    modality: size === 1 ? 'individual' : 'group', groupSize: size, billing, sessionsCount: row.units, minutesPerSession: row.minutes,
    seatsCovered: billing === 'per_group' ? size : 1, priceAmount: row.units * 1500, currency: 'USD', validityHours: 365 * 24, policyVersionId: policy.id });
  await template.update({ currentVersionId: terms.id });
  const cohort = size === 1 ? null : await M.ClassCohort.create({ teacherId: teacher.id, templateVersionId: terms.id, groupSize: size, status: 'ready', formingDeadlineAt: at(paidAt, 6 * DAY) });

  const conversations = [];
  for (const student of students) {
    const conversation = await M.Conversation.create({ teacherId: teacher.id, studentId: student.id, createdById: student.id });
    await M.ConversationParticipant.bulkCreate([{ conversationId: conversation.id, userId: teacher.id, role: 'teacher' }, { conversationId: conversation.id, userId: student.id, role: 'student' }]);
    conversations.push(conversation);
    if (cohort) await M.ClassCohortMember.create({ cohortId: cohort.id, userId: student.id, status: 'accepted', invitedById: teacher.id, respondedAt: paidAt });
  }

  const purchaseOf = {};
  for (const buyer of billing === 'per_group' ? [students[0]] : students) {
    const covered = billing === 'per_group' ? students : [buyer];
    const snapshot = { ...terms.toJSON(), rules: policy.rules };
    const common = { teacherId: teacher.id, buyerId: buyer.id, cohortId: cohort?.id, templateVersionId: terms.id, policyVersionId: policy.id, snapshot,
      minutesPerSession: row.minutes, seatsCovered: terms.seatsCovered };
    const offer = await M.ClassOffer.create({ ...common, conversationId: conversations[students.indexOf(buyer)].id, status: 'paid', amount: terms.priceAmount, currency: 'USD',
      sessionsCount: row.units, validityHours: terms.validityHours, expiresAt: at(paidAt, 6 * DAY) });
    const order = await M.ClassPackageOrder.create({ offerId: offer.id, buyerId: buyer.id, amount: terms.priceAmount, currency: 'USD', provider: 'fake', status: 'paid', checkoutRef: uuid(), paidAt });
    const purchase = await M.ClassPackagePurchase.create({ ...common, orderId: order.id, offerId: offer.id, paidAt, expiresAt: at(paidAt, terms.validityHours * HOUR) });
    for (const student of covered) {
      await M.ClassPackageBeneficiary.create({ purchaseId: purchase.id, userId: student.id });
      purchaseOf[student.id] = purchase.id;
    }
    await sequelize.transaction(transaction => credits.apply({ purchaseId: purchase.id, operation: 'grant', units: row.units, operationKey: `grant:order:${order.id}` }, { transaction }));
  }
  return { ...row, students, cohort, purchaseOf };
}

/** Todas las clases del período, en orden cronológico. */
function calendar(packages) {
  const today = Temporal.Instant.from(REAL_NOW.toISOString()).toZonedDateTimeISO(ZONE).toPlainDate();
  const monday = today.subtract({ days: today.dayOfWeek - 1 });
  const rows = [];
  for (let week = -PAST_WEEKS; week <= FUTURE_WEEKS; week++) {
    for (const pack of packages) for (const [weekday, hour] of pack.slots) {
      const date = monday.add({ days: week * 7 + weekday - 1 });
      rows.push({ pack, intent: intentFor(`${date}T${hour}`, pack.minutes) });
    }
  }
  return rows.sort((a, b) => a.startsAt - b.startsAt || a.intent.localStart.localeCompare(b.intent.localStart));
}
function intentFor(localStart, minutes) {
  return { localStart, timeZone: ZONE, offset: Temporal.PlainDateTime.from(localStart).toZonedDateTime(ZONE).offset, minutes };
}

// Qué le pasa a cada clase, según su posición: así la agenda tiene variedad y el resultado es repetible.
const PAST_FATES = { 6: 'student_no_show', 13: 'student_cancel', 20: 'teacher_cancel', 27: 'late_cancel', 34: 'declined', 41: 'expired', 48: 'teacher_no_show' };
const FUTURE_FATES = { 5: 'proposed', 9: 'reschedule', 14: 'proposed', 19: 'student_cancel', 24: 'proposed', 30: 'teacher_cancel', 37: 'declined', 44: 'proposed', 52: 'reschedule' };

async function main() {
  guard();
  if (await M.User.count({ where: { email: TEACHER_EMAIL } })) throw new Error(`${TEACHER_EMAIL} ya existe: reconstruí la base antes de volver a sembrar`);
  const { filePassword: password } = loadAccounts();
  const start = at(REAL_NOW, -(PAST_WEEKS * 7 + 14) * DAY);

  const teacher = await createUser('Solange', TEACHER_EMAIL, 'teacher', ZONE, password);
  await M.TeacherClassSettings.create({ userId: teacher.id, classesEnabledAt: start, acceptsInquiries: true });
  const policy = await M.ClassPolicyVersion.findOne({ order: [['version', 'DESC']] }) || await M.ClassPolicyVersion.create({ version: 1, rules: DEFAULT_POLICY_V1 });
  const packages = [];
  for (const row of PLAN) packages.push(await createPackage(row, teacher, policy, password, start));

  const counts = {};
  let past = 0, future = 0, skipped = 0;
  for (const { pack, intent } of calendar(packages)) {
    const startsAt = new Date(Temporal.PlainDateTime.from(intent.localStart).toZonedDateTime(ZONE).toInstant().toString());
    const endsAt = at(startsAt, pack.minutes * 60e3);
    const isPast = endsAt <= REAL_NOW;
    const group = pack.students.length > 1;
    const balances = await M.ClassPackagePurchase.findAll({ where: { id: [...new Set(Object.values(pack.purchaseOf))] }, attributes: ['unitsAvailable', 'status'] });
    if (balances.some(p => p.unitsAvailable < 1 || p.status !== 'active')) { skipped++; continue; }

    let fate = isPast ? PAST_FATES[past++ % 50] || 'attended' : FUTURE_FATES[future++ % 60] || 'confirmed';
    // Sin asistencia marcada: las de los últimos dos días quedan pendientes de cerrar por la docente.
    if (isPast && endsAt > at(REAL_NOW, -2 * DAY)) fate = 'confirmed';
    // En grupos de 3 la baja de un alumno abre una decisión aparte; acá se simplifica a la clase completa.
    if (group && ['student_cancel', 'late_cancel'].includes(fate)) fate = 'teacher_cancel';
    // Una propuesta pendiente dura 24 h y necesita anticipación: las muy cercanas quedan confirmadas.
    if (['proposed', 'reschedule'].includes(fate) && startsAt < at(REAL_NOW, 2 * DAY)) fate = 'confirmed';

    const proposedAt = fate === 'proposed' ? REAL_NOW : new Date(Math.min(REAL_NOW.getTime(), startsAt.getTime() - 6 * DAY));
    const answeredAt = new Date(Math.min(REAL_NOW.getTime(), proposedAt.getTime() + 5 * HOUR));
    let session = (await sessions.create(teacher, { intent, participants: pack.students.map(s => ({ userId: s.id, purchaseId: pack.purchaseOf[s.id] })), ...(pack.cohort ? { cohortId: pack.cohort.id } : {}) },
      `demo-${uuid()}`, { now: proposedAt })).session;
    const id = session.id;
    if (fate === 'expired') await sessions.expire(id, 1, { now: at(proposedAt, 25 * HOUR) });
    else if (fate === 'declined') await sessions.decline(pack.students[0], id, 1, {}, { now: answeredAt });
    else if (fate !== 'proposed') {
      for (const student of pack.students) session = await sessions.accept(student, id, 1, {}, { now: answeredAt });
      const cancelAt = new Date(Math.min(REAL_NOW.getTime(), startsAt.getTime() - 2 * DAY));
      if (fate === 'student_cancel') await sessions.cancel(pack.students[0], id, { version: session.version, reason: 'I have a work trip that week' }, { now: cancelAt });
      if (fate === 'teacher_cancel') await sessions.cancel(teacher, id, { version: session.version, reason: 'Turno médico' }, { now: cancelAt });
      if (fate === 'late_cancel') await sessions.cancel(pack.students[0], id, { version: session.version, reason: 'Something came up today', acknowledgeCharge: true }, { now: at(startsAt, -3 * HOUR) });
      if (fate === 'reschedule') {
        const day = Temporal.PlainDate.from(intent.localStart.slice(0, 10));
        await sessions.reschedule(teacher, id, { version: session.version, intent: intentFor(`${day.add({ days: 6 - day.dayOfWeek })}T${pack.slots[0][1] === '09:00' ? '15:00' : '16:30'}`, pack.minutes) }, { now: REAL_NOW });
      }
      if (['attended', 'student_no_show', 'teacher_no_show'].includes(fate)) {
        const reason = { attended: 'Clase dictada', student_no_show: 'No se conectó', teacher_no_show: 'Corte de luz' }[fate];
        for (const student of pack.students) session = await sessions.attendance(teacher, id, { version: session.version, userId: student.id, attendance: fate, reason }, { now: at(endsAt, 15 * 60e3) });
      }
    }
    const key = `${isPast ? 'pasada' : 'próxima'} · ${fate === 'confirmed' && isPast ? 'sin asistencia marcada' : fate}`;
    counts[key] = (counts[key] || 0) + 1;
  }
  // Los avisos de fechas ya pasadas no deben ejecutarse de golpe si alguien enciende OUTBOX_WORKER.
  await M.OutboxJob.update({ status: 'cancelled' }, { where: { status: 'pending', runAt: { [Op.lte]: new Date() } } });

  console.table(counts);
  console.log(`Total: ${past} pasadas y ${future} próximas; ${skipped} no creadas por paquete sin saldo. Docente: ${TEACHER_EMAIL} (contraseña en seeds/local-test-accounts.json).`);
}

main().then(() => sequelize.close()).catch(async error => {
  console.error('Falló la siembra:', error.code || '', error.params || '', error.message);
  process.exitCode = 1;
  await sequelize.close().catch(() => {});
});
