import { app, BrowserWindow, shell, protocol, net } from 'electron';
import path from 'path';
import { registerIpcHandlers, cleanupSession } from './ipc';
import { initializeDatabase, disconnectDatabase } from '../../server/database/client';
import { scheduleLocalDataSync, flushPendingLocalDataSync } from '../../server/services/localDataSync.service';
import { autoBackupIfEnabled, assertManagedFilePath } from '../../server/services/file.service';

let mainWindow: BrowserWindow | null = null;

const isDev = process.env.NODE_ENV === 'development';

async function createWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'School Management System',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
    show: true,
    autoHideMenuBar: !isDev,
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('destroyed', () => {
    cleanupSession(mainWindow!.webContents.id);
  });

  if (isDev) {
    await mainWindow.loadURL('http://localhost:5173');
  } else {
    await mainWindow.loadFile(path.join(app.getAppPath(), 'dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

import { pathToFileURL } from 'url';

// Register a safe custom protocol to serve uploaded files.
// Usage in renderer: <img src="localfile:///C:/path/to/file.jpg" />
protocol.registerSchemesAsPrivileged([
  { scheme: 'localfile', privileges: { secure: true, standard: false, supportFetchAPI: true, bypassCSP: true, corsEnabled: true } },
]);

app.whenReady().then(async () => {
  // Serve local filesystem files via localfile:// protocol (restricted to managed app storage)
  protocol.handle('localfile', async (request) => {
    try {
      let rawPath = request.url.replace(/^localfile:\/{2,3}/i, '');
      rawPath = decodeURIComponent(rawPath);
      if (process.platform === 'win32') {
        if (/^\/[a-zA-Z]:/.test(rawPath)) {
          rawPath = rawPath.slice(1);
        } else if (/^[a-zA-Z]\//.test(rawPath)) {
          // Restore drive-letter colon if Chromium parsed C: as host:port and stripped ':'
          rawPath = `${rawPath[0]}:${rawPath.slice(1)}`;
        }
      }
      const safePath = await assertManagedFilePath(rawPath, true);
      return net.fetch(pathToFileURL(safePath).toString());
    } catch (e) {
      console.error('Blocked or failed localfile fetch:', e);
      return new Response('Access denied or file not found', { status: 403 });
    }
  });

  await initializeDatabase();
  scheduleLocalDataSync();
  registerIpcHandlers();
  await createWindow();

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      await createWindow();
    }
  });
});

let shutdownDone = false;
async function gracefulShutdown(): Promise<void> {
  if (shutdownDone) return;
  shutdownDone = true;
  await flushPendingLocalDataSync().catch(() => {});
  await autoBackupIfEnabled();
  await disconnectDatabase();
}

app.on('window-all-closed', async () => {
  await gracefulShutdown();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', async () => {
  await gracefulShutdown();
});

export { mainWindow };
