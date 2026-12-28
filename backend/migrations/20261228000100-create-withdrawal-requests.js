'use strict';

// Pedidos de arrepentimiento de una compra. Se pueden enviar sin iniciar sesión, por eso guardan el correo escrito por la
// persona y no una referencia a su cuenta.
const table = 'withdrawal_requests';

module.exports = {
  async up(q, S) {
    const tables = (await q.showAllTables()).map(t => typeof t === 'string' ? t : t.tableName);
    if (tables.includes(table)) return;
    await q.createTable(table, {
      id: { type: S.INTEGER, primaryKey: true, autoIncrement: true },
      code: { type: S.STRING(16), allowNull: false, unique: true },
      email: { type: S.STRING(100), allowNull: false },
      detail: { type: S.STRING(1000), allowNull: true },
      locale: { type: S.STRING(5), allowNull: false },
      createdAt: { type: S.DATE, allowNull: false }
    });
  },
  async down(q) {
    await q.dropTable(table);
  }
};
