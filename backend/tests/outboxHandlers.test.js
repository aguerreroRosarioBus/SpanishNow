// Al arrancar, el servidor tiene que saber procesar todos los trabajos en cola, sin esperar a que alguien use una pantalla.
const fs = require('fs');
const path = require('path');

test('cargar la aplicación registra todos los tipos de trabajo, también los correos de clases', () => {
  const dir = path.join(__dirname, '../src/services');
  const outbox = require('../src/services/outbox');
  const topics = new Set(), files = new Set();
  jest.spyOn(outbox, 'register').mockImplementation(topic => {
    topics.add(topic);
    for (const [, file] of new Error().stack.matchAll(/src\/services\/(\w+\.js)/g)) files.add(file);
  });
  require('../src/app');
  expect([...topics]).toContain('email.session');
  // Un archivo que registra trabajos y solo se carga al usarse deja sus trabajos sin atender después de un reinicio.
  const owners = fs.readdirSync(dir).filter(f => f.endsWith('.js') && f !== 'outbox.js' && fs.readFileSync(path.join(dir, f), 'utf8').includes('outbox.register('));
  expect(owners.length).toBeGreaterThan(10);
  expect(owners.filter(f => !files.has(f))).toEqual([]);
});
