const { createHash, randomUUID, timingSafeEqual } = require('node:crypto');
const { TeacherHotmartConnection } = require('../models');
const hotmart = require('./hotmartService');

// Hotmart envía una clave de productor. Solo necesitamos comparar, nunca recuperarla.
const digest = (publicId, token) => createHash('sha256').update(publicId).update(token).digest('hex');
const matches = (incoming, stored) => Boolean(stored) &&
  timingSafeEqual(Buffer.from(incoming, 'hex'), Buffer.from(stored, 'hex'));
const tokenPattern = /^[\x21-\x7e]{16,512}$/;
const publicIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const testEvent = 'PURCHASE_OUT_OF_SHOPPING_CART';
const courseFields = { active:'activeDigest', pending:'pendingDigest', verified:'verifiedAt' };
const packageFields = { active:'classActiveDigest', pending:'classPendingDigest', verified:'classVerifiedAt' };
const fieldsFor = classPackages => classPackages ? packageFields : courseFields;

const read = teacherId => TeacherHotmartConnection.findByPk(teacherId);
// Cursos y paquetes comparten la cuenta de Hotmart del docente: probada en una pantalla, sirve para las dos.
const slots = [courseFields, packageFields];
const otherThan = fields => slots.find(slot => slot !== fields);

async function verified(teacherId, { transaction } = {}) {
  const connection = await TeacherHotmartConnection.findByPk(teacherId, { transaction });
  return Boolean(connection?.verifiedAt || connection?.classVerifiedAt);
}

function present(connection, req, { classPackages = false } = {}) {
  const fields = fieldsFor(classPackages);
  const other = otherThan(fields);
  const url = connection && [fields, other].some(slot => connection[slot.active] || connection[slot.pending])
    ? `${hotmart.webhookUrl(req, { trustedProtocol: true })}/teachers/${connection.publicId}` : null;
  return {
    verifiedAt: connection?.[fields.verified] ?? connection?.[other.verified] ?? null,
    pending: Boolean(connection?.[fields.pending]),
    webhookUrl: url && classPackages ? `${url}/class-packages` : url
  };
}

async function stage(teacherId, token, { classPackages = false } = {}) {
  const fields = fieldsFor(classPackages);
  const [connection] = await TeacherHotmartConnection.findOrCreate({
    where: { teacherId }, defaults: { publicId: randomUUID() }
  });
  // Volver a pegar la misma clave permite repetir la prueba. La clave activa sigue aceptando pagos.
  await connection.update({ [fields.pending]: digest(connection.publicId, token) });
  return connection;
}

// La clave recién probada reemplaza a la anterior. Si las dos pantallas usaban esa misma clave, cambian juntas; si cada
// una tenía la suya, la otra no se toca y sigue aceptando pagos.
async function promote(connection, slot, incoming) {
  const other = otherThan(slot);
  const [changed] = await TeacherHotmartConnection.update({ [slot.active]: incoming, [slot.pending]: null, [slot.verified]: new Date() },
    { where: { teacherId: connection.teacherId, [slot.pending]: incoming } });
  const previous = connection[slot.active];
  if (changed && previous && previous === connection[other.active]) {
    await TeacherHotmartConnection.update({ [other.active]: incoming, [other.verified]: new Date() },
      { where: { teacherId: connection.teacherId, [other.active]: previous } });
  }
}

async function receive(publicId, headerToken, body, { classPackages = false } = {}) {
  const fields = fieldsFor(classPackages);
  if (!publicIdPattern.test(publicId)) return { status: 404 };
  const connection = await TeacherHotmartConnection.findOne({ where: { publicId } });
  if (!connection) return { status: 404 };

  const token = headerToken || body?.hottok;
  if (typeof token !== 'string' || !tokenPattern.test(token)) return { status: 401 };
  const incoming = digest(publicId, token);
  // Las dos direcciones aceptan las dos claves y procesan cursos y paquetes: en Hotmart basta con configurar una.
  const active = slots.some(slot => matches(incoming, connection[slot.active]));
  const pending = [fields, otherThan(fields)].find(slot => matches(incoming, connection[slot.pending]));
  if (!active && !pending) return { status: 401 };

  // El evento de prueba entra por la misma dirección que los avisos de compra.
  // Solo registramos la fecha y nunca guardamos el contenido del carrito.
  if (body?.event === testEvent) {
    if (pending) await promote(connection, pending, incoming);
    return { test: true };
  }

  if (!active) return { status: 503 };
  const classResult = await require('./classPayments').handleEvent(body, { connectionId: publicId, teacherId: connection.teacherId });
  if (classResult.handled) return classResult;
  return hotmart.handleCourseEvent(body, connection.teacherId);
}

module.exports = { read, verified, present, stage, receive, tokenPattern };
