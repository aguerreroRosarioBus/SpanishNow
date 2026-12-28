// Límite de intentos con contraseña, con los mismos contadores compartidos que el chat (rate_limit_buckets).
// Cada intento se cuenta ANTES de comparar la contraseña, así varios pedidos a la vez no pasan de largo; si la contraseña es
// correcta se devuelve. Las claves guardan un resumen del correo, no el correo.
const { createHash } = require('node:crypto');
const { QueryTypes } = require('sequelize');
const sequelize = require('../config/database');
const rateLimit = require('./rateLimit');

const MINUTE = 60e3;
const number = (name, fallback) => { const value = Number(process.env[name]); return Number.isInteger(value) && value > 0 ? value : fallback; };
const digest = value => createHash('sha256').update(String(value).trim().toLowerCase()).digest('hex').slice(0, 40);

/** Una persona por correo y conexión; el tope por conexión es más alto porque un instituto comparte la misma. */
const signIn = (email, ip) => [
  { bucketKey: `signin:account:${digest(email)}:${digest(ip)}`, windowMs: 15 * MINUTE, limit: number('SIGN_IN_ATTEMPTS', 10), scope: 'sign_in', restart: true },
  { bucketKey: `signin:ip:${digest(ip)}`, windowMs: 15 * MINUTE, limit: number('SIGN_IN_ATTEMPTS_PER_IP', 100), scope: 'sign_in' }
];
const changePassword = userId => [{ bucketKey: `signin:change:${userId}`, windowMs: 15 * MINUTE, limit: number('SIGN_IN_ATTEMPTS', 10), scope: 'sign_in', restart: true }];
const forgotPassword = (email, ip) => [
  { bucketKey: `signin:forgot:${digest(email)}`, windowMs: 60 * MINUTE, limit: number('PASSWORD_EMAILS_PER_HOUR', 5), scope: 'password_email' },
  { bucketKey: `signin:forgot-ip:${digest(ip)}`, windowMs: 60 * MINUTE, limit: number('PASSWORD_EMAILS_PER_IP_HOUR', 50), scope: 'password_email' }
];

/**
 * Cuenta el intento en cada límite o lanza RateLimitError. El que se rechaza no suma.
 * Dos personas que entran en el mismo instante pueden trabarse entre sí en la base: se deshace y se vuelve a intentar.
 */
async function take(limits, now = new Date()) {
  await rateLimit.withDeadlockRetry(() => sequelize.transaction(async transaction => { for (const limit of limits) await rateLimit.hit({ ...limit, now }, { transaction }); }), 6);
  return now;
}

/** La contraseña era correcta: empieza de cero para esa persona y no gasta el tope de la conexión compartida. */
async function giveBack(limits, takenAt) {
  for (const { bucketKey, windowMs, restart } of limits) {
    await rateLimit.withDeadlockRetry(() => sequelize.query(`UPDATE rate_limit_buckets SET hits = ${restart ? '0' : 'GREATEST(hits - 1, 0)'} WHERE bucketKey = ? AND windowStart = ?`,
      { replacements: [bucketKey, rateLimit.utc(rateLimit.windowStartOf(takenAt, windowMs))], type: QueryTypes.UPDATE }), 6);
  }
}

module.exports = { signIn, changePassword, forgotPassword, take, giveBack };
