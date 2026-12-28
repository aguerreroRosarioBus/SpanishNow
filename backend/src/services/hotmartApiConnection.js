// Conexión de cada docente con la API de Hotmart. Guarda las credenciales cifradas (misma clave que Google y Zoom) y
// entrega un token vigente. Es independiente del hottok de los avisos: si estas claves fallan, los pagos siguen entrando.
const { randomUUID } = require('node:crypto');
const { TeacherHotmartConnection: Connection, AuditLog } = require('../models');
const { encrypt, decrypt } = require('./liveGoogleService');
const payments = require('../config/payments');
const real = require('./hotmartApi');
const fake = require('./hotmartApiFake');
const { fail, invalid, only } = require('./legalDocuments');

const { HotmartApiError } = real;
const MARGIN_MS = 5 * 60 * 1000;
// PAYMENTS_FAKE=1 (prohibido en producción) usa una cuenta de Hotmart ficticia, sin red.
const adapter = () => { payments.assertSafe(); return payments.fake() ? fake : real; };
const pattern = /^[\x21-\x7e]{8,512}$/;

const present = row => ({
  connected: Boolean(row?.apiCredentials) && row.apiStatus === 'connected',
  status: row?.apiCredentials ? row.apiStatus : 'disconnected',
  account: row?.apiCredentials ? row.apiAccount : null,
  checkedAt: row?.apiCredentials ? row.apiCheckedAt : null
});
const read = async teacherId => present(await Connection.findByPk(teacherId));

const clean = value => (typeof value === 'string' ? value.trim() : '');
/** Comprueba las tres claves contra Hotmart y recién entonces las guarda: unas claves mal copiadas no pisan a las buenas. */
async function connect(teacherId, body) {
  if (!only(body, ['clientId', 'clientSecret', 'basic'])) throw invalid();
  const credentials = { clientId: clean(body.clientId), clientSecret: clean(body.clientSecret), basic: clean(body.basic).replace(/^basic\s+/i, '') };
  const wrong = Object.keys(credentials).filter(key => !pattern.test(credentials[key]));
  if (wrong.length) throw invalid(wrong);
  encrypt(''); // Sin clave de cifrado configurada se corta antes de consultar a Hotmart.
  const api = adapter();
  const token = await api.authorize(credentials);
  const account = await api.me(async () => token.accessToken);
  if (!account) throw new HotmartApiError(502, 'hotmart_api_unexpected');
  const [row] = await Connection.findOrCreate({ where: { teacherId }, defaults: { publicId: randomUUID() } });
  await row.update({
    apiCredentials: encrypt(credentials), apiToken: encrypt(token.accessToken), apiTokenExpiresAt: new Date(token.expiresAt),
    apiStatus: 'connected', apiAccount: clean(account.name || account.email).slice(0, 254) || null, apiCheckedAt: new Date()
  });
  await AuditLog.create({ actorId: teacherId, action: 'hotmart_api.connected', entityType: 'users', entityId: teacherId });
  await require('./hotmartSync').schedule(teacherId);
  return present(row);
}

async function disconnect(teacherId) {
  const row = await Connection.findByPk(teacherId);
  if (row?.apiCredentials) {
    await row.update({ apiCredentials: null, apiToken: null, apiTokenExpiresAt: null, apiStatus: null, apiAccount: null, apiCheckedAt: null });
    await AuditLog.create({ actorId: teacherId, action: 'hotmart_api.disconnected', entityType: 'users', entityId: teacherId });
  }
  return present(row);
}

/**
 * Ejecuta `work(api, getToken)` con la conexión del docente. Si Hotmart rechaza las claves, queda marcada para que la
 * pantalla pida volver a cargarlas; las actualizaciones se condicionan a las credenciales leídas para no pisar unas nuevas.
 */
async function use(teacherId, work) {
  const row = await Connection.findByPk(teacherId);
  if (!row?.apiCredentials) throw fail(409, 'hotmart_api_not_connected');
  const where = { teacherId, apiCredentials: row.apiCredentials };
  const api = adapter();
  let token = null;
  const getToken = async ({ renew } = {}) => {
    if (token && !renew) return token;
    if (!renew && row.apiToken && new Date(row.apiTokenExpiresAt).getTime() > Date.now() + MARGIN_MS) token = decrypt(row.apiToken);
    else {
      const fresh = await api.authorize(decrypt(row.apiCredentials));
      token = fresh.accessToken;
      await Connection.update({ apiToken: encrypt(token), apiTokenExpiresAt: new Date(fresh.expiresAt) }, { where });
    }
    return token;
  };
  try {
    const result = await work(api, getToken);
    await Connection.update({ apiStatus: 'connected', apiCheckedAt: new Date() }, { where });
    return result;
  } catch (error) {
    // `integration_not_connected`: cambió la clave de cifrado del servidor y lo guardado ya no se puede leer.
    if (error.rejected || error.code === 'integration_not_connected') {
      await Connection.update({ apiStatus: 'rejected', apiToken: null, apiTokenExpiresAt: null }, { where });
      throw new HotmartApiError(409, 'hotmart_api_credentials_rejected', { rejected: true });
    }
    throw error;
  }
}

module.exports = { read, present, connect, disconnect, use };
