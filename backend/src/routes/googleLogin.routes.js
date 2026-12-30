const router = require('express').Router();
const { createHash, randomBytes } = require('node:crypto');
const { OAuth2Client } = require('google-auth-library');
const sequelize = require('../config/database');
const { User } = require('../models');
const Identity = require('../models/GoogleIdentity');
const { signToken, serializeAuthUser } = require('../services/authUser');
const attempts = require('../services/signInLimit');
const { fail } = require('../services/legalDocuments');
const { sendRateLimited } = require('../services/rateLimit');
const registerStudent = require('../services/registerStudent');

const client = new OAuth2Client();
const clientId = () => (process.env.GOOGLE_SIGN_IN_CLIENT_ID || process.env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
router.get('/', (req, res) => res.json({ clientId: clientId() }));

async function verify(credential) {
  const audience = clientId();
  if (!audience) throw fail(503, 'google_unavailable');
  if (typeof credential !== 'string' || !credential || credential.length > 8192) throw fail(401, 'invalid_credentials');
  let payload;
  try {
    const ticket = await client.verifyIdToken({ idToken: credential, audience });
    payload = ticket.getPayload();
  } catch {
    throw fail(401, 'invalid_credentials');
  }
  if (!payload?.sub || typeof payload.sub !== 'string' || payload.email_verified !== true ||
      typeof payload.email !== 'string' || !payload.email || payload.email.length > 100) throw fail(401, 'invalid_credentials');
  return {
    subject: createHash('sha256').update(payload.sub).digest('hex'),
    email: payload.email.trim().toLowerCase(),
    name: (payload.name?.trim() || payload.email.split('@')[0]).slice(0,100)
  };
}

router.post('/', async (req, res) => {
  try {
    const { credential, password, register, locale, legalConsent } = req.body || {};
    const { subject, email, name } = await verify(credential);
    const identity = await Identity.findByPk(subject);
    let user = identity ? await User.findByPk(identity.userId) : await User.findOne({ where: { email } });
    if (user?.suspendedAt) throw fail(403, 'account_suspended');
    if (user && (user.role !== 'student' || user.permissions?.length || user.reviewerForTeacherId || user.isTestAccount ||
        user.email.toLowerCase() !== email)) throw fail(403, 'google_use_password');
    if (identity && !user) throw fail(403, 'google_use_password');
    if (!identity && user) {
      // Un correo verificado por Google no prueba titularidad de una cuenta local anterior.
      if (await Identity.findOne({ where: { userId: user.id } })) throw fail(403, 'google_use_password');
      if (!password || typeof password !== 'string') throw fail(409, 'google_password_required');
      const limits = attempts.signIn(email, req.ip);
      const takenAt = await attempts.take(limits);
      if (!await user.comparePassword(password)) throw fail(401, 'invalid_credentials');
      await attempts.giveBack(limits, takenAt);
      await Identity.create({ subject, userId: user.id });
    } else if (!identity) {
      if (register !== true) throw fail(409, 'google_signup_required');
      user = await sequelize.transaction(async transaction => {
        const student = await registerStudent({ name, email, password: randomBytes(32).toString('hex'),
          locale, legalConsent }, transaction);
        await Identity.create({ subject, userId: student.id }, { transaction });
        return student;
      });
    }
    res.set('Cache-Control','no-store').json({ user: serializeAuthUser(user), token: signToken(user) });
  } catch (err) {
    if (sendRateLimited(res, err)) return;
    if (err.name === 'SequelizeUniqueConstraintError') return res.status(409).json({ code: 'google_retry' });
    res.status(err.statusCode || 500).json({ code: err.statusCode ? err.code : 'google_unavailable' });
  }
});
module.exports = router;
