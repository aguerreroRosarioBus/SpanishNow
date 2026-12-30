// Dinero y acceso de los cursos: referencia propia de cada compra, afiliados, reembolsos, monedas, ventas a revisar,
// publicar sin cobro, cupones, ofertas de Hotmart y recuperación de avisos perdidos. Proveedores siempre ficticios.
const request = require('supertest');
const { randomUUID } = require('node:crypto');
const sequelize = require('../src/config/database');
const { Course, Order, Enrollment, User, Coupon, Affiliate, TeacherHotmartConnection, CourseCheckoutIntent } = require('../src/models');
const { clearOutbox, getOutbox } = require('../src/services/mailService');
const sync = require('../src/services/hotmartSync');
const fake = require('../src/services/hotmartApiFake');
const connectionApi = require('../src/services/hotmartApiConnection');
const sales = require('../src/services/salesService');
const templates = require('../src/services/emailTemplates');
const { fulfillOrder } = require('../src/services/orderService');
const { app, as, createUser } = require('./helpers/fixtures');
const { newCourse, publish, mailsTo } = require('./helpers/sales');

const HOTTOK = 'hottok-jest-cursos';
const CHECKOUT = 'https://pay.hotmart.com/C100200300A';
const saved = {};

beforeEach(() => {
  for (const name of ['PAYMENTS_FAKE', 'GOOGLE_TOKEN_ENCRYPTION_KEY', 'HOTMART_HOTTOK', 'STRIPE_SECRET_KEY']) saved[name] = process.env[name];
  process.env.HOTMART_HOTTOK = HOTTOK;
  process.env.PAYMENTS_FAKE = '0';
  delete process.env.STRIPE_SECRET_KEY;
  fake.reset();
  clearOutbox();
});
afterEach(() => {
  for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
});

const productId = () => String(Math.floor(Math.random() * 1e9) + 1);
const tx = () => `HP${Math.floor(Math.random() * 1e12)}`;
const address = label => `${label}-${randomUUID()}@jest.test`;

const hook = body => request(app).post('/api/payments/hotmart/webhook').set('X-HOTMART-HOTTOK', HOTTOK).send(body);
const event = (name, { product, transaction, email, value = 19.99, currency = 'USD', ref, status, original, coupon }) => ({
  id: randomUUID(), event: name, version: '2.0.0',
  data: {
    product: { id: Number(product) },
    buyer: { email, name: 'Compradora' },
    purchase: {
      transaction, status: status || (name === 'PURCHASE_APPROVED' ? 'APPROVED' : 'REFUNDED'), price: { value, currency_value: currency },
      ...(original ? { original_offer_price: { value: original.value, currency_value: original.currency } } : {}),
      ...(ref ? { origin: { sck: ref } } : {}),
      ...(coupon ? { offer: { coupon_code: coupon } } : {})
    }
  }
});

async function sellingCourse(teacher, values = {}, price = {}) {
  const course = await publish(await newCourse(teacher), price);
  await course.update({ hotmartProductId: productId(), hotmartCheckoutUrl: CHECKOUT, ...values });
  return course;
}
/** Pulsa «Comprar» y devuelve la referencia que viaja en el enlace de Hotmart. */
async function press(course, user = null, body = {}) {
  const res = await as(user).post('/api/checkout', { courseId: course.id, ...body });
  expect(res.status).toBe(200);
  return new URL(res.body.url).searchParams.get('sck');
}
const enrolled = async (email, course) => {
  const user = await User.findOne({ where: { email } });
  return user ? Enrollment.findOne({ where: { studentId: user.id, courseId: course.id } }) : null;
};
const orderOf = transaction => Order.findOne({ where: { providerPaymentId: transaction } });

