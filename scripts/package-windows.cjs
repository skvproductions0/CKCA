// Prefer electron-builder's matching helper. Some Windows installations only
// have the 32-bit host helper, which can also package an x64 application.
const fs = require('node:fs');
const path = require('node:path');
const bin = path.dirname(require.resolve('app-builder-bin'));
const fallback = path.join(bin, 'win', 'ia32', 'app-builder.exe');
if (process.platform === 'win32' && !process.env.CUSTOM_APP_BUILDER_PATH &&
    !fs.existsSync(path.join(bin, 'win', process.arch, 'app-builder.exe')) && fs.existsSync(fallback)) {
  process.env.CUSTOM_APP_BUILDER_PATH = fallback;
}
process.argv.push('--win');
require('electron-builder/cli.js');
