'use strict';
// Payoneer como segundo medio de pago de los paquetes de clases: la docente cobra con su link y confirma cada pago.
module.exports = {
  async up(q, S) {
    await q.sequelize.query("ALTER TABLE class_package_orders MODIFY COLUMN provider ENUM('hotmart','fake','payoneer') NOT NULL");
    await q.addColumn('class_package_orders', 'payoneerUrl', { type: S.STRING(500), allowNull: true });
    await q.addColumn('class_package_orders', 'buyerReportedAt', { type: S.DATE, allowNull: true });
    await q.addColumn('teacher_class_settings', 'payoneerEnabled', { type: S.BOOLEAN, allowNull: false, defaultValue: false });
    await q.addColumn('class_package_templates', 'payoneerUrl', { type: S.STRING(500), allowNull: true });
    await q.addColumn('class_package_templates', 'payoneerAmount', { type: S.INTEGER, allowNull: true });
    await q.addColumn('class_package_templates', 'payoneerCurrency', { type: S.CHAR(3), allowNull: true });
  },
  // Con ventas de Payoneer registradas no se puede deshacer: se perdería con qué se cobraron.
  async down(q) {
    const [[{ total }]] = await q.sequelize.query("SELECT COUNT(*) AS total FROM class_package_orders WHERE provider = 'payoneer'");
    if (Number(total)) throw new Error('class_package_orders has Payoneer orders; keep this migration');
    await q.removeColumn('class_package_templates', 'payoneerCurrency');
    await q.removeColumn('class_package_templates', 'payoneerAmount');
    await q.removeColumn('class_package_templates', 'payoneerUrl');
    await q.removeColumn('teacher_class_settings', 'payoneerEnabled');
    await q.removeColumn('class_package_orders', 'buyerReportedAt');
    await q.removeColumn('class_package_orders', 'payoneerUrl');
    await q.sequelize.query("ALTER TABLE class_package_orders MODIFY COLUMN provider ENUM('hotmart','fake') NOT NULL");
  }
};