describe('referencia propia de la compra', () => {
  test('quien pulsó «Comprar» recibe el curso aunque pague con otro correo', async () => {
    const teacher = await createUser('teacher', 'ref-profe');
    const course = await sellingCourse(teacher);
    const student = await createUser('student', 'ref-alumna');
    const ref = await press(course, student);
    expect(ref).toMatch(/^crs[0-9a-f]{30}$/);

    const other = address('tarjeta-ajena');
    const transaction = tx();
    expect((await hook(event('PURCHASE_APPROVED', { product: course.hotmartProductId, transaction, email: other, ref }))).body).toEqual({ received: true });

    expect(await Enrollment.count({ where: { studentId: student.id, courseId: course.id } })).toBe(1);
    expect(await User.count({ where: { email: other } })).toBe(0);
    const order = await orderOf(transaction);
    expect(order).toMatchObject({ userId: student.id, email: other, status: 'paid', reviewReason: null });
    expect(mailsTo(student.email)).toHaveLength(1);
    const listed = await as(teacher).get('/api/teacher/orders');
    expect(listed.body.rows[0]).toMatchObject({ buyer: { email: student.email }, paidWithEmail: other });
  });

  test('sin referencia, con una inventada o de otro producto vale el correo con el que se pagó', async () => {
    const teacher = await createUser('teacher', 'ref2-profe');
    const course = await sellingCourse(teacher);
    const cheap = await sellingCourse(teacher);
    const student = await createUser('student', 'ref2-alumna');
    const ref = await press(course, student);

    for (const [product, used] of [[course, undefined], [course, `crs${'0'.repeat(30)}`], [cheap, ref]]) {
      const email = address('correo-pago');
      await hook(event('PURCHASE_APPROVED', { product: product.hotmartProductId, transaction: tx(), email, ref: used }));
      expect(await enrolled(email, product)).not.toBeNull();
    }
    expect(await Enrollment.count({ where: { studentId: student.id } })).toBe(0);
  });

  test('un enlace ya usado y luego compartido no le da a su dueña las compras de otras personas', async () => {
    const teacher = await createUser('teacher', 'ref3-profe');
    const course = await sellingCourse(teacher);
    const student = await createUser('student', 'ref3-alumna');
    const ref = await press(course, student);
    await hook(event('PURCHASE_APPROVED', { product: course.hotmartProductId, transaction: tx(), email: student.email, ref }));
    const friend = address('amiga');
    await hook(event('PURCHASE_APPROVED', { product: course.hotmartProductId, transaction: tx(), email: friend, ref }));
    expect(await enrolled(friend, course)).not.toBeNull();
    expect(await Enrollment.count({ where: { studentId: student.id, courseId: course.id } })).toBe(1);
  });

  test('el afiliado del enlace cobra comisión sobre lo pagado y el reembolso la anula', async () => {
    const teacher = await createUser('teacher', 'aff-profe');
    const course = await sellingCourse(teacher);
    const affiliate = await Affiliate.create({
      teacherId: teacher.id, name: 'Ana', email: address('afiliada'), code: `ANA-${randomUUID().slice(0, 6).toUpperCase()}`,
      commissionPercent: 20, dashboardToken: randomUUID() + randomUUID().slice(0, 7)
    });
    const ref = await press(course, null, { affiliateCode: affiliate.code });
    const transaction = tx();
    const body = { product: course.hotmartProductId, transaction, email: address('compra-afiliada'), ref };
    await hook(event('PURCHASE_APPROVED', body));
    await hook(event('PURCHASE_APPROVED', body));
    expect(await orderOf(transaction)).toMatchObject({ affiliateId: affiliate.id, commissionAmount: 399, commissionStatus: 'pending' });
    await hook(event('PURCHASE_REFUNDED', body));
    expect(await orderOf(transaction)).toMatchObject({ status: 'refunded', commissionAmount: 0, commissionStatus: 'void' });
  });
});

describe('reembolsos', () => {
  test.each([
    ['cambiar el producto', () => ({ hotmartProductId: productId() })],
    ['quitar el producto', () => ({ hotmartProductId: null, hotmartCheckoutUrl: null })]
  ])('después de %s se retira el acceso igual', async (_, change) => {
    const teacher = await createUser('teacher', 'ree-profe');
    const course = await sellingCourse(teacher);
    const email = address('reembolso');
    const transaction = tx();
    const product = course.hotmartProductId;
    await hook(event('PURCHASE_APPROVED', { product, transaction, email }));
    await course.update(change());
    expect((await hook(event('PURCHASE_REFUNDED', { product, transaction, email }))).body).toEqual({ received: true });
    expect(await orderOf(transaction)).toMatchObject({ status: 'refunded' });
    expect(await enrolled(email, course)).toBeNull();
    // Un solo correo de reembolso, aunque Hotmart repita el aviso.
    await hook(event('PURCHASE_REFUNDED', { product, transaction, email }));
    const refunds = mailsTo(email).filter(mail => /Refund of your purchase/.test(mail.subject));
    expect(refunds).toHaveLength(1);
    expect(refunds[0].text).toContain('no longer have access');
    expect(refunds[0].text).toContain('USD');
  });

  test('el correo de reembolso sale en el idioma de la cuenta', () => {
    const mail = templates.purchaseRefunded({ name: 'Ana', course: { id: 1, title: 'Cuentos' }, amount: 1500000, currency: 'ars', locale: 'es' });
    expect(mail.subject).toBe('Reembolso de tu compra: Cuentos');
    expect(mail.text).toContain('ya no tienes acceso al curso');
    expect(mail.text).toContain('ARS');
  });

  test('una devolución parcial no quita el acceso y avisa una vez a la docente', async () => {
    const teacher = await createUser('teacher', 'par-profe');
    const course = await sellingCourse(teacher);
    const email = address('parcial');
    const transaction = tx();
    const body = { product: course.hotmartProductId, transaction, email };
    await hook(event('PURCHASE_APPROVED', body));
    await hook(event('PURCHASE_REFUNDED', { ...body, status: 'PARTIALLY_REFUNDED' }));
    await hook(event('PURCHASE_REFUNDED', { ...body, status: 'PARTIALLY_REFUNDED' }));
    expect(await orderOf(transaction)).toMatchObject({ status: 'paid', reviewReason: 'partial_refund', refundedAmount: 0 });
    expect(await enrolled(email, course)).not.toBeNull();
    expect(mailsTo(teacher.email)).toHaveLength(1);
  });
});

