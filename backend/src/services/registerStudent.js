const { User } = require('../models');
const legal = require('./legalDocuments');
const { enrollInTrialCourse } = require('./trialEnrollment');

module.exports = async function registerStudent({ name, email, password, locale, legalConsent }, transaction) {
  const docs = await legal.currentSet(['terms'], { transaction });
  legal.validateConsent(legalConsent, docs, locale || 'en');
  // Se guarda el idioma elegido al registrarse para que los correos (compra, etc.) salgan en ese idioma (D3-DIN-19).
  const created = await User.create({ name, email, password, role: 'student', locale: ['en', 'es'].includes(locale) ? locale : null }, { transaction });
  await legal.recordAcceptances(created.id, docs, { locale: locale || 'en', context: 'signup', transaction });
  // Curso de prueba gratis: si existe y está publicado, el alumno nuevo ya queda inscripto. Sin ese curso el registro sigue igual.
  // Sin try/catch: en MySQL un deadlock deshace toda la transacción, y tragarse ese error respondería 201 con un usuario que no existe.
  await enrollInTrialCourse(created.id, { transaction });
  return created;
};
