'use strict';
module.exports = {
  async up(q, S) {
    await q.createTable('google_identities', {
      subject: { type: S.STRING(64), primaryKey: true, allowNull: false },
      userId: { type: S.INTEGER, unique: true, allowNull: false,
        references: { model: 'users', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE' }
    });
  },
  async down(q) { await q.dropTable('google_identities'); }
};