describe('avisos que llegan a la vez', () => {
  const approved = (course, transaction, email, ref) => event('PURCHASE_APPROVED', { product: course.hotmartProductId, transaction, email, ref });
  const refunded = (course, transaction, email) => event('PURCHASE_REFUNDED', { product: course.hotmartProductId, transaction, email });
  const together = async bodies => (await Promise.all(bodies.map(hook))).map(res => res.status);
  const newSale = async () => {
    const teacher = await createUser('teacher', 'sim-profe');
    return { course: await sellingCourse(teacher), transaction: tx(), email: address('simultanea') };
  };

  test('el mismo aviso de pago cinco veces: una orden, un acceso y un correo', async () => {
    for (let round = 0; round < 3; round++) {
      const { course, transaction, email } = await newSale();
      const body = approved(course, transaction, email, await press(course));
      expect(await together([body, body, body, body, body])).toEqual([200, 200, 200, 200, 200]);
      expect((await Order.findAll({ where: { providerPaymentId: transaction } })).map(order => order.status)).toEqual(['paid']);
      expect(await Enrollment.count({ where: { courseId: course.id } })).toBe(1);
      expect(mailsTo(email)).toHaveLength(1);
    }
  }, 60000);

  test('dos pagos distintos de una compradora nueva: un acceso y el segundo queda como repetido', async () => {
    for (let round = 0; round < 3; round++) {
      const { course, transaction, email } = await newSale();
      expect(await together([approved(course, transaction, email), approved(course, tx(), email)])).toEqual([200, 200]);
      const orders = await Order.findAll({ where: { courseId: course.id } });
      expect(orders.map(order => order.status)).toEqual(['paid', 'paid']);
      expect(orders.filter(order => order.reviewReason === 'duplicate_purchase')).toHaveLength(1);
      expect(await Enrollment.count({ where: { courseId: course.id } })).toBe(1);
    }
  }, 60000);

  test('pago y reembolso de la misma compra: nunca queda reembolsada con acceso', async () => {
    for (let round = 0; round < 6; round++) {
      const { course, transaction, email } = await newSale();
      const bodies = [approved(course, transaction, email), refunded(course, transaction, email)];
      expect(await together(round % 2 ? bodies.reverse() : bodies)).toEqual([200, 200]);
      expect((await Order.findAll({ where: { courseId: course.id } })).map(order => order.status)).toEqual(['refunded']);
      expect(await Enrollment.count({ where: { courseId: course.id } })).toBe(0);
    }
  }, 60000);

  test('el pago se completa justo cuando el reembolso cierra una orden pendiente: no queda acceso', async () => {
    const { course, transaction, email } = await newSale();
    const order = await Order.create({
      courseId: course.id, email, amount: 1999, currency: 'usd', originalAmount: 1999, provider: 'hotmart',
      providerSessionId: `hotmart_${transaction}`, providerPaymentId: transaction, status: 'pending'
    });
    const update = Order.prototype.update;
    let payment = null;
    const spy = jest.spyOn(Order.prototype, 'update').mockImplementation(async function (values, options) {
      if (!payment && values.status === 'refunded') {
        payment = fulfillOrder(order.id, { email, paymentId: transaction });
        // Sin cerrojo, el pago termina aquí, antes de que se escriba el reembolso; con la fila bloqueada, espera.
        let timer;
        await Promise.race([payment, new Promise(resolve => { timer = setTimeout(resolve, 1500); })]);
        clearTimeout(timer);
      }
      return update.call(this, values, options);
    });
    try {
      expect((await hook(refunded(course, transaction, email))).status).toBe(200);
      expect(payment).not.toBeNull();
      await payment;
    } finally {
      spy.mockRestore();
    }
    expect((await order.reload()).status).toBe('refunded');
    expect(await Enrollment.count({ where: { courseId: course.id } })).toBe(0);
  }, 60000);

  test('segundo pago y reembolso del primero a la vez: el acceso sigue', async () => {
    for (let round = 0; round < 3; round++) {
      const { course, transaction, email } = await newSale();
      const second = tx();
      await hook(approved(course, transaction, email));
      expect(await together([approved(course, second, email), refunded(course, transaction, email)])).toEqual([200, 200]);
      expect((await orderOf(second)).status).toBe('paid');
      expect(await Enrollment.count({ where: { courseId: course.id } })).toBe(1);
    }
  }, 60000);
});

