const jwt = require('jsonwebtoken');
const { User } = require('../models');
const { hasPermission } = require('../config/permissions');
const { secret } = require('../services/authUser');

// El usuario de prueba de Hotmart solo recorre cursos: fuera de su avance, no escribe nada (ni compra, ni comenta, ni
// reserva, ni cambia la contraseña que Hotmart tiene guardada).
const REVIEWER_WRITES = [
  /^\/api\/lesson-plans\/progress\/\d+\//, /^\/api\/units\/\d+\/quiz\/attempts\/?$/,
  /^\/api\/enrollments\/\d+\/reset-progress\/?$/, /^\/api\/me\/preferences(\/|$)/
];
const reviewerBlocked = (req, user) => Boolean(user.reviewerForTeacherId) && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
  && !REVIEWER_WRITES.some(route => route.test(req.originalUrl.split('?')[0]));
const readOnly = res => res.status(403).json({ error: 'This test account can only browse the courses', code: 'reviewer_read_only', params: {} });

const authMiddleware = async (req, res, next) => {
  try {
    const token = req.header('Authorization')?.replace('Bearer ', '');

    if (!token) {
      return res.status(401).json({ error: 'Authentication required', code: 'unauthenticated', params: {} });
    }

    const decoded = jwt.verify(token, secret());
    const user = await User.findByPk(decoded.id);

    if (!user) {
      return res.status(401).json({ error: 'User not found', code: 'unauthenticated', params: {} });
    }
    // A suspended account stops working at once, even with a token that has not expired.
    if (user.suspendedAt) {
      return res.status(401).json({ error: 'Account suspended', code: 'account_suspended', params: {} });
    }
    if (reviewerBlocked(req, user)) return readOnly(res);

    req.user = user;
    if (decoded.impersonatedBy) req.impersonatedBy = decoded.impersonatedBy;
    next();
  } catch (error) {
    res.status(401).json({ error: 'Invalid token', code: 'unauthenticated', params: {} });
  }
};

// Identifies the user when a valid token comes along, and lets anonymous requests (or stale tokens) through.
const optionalAuth = async (req, res, next) => {
  try {
    const token = req.header('Authorization')?.replace('Bearer ', '');
    if (token) {
      const decoded = jwt.verify(token, secret());
      const user = await User.findByPk(decoded.id);
      if (user && !user.suspendedAt) {
        if (reviewerBlocked(req, user)) return readOnly(res);
        req.user = user;
        if (decoded.impersonatedBy) req.impersonatedBy = decoded.impersonatedBy;
      }
    }
  } catch (error) {
    // invalid or expired token: treated as anonymous
  }
  next();
};

const isTeacher = (req, res, next) => {
  if (req.user.role !== 'teacher') {
    return res.status(403).json({ error: 'Access denied. Teachers only.', code: 'forbidden', params: {} });
  }
  next();
};

const isStudent = (req, res, next) => {
  if (req.user.role !== 'student') {
    return res.status(403).json({ error: 'Access denied. Students only.', code: 'forbidden', params: {} });
  }
  next();
};

// After authMiddleware. Allows users with any of the permissions; "sign in as" sessions never reach admin endpoints.
const requirePermission = (...keys) => (req, res, next) => {
  if (req.impersonatedBy || !keys.some(key => hasPermission(req.user, key))) {
    return res.status(403).json({ error: 'Access denied. Missing permission.', code: 'forbidden', params: {} });
  }
  next();
};

module.exports = { authMiddleware, optionalAuth, isTeacher, isStudent, requirePermission };
