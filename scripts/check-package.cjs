const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({ appOutDir }) => {
  const resources = path.join(appOutDir, 'resources');
  const expected = path.join('app', 'dist-electron', 'server', 'database', 'template.db');
  for (const file of fs.readdirSync(resources, { recursive: true })) {
    if (file === expected) continue;
    const parts = file.split(path.sep);
    if (/\.(db|sqlite|sqlite3)(-wal|-shm|-journal)?$|^\.env($|\.)/i.test(path.basename(file)) ||
        parts.some(p => ['local-data', 'uploads', 'backups', '.test-sandbox'].includes(p))) {
      throw new Error('Unexpected local data in package: ' + file);
    }
  }
  const template = fs.readFileSync(path.join(resources, expected));
  if (!template.equals(fs.readFileSync(path.join(__dirname, '../dist-electron/server/database/template.db')))) {
    throw new Error('Database template differs from the fresh build.');
  }
  for (const name of ['default.js', 'index.js', 'query_engine-windows.dll.node']) {
    fs.accessSync(path.join(resources, 'app/node_modules/.prisma/client', name));
  }
};