describe('ventas que hay que mirar', () => {
  test('pagar con el correo de la docente: queda la orden marcada, se le avisa y nadie recibe «Empezar a aprender»', async () => {
    const teacher = await createUser('teacher', 'doc-profe');
    const course = await sellingCourse(teacher);
    const transaction = tx();
    await hook(event('PURCHASE_APPROVED', { product: course.hotmartProductId, transaction, email: teacher.email }));
    expect(await orderOf(transaction)).toMatchObject({ status: 'paid', reviewReason: 'buyer_is_teacher' });
    expect(await Enrollment.count({ where: { courseId: course.id } })).toBe(0);
    const mails = mailsTo(teacher.email);
    expect(mails).toHaveLength(1);
    expect(mails[0].text).toContain('teacher account');
    expect(mails[0].text).not.toContain('/student/course/');
  });

  test('una segunda compra se marca como repetida; devolver la primera no quita el acceso', async () => {
    const teacher = await createUser('teacher', 'dup-profe');
    const course = await sellingCourse(teacher);
    const email = address('dos-veces');
    const [first, second] = [tx(), tx()];
    await hook(event('PURCHASE_APPROVED', { product: course.hotmartProductId, transaction: first, email }));
    await hook(event('PURCHASE_APPROVED', { product: course.hotmartProductId, transaction: second, email }));
    expect(await orderOf(first)).toMatchObject({ reviewReason: null });
    expect(await orderOf(second)).toMatchObject({ reviewReason: 'duplicate_purchase' });
    expect(mailsTo(teacher.email)).toHaveLength(1);

    await hook(event('PURCHASE_REFUNDED', { product: course.hotmartProductId, transaction: first, email }));
    const access = await enrolled(email, course);
    expect(access.orderId).toBe((await orderOf(second)).id);
    await hook(event('PURCHASE_REFUNDED', { product: course.hotmartProductId, transaction: second, email }));
    expect(await enrolled(email, course)).toBeNull();
  });

  test('un importe distinto del publicado se acepta y queda marcado', async () => {
    const teacher = await createUser('teacher', 'imp-profe');
    const course = await sellingCourse(teacher);
    const [same, lower, converted] = [tx(), tx(), tx()];
    const product = course.hotmartProductId;
    await hook(event('PURCHASE_APPROVED', { product, transaction: same, email: address('igual') }));
    await hook(event('PURCHASE_APPROVED', { product, transaction: lower, email: address('menos'), value: 9.99 }));
    await hook(event('PURCHASE_APPROVED', { product, transaction: converted, email: address('pesos'), value: 25000, currency: 'ARS', original: { value: 19.99, currency: 'USD' } }));
    expect(await orderOf(same)).toMatchObject({ reviewReason: null });
    expect(await orderOf(lower)).toMatchObject({ status: 'paid', reviewReason: 'amount_differs' });
    expect(await orderOf(converted)).toMatchObject({ amount: 2500000, currency: 'ars', reviewReason: null });
  });

  test('un cupón de Hotmart cobra de menos sin marcar la venta; sin cupón o cobrando de más, sí se marca', async () => {
    const teacher = await createUser('teacher', 'cup-profe');
    const course = await sellingCourse(teacher);
    const product = course.hotmartProductId;
    const buy = async (value, coupon) => {
      const transaction = tx();
      await hook(event('PURCHASE_APPROVED', { product, transaction, email: address('cupon'), value, coupon }));
      return (await orderOf(transaction)).reviewReason;
    };
    const warnings = () => mailsTo(teacher.email).filter(mail => /price of the offer|precio de la oferta/.test(mail.text)).length;

    expect(await buy(9.99, 'PROMO50')).toBeNull();
    expect(warnings()).toBe(0);
    expect(await buy(9.99)).toBe('amount_differs');
    expect(await buy(29.99, 'PROMO50')).toBe('amount_differs');
    expect(warnings()).toBe(2);
  });
});

