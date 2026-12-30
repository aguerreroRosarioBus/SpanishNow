// Cursos vendidos en Hotmart con la API conectada: el precio, la moneda y el enlace salen de la oferta elegida, y la
// revisión periódica avisa si Hotmart deja de coincidir. No cambia el precio por su cuenta ni despublica.
const { Op } = require('sequelize');
const { Course, User, TeacherHotmartConnection: Connection } = require('../models');
const connection = require('./hotmartApiConnection');
const offerCheck = require('./hotmartOfferCheck');
const { sendMail } = require('./mailService');
const templates = require('./emailTemplates');

const OFFER_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;
const payPath = value => {
  try {
    const url = new URL(value);
    return url.origin === 'https://pay.hotmart.com' ? url.pathname.replace(/\/$/, '') : null;
  } catch { return null; }
};
const offerOf = url => { try { return new URL(url).searchParams.get('off'); } catch { return null; } };

/**
 * Reads `hotmartOfferCode` of a PUT /courses/:id body. Returns { values, body } where `body` is the request body with the
 * data that comes from the offer (link) and without what the offer replaces, or { error, status, code }.
 */
async function parseOffer(body, course) {
  const sent = key => body[key] !== undefined;
  const text = key => (body[key] === null ? '' : String(body[key]).trim());
  const productId = sent('hotmartProductId') ? text('hotmartProductId') : course.hotmartProductId;
  if (!sent('hotmartOfferCode')) {
    // Cambiar el producto o pegar otro enlace a mano deja sin efecto la oferta elegida antes.
    const changed = (sent('hotmartProductId') && text('hotmartProductId') !== String(course.hotmartProductId || '')) ||
      (sent('hotmartCheckoutUrl') && text('hotmartCheckoutUrl') !== String(course.hotmartCheckoutUrl || ''));
    return { values: changed ? { hotmartOfferCode: null, hotmartCheck: null } : {}, body };
  }
  const code = text('hotmartOfferCode');
  const same = code === String(course.hotmartOfferCode || '') && String(productId || '') === String(course.hotmartProductId || '');
  if (!code) return { values: { hotmartOfferCode: null, ...(course.hotmartOfferCode ? { hotmartCheck: null } : {}) }, body };
  if (!OFFER_PATTERN.test(code) || !productId) {
    return { status: 400, code: 'validation_failed', error: 'Choose the Hotmart product and offer again' };
  }
  // Precio, moneda y enlace los manda la oferta: lo que venga en el formulario no los reemplaza.
  const { price, currency, hotmartCheckoutUrl, ...rest } = body;

  let found;
  try {
    found = (await offerCheck.offers(course.teacherId, productId)).find(offer => offer.code === code);
  } catch (error) {
    // Con Hotmart caído se puede seguir editando el curso: queda lo que ya estaba guardado.
    if (same) return { values: {}, body: rest };
    return { status: error.statusCode || 502, code: error.code || 'hotmart_api_unavailable', error: 'Could not read the offer from Hotmart' };
  }
  if (!found) return { status: 409, code: 'hotmart_offer_missing', error: 'That offer no longer exists in Hotmart' };
  if (!found.price) return { status: 409, code: 'hotmart_offer_price', error: 'Hotmart does not report a price for that offer' };
  const path = payPath(found.url) || payPath(hotmartCheckoutUrl) || (same ? payPath(course.hotmartCheckoutUrl) : null);
  if (!path) return { status: 409, code: 'hotmart_link_required', error: 'Paste the payment link of this product' };
  return {
    values: {
      hotmartOfferCode: code, price: found.price.amount, currency: found.price.currency.toLowerCase(),
      ...(same ? {} : { hotmartCheck: null })
    },
    body: { ...rest, hotmartCheckoutUrl: `https://pay.hotmart.com${path}?off=${encodeURIComponent(code)}` }
  };
}

/**
 * Al publicar: un producto que Hotmart todavía no aprobó (o pausó) no puede cobrar. Sin API, o con Hotmart caído, no se
 * frena la publicación.
 */
async function publishBlockers(course) {
  if (!(course.price > 0) || !course.hotmartCheckoutUrl || !course.hotmartProductId) return [];
  const row = await Connection.findByPk(course.teacherId, { attributes: ['apiCredentials'] });
  if (!row?.apiCredentials) return [];
  try {
    const found = await connection.use(course.teacherId, (api, token) => api.product(token, course.hotmartProductId));
    if (!found || found.status === 'ACTIVE') return [];
    return [found.status === 'PAUSED' ? 'hotmart_paused' : 'hotmart_active'];
  } catch { return []; }
}

/** Differences between a course and its product in Hotmart: { issues, offerCode, offerPrice }. */
async function inspect(api, token, course) {
  const found = await api.product(token, course.hotmartProductId);
  let offerCode = course.hotmartOfferCode || offerOf(course.hotmartCheckoutUrl);
  if (found && !offerCode) {
    const offers = await api.offers(token, found.ucode);
    if (offers.length === 1) offerCode = offers[0].code;
  }
  const result = await offerCheck.inspect(api, token, {
    hotmartProductId: course.hotmartProductId, hotmartOfferCode: offerCode, hotmartCheckoutUrl: course.hotmartCheckoutUrl,
    priceAmount: course.price, currency: String(course.currency).toUpperCase(), policyVersionId: null
  });
  const issues = result.issues.filter(issue => {
    if (issue === 'offer_missing') return Boolean(offerCode); // sin código no se puede saber cuál es
    if (issue === 'price_mismatch') return course.price > 0;
    if (issue === 'link_mismatch') return Boolean(payPath(course.hotmartCheckoutUrl));
    return true;
  });
  return { issues, offerCode: offerCode || null, offerPrice: result.offer?.price ?? null };
}

/** Periodic check of the teacher's Hotmart courses. The teacher is told once when something new does not match. */
async function verifyAll(teacherId, api, token) {
  const courses = await Course.findAll({ where: { teacherId, hotmartProductId: { [Op.ne]: null } }, order: [['id', 'ASC']] });
  const news = [];
  for (const course of courses) {
    const before = course.hotmartCheck;
    const result = await inspect(api, token, course);
    const known = before?.productId === course.hotmartProductId ? before.issues : [];
    await Course.update(
      { hotmartCheck: { productId: course.hotmartProductId, ...result, checkedAt: new Date().toISOString() } },
      // Si la docente cambió el producto mientras se consultaba, el resultado ya no sirve.
      { where: { id: course.id, hotmartProductId: course.hotmartProductId }, silent: true }
    );
    if (result.issues.some(issue => !known.includes(issue))) news.push({ course, issues: result.issues });
  }
  if (!news.length) return;
  const teacher = await User.findByPk(teacherId);
  for (const { course, issues } of news) {
    try {
      await sendMail({ to: teacher.email, ...templates.courseCheck({ teacherName: teacher.name, course, issues, locale: teacher.locale }) });
    } catch (error) {
      console.error(`Hotmart check email for course ${course.id} failed:`, error.message);
    }
  }
}

module.exports = { parseOffer, inspect, verifyAll, publishBlockers };
