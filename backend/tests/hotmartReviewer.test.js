// Usuario de prueba con el que Hotmart revisa los cursos: se crea solo, ve todo, no es un alumno y no puede escribir.
const request = require('supertest');
const { User, Unit, Enrollment, TeacherHotmartConnection: Connection } = require('../src/models');
const { clearOutbox, getOutbox } = require('../src/services/mailService');
const { app, as, createUser } = require('./helpers/fixtures');
const { newCourse, publish } = require('./helpers/sales');

const saved = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
beforeEach(() => { process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64'); clearOutbox(); });
afterEach(() => { if (saved === undefined) delete process.env.GOOGLE_TOKEN_ENCRYPTION_KEY; else process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = saved; });

const URL = '/api/teacher/hotmart/reviewer';
const login = (email, password) => request(app).post('/api/auth/login').send({ email, password });
async function world(label) {
  const teacher = await createUser('teacher', label);
  const course = await newCourse(teacher); // sin publicar: así está cuando Hotmart lo revisa
  const res = await as(teacher).get(URL);
  expect(res.status).toBe(200);
  const session = await login(res.body.email, res.body.password);
  expect(session.status).toBe(200);
  return { teacher, course, credentials: res.body, reviewer: { id: session.body.user.id, token: session.body.token } };
}

test('se crea solo, uno por docente, con la misma contraseña cada vez y guardada cifrada', async () => {
  const { teacher, credentials } = await world('rv-profe');
  const [again, both] = [await as(teacher).get(URL), await Promise.all([as(teacher).get(URL), as(teacher).get(URL)])];
  for (const res of [again, ...both]) expect(res.body).toEqual(credentials);
  expect(await User.count({ where: { reviewerForTeacherId: teacher.id } })).toBe(1);
  expect((await Connection.findByPk(teacher.id)).reviewerPassword).not.toContain(credentials.password);
  expect((await as(await createUser('student', 'rv-curiosa')).get(URL)).status).toBe(403);
});

test('ve los cursos sin publicar de su docente, también los creados después, y ninguno ajeno', async () => {
  const { teacher, course, credentials, reviewer } = await world('rv2-profe');
  expect((await as(reviewer).get(`/api/courses/${course.id}`)).status).toBe(200);
  const later = await newCourse(teacher);
  const foreign = await publish(await newCourse(await createUser('teacher', 'rv2-otra')));
  await login(credentials.email, credentials.password);
  expect((await as(reviewer).get(`/api/courses/${later.id}`)).status).toBe(200);
  expect((await as(reviewer).get(`/api/courses/${foreign.id}`)).status).toBe(403);
});

test('ve las unidades que un alumno todavía no vería', async () => {
  const { course, reviewer } = await world('rv5-profe');
  await Unit.create({ courseId: course.id, title: 'Más adelante', description: 'x', order: 0, releaseAfterDays: 30, releaseAt: '2199-01-01' });
  expect((await as(reviewer).get(`/api/courses/${course.id}`)).body.units.map(unit => unit.locked)).toEqual([false]);
  expect((await as(reviewer).get('/api/enrollments/my-courses')).body[0].course.units.map(unit => unit.locked)).toEqual([false]);
});

test('no cuenta como alumno ni impide borrar el curso', async () => {
  const { teacher, course, reviewer } = await world('rv3-profe');
  expect((await as(teacher).get(`/api/courses/${course.id}/students`)).body).toEqual([]);
  expect((await as(teacher).get(`/api/courses/${course.id}`)).body.enrollmentCount).toBe(0);
  expect((await as(teacher).get('/api/courses')).body.find(c => c.id === course.id).studentCount).toBe(0);
  expect((await as(teacher).delete(`/api/courses/${course.id}`)).status).toBe(200);
  expect(await Enrollment.count({ where: { studentId: reviewer.id } })).toBe(0);
});

test('no compra, no se inscribe, no comenta ni cambia la contraseña que Hotmart tiene guardada', async () => {
  const { credentials, reviewer } = await world('rv4-profe');
  const onSale = await publish(await newCourse(await createUser('teacher', 'rv4-otra')), { price: 4900 });
  for (const [path, body] of [
    ['/api/checkout', { courseId: onSale.id }], ['/api/enrollments', { courseId: onSale.id }], ['/api/conversations', { teacherId: 1 }],
    ['/api/auth/change-password', { currentPassword: credentials.password, newPassword: 'otra-clave-larga' }]
  ]) {
    const res = await as(reviewer).post(path, body);
    expect([path, res.status, res.body.code]).toEqual([path, 403, 'reviewer_read_only']);
  }
  await request(app).post('/api/auth/forgot-password').send({ email: credentials.email });
  await new Promise(resolve => setTimeout(resolve, 200));
  expect(getOutbox().filter(mail => mail.to === credentials.email)).toEqual([]);
  expect((await login(credentials.email, credentials.password)).status).toBe(200);
});