describe('monedas', () => {
  test('cada moneda se guarda y se muestra con sus decimales', async () => {
    const teacher = await createUser('teacher', 'mon-profe');
    const course = await sellingCourse(teacher, {}, { price: 2500000, currency: 'ars' });
    const guarani = tx();
    await hook(event('PURCHASE_APPROVED', { product: course.hotmartProductId, transaction: guarani, email: address('pyg'), value: 150000, currency: 'PYG' }));
    const order = await orderOf(guarani);
    expect(order).toMatchObject({ amount: 150000, currency: 'pyg' });
    expect(templates.formatMoney(order.amount, 'pyg', 'es')).toMatch(/150\.000(?!,)/);
    expect(templates.formatMoney(1999, 'usd', 'en')).toContain('19.99');
    expect(sales.decimal(150000, 'pyg')).toBe('150000');
    expect(sales.decimal(2500000, 'ars')).toBe('25000.00');
    const csv = await as(teacher).get('/api/teacher/orders/export.csv');
    expect(csv.text).toContain(',150000,0,150000,PYG,');
  });

  test('se puede poner precio y descuento en pesos, y no en monedas fuera de la lista', async () => {
    const teacher = await createUser('teacher', 'ars-profe');
    const course = await newCourse(teacher);
    const put = body => as(teacher).put(`/api/courses/${course.id}`, body);
    expect((await put({ price: 2500000, currency: 'ARS' })).body).toMatchObject({ price: 2500000, currency: 'ars' });
    expect((await put({ currency: 'xyz' })).status).toBe(400);
    expect((await put({ currency: 'jpy' })).status).toBe(400);
    const coupon = currency => as(teacher).post('/api/teacher/coupons', { code: `C-${randomUUID().slice(0, 6)}`, amountOff: 1000, currency });
    expect((await coupon('ars')).status).toBe(201);
    expect((await coupon('xyz')).status).toBe(400);
  });

  test('la migración corrige los importes guardados de más y se puede deshacer', async () => {
    const teacher = await createUser('teacher', 'mig-profe');
    const course = await newCourse(teacher);
    const old = await Order.create({ courseId: course.id, amount: 15000000, originalAmount: 15000000, currency: 'pyg', provider: 'hotmart', providerSessionId: `hotmart_${tx()}`, status: 'paid' });
    const usd = await Order.create({ courseId: course.id, amount: 1999, originalAmount: 1999, currency: 'usd', provider: 'hotmart', providerSessionId: `hotmart_${tx()}`, status: 'paid' });
    const migration = require('../migrations/20261229000000-harden-course-sales');
    const q = sequelize.getQueryInterface();
    const { Sequelize } = require('sequelize');
    await migration.up(q, Sequelize);
    await migration.up(q, Sequelize);
    expect(await old.reload()).toMatchObject({ amount: 150000, originalAmount: 150000, amountRescaled: true });
    expect(await usd.reload()).toMatchObject({ amount: 1999, amountRescaled: false });
    await migration.down(q);
    const [[row]] = await sequelize.query(`SELECT amount FROM orders WHERE id = ${old.id}`);
    expect(row.amount).toBe(15000000);
    await migration.up(q, Sequelize);
    expect(await old.reload()).toMatchObject({ amount: 150000 });
  });
});

describe('publicar y vender solo con cobro', () => {
  const put = (teacher, course, body) => as(teacher).put(`/api/courses/${course.id}`, body);

  test('no se publica un curso de pago sin forma de cobrar, ni se le quita a uno publicado', async () => {
    const teacher = await createUser('teacher', 'pub-profe');
    delete process.env.HOTMART_HOTTOK;
    const course = await newCourse(teacher);
    const rejected = await put(teacher, course, { price: 1999, currency: 'usd', isPublished: true });
    expect(rejected.status).toBe(409);
    expect(rejected.body).toMatchObject({ code: 'course_sales_not_ready', params: { missing: ['hotmart_product', 'hotmart_link', 'hotmart_connection'] } });
    expect((await course.reload()).isPublished).toBe(false);

    await TeacherHotmartConnection.create({ teacherId: teacher.id, publicId: randomUUID(), activeDigest: 'a'.repeat(64), verifiedAt: new Date() });
    const ready = { price: 1999, currency: 'usd', isPublished: true, hotmartProductId: productId(), hotmartCheckoutUrl: CHECKOUT };
    expect((await put(teacher, course, ready)).status).toBe(200);
    expect((await put(teacher, course, { hotmartProductId: '', hotmartCheckoutUrl: '' })).body.code).toBe('course_sales_not_ready');
    expect((await put(teacher, course, { isPublished: false, hotmartProductId: '', hotmartCheckoutUrl: '' })).status).toBe(200);
  });

  test('uno que ya quedó así no ofrece «Comprar» y se puede corregir', async () => {
    const teacher = await createUser('teacher', 'ya-profe');
    const course = await publish(await newCourse(teacher));
    const page = await as(null).get(`/api/public/courses/${course.slug}`);
    expect(page.body.onSale).toBe(false);
    const buy = await as(null).post('/api/checkout', { courseId: course.id });
    expect(buy.status).toBe(409);
    expect(buy.body.code).toBe('course_not_on_sale');
    expect((await put(teacher, course, { title: 'Otro nombre' })).status).toBe(200);
    expect((await put(teacher, course, { isPublished: false })).status).toBe(200);
    const sold = await sellingCourse(teacher);
    expect((await as(null).get(`/api/public/courses/${sold.slug}`)).body.onSale).toBe(true);
  });
});

