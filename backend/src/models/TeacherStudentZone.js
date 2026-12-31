const { DataTypes: D } = require('sequelize');
const sequelize = require('../config/database');
// Zona que la docente anota para un alumno. Solo cambia lo que ve ella; la cuenta del alumno no se toca.
module.exports = sequelize.define('TeacherStudentZone', {
  teacherId: { type: D.INTEGER, primaryKey: true },
  studentId: { type: D.INTEGER, primaryKey: true },
  timeZone: { type: D.STRING(64), allowNull: false }
}, { tableName: 'teacher_student_zones', timestamps: true });
