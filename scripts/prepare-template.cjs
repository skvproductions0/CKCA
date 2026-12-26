// Build an empty SQLite database strictly from the schema. Never package a working database.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'dist-electron', 'server', 'database');
fs.mkdirSync(out, { recursive: true });
const dir = fs.mkdtempSync(path.join(out, 'schema-'));
try {
  const schema = path.join(dir, 'schema.prisma');
  const empty = path.join(dir, 'template.db');
  fs.copyFileSync(path.join(root, 'prisma', 'schema.prisma'), schema);
  fs.writeFileSync(empty, '', { flag: 'wx' });
  execFileSync(process.execPath, [require.resolve('prisma'), 'db', 'push', '--skip-generate', '--schema', schema], {
    cwd: dir,
    env: { ...process.env, DATABASE_URL: 'file:./template.db', CHECKPOINT_DISABLE: '1' },
    stdio: 'inherit',
  });
  if (!fs.statSync(empty).size) throw new Error('Empty schema was not generated.');
  fs.renameSync(empty, path.join(out, 'template.db'));
} finally {
  fs.rmSync(dir, { force: true, recursive: true });
}