describe('cupones en cursos de Hotmart', () => {
  test('solo se admiten los que regalan el curso; los parciales que ya existían se marcan', async () => {
    const teacher = await createUser('teacher', 'cup-profe');
    const course = await sellingCourse(teacher);
    const create = body => as(teacher).post('/api/teacher/coupons', { code: `C-${randomUUID().slice(0, 6)}`, courseId: course.id, ...body });
    const partial = await create({ percentOff: 50 });
    expect(partial.status).toBe(400);
    expect(partial.body.code).toBe('coupon_hotmart_only_full');
    expect((await create({ amountOff: 500, currency: 'usd' })).status).toBe(400);
    expect((await create({ percentOff: 100 })).body.notOnHotmart).toBe(false);

    const old = await Coupon.create({ teacherId: teacher.id, code: `OLD-${randomUUID().slice(0, 6).toUpperCase()}`, percentOff: 30, courseId: course.id });
    const listed = await as(teacher).get('/api/teacher/coupons');
    expect(listed.body.find(c => c.id === old.id).notOnHotmart).toBe(true);
    expect((await as(teacher).put(`/api/teacher/coupons/${old.id}`, { active: false })).status).toBe(200);
  });
});

describe('con la API de Hotmart conectada', () => {
  const keys = { clientId: 'cliente-ficticio', clientSecret: 'secreto-ficticio-1', basic: 'YmFzaWNvLWZpY3RpY2lv' };
  async function connected(label) {
    process.env.PAYMENTS_FAKE = '1';
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const teacher = await createUser('teacher', label);
    await connectionApi.connect(teacher.id, keys);
    await TeacherHotmartConnection.update({ activeDigest: 'b'.repeat(64), verifiedAt: new Date() }, { where: { teacherId: teacher.id } });
    return teacher;
  }
  const account = (product, { value = 49, currency = 'USD', sold = [], prices = {} } = {}) => fake.reset({
    products: [{ id: Number(product), ucode: 'u-curso', name: 'Curso', status: 'ACTIVE', is_subscription: false }],
    offers: { 'u-curso': [{ code: 'of1', price: { value, currency_code: currency }, direct_offer_link_for_creator: `${CHECKOUT}?off=of1` }] },
    sales: sold, prices
  });

  test('el precio, la moneda y el enlace salen de la oferta elegida', async () => {
    const teacher = await connected('of-profe');
    const course = await newCourse(teacher);
    const product = productId();
    account(product, { value: 30000, currency: 'ARS' });
    expect((await as(teacher).get('/api/teacher/hotmart/api/products')).body).toEqual([expect.objectContaining({ id: product })]);
    expect((await as(teacher).get(`/api/teacher/hotmart/api/products/${product}/offers`)).body).toEqual([expect.objectContaining({ code: 'of1', url: CHECKOUT })]);

    const res = await as(teacher).put(`/api/courses/${course.id}`, { hotmartProductId: product, hotmartOfferCode: 'of1', price: 1, currency: 'usd', isPublished: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ price: 3000000, currency: 'ars', hotmartCheckoutUrl: `${CHECKOUT}?off=of1`, hotmartOfferCode: 'of1' });
    expect((await as(teacher).put(`/api/courses/${course.id}`, { hotmartProductId: product, hotmartOfferCode: 'nope' })).body.code).toBe('hotmart_offer_missing');
    // Con Hotmart caído se sigue pudiendo editar el curso.
    fake.reset({ unavailable: true });
    expect((await as(teacher).put(`/api/courses/${course.id}`, { title: 'Nuevo nombre', hotmartProductId: product, hotmartOfferCode: 'of1', price: 1 })).body.price).toBe(3000000);
  });

  test('no publica hasta que Hotmart apruebe el producto, y la lista dice en qué está', async () => {
    const teacher = await connected('aprob-profe');
    const course = await newCourse(teacher);
    const product = productId();
    const state = account(product, { value: 49 });
    state.products[0].status = 'IN_REVIEW';
    expect((await as(teacher).get('/api/teacher/hotmart/api/products')).body).toEqual([expect.objectContaining({ id: product, active: false, status: 'IN_REVIEW' })]);
    const body = { hotmartProductId: product, hotmartOfferCode: 'of1', isPublished: true };
    const refused = await as(teacher).put(`/api/courses/${course.id}`, body);
    expect([refused.status, refused.body.params.missing]).toEqual([409, ['hotmart_active']]);
    expect((await as(teacher).put(`/api/courses/${course.id}`, { ...body, isPublished: false })).status).toBe(200);
    // Pausado no es lo mismo que sin aprobar: la docente lo activa ella misma.
    state.products[0].status = 'PAUSED';
    expect((await as(teacher).put(`/api/courses/${course.id}`, { isPublished: true })).body.params.missing).toEqual(['hotmart_paused']);
    state.products[0].status = 'ACTIVE';
    expect((await as(teacher).put(`/api/courses/${course.id}`, { isPublished: true })).status).toBe(200);
    // Si Hotmart lo pausa después, el curso publicado se puede seguir editando.
    state.products[0].status = 'PAUSED';
    expect((await as(teacher).put(`/api/courses/${course.id}`, { title: 'Otro nombre', isPublished: true })).status).toBe(200);
  });

  test('la revisión periódica avisa una vez cuando el precio de Hotmart deja de coincidir, sin despublicar', async () => {
    const teacher = await connected('rev-profe');
    const product = productId();
    const course = await sellingCourse(teacher, { hotmartProductId: product, hotmartOfferCode: 'of1', hotmartCheckoutUrl: `${CHECKOUT}?off=of1` }, { price: 4900 });
    account(product);
    await sync.run(teacher.id);
    expect((await course.reload()).hotmartCheck.issues).toEqual([]);
    account(product, { value: 59 });
    await sync.run(teacher.id);
    await sync.run(teacher.id);
    expect((await course.reload()).hotmartCheck).toMatchObject({ issues: ['price_mismatch'], offerPrice: { amount: 5900, currency: 'USD' } });
    expect(course.isPublished).toBe(true);
    expect(mailsTo(teacher.email)).toHaveLength(1);
  });

  test('una compra con cupón recuperada por la API no se marca; si la API no informa el cupón, sí', async () => {
    const teacher = await connected('api-cupon-profe');
    const product = productId();
    const course = await sellingCourse(teacher, { hotmartProductId: product }, { price: 4900 });
    const [withCoupon, unreported] = [tx(), tx()];
    const refs = [await press(course), await press(course)];
    const sale = (transaction, sck) => ({ product: { id: Number(product) }, buyer: { email: address('api-cupon') },
      purchase: { transaction, status: 'APPROVED', approved_date: Date.now() - 1000, price: { value: 25, currency_code: 'USD' }, tracking: { source_sck: sck }, offer: { code: 'of1' } } });
    const base = { value: 25, currency_code: 'USD' };
    account(product, { sold: [sale(withCoupon, refs[0]), sale(unreported, refs[1])], prices: { [withCoupon]: { base, coupon: { code: 'PROMO50' } }, [unreported]: { base } } });

    expect(await sync.run(teacher.id)).toMatchObject({ recovered: 2 });
    expect(await orderOf(withCoupon)).toMatchObject({ status: 'paid', amount: 2500, reviewReason: null });
    expect(await orderOf(unreported)).toMatchObject({ status: 'paid', reviewReason: 'amount_differs' });
  });

  test('recupera una compra y un reembolso sin aviso, sin acreditar dos veces ni importar ventas ajenas', async () => {
    const teacher = await connected('syn-profe');
    const product = productId();
    const course = await sellingCourse(teacher, { hotmartProductId: product }, { price: 4900 });
    const student = await createUser('student', 'syn-alumna');
    const ref = await press(course, student);
    const [mine, foreign] = [tx(), tx()];
    const sale = (transaction, status, sck) => ({ product: { id: Number(product) }, buyer: { email: address('pago') },
      purchase: { transaction, status, approved_date: Date.now() - 1000, price: { value: 49, currency_code: 'USD' }, tracking: { source_sck: sck }, offer: { code: 'of1' } } });
    const bought = sale(mine, 'APPROVED', ref);
    // La ajena es anterior a la vinculación del curso: esa nunca se importa.
    const old = sale(foreign, 'APPROVED');
    old.purchase.approved_date = Date.now() - 86400000;
    account(product, { sold: [bought, old], prices: { [mine]: { base: { value: 49, currency_code: 'USD' } } } });

    expect(await sync.run(teacher.id)).toMatchObject({ recovered: 1 });
    expect(await orderOf(mine)).toMatchObject({ status: 'paid', userId: student.id, amount: 4900, reviewReason: null });
    expect(await orderOf(foreign)).toBeNull();
    expect(await sync.run(teacher.id)).toMatchObject({ recovered: 0 });
    // El aviso llega tarde: no hay segunda orden ni segundo correo.
    process.env.HOTMART_HOTTOK = HOTTOK;
    await hook(event('PURCHASE_APPROVED', { product, transaction: mine, email: bought.buyer.email, value: 49, ref }));
    expect(await Order.count({ where: { providerPaymentId: mine } })).toBe(1);
    expect(mailsTo(student.email)).toHaveLength(1);

    fake.reset({ sales: [sale(mine, 'REFUNDED', ref)] });
    expect(await sync.run(teacher.id)).toMatchObject({ recovered: 1 });
    expect(await orderOf(mine)).toMatchObject({ status: 'refunded' });
    expect(await Enrollment.count({ where: { studentId: student.id, courseId: course.id } })).toBe(0);
    expect(await CourseCheckoutIntent.count({ where: { ref } })).toBe(1);
    expect(getOutbox().length).toBeGreaterThan(0);
  });

  const saleOf = (product, transaction, { email = address('directa'), at = Date.now() + 1000, sck } = {}) => ({
    product: { id: Number(product) }, buyer: { email, name: 'Compradora' },
    purchase: { transaction, status: 'APPROVED', approved_date: at, price: { value: 49, currency_code: 'USD' }, tracking: sck ? { source_sck: sck } : {}, offer: { code: 'of1' } }
  });
  const priced = transaction => ({ [transaction]: { base: { value: 49, currency_code: 'USD' } } });

  test('una compra hecha directo en Hotmart y sin aviso da el acceso, solo si es posterior a vincular el curso', async () => {
    const teacher = await connected('directa-profe');
    const product = productId();
    const course = await sellingCourse(teacher, { hotmartProductId: product }, { price: 4900 });
    expect((await course.reload()).hotmartLinkedAt).not.toBeNull();
    const [after, before] = [tx(), tx()];
    const email = address('directa');
    const earlier = address('anterior');
    account(product, { sold: [saleOf(product, after, { email }), saleOf(product, before, { email: earlier, at: Date.now() - 3600000 })], prices: { ...priced(after), ...priced(before) } });

    expect(await sync.run(teacher.id)).toMatchObject({ recovered: 1 });
    expect(await enrolled(email, course)).not.toBeNull();
    expect(mailsTo(email)).toHaveLength(1);
    expect(await orderOf(before)).toBeNull();
    expect(await User.count({ where: { email: earlier } })).toBe(0);
    expect(await sync.run(teacher.id)).toMatchObject({ recovered: 0 });
  });

  test('quitar el producto del curso corta la recuperación y volver a vincularlo empieza de nuevo', async () => {
    const teacher = await connected('relink-profe');
    const product = productId();
    const course = await sellingCourse(teacher, { hotmartProductId: product }, { price: 4900 });
    const first = (await course.reload()).hotmartLinkedAt;
    await course.update({ title: 'Otro título' });
    expect((await course.reload()).hotmartLinkedAt).toEqual(first);
    await course.update({ hotmartProductId: null });
    expect((await course.reload()).hotmartLinkedAt).toBeNull();
  });

  test('quien espera en «Gracias» recibe el acceso al momento, sin revelar nada a quien prueba referencias', async () => {
    const teacher = await connected('gracias-profe');
    const product = productId();
    const course = await sellingCourse(teacher, { hotmartProductId: product }, { price: 4900 });
    const student = await createUser('student', 'gracias-alumna');
    const ref = await press(course, student);
    const [mine, other] = [tx(), tx()];
    account(product, { sold: [saleOf(product, mine, { sck: ref }), saleOf(product, other)], prices: { ...priced(mine), ...priced(other) } });

    expect((await as(null).post('/api/checkout/confirm', { ref: `crs${'1'.repeat(30)}` })).status).toBe(204);
    expect((await as(null).post('/api/checkout/confirm', { ref: 'cualquier cosa' })).status).toBe(204);
    expect(await orderOf(mine)).toBeNull();

    expect((await as(null).post('/api/checkout/confirm', { ref })).status).toBe(204);
    expect(await orderOf(mine)).toMatchObject({ status: 'paid', userId: student.id });
    // Solo se busca esa compra: las demás quedan para la revisión de cada 10 minutos.
    expect(await orderOf(other)).toBeNull();
    await as(null).post('/api/checkout/confirm', { ref });
    expect(await Order.count({ where: { providerPaymentId: mine } })).toBe(1);
  });

  test('con Hotmart caído la página de «Gracias» no falla', async () => {
    const teacher = await connected('caido-profe');
    const product = productId();
    const course = await sellingCourse(teacher, { hotmartProductId: product }, { price: 4900 });
    const ref = await press(course);
    fake.reset({ unavailable: true });
    expect((await as(null).post('/api/checkout/confirm', { ref })).status).toBe(204);
  });
});

