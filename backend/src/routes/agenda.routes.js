const express = require('express');
const { authMiddleware } = require('../middlewares/auth.middleware');
const { requireFeature } = require('../config/features');
const agenda = require('../services/teacherAgenda');
const router = express.Router();
router.use(authMiddleware, (req, res, next) => {
  if (req.impersonatedBy) return res.status(403).json({ error: 'La agenda privada no está disponible al ingresar como otra persona.', code: 'forbidden', params: { reason: 'impersonation' } });
  if (req.user.role !== 'teacher') return res.status(403).json({ error: 'Solo para docentes.', code: 'forbidden', params: {} });
  next();
});
const handle = fn => async (req, res, next) => { try { await fn(req, res); } catch (error) { next(error); } };
const write = requireFeature('class_scheduling');
router.get('/', handle(async (req, res) => res.json(await agenda.week(req.user, req.query))));
router.put('/hours', write, handle(async (req, res) => res.json(await agenda.saveHours(req.user, req.body))));
router.put('/students/:id/time-zone', write, handle(async (req, res) => res.json(await agenda.saveZone(req.user, req.params.id, req.body))));
router.post('/entries', write, handle(async (req, res) => res.status(201).json(await agenda.createEntry(req.user, req.body))));
router.put('/entries/:id', write, handle(async (req, res) => res.json(await agenda.updateEntry(req.user, req.params.id, req.body))));
router.post('/entries/:id/remove', write, handle(async (req, res) => res.json(await agenda.removeEntry(req.user, req.params.id, req.body))));
module.exports = router;
