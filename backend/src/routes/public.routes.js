const express = require('express');
const router = express.Router();
const { Op } = require('sequelize');
const { Course, Unit, Story, User, Material, UnitQuiz, Certificate, LessonPlan } = require('../models');
const certificates = require('../services/certificateService');
const { missingForSale } = require('../services/courseSales');
const { SLUG_PATTERN } = require('../utils/slug');

const summary = course => ({
  id: course.id,
  slug: course.slug,
  title: course.title,
  description: course.description,
  level: course.level,
  imageUrl: course.imageUrl,
  price: course.price,
  currency: course.currency,
  teacher: { name: course.teacher ? course.teacher.name : null }
});

// Published courses (public, no login)
router.get('/courses', async (req, res) => {
  try {
    const courses = await Course.findAll({
      where: { isPublished: true },
      include: [{ model: User, as: 'teacher', attributes: ['name'] }],
      order: [['createdAt', 'DESC'], ['id', 'DESC']]
    });
    res.json(courses.map(summary));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Sales page of a published course, with its outline (titles only: no story text, no questions)
router.get('/courses/:slug', async (req, res) => {
  try {
    if (!SLUG_PATTERN.test(req.params.slug)) return res.status(404).json({ error: 'Course not found' });
    const course = await Course.findOne({
      where: { slug: req.params.slug, isPublished: true },
      include: [
        { model: User, as: 'teacher', attributes: ['name'] },
        { model: Unit, as: 'units', attributes: ['id', 'title', 'order', 'releaseAfterDays'], include: [{ model: Story, as: 'stories', attributes: ['id', 'title', 'order', 'videoUrl'] }] }
      ],
      order: [
        [{ model: Unit, as: 'units' }, 'order', 'ASC'], [{ model: Unit, as: 'units' }, 'id', 'ASC'],
        [{ model: Unit, as: 'units' }, { model: Story, as: 'stories' }, 'order', 'ASC'],
        [{ model: Unit, as: 'units' }, { model: Story, as: 'stories' }, 'id', 'ASC']
      ]
    });
    if (!course) return res.status(404).json({ error: 'Course not found' });
    // Only what the sales page needs: whether there is a video / quiz and how many PDFs, never their links.
    const withQuiz = new Set((await UnitQuiz.findAll({
      where: { unitId: { [Op.in]: course.units.map(unit => unit.id) }, isPublished: true }, attributes: ['unitId']
    })).map(quiz => quiz.unitId));
    // Drafts are not sold: only stories with a published lesson count, and only units with something published.
    const storyIds = course.units.flatMap(unit => unit.stories.map(story => story.id));
    const published = new Set((await LessonPlan.findAll({ where: { storyId: { [Op.in]: storyIds }, status: 'published' }, attributes: ['storyId'], raw: true }))
      .map(plan => plan.storyId));
    const units = course.units
      .map(unit => ({ unit, stories: unit.stories.filter(story => published.has(story.id)) }))
      .filter(row => row.stories.length || withQuiz.has(row.unit.id));
    const unitIds = new Set(units.map(row => row.unit.id));
    const materials = await Material.findAll({ where: { courseId: course.id }, attributes: ['unitId', 'storyId'], raw: true });
    const visible = material => (material.storyId ? published.has(material.storyId) : !material.unitId || unitIds.has(material.unitId));
    // The previous and next course of the series, only while they are published (and the teacher's own).
    const [previous, next] = await Promise.all([
      Course.findOne({ where: { nextCourseId: course.id, teacherId: course.teacherId, isPublished: true }, attributes: ['slug', 'title'], order: [['id', 'ASC']] }),
      course.nextCourseId ? Course.findOne({ where: { id: course.nextCourseId, teacherId: course.teacherId, isPublished: true }, attributes: ['slug', 'title'] }) : null
    ]);
    const link = row => (row ? { slug: row.slug, title: row.title } : null);
    res.json({
      ...summary(course),
      commercial: await require('../services/salesExpectations').commercialView(course),
      series: { previous: link(previous), next: link(next) },
      salesDescription: course.salesDescription,
      introVideoUrl: course.introVideoUrl,
      checkoutProvider: course.hotmartCheckoutUrl ? 'hotmart' : 'site',
      // false: el curso es de pago pero todavía no se puede cobrar; la página no ofrece «Comprar».
      onSale: (await missingForSale(course)).length === 0,
      materialsCount: materials.filter(visible).length,
      units: units.map(({ unit, stories }) => ({
        id: unit.id, title: unit.title, order: unit.order, releaseAfterDays: unit.releaseAfterDays, hasQuiz: withQuiz.has(unit.id),
        stories: stories.map(story => ({ id: story.id, title: story.title, order: story.order, hasVideo: Boolean(story.videoUrl) }))
      }))
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Certificate verification (public: whoever holds the code can check it). The code is not guessable: 12 random characters.
async function findCertificate(req, res) {
  const code = certificates.normalizeCode(req.params.code);
  const certificate = code ? await Certificate.findOne({ where: { code } }) : null;
  if (!certificate) { res.status(404).json({ error: 'Certificate not found' }); return null; }
  return certificate;
}

router.get('/certificates/:code', async (req, res) => {
  try {
    const certificate = await findCertificate(req, res);
    if (certificate) res.json(certificates.publicShape(certificate));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.get('/certificates/:code/pdf', async (req, res) => {
  try {
    const certificate = await findCertificate(req, res);
    if (!certificate) return;
    const locale = await certificates.pdfLocale(certificate, { lang: req.query.lang, acceptLanguage: req.get('Accept-Language') });
    const pdf = await certificates.renderPdf(certificate, { locale });
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="certificate-${certificate.code}.pdf"`,
      'Content-Length': pdf.length,
      'Cache-Control': 'private, max-age=300',
      Vary: 'Accept-Language'
    });
    res.end(pdf);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