describe('una sola conexión de Hotmart para cursos y paquetes', () => {
  test('el aviso de un curso entra también por la dirección de paquetes, con la clave probada en cualquiera', async () => {
    const teacher = await createUser('teacher', 'una-profe');
    const key = 'hottok-unico-de-la-docente';
    const staged = await as(teacher).put('/api/teacher/hotmart/connection', { hottok: key });
    const path = new URL(staged.body.webhookUrl).pathname;
    const send = (url, body) => request(app).post(url).set('X-HOTMART-HOTTOK', key).send(body);
    expect((await send(path, { event: 'PURCHASE_OUT_OF_SHOPPING_CART' })).body.test).toBe(true);

    const course = await sellingCourse(teacher);
    const email = address('por-paquetes');
    const transaction = tx();
    const body = event('PURCHASE_APPROVED', { product: course.hotmartProductId, transaction, email });
    expect((await send(`${path}/class-packages`, body)).body).toEqual({ received: true });
    expect((await send(path, body)).body).toEqual({ received: true });
    // Y el aviso de la cuenta compartida no la duplica.
    await hook(body);
    expect(await Order.count({ where: { providerPaymentId: transaction } })).toBe(1);
    expect(await enrolled(email, course)).not.toBeNull();
    expect(await Course.count({ where: { id: course.id, hotmartOwnAccount: false } })).toBe(1);
  });
});
