'use strict';

// Cobro y acceso de los cursos: referencia propia de cada compra en Hotmart, oferta y comprobación del producto, marca de
// ventas a revisar e importes en la unidad mínima de cada moneda. Solo agrega; no borra ni renombra nada existente.
const intents = 'course_checkout_intents';

const courseColumns = S => ({
  hotmartOfferCode: { type: S.STRING(40), allowNull: true },
  hotmartCheck: { type: S.JSON, allowNull: true }
});
const orderColumns = S => ({
  reviewReason: { type: S.STRING(40), allowNull: true },
  hotmartProductId: { type: S.STRING(40), allowNull: true },
  amountRescaled: { type: S.BOOLEAN, allowNull: false, defaultValue: false }
});
const MONEY = ['amount', 'originalAmount', 'discountAmount', 'refundedAmount', 'commissionAmount'];

const tableNames = async q => (await q.showAllTables()).map(t => (typeof t === 'string' ? t : t.tableName));

// Los avisos de Hotmart guardaban siempre importe x 100. Lo correcto es la unidad mínima de la moneda: x 1 en guaraníes,
// pesos chilenos o yenes, x 1000 en dinares. Las monedas con dos decimales no cambian.
const digitsOf = currency => {
  try { return new Intl.NumberFormat('en', { style: 'currency', currency: String(currency).toUpperCase() }).resolvedOptions().maximumFractionDigits; }
  catch { return 2; }
};
async function rescale(q, { restore }) {
  const [rows] = await q.sequelize.query(restore
    ? 'SELECT DISTINCT currency FROM orders WHERE amountRescaled = 1'
    : "SELECT DISTINCT currency FROM orders WHERE provider = 'hotmart' AND amountRescaled = 0");
  for (const { currency } of rows) {
    const digits = digitsOf(currency);
    if (digits === 2) continue;
    const factor = 10 ** (restore ? 2 - digits : digits - 2);
    const set = MONEY.map(column => `${column} = ROUND(${column} * ${factor})`).join(', ');
    await q.sequelize.query(restore
      ? `UPDATE orders SET ${set}, amountRescaled = 0 WHERE amountRescaled = 1 AND currency = :currency`
      : `UPDATE orders SET ${set}, amountRescaled = 1 WHERE provider = 'hotmart' AND amountRescaled = 0 AND currency = :currency`,
    { replacements: { currency } });
  }
}

module.exports = {
  async up(q, S) {
    const courses = await q.describeTable('courses');
    for (const [name, definition] of Object.entries(courseColumns(S))) if (!courses[name]) await q.addColumn('courses', name, definition);
    const orders = await q.describeTable('orders');
    for (const [name, definition] of Object.entries(orderColumns(S))) if (!orders[name]) await q.addColumn('orders', name, definition);
    await rescale(q, { restore: false });

    if (!(await tableNames(q)).includes(intents)) {
      const reference = (model, onDelete) => ({ references: { model, key: 'id' }, onDelete, onUpdate: 'CASCADE' });
      await q.createTable(intents, {
        id: { type: S.INTEGER, primaryKey: true, autoIncrement: true },
        ref: { type: S.STRING(64), allowNull: false, unique: true },
        courseId: { type: S.INTEGER, allowNull: false, ...reference('courses', 'CASCADE') },
        userId: { type: S.INTEGER, allowNull: true, ...reference('users', 'SET NULL') },
        affiliateId: { type: S.INTEGER, allowNull: true, ...reference('affiliates', 'SET NULL') },
        snapshotId: { type: S.INTEGER, allowNull: true },
        productId: { type: S.STRING(40), allowNull: false },
        amount: { type: S.INTEGER, allowNull: false },
        currency: { type: S.STRING(3), allowNull: false },
        paymentId: { type: S.STRING(255), allowNull: true },
        createdAt: { type: S.DATE, allowNull: false },
        updatedAt: { type: S.DATE, allowNull: false }
      });
      await q.addIndex(intents, ['courseId', 'createdAt'], { name: 'course_intent_course' });
      await q.addIndex(intents, ['userId', 'createdAt'], { name: 'course_intent_user' });
    }
  },

  async down(q) {
    if ((await tableNames(q)).includes(intents)) await q.dropTable(intents);
    const orders = await q.describeTable('orders');
    if (orders.amountRescaled) await rescale(q, { restore: true });
    for (const name of ['amountRescaled', 'hotmartProductId', 'reviewReason']) if (orders[name]) await q.removeColumn('orders', name);
    const courses = await q.describeTable('courses');
    for (const name of ['hotmartCheck', 'hotmartOfferCode']) if (courses[name]) await q.removeColumn('courses', name);
  }
};
