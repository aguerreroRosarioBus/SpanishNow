'use strict';
// Agenda de la docente (W39): horario de trabajo, zona que ella anota para cada alumno y clases o
// lugares ocupados que carga a mano, puntuales o semanales.
module.exports = {
  async up(q, S) {
    await q.addColumn('teacher_class_settings', 'weeklyHours', { type: S.JSON, allowNull: true });
    await q.addColumn('teacher_class_settings', 'daysOff', { type: S.JSON, allowNull: true });
    await q.addColumn('teacher_class_settings', 'offerMinutes', { type: S.SMALLINT.UNSIGNED, allowNull: false, defaultValue: 30 });
    const user = { type: S.INTEGER, allowNull: false, references: { model: 'users', key: 'id' }, onUpdate: 'CASCADE', onDelete: 'CASCADE' };
    await q.createTable('teacher_student_zones', {
      teacherId: { ...user, primaryKey: true }, studentId: { ...user, primaryKey: true },
      timeZone: { type: S.STRING(64), allowNull: false },
      createdAt: { type: S.DATE, allowNull: false }, updatedAt: { type: S.DATE, allowNull: false }
    });
    await q.createTable('teacher_agenda_entries', {
      id: { type: S.INTEGER, primaryKey: true, autoIncrement: true },
      teacherId: user,
      kind: { type: S.ENUM('class', 'busy'), allowNull: false },
      title: { type: S.STRING(80), allowNull: false },
      studentZone: { type: S.STRING(64), allowNull: true },
      anchorZone: { type: S.STRING(64), allowNull: false },
      localStart: { type: S.STRING(16), allowNull: false },
      minutes: { type: S.SMALLINT.UNSIGNED, allowNull: false },
      weekly: { type: S.BOOLEAN, allowNull: false, defaultValue: false },
      endsOn: { type: S.DATEONLY, allowNull: true },
      skippedDates: { type: S.JSON, allowNull: true },
      createdAt: { type: S.DATE, allowNull: false }, updatedAt: { type: S.DATE, allowNull: false }
    });
    await q.addIndex('teacher_agenda_entries', ['teacherId', 'weekly', 'localStart'], { name: 'teacher_agenda_entries_lookup' });
  },
  // Con datos cargados por la docente no se puede deshacer: se perderían sus clases por fuera.
  async down(q) {
    const [[{ total }]] = await q.sequelize.query('SELECT (SELECT COUNT(*) FROM teacher_agenda_entries) + (SELECT COUNT(*) FROM teacher_student_zones) AS total');
    if (Number(total)) throw new Error('teacher agenda has data; keep this migration');
    await q.dropTable('teacher_agenda_entries');
    await q.dropTable('teacher_student_zones');
    for (const column of ['offerMinutes', 'daysOff', 'weeklyHours']) await q.removeColumn('teacher_class_settings', column);
  }
};
