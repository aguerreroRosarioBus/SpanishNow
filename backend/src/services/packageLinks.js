const { randomUUID } = require('node:crypto');
const { ClassPackageTemplate: Template, ClassPackageTemplateVersion: Version, TeacherClassSettings, User } = require('../models');
const { fail, validId, only } = require('./legalDocuments');
const { isEnabled } = require('../config/features');

async function preview(id) {
  const missing = () => fail(404, 'not_found');
  if (!validId(id)) throw missing();
  const item = await Template.findByPk(id);
  if (item?.status !== 'active' || !item.currentVersionId) throw missing();
  const [teacher, settings, version] = await Promise.all([
    User.findByPk(item.teacherId, { attributes: ['id','name','role','suspendedAt'] }),
    TeacherClassSettings.findByPk(item.teacherId),
    Version.findByPk(item.currentVersionId)
  ]);
  if (teacher?.role !== 'teacher' || teacher.suspendedAt || !settings?.classesEnabledAt ||
      settings.salesPausedAt || version?.modality !== 'individual' || version.templateId !== item.id) throw missing();
  const { nameEn, nameEs, descriptionEn, descriptionEs, sessionsCount, minutesPerSession,
    priceAmount, currency, validityHours } = version;
  return { teacher: { id: teacher.id, name: teacher.name }, versionId: version.id,
    nameEn, nameEs, descriptionEn, descriptionEs, sessionsCount, minutesPerSession, priceAmount, currency, validityHours };
}

async function claim(student, id, body, ip) {
  if (student.role !== 'student') throw fail(403, 'forbidden');
  const page = await preview(id);
  if (!only(body, ['versionId']) || body.versionId !== page.versionId) throw fail(409, 'version_conflict');
  const teacherId = page.teacher.id;
  await require('./classPackageProvider').assertSelling({ teacherId });
  if (isEnabled('zoom')) await require('./zoomService').assertCapacity(teacherId, page.minutesPerSession, 1, { preflight: true });
  const { conversation } = await require('./chatService').startConversation(student, { teacherId }, { ip, packagePurchase: true });
  return require('./classOffers').send(student, conversation.id, { templateVersionId: page.versionId },
    'link-' + randomUUID(), { linkTeacherId: teacherId });
}
module.exports = { preview, claim };
