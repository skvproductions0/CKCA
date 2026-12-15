const { spawn } = require('child_process');
const path = require('path');

const electronExe = require(path.join(__dirname, '..', 'node_modules', 'electron'));
const env = { ...process.env, NODE_ENV: 'development' };
delete env.ELECTRON_RUN_AS_NODE;

console.log('[electron] Launching desktop window...');
const child = spawn(electronExe, ['.'], {
  cwd: path.join(__dirname, '..'),
  env,
  stdio: 'inherit',
});

child.on('error', (err) => {
  console.error('[electron] Failed to start:', err);
  process.exit(1);
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
