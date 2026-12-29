// Compara un paquete con lo que Hotmart informa de su producto y su oferta (issue #130). Solo aplica a docentes con la API
// conectada; sin ella, el vínculo sigue confirmándose a mano y lo controla el aviso de pago (classPayments).
const { TeacherHotmartConnection: Connection, ClassPackageTemplate: Template, ClassPackageTemplateVersion: Version, ClassPolicyVersion: Policy, AuditLog, Course } = require('../models');
const sequelize = require('../config/database');
const connection = require('./hotmartApiConnection');
const { amountOf } = require('./classPayments');
const { fail } = require('./legalDocuments');

const money = price => amountOf({ value: price?.value, currency_value: price?.currency_code });
const pathOf = value => { try { const url = new URL(value); return url.origin === 'https://pay.hotmart.com' ? url.pathname.replace(/\/$/, '') : null; } catch { return null; } };
const presentProduct = p => ({ id: String(p.id), name: p.name ?? null, active: p.status === 'ACTIVE', subscription: Boolean(p.is_subscription), guaranteeDays: Number.isInteger(p.warranty_period) ? p.warranty_period : null });
const presentOffer = o => ({ code: o.code, name: o.name ?? null, price: money(o.price), converts: Boolean(o.is_currency_conversion_enabled), url: pathOf(o.direct_offer_link_for_creator) ? `https://pay.hotmart.com${pathOf(o.direct_offer_link_for_creator)}` : null });

const products = teacherId => connection.use(teacherId, async (api, token) => (await api.products(token)).map(presentProduct).filter(p => p.active && !p.subscription));
/** Hotmart suele informar el enlace sin la ruta del producto (`https://pay.hotmart.com?off=…`): sirve la que ya usan sus paquetes o cursos. */
async function knownUrl(teacherId, productId) {
  const templates = await Template.findAll({ where: { teacherId, status: ['active', 'paused', 'draft'] }, attributes: ['currentVersionId'] });
  const versions = await Version.findAll({ where: { id: templates.map(t => t.currentVersionId).filter(Boolean), hotmartProductId: String(productId) }, attributes: ['hotmartCheckoutUrl'] });
  const courses = await Course.findAll({ where: { teacherId, hotmartProductId: String(productId) }, attributes: ['hotmartCheckoutUrl'] });
  const paths = [...new Set([...versions, ...courses].map(row => pathOf(row.hotmartCheckoutUrl)).filter(path => path && path !== '/'))];
  return paths.length === 1 ? `https://pay.hotmart.com${paths[0]}` : null; // ante la duda, la docente pega el enlace
}
/** Para cursos: también los que Hotmart todavía revisa, con su estado, para que se vea por qué no se pueden vender. */
const courseProducts = teacherId => connection.use(teacherId, async (api, token) => (await api.products(token))
  .filter(p => !p.is_subscription && p.status !== 'DELETED').map(p => ({ ...presentProduct(p), status: String(p.status || '') })));
const offers = (teacherId, productId) => connection.use(teacherId, async (api, token) => {
  const product = await api.product(token, productId);
  if (!product) throw fail(404, 'not_found');
  const found = (await api.offers(token, product.ucode)).map(presentOffer);
  const known = found.some(offer => !offer.url) ? await knownUrl(teacherId, productId) : null;
  return found.map(offer => ({ ...offer, url: offer.url || known }));
});

/** `issues` impide vender (el cobro no correspondería al paquete); `warnings` solo se informa. */
async function inspect(api, token, version) {
  const found = await api.product(token, version.hotmartProductId);
  if (!found) return { issues: ['product_missing'], warnings: [], product: null, offer: null };
  const product = presentProduct(found), issues = [], warnings = [];
  if (!product.active) issues.push('product_unavailable');
  if (product.subscription) issues.push('product_subscription');
  const raw = (await api.offers(token, found.ucode)).find(o => o.code === version.hotmartOfferCode);
  const offer = raw ? presentOffer(raw) : null;
  if (!offer) issues.push('offer_missing');
  else {
    if (offer.price?.amount !== version.priceAmount || offer.price?.currency !== version.currency) issues.push('price_mismatch');
    if (offer.url && offer.url !== `https://pay.hotmart.com${pathOf(version.hotmartCheckoutUrl)}`) issues.push('link_mismatch');
  }
  const policy = version.policyVersionId ? await Policy.findByPk(version.policyVersionId) : null;
  if (policy && product.guaranteeDays !== null && product.guaranteeDays * 24 < policy.rules.refundWindowHours) warnings.push('guarantee_shorter');
  return { issues, warnings, product, offer };
}

/** Antes de vincular o activar. Sin API conectada devuelve null; con problemas lanza 409 y dice cuáles. */
async function assertMatches(teacherId, version) {
  const row = await Connection.findByPk(teacherId, { attributes: ['apiCredentials'] });
  if (!row?.apiCredentials) return null;
  const result = await connection.use(teacherId, (api, token) => inspect(api, token, version));
  if (result.issues.length) throw fail(409, 'hotmart_offer_mismatch', { issues: result.issues, hotmartPrice: result.offer?.price ?? null });
  return result;
}
const record = (version, result, previous = null) => ({ versionId: version.id, issues: result.issues, warnings: result.warnings, offerPrice: result.offer?.price ?? null, converts: result.offer?.converts ?? null, guaranteeDays: result.product?.guaranteeDays ?? null, repeated: Boolean(previous), checkedAt: new Date().toISOString() });

/** Revisión periódica. Pausa un paquete activo solo si el problema se repite en dos revisiones seguidas de la misma versión. */
async function verifyAll(teacherId, api, token) {
  const templates = await Template.findAll({ where: { teacherId, status: ['active', 'paused', 'draft'] }, order: [['id', 'ASC']] });
  for (const { id, currentVersionId } of templates) {
    const version = currentVersionId && await Version.findByPk(currentVersionId);
    if (!version?.hotmartProductId || !version.hotmartOfferCode || !version.hotmartCheckoutUrl) continue;
    const result = await inspect(api, token, version);
    await sequelize.transaction(async transaction => {
      const template = await Template.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      if (template.currentVersionId !== version.id) return;
      const before = template.hotmartCheck;
      const repeated = Boolean(result.issues.length && before?.versionId === version.id && before.issues.length);
      const pause = repeated && template.status === 'active';
      await template.update({ hotmartCheck: record(version, result, repeated), ...(pause ? { status: 'paused' } : {}) }, { transaction });
      if (pause) await AuditLog.create({ action: 'class_package.auto_paused', entityType: 'class_package_templates', entityId: id, data: { templateId: id, versionId: version.id, reason: 'hotmart_offer_mismatch', issues: result.issues } }, { transaction });
    });
  }
}

module.exports = { products, offers, inspect, assertMatches, record, verifyAll, money, courseProducts };
