// Cuántos alumnos tienen progreso en cada historia y en cada unidad (lecciones o intentos de quiz): lo que se perdería al borrarla.
const { LessonProgress, UnitQuiz, UnitQuizAttempt, Enrollment } = require('../models');

async function attach(units) {
  const storyIds = units.flatMap(unit => unit.stories.map(story => story.id));
  const progress = storyIds.length
    ? await LessonProgress.findAll({ where: { storyId: storyIds }, attributes: ['storyId', 'enrollmentId'], raw: true })
    : [];
  const quizzes = units.length
    ? await UnitQuiz.findAll({ where: { unitId: units.map(unit => unit.id) }, attributes: ['id', 'unitId'], raw: true })
    : [];
  const attempts = quizzes.length
    ? await UnitQuizAttempt.findAll({ where: { quizId: quizzes.map(quiz => quiz.id) }, attributes: ['quizId', 'enrollmentId'], raw: true })
    : [];
  // Lo que recorrió el usuario de prueba de Hotmart no es avance de ningún alumno.
  const tests = new Set((await Enrollment.findAll({ where: { source: 'reviewer' }, attributes: ['id'], raw: true })).map(row => row.id));
  const byStory = new Map();
  for (const row of progress) if (!tests.has(row.enrollmentId)) byStory.set(row.storyId, (byStory.get(row.storyId) || new Set()).add(row.enrollmentId));
  for (const unit of units) {
    const students = new Set();
    for (const story of unit.stories) {
      const own = byStory.get(story.id) || new Set();
      story.studentsWithProgress = own.size;
      own.forEach(id => students.add(id));
    }
    const quizIds = new Set(quizzes.filter(quiz => quiz.unitId === unit.id).map(quiz => quiz.id));
    for (const attempt of attempts) if (quizIds.has(attempt.quizId) && !tests.has(attempt.enrollmentId)) students.add(attempt.enrollmentId);
    unit.studentsWithProgress = students.size;
  }
}

module.exports = { attach };
