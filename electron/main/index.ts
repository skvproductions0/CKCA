import { app, BrowserWindow, dialog, shell, protocol, net } from 'electron';
import path from 'path';
import { registerIpcHandlers, cleanupSession, finishPendingRequests, runScheduledBackup, sealDatabaseOnQuitIfEnabled, stopLanServerOnQuit } from './ipc';
import { initializeDatabase, disconnectDatabase } from '../../server/database/client';
import { scheduleLocalDataSync, flushPendingLocalDataSync } from '../../server/services/localDataSync.service';
import { autoBackupIfEnabled, assertManagedFilePath } from '../../server/services/file.service';
import { unsealDatabaseAtStartup } from '../../server/services/security.service';

let mainWindow: BrowserWindow | null = null;

const isDev = process.env.NODE_ENV === 'development';

async function createWindow(): Promise<void> {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'CK Career Academy — School Management System',
    backgroundColor: '#f8fafc',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
    show: false,
    autoHideMenuBar: !isDev,
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const windowId = mainWindow.webContents.id;
  mainWindow.webContents.on('destroyed', () => {
    cleanupSession(windowId);
  });

  if (isDev) {
    await mainWindow.loadURL('http://localhost:5173');
  } else {
    await mainWindow.loadFile(path.join(app.getAppPath(), 'dist/index.html'));
  }

  if (!mainWindow.isDestroyed() && !mainWindow.isVisible()) {
    mainWindow.show();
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

  try {
    const vaultState = unsealDatabaseAtStartup();
    if (vaultState.needsRecoveryKey) {
      dialog.showErrorBox(
        'Encrypted Database Locked',
        'The encrypted database vault could not be unlocked automatically on this Windows profile. Restore from a Recovery Key or contact the system owner.'
      );
      app.quit();
      return;
    }
  } catch (err) {
    dialog.showErrorBox(
      'Database Recovery Required',
      err instanceof Error ? err.message : 'Unable to unlock the encrypted database vault.'
    );
    app.quit();
    return;
  }

  try {
    await initializeDatabase();
    scheduleLocalDataSync();
    registerIpcHandlers();
    await createWindow();
    void runScheduledBackup();
    const backupTimer = setInterval(() => void runScheduledBackup(), 60_000);
    app.once('before-quit', () => clearInterval(backupTimer));
  } catch (err) {
    console.error('Fatal startup error:', err);
    dialog.showErrorBox(
      'Application Startup Failed',
      err instanceof Error ? err.message : 'Unable to initialize the local database.'
    );
    app.quit();
    return;
  }

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      await createWindow();
    }
  });
});

let shutdownStarted = false;
let shutdownDone = false;

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Electron does not await an async before-quit handler. Resume quitting only
// after outstanding writes, folder sync and the automatic backup finish.
app.on('before-quit', event => {
  if (shutdownDone) return;
  event.preventDefault();
  if (shutdownStarted) return;
  shutdownStarted = true;
  void finishPendingRequests()
    .then(() => stopLanServerOnQuit())
    .then(() => flushPendingLocalDataSync().catch(err => console.error('Folder sync failed', err)))
    .then(() => autoBackupIfEnabled())
    .finally(() => disconnectDatabase())
    .then(() => sealDatabaseOnQuitIfEnabled())
    .catch(err => console.error('Shutdown failed', err))
    .finally(() => {
      shutdownDone = true;
      app.quit();
    });
});

export { mainWindow };
