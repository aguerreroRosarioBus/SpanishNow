const { randomUUID } = require('crypto');
const request = require('supertest');
const { app } = require('./helpers/fixtures');
const { WithdrawalRequest, OutboxJob } = require('../src/models');
const mail = require('../src/services/mailService');
const withdrawals = require('../src/services/withdrawals');

const send = body => request(app).post('/api/public/withdrawals').set('X-Forwarded-For', '203.0.113.9').send(body);
const address = () => `arrepentida-${randomUUID()}@jest.test`;
const jobsOf = row => OutboxJob.findAll({ where: { aggregateType: 'withdrawal_requests', aggregateId: row.id }, order: [['id', 'ASC']] });

beforeEach(() => mail.clearOutbox());

describe('Botón de arrepentimiento', () => {
  test('sin cuenta: guarda el pedido, devuelve un código y avisa a la persona y al equipo', async () => {
    const email = address();
    const r = await send({ email: ` ${email} `, detail: 'Compré <b>4 clases</b>', locale: 'es' });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ code: expect.stringMatching(/^DEV-[A-HJKMNP-Z2-9]{6}$/), email });
    const row = await WithdrawalRequest.findOne({ where: { code: r.body.code } });
    expect(row).toMatchObject({ email, detail: 'Compré <b>4 clases</b>', locale: 'es' });

    const jobs = await jobsOf(row);
    expect(jobs.map(j => j.payload.to)).toEqual(['buyer', 'team']);
    for (const job of jobs) await withdrawals.sendEmail(job);
    const [buyer, team] = mail.getOutbox();
    expect(buyer).toMatchObject({ to: email, replyTo: 'contacto@spanishnow.ar', subject: `Recibimos tu pedido de arrepentimiento: ${r.body.code}` });
    expect(buyer.text).toContain('La devolución todavía no está confirmada.');
    expect(buyer.text).not.toContain('4 clases'); // no reenvía texto ajeno a una dirección cualquiera
    expect(team).toMatchObject({ to: 'contacto@spanishnow.ar', replyTo: email });
    expect(team.text).toContain('4 clases');
    expect(team.html).toContain('&lt;b&gt;4 clases&lt;/b&gt;');
  });

  test('en inglés y sin comentario', async () => {
    const r = await send({ email: address(), locale: 'en-US' });
    const row = await WithdrawalRequest.findOne({ where: { code: r.body.code } });
    expect(row).toMatchObject({ detail: null, locale: 'en' });
    await withdrawals.sendEmail((await jobsOf(row))[0]);
    expect(mail.getOutbox()[0].subject).toBe(`We received your cancellation request: ${r.body.code}`);
  });

  test('rechaza datos inválidos sin guardar nada', async () => {
    const before = await WithdrawalRequest.count();
    for (const [body, field] of [[{}, 'email'], [{ email: 'no-es-correo' }, 'email'], [{ email: { a: 1 } }, 'email'], [{ email: address(), detail: 'x'.repeat(1001) }, 'detail'], [{ email: address(), detail: 5 }, 'detail']]) {
      const r = await send(body);
      expect([r.status, r.body.code, r.body.params.fields]).toEqual([400, 'validation_failed', [field]]);
    }
    expect(await WithdrawalRequest.count()).toBe(before);
  });

  test('limita los pedidos repetidos del mismo correo', async () => {
    const email = address();
    for (let i = 0; i < 5; i += 1) expect((await send({ email })).status).toBe(201);
    const r = await send({ email: email.toUpperCase() });
    expect([r.status, r.body.code]).toEqual([429, 'rate_limited']);
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    expect(await WithdrawalRequest.count({ where: { email } })).toBe(5);
  });
});
