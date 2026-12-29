'use strict';

// Usuario de prueba para que Hotmart revise los cursos (uno por docente) y fecha en que cada curso quedó vinculado a su
// producto (desde ahí se recuperan las compras hechas directo en Hotmart). Solo agrega; el retroceso borra lo agregado.
const tableSources = ['free', 'purchase', 'manual', 'hotmart_import'];
const source = (S, values) => ({ type: S.ENUM(...values), allowNull: false, defaultValue: 'free' });

module.exports = {
  async up(q, S) {
    const users = await q.describeTable('users');
    if (!users.reviewerForTeacherId) {
      await q.addColumn('users', 'reviewerForTeacherId', {
        type: S.INTEGER, allowNull: true, references: { model: 'users', key: 'id' }, onDelete: 'CASCADE', onUpdate: 'CASCADE'
      });
      await q.addIndex('users', ['reviewerForTeacherId'], { unique: true, name: 'users_reviewer_teacher' });
    }
    const connections = await q.describeTable('teacher_hotmart_connections');
    if (!connections.reviewerPassword) await q.addColumn('teacher_hotmart_connections', 'reviewerPassword', { type: S.TEXT, allowNull: true });
    await q.changeColumn('enrollments', 'source', source(S, [...tableSources, 'reviewer']));
    const courses = await q.describeTable('courses');
    if (!courses.hotmartLinkedAt) {
      await q.addColumn('courses', 'hotmartLinkedAt', { type: S.DATE, allowNull: true });
      // Los cursos ya vinculados empiezan a contar desde hoy: nunca se da acceso solo por ventas anteriores.
      await q.sequelize.query("UPDATE courses SET hotmartLinkedAt = :now WHERE hotmartProductId IS NOT NULL AND hotmartProductId <> ''", { replacements: { now: new Date() } });
    }
  },

  async down(q, S) {
    const users = await q.describeTable('users');
    if (users.reviewerForTeacherId) {
      // Las inscripciones del usuario de prueba (y su progreso) caen en cascada o se borran acá, antes de achicar el ENUM.
      await q.sequelize.query("DELETE FROM enrollments WHERE source = 'reviewer'");
      await q.sequelize.query('DELETE FROM users WHERE reviewerForTeacherId IS NOT NULL');
      await q.removeConstraint('users', (await q.getForeignKeyReferencesForTable('users')).find(k => k.columnName === 'reviewerForTeacherId').constraintName);
      await q.removeIndex('users', 'users_reviewer_teacher');
      await q.removeColumn('users', 'reviewerForTeacherId');
    }
    const connections = await q.describeTable('teacher_hotmart_connections');
    if (connections.reviewerPassword) await q.removeColumn('teacher_hotmart_connections', 'reviewerPassword');
    await q.changeColumn('enrollments', 'source', source(S, tableSources));
    const courses = await q.describeTable('courses');
    if (courses.hotmartLinkedAt) await q.removeColumn('courses', 'hotmartLinkedAt');
  }
};
