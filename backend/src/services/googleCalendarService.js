// Google Calendar del docente (W07, CAL-01…CAL-03, CAL-08): conexión, calendarios elegidos y ocupación.
// Habla con Google solo a través del puerto ./googleCalendar y nunca dentro de una transacción con locks.
// Permisos mínimos y no sensibles: el calendario propio «SpanishNow clases» (calendar.app.created), free/busy y la lista de
// calendarios. Independiente de google_connections (Drive/Classroom).
const { Op } = require('sequelize');
const M = require('../models');
const features = require('../config/features');
const outbox = require('./outbox');
const connections = require('./externalConnections');
const { adapter } = require('./googleCalendar');

const PROVIDER = 'google_calendar';
// Calendario secundario donde viven todos los eventos de clase: el permiso no sensible no alcanza el calendario principal.
const CALENDAR_NAME = 'SpanishNow clases';
const { IntegrationError } = connections;
const redirectUri = () => process.env.GOOGLE_CALENDAR_REDIRECT_URI || 'http://localhost:3000/api/integrations/google-calendar/callback';
// Mismas reglas que liveGoogleService: https, o http de localhost solo fuera de producción; nunca credenciales en la URL.
function config() {
  const unconfigured = () => new IntegrationError(503, 'provider_unavailable', { reason: 'not_configured' });
  let redirect, frontend;
  try { redirect = new URL(redirectUri()); frontend = new URL(process.env.FRONTEND_URL || 'http://localhost:4200'); } catch { throw unconfigured(); }
  for (const url of [redirect, frontend]) {
    const local = process.env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(url.hostname) && url.protocol === 'http:';
    if ((!local && url.protocol !== 'https:') || url.username || url.password) throw unconfigured();
  }
  return { redirect: redirect.href, frontend: frontend.origin };
}
const frontendUrl = () => config().frontend;
// Estados en los que existe una autorización que ya no vale o está en riesgo: no se confirma sin leer la ocupación.
const REQUIRES_CHECK = ['connected', 'needs_attention', 'revoked'];
const TICK_MS = () => (process.env.GOOGLE_CALENDAR_NOTIFICATIONS_URL ? 30 : 5) * 60000;

/** Ejecuta una llamada al proveedor con token vigente; si la autorización murió marca la conexión y relanza. */
async function call(connection, fn) {
  const api = adapter();
  const token = await connections.accessToken(connection.id, api.refresh);
  try { return await fn(api, token); } catch (error) {
    if (error instanceof IntegrationError && error.needsAttention) {
      await connections.markNeedsAttention(connection.id, error.code, error.code === 'authorization_revoked' ? 'revoked' : 'needs_attention');
    }
    throw error;
  }
}

async function ownConnection(user) {
  if (user.role !== 'teacher') throw new IntegrationError(403, 'forbidden');
  return connections.find(user.id, PROVIDER);
}

/** Estado para la pantalla: cuenta, calendarios disponibles y elegidos. Nunca credenciales. */
async function status(user) {
  const row = await ownConnection(user);
  const body = { provider: PROVIDER, enabled: features.isEnabled('google_calendar'), fake: features.integrationsFake(), ...connections.view(row), calendars: [] };
  if (row?.status === 'connected') {
    try { body.calendars = await call(row, (api, token) => api.listCalendars(token)); } catch (error) {
      if (!(error instanceof IntegrationError)) throw error;
      body.calendarsError = error.code;
      const fresh = await connections.find(user.id, PROVIDER);
      Object.assign(body, connections.view(fresh));
    }
  }
  return body;
}

async function connect(user) {
  if (user.role !== 'teacher') throw new IntegrationError(403, 'forbidden');
  config();
  const { state, challenge } = await connections.beginOAuth(user.id, PROVIDER);
  return { url: adapter().authUrl({ state, challenge, redirectUri: redirectUri() }) };
}

/** Redirección final al frontend. Los errores viajan como código estable, nunca como texto del proveedor. */
const done = (outcome, token) => `${frontendUrl()}/teacher/integrations?calendar=${encodeURIComponent(outcome)}${token ? `&token=${encodeURIComponent(token)}` : ''}`;

/**
 * Callback del proveedor (sin sesión): intercambia el código y deja el resultado PENDIENTE; no conecta nada. La conexión la
 * confirma la persona autenticada con complete(), solo si es quien la inició (evita vincular el Calendar de otra persona).
 */
async function callback(query) {
  config();
  let pending;
  try { pending = await connections.consumeOAuth(PROVIDER, query.state); } catch { return done('error'); }
  if (query.error || typeof query.code !== 'string' || query.code.length > 4096) return done('denied');
  let tokens;
  try { tokens = await adapter().exchangeCode({ code: query.code, verifier: pending.verifier }); } catch (error) {
    return done(error instanceof IntegrationError && error.code === 'oauth_scopes_missing' ? 'scopes' : 'error');
  }
  return done('confirm', await connections.stagePending(pending.connectionId, tokens));
}

