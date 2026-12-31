const { randomUUID } = require('crypto');
const { OAuth2Client } = require('google-auth-library');
const { as, createUser } = require('./helpers/fixtures');
const { packageWorld } = require('./helpers/classPackages');
const { ClassPackagePurchase, TeacherClassSettings, User } = require('../src/models');
const verify = jest.spyOn(OAuth2Client.prototype, 'verifyIdToken');
const login = body => as(null).post('/api/auth/google', { credential: 'test', ...body });
let profile;
beforeEach(() => {
  process.env.GOOGLE_SIGN_IN_CLIENT_ID = 'test.apps.googleusercontent.com';
  profile = { name: 'Alumno', email: randomUUID()+'@example.test', email_verified: true, sub: randomUUID() };
  verify.mockResolvedValue({ getPayload: () => profile });
});
afterAll(() => verify.mockRestore());

test('rechaza firma inválida y correo sin verificar, comprueba audiencia', async () => {
  verify.mockRejectedValueOnce(new Error('firma'));
  await login({register:true}).expect(401);
  expect(verify).toHaveBeenCalledWith({audience:process.env.GOOGLE_SIGN_IN_CLIENT_ID,idToken:'test'});
  profile.email_verified = false;
  await login({register:true}).expect(401);
});

test('vinculación exige contraseña y respeta suspensión, identidad y rol', async () => {
  const student = await createUser('student','google');
  profile.email = student.email;
  await login({register:true}).expect(409);
  await login({password:'incorrecta'}).expect(401);
  await login({password:'jest-password-1'}).expect(200);
  expect((await login()).body.user.id).toBe(student.id);
  await student.update({ suspendedAt:new Date() });
  await login().expect(403);
  profile.sub = randomUUID();
  profile.email = (await createUser('teacher','docente')).email;
  await login({password:'jest-password-1'}).expect(403);
});

test.each([30,50])('Google → enlace 4×%i → pago simulado → cuatro créditos', async minutes => {
  process.env.FEATURE_CLASS_PACKAGES='1';
  process.env.FEATURE_CHAT='1';
  process.env.PAYMENTS_FAKE='1';
  const amount = minutes === 30 ? 6500 : 10000;
  const w = await packageWorld({key:'individual-4x'+minutes, priceAmount:amount});
  await TeacherClassSettings.update({acceptsInquiries:false}, {where:{userId:w.teacher.id}});
  await login().expect(409);
  await login({register:true, legalConsent:{accepted:false}}).expect(400);
  expect(await User.count({where:{email:profile.email}})).toBe(0);
  const result = await login({register:true,locale:'es',role:'teacher'}).expect(200);
  expect(result.body.user.role).toBe('student');
  const again = await login().expect(200);
  expect(again.body.user.id).toBe(result.body.user.id);
  const buyer = as(again.body);
  const link = '/api/class-packages/'+w.template.id+'/claim';
  const offer = await buyer.post(link,{versionId:w.version.id}).expect(201);
  const path = '/api/class-offers/'+offer.body.id+'/checkout';
  const checkout = await buyer.post(path).set('Idempotency-Key', randomUUID()).expect(200);
  expect(checkout.body.order.amount).toBe(amount);
  await buyer.post(path+'/fake-complete').expect(200);
  const purchase = await ClassPackagePurchase.findOne({where:{offerId:offer.body.id}});
  expect(purchase).toMatchObject({buyerId:result.body.user.id,unitsAvailable:4});
});
