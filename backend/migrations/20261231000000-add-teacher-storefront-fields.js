'use strict';
// Datos con los que un docente se presenta en las pantallas de compra: su foto y la página donde muestra sus paquetes.
module.exports = {
  async up(q, S) {
    await q.addColumn('teacher_class_settings', 'photoUrl', { type: S.STRING(500), allowNull: true });
    await q.addColumn('teacher_class_settings', 'websiteUrl', { type: S.STRING(300), allowNull: true });
  },
  async down(q) {
    await q.removeColumn('teacher_class_settings', 'websiteUrl');
    await q.removeColumn('teacher_class_settings', 'photoUrl');
  }
};