/** POST /complete { token }: confirma la conexión pendiente solo para quien la inició; a otra persona se le descartan y revocan los tokens. */
async function complete(user, token) {
  if (user.role !== 'teacher') throw new IntegrationError(403, 'forbidden');
  config();
  const result = await connections.completePending(PROVIDER, token, user.id);
  if (!result.ok) {
    // Los tokens son de la cuenta de Google de quien autorizó. Si esa persona ya tiene otra conexión con el mismo cliente
    // OAuth comparte el grant: revocar lo rompería, así que solo se descartan.
    const sharesGrant = await M.GoogleConnection.count({ where: { userId: user.id, credentials: { [Op.ne]: null } } })
      || await M.ExternalConnection.count({ where: { userId: user.id, status: 'connected' } });
    if (!sharesGrant) await adapter().revoke(result.tokens.refreshToken).catch(() => {});
    throw new IntegrationError(403, 'forbidden', { reason: 'oauth_user_mismatch' });
  }
  const row = await M.ExternalConnection.findByPk(result.connectionId);
  // Antes de marcar la conexión como activa: sin calendario destino no hay dónde crear eventos.
  const dedicated = await dedicatedCalendar(adapter(), result.tokens.accessToken, row);
  // Por defecto el calendario principal cuenta como ocupado (solo se lee su free/busy, no se escribe en él).
  const busy = row.busyCalendarIds?.length ? row.busyCalendarIds : ['primary'];
  const saved = await connections.saveCredentials(row.id, result.tokens, {
    targetCalendarId: dedicated.id, busyCalendarIds: [...new Set([dedicated.id, ...busy])]
  });
  await recover(saved);
  return status(user);
}

/**
 * Calendario propio de SpanishNow en la cuenta del docente. Se reutiliza el que ya tenía (por id guardado o, si se perdió, por
 * nombre) para que reconectar nunca cree uno segundo; solo se crea si no existe.
 */
async function dedicatedCalendar(api, accessToken, row) {
  const own = (await api.listCalendars(accessToken)).filter(c => c.accessRole === 'owner' && !c.primary);
  return own.find(c => c.id === row.targetCalendarId) || own.find(c => c.summary === CALENDAR_NAME)
    || api.createCalendar(accessToken, { summary: CALENDAR_NAME, timeZone: 'UTC' });
}

/** Tras (re)conectar: sesiones futuras que quedaron sin sincronizar se reencolan; el id determinista evita duplicar eventos. */
async function recover(connection) {
  const refs = await M.ExternalSyncRef.findAll({ where: { provider: PROVIDER, status: { [Op.in]: ['needs_attention', 'pending'] } },
    include: [{ model: M.ClassSession, as: 'session', required: true, where: { teacherId: connection.userId, status: 'confirmed', endsAt: { [Op.gt]: new Date() } } }] });
  for (const ref of refs) {
    await ref.update({ status: 'pending', lastError: null, attempts: 0 });
    await outbox.enqueue({ topic: 'calendar.sync', aggregateType: 'class_sessions', aggregateId: ref.sessionId, aggregateVersion: ref.session.version,
      dedupeKey: `calendar.sync:${ref.sessionId}:v${ref.session.version}:reconnect:${connection.version}`, payload: { force: true } });
  }
  await scheduleTick(connection.id);
}

/** Un solo job de sondeo/renovación por ventana de tiempo (cadena durable; sobrevive reinicios). */
async function scheduleTick(connectionId, { transaction } = {}) {
  const interval = TICK_MS();
  const runAt = new Date(Math.ceil((Date.now() + 1) / interval) * interval);
  return outbox.enqueue({ topic: 'calendar.reconcile', aggregateType: 'external_connections', aggregateId: connectionId,
    dedupeKey: `calendar.reconcile:${connectionId}:tick:${runAt.getTime()}`, payload: { tick: true }, runAt }, { transaction });
}

const validCalendar = (calendars, id) => typeof id === 'string' && id.length > 0 && id.length <= 255 && calendars.some(c => c.id === id);

