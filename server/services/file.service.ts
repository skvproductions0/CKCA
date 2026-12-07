import path from 'path';
import fs from 'fs';
import { app, dialog, shell } from 'electron';
import {
  checkpointDatabaseWal,
  getDatabasePath,
  getPrismaClient,
  isDevelopment,
  replaceDatabaseFromBackup,
  validateSqliteBackupFile,
} from '../database/client';
import { createAuditLog } from './auth.service';

export function getLocalDataPath(): string {
  let base: string;
  try {
    base = isDevelopment() || !app || !app.getPath
      ? path.join(process.cwd(), 'local-data')
      : path.join(app.getPath('userData'), 'local-data');
  } catch {
    base = path.join(process.cwd(), 'local-data');
  }
  if (!fs.existsSync(base)) fs.mkdirSync(base, { recursive: true });
  return base;
}

export function getUploadsPath(): string {
  const isDev = process.env.NODE_ENV === 'development';
  let base: string;
  try {
    base = isDev || !app || !app.getPath
      ? path.join(process.cwd(), 'uploads')
      : path.join(app.getPath('userData'), 'uploads');
  } catch {
    base = path.join(process.cwd(), 'uploads');
  }
  if (!fs.existsSync(base)) fs.mkdirSync(base, { recursive: true });
  return base;
}

export async function getBackupsPath(): Promise<string> {
  const db = getPrismaClient();
  const settings = await db.schoolSetting.findFirst();

  if (settings?.backupLocation && fs.existsSync(settings.backupLocation)) {
    return settings.backupLocation;
  }

  const isDev = process.env.NODE_ENV === 'development';
  let base: string;
  try {
    base = isDev || !app || !app.getPath
      ? path.join(process.cwd(), 'backups')
      : path.join(app.getPath('userData'), 'backups');
  } catch {
    base = path.join(process.cwd(), 'backups');
  }
  if (!fs.existsSync(base)) fs.mkdirSync(base, { recursive: true });
  return base;
}

function getSanitizedUploadDir(subfolder: string): string {
  const uploadsPath = path.resolve(getUploadsPath());
  const sanitized = (subfolder || 'misc').replace(/\0/g, '').replace(/^[\\/]+/, '');
  const targetDir = path.resolve(uploadsPath, sanitized);
  if (targetDir !== uploadsPath && !targetDir.startsWith(uploadsPath + path.sep)) {
    throw new Error('Invalid subfolder path traversal detected.');
  }
  return targetDir;
}

export async function saveFile(
  buffer: Buffer,
  filename: string,
  subfolder: string
): Promise<string> {
  const dir = getSanitizedUploadDir(subfolder);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const ext = path.extname(filename);
  const baseName = path.basename(filename, ext);
  const uniqueName = `${baseName}-${Date.now()}${ext}`;
  const filePath = path.join(dir, uniqueName);

  fs.writeFileSync(filePath, buffer);
  return filePath;
}

export async function deleteFile(filePath: string): Promise<void> {
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
}

/**
 * Safely deletes a file only if it resides inside the app's managed uploads directory.
 */
export function deleteManagedUploadFile(filePath?: string | null): void {
  if (!filePath || filePath.startsWith('data:') || filePath.startsWith('http')) return;
  try {
    const uploadsRoot = path.resolve(getUploadsPath());
    const resolved = path.resolve(filePath);
    if (resolved.startsWith(uploadsRoot) && fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch {
    // non-fatal cleanup
  }
}

export async function getStorageInfo(): Promise<{
  databasePath: string;
  uploadsPath: string;
  backupsPath: string;
  localDataPath: string;
}> {
  return {
    databasePath: path.resolve(getDatabasePath()),
    uploadsPath: path.resolve(getUploadsPath()),
    backupsPath: path.resolve(await getBackupsPath()),
    localDataPath: path.resolve(getLocalDataPath()),
  };
}

export async function openFolder(folderPath: string): Promise<string> {
  const resolved = path.resolve(folderPath);
  const target = fs.existsSync(resolved) && fs.statSync(resolved).isFile()
    ? path.dirname(resolved)
    : resolved;
  if (!fs.existsSync(target)) {
    fs.mkdirSync(target, { recursive: true });
  }
  const err = await shell.openPath(target);
  if (err) throw new Error(err);
  return 'OK';
}

export async function autoBackupIfEnabled(): Promise<string | null> {
  try {
    const db = getPrismaClient();
    const settings = await db.schoolSetting.findFirst();
    if (settings && !settings.autoBackupEnabled) return null;

    const dbPath = getDatabasePath();
    if (!fs.existsSync(dbPath)) return null;

    await checkpointDatabaseWal();
    const backupDir = await getBackupsPath();
    if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });

    const date = new Date().toISOString().split('T')[0];
    const backupPath = path.join(backupDir, `auto-backup-${date}.db`);
    fs.copyFileSync(dbPath, backupPath);

    // Keep at most 10 recent auto-backups
    const autoFiles = fs
      .readdirSync(backupDir)
      .filter((f) => f.startsWith('auto-backup-') && f.endsWith('.db'))
      .sort()
      .reverse();
    for (const oldFile of autoFiles.slice(10)) {
      try {
        fs.unlinkSync(path.join(backupDir, oldFile));
      } catch {}
    }

    return backupPath;
  } catch {
    return null;
  }
}

function formatBackupTimestamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  return `${date}_${time}`;
}

export async function createBackup(
  customPath?: string,
  prefix: string = 'school-backup'
): Promise<string> {
  await checkpointDatabaseWal();
  const dbPath = getDatabasePath();
  const backupDir = customPath || await getBackupsPath();
  const backupName = `${prefix}-${formatBackupTimestamp()}.db`;
  const backupPath = path.join(backupDir, backupName);

  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
  fs.copyFileSync(dbPath, backupPath);

  await createAuditLog(null, 'BACKUP', 'Database', undefined, `Backup created: ${backupName}`);
  return backupPath;
}

export async function restoreBackup(backupPath: string): Promise<void> {
  validateSqliteBackupFile(backupPath);

  // Use distinct timestamped prefix so safety backup never overwrites the target backup file
  const safetyBackup = await createBackup(undefined, 'pre-restore-safety');
  console.log('Safety backup created:', safetyBackup);

  await replaceDatabaseFromBackup(backupPath);

  try {
    const { syncLocalDataFoldersNow } = await import('./localDataSync.service');
    await syncLocalDataFoldersNow();
  } catch {
    // Non-fatal if local folder sync fails post-restore
  }

  try {
    await createAuditLog(
      null,
      'BACKUP_RESTORE',
      'Database',
      undefined,
      `Database restored from: ${path.basename(backupPath)}`
    );
  } catch {
    // Non-fatal if restored DB audit log table differs
  }
}

export async function selectBackupFile(): Promise<string | null> {
  const result = await dialog.showOpenDialog({
    title: 'Select Backup File',
    filters: [{ name: 'Database Backup', extensions: ['db'] }],
    properties: ['openFile'],
  });
  return result.canceled ? null : result.filePaths[0];
}

export async function selectBackupLocation(): Promise<string | null> {
  const result = await dialog.showOpenDialog({
    title: 'Select Backup Location',
    properties: ['openDirectory', 'createDirectory'],
  });
  return result.canceled ? null : result.filePaths[0];
}

export async function selectFile(filters?: { name: string; extensions: string[] }[]): Promise<string | null> {
  const result = await dialog.showOpenDialog({
    title: 'Select File',
    filters: filters || [{ name: 'All Files', extensions: ['*'] }],
    properties: ['openFile'],
  });
  return result.canceled ? null : result.filePaths[0];
}

/**
 * Copies a file from any location into the app's managed uploads folder.
 * Returns the destination path (inside uploads/).
 */
export async function copyFileToUploads(srcPath: string, subfolder: string): Promise<string> {
  const dir = getSanitizedUploadDir(subfolder);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const ext = path.extname(srcPath);
  const baseName = path.basename(srcPath, ext).replace(/[^a-zA-Z0-9_-]/g, '_');
  const uniqueName = `${baseName}-${Date.now()}${ext}`;
  const destPath = path.join(dir, uniqueName);

  fs.copyFileSync(srcPath, destPath);
  return destPath;
}

/**
 * Opens a file with the system default application (e.g. Adobe Acrobat, Microsoft Word, Photos)
 */
export async function openFile(filePath: string): Promise<string> {
  if (!fs.existsSync(filePath)) {
    throw new Error('File does not exist on disk.');
  }
  const err = await shell.openPath(filePath);
  if (err) throw new Error(err);
  return 'OK';
}

/**
 * Reads a local file from disk and returns its data URL (base64) so it can be previewed in iframes/img tags.
 */
export async function readFileAsDataUrl(filePath: string): Promise<string> {
  if (filePath.startsWith('data:')) return filePath;
  if (!fs.existsSync(filePath)) throw new Error('File not found on disk.');
  const buffer = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mimeTypes: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };
  const mime = mimeTypes[ext] || 'application/octet-stream';
  return `data:${mime};base64,${buffer.toString('base64')}`;
}
