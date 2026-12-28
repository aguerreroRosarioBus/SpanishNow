// Botón de arrepentimiento: cualquiera puede pedir la cancelación de una compra sin iniciar sesión. El pedido queda guardado
// con un código y salen dos correos: el comprobante para la persona y el aviso para el equipo. No devuelve dinero solo.
const { createHash, randomInt } = require('node:crypto');
const sequelize = require('../config/database');
const { WithdrawalRequest } = require('../models');
const { isValidEmail } = require('./accounts');
const { emailLocale } = require('./emailMessages');
const templates = require('./emailTemplates');
const { sendMail } = require('./mailService');
const outbox = require('./outbox');
const rateLimit = require('./rateLimit');

const TOPIC = 'email.withdrawal';
const HOUR = 3600e3;
const DETAIL_MAX = 1000;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I/L: se puede dictar por teléfono
const supportEmail = () => process.env.SUPPORT_EMAIL || 'contacto@spanishnow.ar';
const newCode = () => `DEV-${Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')}`;
const digest = value => createHash('sha256').update(String(value).trim().toLowerCase()).digest('hex').slice(0, 40);

function invalid(fields) {
  return Object.assign(new Error('Revisa los datos del formulario'), { statusCode: 400, code: 'validation_failed', params: { fields } });
}

/** Guarda el pedido y deja en cola los dos correos en la misma transacción. Devuelve { code, email }. */
async function create({ email, detail, locale }, ip) {
  const address = typeof email === 'string' ? email.trim() : '';
  if (!isValidEmail(address)) throw invalid(['email']);
  if (detail != null && (typeof detail !== 'string' || detail.trim().length > DETAIL_MAX)) throw invalid(['detail']);
  const limits = [
    { bucketKey: `withdrawal:email:${digest(address)}`, windowMs: HOUR, limit: 5, scope: 'withdrawal' },
    { bucketKey: `withdrawal:ip:${digest(ip)}`, windowMs: HOUR, limit: 20, scope: 'withdrawal' }
  ];
  return rateLimit.withDeadlockRetry(() => sequelize.transaction(async transaction => {
    for (const limit of limits) await rateLimit.hit(limit, { transaction });
    const row = await WithdrawalRequest.create({ code: newCode(), email: address, detail: detail?.trim() || null, locale: emailLocale(locale) }, { transaction });
    for (const to of ['buyer', 'team']) {
      await outbox.enqueue({ topic: TOPIC, aggregateType: 'withdrawal_requests', aggregateId: row.id, dedupeKey: `${TOPIC}:${row.id}:${to}`, payload: { to } }, { transaction });
    }
    return { code: row.code, email: row.email };
  }));
}

async function sendEmail(job) {
  const row = await WithdrawalRequest.findByPk(job.aggregateId);
  if (!row) return;
  if (job.payload.to === 'buyer') {
    await sendMail({ to: row.email, replyTo: supportEmail(), ...templates.withdrawalReceipt({ code: row.code, contact: supportEmail(), locale: row.locale }) });
  } else {
    await sendMail({ to: supportEmail(), replyTo: row.email, ...templates.withdrawalNotice(row) });
  }
}
outbox.register(TOPIC, sendEmail);

module.exports = { create, sendEmail, TOPIC };
