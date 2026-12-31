const { DataTypes: D } = require('sequelize');
const sequelize = require('../config/database');
// Lo que la docente anota a mano: una clase con un alumno que paga por fuera o un rato ocupado. No cobra,
// no avisa a nadie y no usa saldo. `localStart` es hora de pared en `anchorZone` (TZ-15): si se repite, esa hora
// es la que se conserva cuando un país cambia el reloj.
module.exports = sequelize.define('TeacherAgendaEntry', {
  id: { type: D.INTEGER, primaryKey: true, autoIncrement: true },
  teacherId: { type: D.INTEGER, allowNull: false },
  kind: { type: D.ENUM('class', 'busy'), allowNull: false },
  title: { type: D.STRING(80), allowNull: false },
  studentZone: D.STRING(64),
  anchorZone: { type: D.STRING(64), allowNull: false },
  localStart: { type: D.STRING(16), allowNull: false },
  minutes: { type: D.SMALLINT.UNSIGNED, allowNull: false },
  weekly: { type: D.BOOLEAN, allowNull: false, defaultValue: false },
  endsOn: D.DATEONLY,
  skippedDates: D.JSON
}, { tableName: 'teacher_agenda_entries', timestamps: true });
