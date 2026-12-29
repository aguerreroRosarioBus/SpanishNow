// Teacher's view of sales: summary, orders (list and CSV) and manual refunds. Only the orders of the teacher's own courses.
const express = require('express');
const router = express.Router();
const { authMiddleware, isTeacher } = require('../middlewares/auth.middleware');
const { Order, Course, User, Coupon, Affiliate } = require('../models');
const sales = require('../services/salesService');
const { registerRefund } = require('../services/orderService');
const { zoneOf, dayIn } = require('../domain/teacherZone');
const hotmart = require('../services/hotmartService');
const teacherHotmart = require('../services/teacherHotmart');
const { hasPermission } = require('../config/permissions');

for (const prefix of ['/sales', '/orders', '/hotmart']) router.use(prefix, authMiddleware, isTeacher);

router.get('/sales/summary', async (req, res) => {
  try {
    const range = sales.parseRange(req.query, new Date(), zoneOf(req.user));
    if (range.error) return res.status(400).json({ error: range.error });
    res.json(await sales.summary(req.user.id, range));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/orders', async (req, res) => {
  try {
    const result = await sales.listOrders(req.user.id, req.query);
    if (result.error) return res.status(400).json({ error: result.error });
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Same filters as the list, no paging. Written in batches so a long history never sits in memory at once.
router.get('/orders/export.csv', async (req, res) => {
  try {
    let started = false;
    const result = await sales.eachOrderBatch(req.user.id, req.query, async rows => {
      if (!started) {
        started = true;
        res.status(200);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="ventas-${dayIn(new Date(), zoneOf(req.user))}.csv"`);
        res.write(`﻿${sales.csvHeader()}`); // BOM: Excel opens it as UTF-8
      }
      res.write(rows.map(row => sales.csvLine(row, zoneOf(req.user))).join(''));
    });
    if (result.error) return res.status(400).json({ error: result.error });
    if (!started) {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="ventas-${dayIn(new Date(), zoneOf(req.user))}.csv"`);
      res.write(`﻿${sales.csvHeader()}`);
    }
    res.end();
  } catch (error) {
    console.error('Orders export failed:', error.message);
    if (res.headersSent) return res.end(); // the file is already streaming: cut it, the download will look incomplete
    res.status(500).json({ error: error.message });
  }
});

const parseBoolean = value => (value === true || value === 'true' || value === 1 || value === '1' ? true
  : value === false || value === 'false' || value === 0 || value === '0' ? false : null);

// Marks the whole order as refunded (for fake orders, or refunds made outside Stripe). Stripe orders are refunded in Stripe.
router.post('/orders/:id/refund', async (req, res) => {
  try {
    if (!sales.validId(req.params.id)) return res.status(404).json({ error: 'Order not found' });
    const order = await Order.findByPk(req.params.id, { include: [{ model: Course, as: 'course', attributes: ['id', 'title', 'teacherId'] }] });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (order.course.teacherId !== req.user.id) return res.status(403).json({ error: 'Not authorized' });

    const body = req.body || {};
    const revokeAccess = body.revokeAccess === undefined ? true : parseBoolean(body.revokeAccess);
    if (revokeAccess === null) return res.status(400).json({ error: 'revokeAccess must be true or false' });
    const manual = body.manual === undefined ? false : parseBoolean(body.manual);
    if (manual === null) return res.status(400).json({ error: 'manual must be true or false' });

    if (order.status === 'refunded') return res.status(409).json({ error: 'This order is already refunded' });
    if (order.status !== 'paid') return res.status(409).json({ error: 'Only paid orders can be refunded' });
    if (order.provider === 'hotmart' && !manual) {
      return res.status(409).json({
        error: 'This order was paid with Hotmart: refund it from Hotmart and SpanishNow will remove the access automatically.',
        code: 'refund_in_hotmart'
      });
    }
    if (order.provider === 'stripe' && !manual) {
      return res.status(409).json({
        error: 'This order was paid with Stripe: refund it from the Stripe dashboard and SpanishNow will record it automatically.',
        code: 'refund_in_stripe'
      });
    }

    const result = await registerRefund(order.id, { full: true, revokeAccess });
    if (!result.applied) return res.status(409).json({ error: 'This order cannot be refunded' });

    const fresh = await Order.findByPk(order.id, { include: [
      { model: Course, as: 'course', attributes: ['id', 'title'] },
      { model: User, as: 'user', attributes: ['id', 'name', 'email'] },
      { model: Coupon, as: 'coupon', attributes: ['code'] },
      { model: Affiliate, as: 'affiliate', attributes: ['id', 'name', 'code'] }
    ] });
    res.json({ ...sales.present(fresh), accessRevoked: result.accessRevoked > 0 });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// The webhook URL and the hottok belong to the single Hotmart account of the platform, so only who manages Hotmart for every
// teacher (class_packages.manage_all) gets the URL. A regular teacher only learns whether sales are configured.
router.get('/hotmart', (req, res) => {
  const canManage = hasPermission(req.user, 'class_packages.manage_all');
  res.json({ canManage, configured: hotmart.configured(), ...(canManage ? { webhookUrl: hotmart.webhookUrl(req) } : {}) });
});

// Productos y ofertas de la cuenta de Hotmart (la misma conexión con la API que usan los paquetes). Solo consulta.
const fromHotmart = work => async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store').json(await work(req));
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ error: error.message, code: error.code, params: {} });
    console.error('Could not read Hotmart:', error.name);
    res.status(500).json({ code: 'hotmart_api_unavailable' });
  }
};
router.get('/hotmart/api', fromHotmart(req => require('../services/hotmartApiConnection').read(req.user.id)));
router.get('/hotmart/api/products', fromHotmart(req => require('../services/hotmartOfferCheck').courseProducts(req.user.id)));
router.get('/hotmart/api/products/:productId/offers', fromHotmart(req => {
  if (!/^[A-Za-z0-9-]{1,40}$/.test(req.params.productId)) return Promise.reject(Object.assign(new Error('not_found'), { statusCode: 404, code: 'not_found' }));
  return require('../services/hotmartOfferCheck').offers(req.user.id, req.params.productId);
}));

// Usuario y contraseña que la docente pega en Hotmart para que revisen el curso. Se crea solo la primera vez.
router.get('/hotmart/reviewer', fromHotmart(req => require('../services/hotmartReviewer').credentials(req.user.id)));
router.get('/hotmart/connection', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    res.json(teacherHotmart.present(await teacherHotmart.read(req.user.id), req));
  } catch (error) {
    console.error('Could not read teacher Hotmart connection:', error.name);
    res.status(500).json({ code: 'hotmart_connection_unavailable' });
  }
});

router.put('/hotmart/connection', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (req.impersonatedBy) return res.status(403).json({ code: 'forbidden' });
  const token = typeof req.body?.hottok === 'string' ? req.body.hottok.trim() : '';
  if (!teacherHotmart.tokenPattern.test(token)) return res.status(400).json({ code: 'hotmart_hottok_invalid' });
  try {
    res.json(teacherHotmart.present(await teacherHotmart.stage(req.user.id, token), req));
  } catch (error) {
    console.error('Could not stage teacher Hotmart connection:', error.name);
    res.status(500).json({ code: 'hotmart_connection_unavailable' });
  }
});

module.exports = router;
