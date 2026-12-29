// Usuario de prueba con el que Hotmart revisa un curso antes de aprobarlo (su formulario pide enlace, usuario y contraseña).
// Uno por docente, creado solo: ve todos sus cursos, también sin publicar. No es un alumno: no se cuenta, no compra, no
// comenta, no reserva ni recibe certificados (las escrituras las corta middlewares/auth.middleware.js).
const { randomBytes, randomUUID } = require('node:crypto');
const sequelize = require('../config/database');
const { User, Course, Enrollment, TeacherHotmartConnection: Connection } = require('../models');
const { encrypt, decrypt } = require('./liveGoogleService');

// `.invalid` no entrega correo a nadie: la dirección es solo un nombre de usuario.
const EMAIL_DOMAIN = 'prueba.spanishnow.invalid';
const SOURCE = 'reviewer';

/** Inscribe al usuario de prueba en los cursos de su docente que todavía no tiene (también los recién creados). */
async function enroll(reviewer) {
  const courses = await Course.findAll({ where: { teacherId: reviewer.reviewerForTeacherId }, attributes: ['id'] });
  for (const { id: courseId } of courses) {
    await Enrollment.findOrCreate({ where: { studentId: reviewer.id, courseId }, defaults: { studentId: reviewer.id, courseId, source: SOURCE } });
  }
}

const readable = value => { try { return value ? decrypt(value) : null; } catch { return null; } };

/** Credenciales para pegar en Hotmart. Crea el usuario la primera vez y siempre devuelve la misma contraseña. */
async function credentials(teacherId) {
  const { reviewer, password } = await sequelize.transaction(async transaction => {
    // La fila de la docente evita dos usuarios si la pantalla pide las credenciales dos veces a la vez.
    await User.findByPk(teacherId, { attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE });
    const [connection] = await Connection.findOrCreate({ where: { teacherId }, defaults: { publicId: randomUUID() }, transaction });
    let user = await User.findOne({ where: { reviewerForTeacherId: teacherId }, transaction });
    let secret = readable(connection.reviewerPassword);
    if (user && secret) return { reviewer: user, password: secret };
    secret = `Sn-${randomBytes(9).toString('base64url')}`;
    if (user) await user.update({ password: secret }, { transaction });
    else {
      user = await User.create({
        name: 'Usuario de prueba de Hotmart', email: `hotmart-${randomBytes(4).toString('hex')}@${EMAIL_DOMAIN}`,
        password: secret, role: 'student', reviewerForTeacherId: teacherId
      }, { transaction });
    }
    await connection.update({ reviewerPassword: encrypt(secret) }, { transaction });
    return { reviewer: user, password: secret };
  });
  await enroll(reviewer);
  return { email: reviewer.email, password };
}

module.exports = { credentials, enroll, SOURCE, EMAIL_DOMAIN };
