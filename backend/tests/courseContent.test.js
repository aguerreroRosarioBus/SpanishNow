// Contenido de un curso: ventas en la zona de la docente, títulos y nivel, borrado con alumnos y progreso.
const { as, createWorld, createStory, standardBlocks, publishPlan, openLesson } = require('./helpers/fixtures');
const { parseRange } = require('../src/services/salesService');
const { Course, Order, Enrollment } = require('../src/models');
const CourseCheckoutIntent = require('../src/models/CourseCheckoutIntent');

let world;
beforeAll(async () => { world = await createWorld(); });

describe('ventas en días y meses de la docente', () => {
  beforeAll(async () => {
    // 22:30 del 31 de agosto en Argentina (ya 1 de septiembre en UTC).
    await Order.create({
      userId: world.student.id, courseId: world.course.id, email: world.student.email, amount: 1000, currency: 'usd',
      status: 'paid', provider: 'hotmart', providerSessionId: `zona_${world.course.id}`, paidAt: new Date('2026-09-01T01:30:00.000Z')
    });
  });

  test('lo vendido de noche cuenta en ese día y en ese mes', async () => {
    const day = await as(world.teacher).get('/api/teacher/sales/summary?from=2026-08-31&to=2026-08-31');
    expect(day.body.totals).toMatchObject([{ currency: 'usd', gross: 1000, orders: 1 }]);
    expect(day.body.byMonth).toEqual([{ month: '2026-08', currency: 'usd', net: 1000, orders: 1 }]);
    const next = await as(world.teacher).get('/api/teacher/sales/summary?from=2026-09-01&to=2026-09-01');
    expect(next.body.totals).toEqual([]);
  });

  test('el período por defecto usa el hoy de la docente y el CSV muestra su hora', async () => {
    const range = parseRange({}, new Date('2027-01-01T01:00:00Z'));
    expect(range.from.toISOString()).toBe('2026-01-01T03:00:00.000Z');
    expect(range.to.toISOString()).toBe('2027-01-01T02:59:59.999Z');
    expect(parseRange({ from: '2026-02-30' }).error).toMatch(/from/);
    const csv = await as(world.teacher).get('/api/teacher/orders/export.csv');
    expect(csv.text).toContain('2026-08-31T22:30:00-03:00');
  });

  test('usa la zona que eligió la docente', async () => {
    await world.teacher.update({ timeZone: 'Europe/Madrid' });
    const res = await as(world.teacher).get('/api/teacher/sales/summary?from=2026-09-01&to=2026-09-01');
    expect(res.body.byMonth).toEqual([{ month: '2026-09', currency: 'usd', net: 1000, orders: 1 }]);
    await world.teacher.update({ timeZone: null });
  });
});

describe('título y nivel obligatorios', () => {
  test('un curso sin título o con un nivel que no existe se rechaza con 400, no con 500', async () => {
    const create = body => as(world.teacher).post('/api/courses', body);
    expect((await create({ title: '   ', level: 'A1' })).body.code).toBe('course_title_required');
    expect((await create({ title: 'Curso', level: 'Z9' })).body.code).toBe('course_level_invalid');
    expect((await create({ level: 'A1' })).status).toBe(400);
    const update = body => as(world.teacher).put(`/api/courses/${world.course.id}`, body);
    expect((await update({ title: '' })).status).toBe(400);
    expect((await update({ level: 'principiante' })).status).toBe(400);
    expect((await update({ description: 'sin título ni nivel' })).status).toBe(200);
  });

  test('unidades e historias tampoco quedan sin título', async () => {
    expect((await as(world.teacher).post('/api/units', { courseId: world.course.id, title: '  ' })).status).toBe(400);
    expect((await as(world.teacher).put(`/api/units/${world.unit.id}`, { title: '' })).status).toBe(400);
    expect((await as(world.teacher).post('/api/stories', { unitId: world.unit.id, title: ' ' })).status).toBe(400);
    const { story } = await createStory(world);
    expect((await as(world.teacher).put(`/api/stories/${story.id}`, { title: ' ' })).status).toBe(400);
  });
});

describe('borrar', () => {
  test('el curso con alumnos inscritos no se borra, aunque no tenga ventas', async () => {
    const course = await Course.create({ title: 'Gratis con alumnos', level: 'A1', teacherId: world.teacher.id });
    const enrollment = await Enrollment.create({ studentId: world.student.id, courseId: course.id });
    const res = await as(world.teacher).delete(`/api/courses/${course.id}`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('course_has_students');
    expect(await Course.findByPk(course.id)).not.toBeNull();
    await enrollment.destroy();
    expect((await as(world.teacher).delete(`/api/courses/${course.id}`)).status).toBe(200);
  });

  test('la docente ve cuántos alumnos tienen progreso en cada historia y unidad; el alumno no', async () => {
    const content = await createStory(world);
    const plan = standardBlocks({ vocab: world.vocab, ...content });
    await publishPlan(world.teacher, content.story.id, plan.blocks);
    await openLesson(world.student, content.story.id);
    const mine = await as(world.teacher).get(`/api/courses/${world.course.id}`);
    const unit = mine.body.units.find(u => u.id === world.unit.id);
    expect(unit.studentsWithProgress).toBe(1);
    expect(unit.stories.find(s => s.id === content.story.id).studentsWithProgress).toBe(1);
    const theirs = await as(world.student).get(`/api/courses/${world.course.id}`);
    expect(JSON.stringify(theirs.body)).not.toContain('studentsWithProgress');
  });
});

describe('Mis cursos y el editor de curso', () => {
  test('la docente ve cuántos alumnos tiene cada curso; el alumno no', async () => {
    const mine = await as(world.teacher).get('/api/courses');
    expect(mine.body.find(c => c.id === world.course.id).studentCount).toBe(2);
    await Course.update({ isPublished: true }, { where: { id: world.course.id } });
    const theirs = await as(world.student).get('/api/courses');
    expect(JSON.stringify(theirs.body)).not.toContain('studentCount');
  });

  test('el detalle dice a la docente si la plataforma cobra por sí sola, para saber si hace falta Hotmart', async () => {
    const saved = process.env.PAYMENTS_FAKE;
    try {
      process.env.PAYMENTS_FAKE = '0';
      expect((await as(world.teacher).get(`/api/courses/${world.course.id}`)).body.platformPayments).toBe(false);
      process.env.PAYMENTS_FAKE = '1';
      expect((await as(world.teacher).get(`/api/courses/${world.course.id}`)).body.platformPayments).toBe(true);
    } finally { process.env.PAYMENTS_FAKE = saved; }
    expect((await as(world.student).get(`/api/courses/${world.course.id}`)).body).not.toHaveProperty('platformPayments');
  });

  test('un curso sin pedidos ni alumnos se borra aunque alguien haya pulsado «Comprar»', async () => {
    const course = await Course.create({ title: 'Con intención', level: 'A1', teacherId: world.teacher.id });
    await CourseCheckoutIntent.create({ ref: `ref-${course.id}`, courseId: course.id, productId: '123', amount: 1000, currency: 'usd' });
    expect((await as(world.teacher).delete(`/api/courses/${course.id}`)).status).toBe(200);
  });
});