/** PATCH { busyCalendarIds }: el destino es fijo (calendario propio de la app); los de ocupación solo se leen. */
async function update(user, body = {}) {
  const row = await ownConnection(user);
  if (!row || row.status !== 'connected') throw new IntegrationError(409, 'integration_not_connected');
  const invalid = fields => { throw new IntegrationError(400, 'validation_failed', { fields }); };
  if (body.version !== undefined && body.version !== row.version) throw new IntegrationError(409, 'version_conflict', { version: row.version });
  const calendars = await call(row, (api, token) => api.listCalendars(token));
  const patch = {};
  // El destino es siempre el calendario propio de SpanishNow: el permiso no sensible no permite escribir en otro.
  if (body.targetCalendarId !== undefined && body.targetCalendarId !== row.targetCalendarId) invalid(['targetCalendarId']);
  if (body.busyCalendarIds !== undefined) {
    if (!Array.isArray(body.busyCalendarIds) || body.busyCalendarIds.length > 10 || !body.busyCalendarIds.every(id => validCalendar(calendars, id))) invalid(['busyCalendarIds']);
    patch.busyCalendarIds = [...new Set(body.busyCalendarIds)];
  }
  if (!Object.keys(patch).length) invalid(['busyCalendarIds']);
  // El calendario destino también ocupa: citas puestas allí por el docente bloquean horarios.
  const target = patch.targetCalendarId || row.targetCalendarId;
  const busy = patch.busyCalendarIds || row.busyCalendarIds || [];
  patch.busyCalendarIds = [...new Set([target, ...busy])].filter(Boolean);
  await row.update({ ...patch, version: row.version + 1 });
  return status(user);
}

/** Desconectar deja sesiones, historial y eventos ya creados intactos; solo detiene futuras actualizaciones (CAL-08). */
async function disconnect(user) {
  const row = await ownConnection(user);
  if (!row) return connections.view(null);
  const token = await connections.refreshTokenOf(row);
  const channels = await M.ExternalCalendarChannel.findAll({ where: { connectionId: row.id } });
  if (row.status === 'connected') {
    // Mejor esfuerzo: parar canales y revocar. Si Google no responde, igual se desconecta localmente.
    for (const channel of channels.filter(c => c.channelId)) await call(row, (api, t) => api.stopChannel(t, channel)).catch(() => {});
  }
  // Calendar y Drive/Classroom usan el mismo cliente OAuth: revocar el token revoca el grant completo de Google para
  // esa persona. Con Drive/Classroom conectado solo se borran los tokens locales (CAL-08).
  const sharesGrant = await M.GoogleConnection.count({ where: { userId: row.userId, credentials: { [Op.ne]: null } } });
  if (token && !sharesGrant) await adapter().revoke(token).catch(() => {});
  await M.ExternalCalendarChannel.destroy({ where: { connectionId: row.id } });
  await connections.disconnect(row);
  await M.ExternalSyncRef.update({ status: 'needs_attention', lastError: 'integration_not_connected' },
    { where: { provider: PROVIDER, connectionId: row.id, status: { [Op.in]: ['pending', 'ready'] } } });
  await M.OutboxJob.update({ status: 'cancelled' }, { where: { topic: 'calendar.reconcile', aggregateType: 'external_connections', aggregateId: row.id, status: 'pending' } });
  return connections.view(await M.ExternalConnection.findByPk(row.id));
}

/**
 * CAL-03: ocupación externa en el intervalo [startsAt, endsAt) de los calendarios elegidos. Se lee en el momento (nada
 * cacheado) y un fallo de lectura nunca equivale a «libre». `own`: intervalo del evento propio que se está moviendo.
 * Lo ocupado no impide confirmar (decisión del 31/12/2026: puede ser un evento viejo): solo se avisa a la docente.
 * Devuelve { checked, busy } o lanza 503 provider_unavailable.
 */
async function externalOccupancy({ teacherId, startsAt, endsAt, own = null }) {
  if (!features.isEnabled('google_calendar')) return { checked: false };
  const row = await connections.find(teacherId, PROVIDER);
  if (!row || !REQUIRES_CHECK.includes(row.status)) return { checked: false };
  if (row.status !== 'connected') throw new IntegrationError(503, 'provider_unavailable', { reason: 'integration_needs_attention' });
  const calendarIds = [...new Set([row.targetCalendarId, ...(row.busyCalendarIds || [])].filter(Boolean))];
  let busy;
  try {
    busy = await call(row, (api, token) => api.freeBusy(token, { calendarIds, timeMin: new Date(startsAt).toISOString(), timeMax: new Date(endsAt).toISOString() }));
  } catch (error) {
    if (!(error instanceof IntegrationError)) throw error;
    throw new IntegrationError(503, 'provider_unavailable', { reason: error.needsAttention ? 'integration_needs_attention' : 'availability_check_failed' });
  }
  const ownFrom = own && Date.parse(own.startsAt), ownTo = own && Date.parse(own.endsAt);
  // Se ignora lo que cae por completo dentro del evento propio (la clase que se mueve), sin revelar títulos ajenos.
  const external = busy.filter(b => !(own && Date.parse(b.start) >= ownFrom && Date.parse(b.end) <= ownTo));
  return { checked: true, busy: external.length > 0 };
}

module.exports = { PROVIDER, CALENDAR_NAME, REQUIRES_CHECK, call, status, connect, callback, complete, recover, scheduleTick, update, disconnect, externalOccupancy, redirectUri, frontendUrl, TICK_MS };
