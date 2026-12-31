const router = require('express').Router();
const { authMiddleware, requirePermission } = require('../middlewares/auth.middleware');
const { requireFeature } = require('../config/features');
const catalog = require('../services/classCatalog');
const { ClassPolicyVersion, TeacherClassSettings, User } = require('../models');
const { fail } = require('../services/legalDocuments');
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const secure = [authMiddleware, (req, res, next) => req.impersonatedBy ? next(fail(403, 'forbidden')) : next()];
const enabled = requireFeature('class_packages');
const requireTeacher = (req, res, next) => (req.user.role === 'teacher' ? next() : next(fail(403, 'forbidden')));
const links = require('../services/packageLinks');
router.get('/public/class-packages/:id', enabled, wrap(async (req, res) =>
  res.set('Cache-Control','no-store').json(await links.preview(req.params.id))));
router.post('/class-packages/:id/claim', ...secure, enabled, wrap(async (req, res) => {
  const { offer, created } = await links.claim(req.user, req.params.id, req.body, req.ip);
  res.status(created ? 201 : 200).json({ id: offer.id });
}));
// La página comercial del docente (otro dominio) lee de acá precios y pausa. Es público, de solo lectura y sin cookies: el
// permiso vale para esta ruta y no abre el resto de la API.
const anySite = (req, res, next) => { if (!res.get('Access-Control-Allow-Origin')) { res.removeHeader('Access-Control-Allow-Credentials'); res.set('Access-Control-Allow-Origin', '*'); } next(); };
router.get('/public/teachers/:id/class-packages', enabled, anySite, wrap(async (req, res) => res.set('Cache-Control', 'no-store').json(await catalog.publicCatalog(req.params.id))));
router.get('/teacher/class-settings', ...secure, wrap(async (req, res) => res.json(await catalog.settings(req.user))));
router.patch('/teacher/class-settings', ...secure, enabled, wrap(async (req, res) => res.json(await catalog.saveSettings(req.user, req.body))));
const storefront = require('../services/teacherStorefront');
router.post('/teacher/class-settings/photo', ...secure, enabled, requireTeacher, require('../middlewares/photoUpload.middleware'), wrap(async (req, res) => res.json(await storefront.savePhoto(req.user, req.file))));
router.delete('/teacher/class-settings/photo', ...secure, enabled, requireTeacher, wrap(async (req, res) => res.json(await storefront.removePhoto(req.user))));
router.get('/teacher/class-packages', ...secure, enabled, wrap(async (req, res) => res.json(await catalog.list(req.user, req.query.teacherId))));
const hotmartScope = { classPackages: true };
router.get('/teacher/class-packages/hotmart', ...secure, enabled, wrap(async (req, res) => {
  const sales = await require('../services/classPackageProvider').teacherStatus(req.user);
  const hotmart = require('../services/teacherHotmart');
  res.set('Cache-Control','no-store').json({...hotmart.present(await hotmart.read(req.user.id),req,hotmartScope),...sales});
}));
router.put('/teacher/class-packages/hotmart', ...secure, enabled, wrap(async (req, res) => {
  const sales = await require('../services/classPackageProvider').teacherStatus(req.user);
  const hotmart = require('../services/teacherHotmart');
  const token = typeof req.body?.hottok === 'string' ? req.body.hottok.trim() : '';
  if (!hotmart.tokenPattern.test(token)) throw fail(400,'hotmart_hottok_invalid');
  res.set('Cache-Control','no-store').json({...hotmart.present(await hotmart.stage(req.user.id,token,hotmartScope),req,hotmartScope),...sales});
}));
// Conexión con la API de Hotmart (issue #130). Las claves entran y nunca vuelven a salir.
const teacherOnly = requireTeacher;
const hotmartApi = () => require('../services/hotmartApiConnection');
const privately = fn => wrap(async (req, res) => res.set('Cache-Control', 'no-store').json(await fn(req)));
router.get('/teacher/class-packages/hotmart/api', ...secure, enabled, teacherOnly, privately(req => hotmartApi().read(req.user.id)));
router.put('/teacher/class-packages/hotmart/api', ...secure, enabled, teacherOnly, privately(req => hotmartApi().connect(req.user.id, req.body)));
router.delete('/teacher/class-packages/hotmart/api', ...secure, enabled, teacherOnly, privately(req => hotmartApi().disconnect(req.user.id)));
router.get('/teacher/class-packages/hotmart/api/products', ...secure, enabled, teacherOnly, privately(req => require('../services/hotmartOfferCheck').products(req.user.id)));
router.get('/teacher/class-packages/hotmart/api/products/:productId/offers', ...secure, enabled, teacherOnly, privately(req => {
  if (!/^[A-Za-z0-9-]{1,40}$/.test(req.params.productId)) throw fail(404, 'not_found');
  return require('../services/hotmartOfferCheck').offers(req.user.id, req.params.productId);
}));
router.post('/teacher/class-packages/hotmart/api/sync', ...secure, enabled, teacherOnly, privately(req => require('../services/hotmartSync').runNow(req.user.id)));
router.post('/teacher/class-packages/import-initial', ...secure, enabled, wrap(async (req, res) => res.json(await catalog.importInitial(req.user, req.query.teacherId))));
router.post('/teacher/class-packages', ...secure, enabled, wrap(async (req, res) => res.status(201).json(await catalog.create(req.user, req.body, req.query.teacherId))));
router.get('/teacher/class-packages/:id', ...secure, enabled, wrap(async (req, res) => res.json(await catalog.detail(req.user, req.params.id))));
router.post('/teacher/class-packages/:id/versions', ...secure, enabled, wrap(async (req, res) => res.status(201).json(await catalog.newVersion(req.user, req.params.id, req.body))));
router.put('/teacher/class-packages/:id/hotmart', ...secure, enabled, wrap(async (req, res) => res.json(await catalog.linkHotmart(req.user, req.params.id, req.body))));
router.put('/teacher/class-packages/:id/payment', ...secure, enabled, wrap(async (req, res) => res.json(await require('../services/classPayoneer').setPackagePayment(req.user, req.params.id, req.body))));
router.patch('/teacher/class-packages/:id/status', ...secure, enabled, wrap(async (req, res) => res.json(await catalog.setStatus(req.user, req.params.id, req.body))));
router.get('/admin/class-teachers', ...secure, requirePermission('class_teachers.manage'), wrap(async (req, res) => {
  const teachers = await User.findAll({ where: { role: 'teacher' }, attributes: ['id', 'name', 'suspendedAt'], order: [['id', 'ASC']], limit: 200 });
  const rows = await TeacherClassSettings.findAll({ where: { userId: teachers.map(t => t.id) } });
  res.json(teachers.map(t => ({ ...t.toJSON(), settings: rows.find(s => s.userId === t.id) || null })));
}));
router.patch('/admin/class-teachers/:userId', ...secure, requirePermission('class_teachers.manage'), enabled, wrap(async (req, res) => res.json(await catalog.enableTeacher(req.user, req.params.userId, req.body))));
router.get('/admin/class-policies', ...secure, requirePermission('class_packages.manage_all'), wrap(async (req, res) => res.json(await ClassPolicyVersion.findAll({ order: [['version', 'DESC']] }))));
router.post('/admin/class-policies', ...secure, requirePermission('class_packages.manage_all'), enabled, wrap(async (req, res) => res.status(201).json(await catalog.createPolicy(req.user, req.body))));
module.exports = router;
