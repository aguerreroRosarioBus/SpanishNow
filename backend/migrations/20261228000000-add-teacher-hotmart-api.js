'use strict';

// Conexión de consulta con la API de Hotmart (issue #130). Solo agrega columnas opcionales: sin credenciales cargadas todo
// sigue funcionando con los avisos (webhook) como hasta ahora.
const table = 'teacher_hotmart_connections';
const columns = S => ({
  apiCredentials: S.TEXT,
  apiToken: S.TEXT,
  apiTokenExpiresAt: S.DATE,
  apiStatus: S.STRING(20),
  apiAccount: S.STRING(254),
  apiCheckedAt: S.DATE
});

module.exports = {
  async up(q, S) {
    const existing = await q.describeTable(table);
    for (const [name, type] of Object.entries(columns(S))) {
      if (!existing[name]) await q.addColumn(table, name, { type, allowNull: true });
    }
  },
  async down(q, S) {
    const existing = await q.describeTable(table);
    for (const name of Object.keys(columns(S)).reverse()) if (existing[name]) await q.removeColumn(table, name);
  }
};
