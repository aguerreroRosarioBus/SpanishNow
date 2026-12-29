// Qué le falta a un curso con precio para poder cobrarse. Se usa al publicar, al comprar y en la página pública: nunca se
// muestra «Comprar» si el botón no puede llegar a un cobro.
const payments = require('../config/payments');
const hotmart = require('./hotmartService');
const teacherHotmart = require('./teacherHotmart');

// Cobro propio de la plataforma (Stripe, o simulado en desarrollo).
const platformPayments = () => payments.fake() || Boolean(process.env.STRIPE_SECRET_KEY);

/** [] cuando se puede vender (o es gratis); si no, claves estables: hotmart_product, hotmart_link, hotmart_connection. */
async function missingForSale(course, { transaction } = {}) {
  if (!(course.price > 0)) return [];
  const byHotmart = Boolean(course.hotmartCheckoutUrl);
  if (!byHotmart && platformPayments()) return [];
  const missing = [];
  if (!course.hotmartProductId) missing.push('hotmart_product');
  if (!byHotmart) missing.push('hotmart_link');
  // Sin «cuenta propia», el aviso puede llegar por la cuenta compartida de la plataforma.
  const shared = !course.hotmartOwnAccount && hotmart.configured();
  if (!shared && !(await teacherHotmart.verified(course.teacherId, { transaction }))) missing.push('hotmart_connection');
  return missing;
}

module.exports = { missingForSale, platformPayments };
