import { createHash, randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import path from 'path';
import fs from 'fs';
import { app, dialog, shell } from 'electron';
import {
  createSchoolSnapshot,
  snapshotDatabase,
  getDatabasePath,
  getPrismaClient,
  isDevelopment,
  replaceDatabaseFromBackup,
  validateSqliteBackupFile,
} from '../database/client';
import { createAuditLog } from './auth.service';

export function getDefaultLocalDataPath(): string {
  const testDirOverride = process.env.CKCA_TEST_DATA_DIR?.trim();
  if (testDirOverride) {
    const testLocal = path.resolve(testDirOverride, 'local-data');
    if (!fs.existsSync(testLocal)) fs.mkdirSync(testLocal, { recursive: true });
    return testLocal;
  }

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

export function getLocalDataPath(): string {
  return getDefaultLocalDataPath();
}

export async function resolveLocalDataPath(): Promise<{
  localDataPath: string;
  defaultLocalDataPath: string;
  isCustom: boolean;
}> {
  const defaultPath = path.resolve(getDefaultLocalDataPath());
  if (process.env.CKCA_TEST_DATA_DIR?.trim()) {
    return {
      localDataPath: defaultPath,
      defaultLocalDataPath: defaultPath,
      isCustom: false,
    };
  }
  try {
    const db = getPrismaClient();
    const config = await db.systemConfig.findUnique({ where: { key: 'local_data_path' } });
    const configured = config?.value?.trim();
    if (configured) {
      const resolved = path.resolve(configured);
      if (!fs.existsSync(resolved)) {
        fs.mkdirSync(resolved, { recursive: true });
      }
      return {
        localDataPath: resolved,
        defaultLocalDataPath: defaultPath,
        isCustom: resolved.toLowerCase() !== defaultPath.toLowerCase(),
      };
    }
  } catch {
    // Fall back to default path if DB is not initialized yet
  }
  return {
    localDataPath: defaultPath,
    defaultLocalDataPath: defaultPath,
    isCustom: false,
  };
}

export async function setCustomLocalDataPath(
  folderPath: string | null,
  userId?: string
): Promise<{ localDataPath: string; defaultLocalDataPath: string; isCustom: boolean }> {
  const db = getPrismaClient();
  const trimmed = folderPath?.trim() || '';

  if (!trimmed) {
    await db.systemConfig.deleteMany({ where: { key: 'local_data_path' } });
    const defaultPath = path.resolve(getDefaultLocalDataPath());
    await createAuditLog(
      userId || null,
      'LOCAL_DATA_PATH_RESET',
      'SystemConfig',
      'local_data_path',
      `Reset local JSON data folder to default: ${defaultPath}`
    );
    const { syncLocalDataFoldersNow } = await import('./localDataSync.service');
    await syncLocalDataFoldersNow();
    return {
      localDataPath: defaultPath,
      defaultLocalDataPath: defaultPath,
      isCustom: false,
    };
  }

  const resolved = path.resolve(trimmed);
  if (!fs.existsSync(resolved)) {
    fs.mkdirSync(resolved, { recursive: true });
  }
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new Error('Selected path must be a folder.');
  }
  fs.accessSync(resolved, fs.constants.W_OK);

  await db.systemConfig.upsert({
    where: { key: 'local_data_path' },
    update: { value: resolved, updatedAt: new Date() },
    create: { key: 'local_data_path', value: resolved },
  });

  await createAuditLog(
    userId || null,
    'LOCAL_DATA_PATH_UPDATED',
    'SystemConfig',
    'local_data_path',
    `Updated local JSON data folder to: ${resolved}`
  );

  const { syncLocalDataFoldersNow } = await import('./localDataSync.service');
  await syncLocalDataFoldersNow();

  const defaultPath = path.resolve(getDefaultLocalDataPath());
  return {
    localDataPath: resolved,
    defaultLocalDataPath: defaultPath,
    isCustom: resolved.toLowerCase() !== defaultPath.toLowerCase(),
  };
}

export async function selectLocalDataLocation(): Promise<string | null> {
  const result = await dialog.showOpenDialog({
    title: 'Select Local JSON Data Folder',
    properties: ['openDirectory', 'createDirectory'],
  });
  return result.canceled ? null : result.filePaths[0];
}

export function getUploadsPath(): string {
  const testDirOverride = process.env.CKCA_TEST_DATA_DIR?.trim();
  if (testDirOverride) {
    const testUploads = path.resolve(testDirOverride, 'uploads');
    if (!fs.existsSync(testUploads)) fs.mkdirSync(testUploads, { recursive: true });
    return testUploads;
  }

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

export async function getBackupsPath(schoolId?: string): Promise<string> {
  const base = await backupRoot(schoolId);
  if (!schoolId) return base;
  const folder = path.join(base, 'schools', createHash('sha256').update(schoolId).digest('hex').slice(0, 20));
  fs.mkdirSync(folder, { recursive: true });
  return folder;
}

async function backupRoot(schoolId?: string): Promise<string> {
  const testDirOverride = process.env.CKCA_TEST_DATA_DIR?.trim();
  if (testDirOverride) {
    const testBackups = path.resolve(testDirOverride, 'backups');
    if (!fs.existsSync(testBackups)) fs.mkdirSync(testBackups, { recursive: true });
    return testBackups;
  }

  const db = getPrismaClient();
  const settings = schoolId ? await db.schoolSetting.findFirst({ where: { schoolId } }) : null;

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

export async function getStorageInfo(schoolId?: string): Promise<{
  schoolOnly: boolean;
  databasePath: string;
  uploadsPath: string;
  backupsPath: string;
  localDataPath: string;
  defaultLocalDataPath: string;
  isCustomLocalDataPath: boolean;
}> {
  const localDataInfo = await resolveLocalDataPath();
  const schoolOnly = !!schoolId && await getPrismaClient().school.count() > 1;
  if (schoolOnly) {
    return { schoolOnly, databasePath: '', uploadsPath: '', backupsPath: await getBackupsPath(schoolId),
      localDataPath: '', defaultLocalDataPath: '', isCustomLocalDataPath: false };
  }
  return {
    schoolOnly,
    databasePath: path.resolve(getDatabasePath()),
    uploadsPath: path.resolve(getUploadsPath()),
    backupsPath: path.resolve(await getBackupsPath(schoolId)),
    localDataPath: localDataInfo.localDataPath,
    defaultLocalDataPath: localDataInfo.defaultLocalDataPath,
    isCustomLocalDataPath: localDataInfo.isCustom,
  };
}

function isPathUnderRoot(targetPath: string, rootPath: string): boolean {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedTarget = path.resolve(targetPath);
  const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
  if (process.platform === 'win32') {
    return (
      resolvedTarget.toLowerCase() === resolvedRoot.toLowerCase() ||
      resolvedTarget.toLowerCase().startsWith(prefix.toLowerCase())
    );
  }
  return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(prefix);
}

export async function assertManagedFilePath(filePath: string, allowLocalData = true): Promise<string> {
  if (!filePath || typeof filePath !== 'string' || filePath.includes('\0')) {
    throw new Error('Invalid file path.');
  }
  const resolved = path.resolve(filePath);
  const allowedRoots = [path.resolve(getUploadsPath())];
  if (allowLocalData) {
    const localInfo = await resolveLocalDataPath();
    allowedRoots.push(path.resolve(localInfo.localDataPath));
  }
  if (!allowedRoots.some((root) => isPathUnderRoot(resolved, root))) {
    throw new Error('Access denied: path is outside managed application storage.');
  }
  return resolved;
}

export async function openFolder(folderPath: string, schoolId?: string): Promise<string> {
  if (!folderPath || typeof folderPath !== 'string' || folderPath.includes('\0')) {
    throw new Error('Invalid folder path.');
  }
  const resolved = path.resolve(folderPath);
  const storage = await getStorageInfo(schoolId);
  if (storage.schoolOnly && !isPathUnderRoot(resolved, storage.backupsPath)) {
    throw new Error('Shared storage is only available to the Creator.');
  }
  const allowedRoots = [
    path.resolve(storage.localDataPath),
    path.resolve(storage.uploadsPath),
    path.resolve(storage.backupsPath),
    path.dirname(path.resolve(storage.databasePath)),
  ];
  const isAllowed = allowedRoots.some((root) => isPathUnderRoot(resolved, root))
    || resolved.toLowerCase() === path.resolve(storage.databasePath).toLowerCase();
  if (!isAllowed) {
    throw new Error('Access denied: folder is outside managed storage locations.');
  }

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

    const backupDir = await getBackupsPath();
    if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });

    const date = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(backupDir, `auto-backup-${date}.db`);
    await saveSqliteBackup(backupPath);

    try {
      const { exportFullJsonSnapshot } = await import('./localDataSync.service');
      const jsonBackupPath = path.join(backupDir, `auto-backup-${date}.json`);
      await exportFullJsonSnapshot(jsonBackupPath);
    } catch (error) {
      console.error('Automatic JSON backup failed', error);
    }

    // Keep at most 10 recent auto-backups per extension
    for (const ext of ['.db', '.json']) {
      const autoFiles = fs
        .readdirSync(backupDir)
        .filter(f => /^auto-backup-\d{4}-\d{2}-\d{2}(T[\d-]+Z)?\.(db|json)$/.test(f) && f.endsWith(ext))
        .sort()
        .reverse();
      // Keep the latest successful backup for each of the last ten days.
      const days = new Set<string>();
      for (const oldFile of autoFiles) {
        const day = oldFile.slice('auto-backup-'.length, 'auto-backup-YYYY-MM-DD'.length);
        if (!days.has(day) && days.size < 10) {
          days.add(day);
          continue;
        }
        try {
          const oldPath = path.join(backupDir, oldFile);
          fs.unlinkSync(oldPath);
          if (ext === '.db') {
            for (const dir of [getBackupAssetsDir(oldPath), `${oldPath}.files`]) {
              if (fs.existsSync(dir)) {
                fs.rmSync(dir, { recursive: true, force: true });
              }
            }
          }
        } catch {}
      }
    }

    return backupPath;
  } catch (error) {
    console.error('Automatic backup failed', error);
    return null;
  }
}

function copyDirRecursiveSync(srcDir: string, destDir: string): void {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name);
    const dest = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursiveSync(src, dest);
    } else if (entry.isFile()) {
      fs.copyFileSync(src, dest);
    }
  }
}

function collectFilesRecursive(dirPath: string, results: string[] = []): string[] {
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) collectFilesRecursive(full, results);
    else if (entry.isFile()) results.push(full);
  }
  return results;
}

function getBackupAssetsDir(backupDbPath: string): string {
  return path.join(path.dirname(backupDbPath), '.assets', path.basename(backupDbPath));
}

function resolveExistingBackupAssetsDir(backupDbPath: string): string | null {
  const hiddenAssetsDir = getBackupAssetsDir(backupDbPath);
  if (fs.existsSync(hiddenAssetsDir)) return hiddenAssetsDir;
  const legacySidecar = `${backupDbPath}.files`;
  if (fs.existsSync(legacySidecar)) return legacySidecar;
  return null;
}

function normalizePathKey(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

async function backupUploadAssetsAlongsideDb(backupDbPath: string, db: PrismaClient, scoped: boolean, safety: boolean): Promise<void> {
  const assetsRoot = getBackupAssetsDir(backupDbPath);
  if (fs.existsSync(assetsRoot)) throw new Error('Backup files already exist. Please retry.');
  fs.mkdirSync(assetsRoot, { recursive: true });

  const uploadsRoot = path.resolve(getUploadsPath());
  const uploadsBackupDir = path.join(assetsRoot, 'uploads');
  if (!scoped) copyDirRecursiveSync(uploadsRoot, uploadsBackupDir);
  const missing: string[] = [];
  const [students, teachers, admissions, documents, schools, schoolSettings] = await Promise.all([
    db.student.findMany({ select: { photoPath: true } }),
    db.teacher.findMany({ select: { photoPath: true } }),
    db.admission.findMany({ select: { photoPath: true } }),
    db.document.findMany({ select: { filePath: true } }),
    db.school.findMany({ select: { logoPath: true, faviconPath: true, signaturePath: true, stampPath: true } }),
    db.schoolSetting.findMany({ select: { logoPath: true } }),
  ]);

  const referenced = new Set<string>();
  const addRef = (v: unknown) => {
    if (typeof v !== 'string') return;
    const t = v.trim();
    if (!t || t.startsWith('data:') || t.startsWith('http://') || t.startsWith('https://')) return;
    referenced.add(t);
  };
  for (const s of students) addRef(s.photoPath);
  for (const t of teachers) addRef(t.photoPath);
  for (const a of admissions) addRef(a.photoPath);
  for (const d of documents) addRef(d.filePath);
  for (const sc of schools) {
    addRef(sc.logoPath);
    addRef(sc.faviconPath);
    addRef(sc.signaturePath);
    addRef(sc.stampPath);
  }
  for (const ss of schoolSettings) addRef(ss.logoPath);

  const uploadsPrefix = uploadsRoot + path.sep;
  const manifest: Array<{ originalPath: string; relativePath: string; external?: boolean }> = [];
  const externalDir = path.join(assetsRoot, 'external');
  let extIdx = 0;

  for (const orig of referenced) {
    try {
      const resolved = path.resolve(orig);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        if (!safety) throw new Error('Missing attachment');
        missing.push(orig);
        continue;
      }
      const inUploads = process.platform === 'win32'
        ? resolved.toLowerCase().startsWith(uploadsPrefix.toLowerCase())
        : resolved.startsWith(uploadsPrefix);

      if (inUploads) {
        const rel = path.relative(uploadsRoot, resolved).replace(/\\/g, '/');
        if (scoped) {
          const dest = path.join(uploadsBackupDir, rel);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.copyFileSync(resolved, dest);
        }
        manifest.push({ originalPath: orig, relativePath: rel });
      } else {
        fs.mkdirSync(externalDir, { recursive: true });
        const ext = path.extname(resolved);
        const base = path.basename(resolved, ext);
        const targetName = `${base}-${extIdx++}${ext}`;
        fs.copyFileSync(resolved, path.join(externalDir, targetName));
        manifest.push({ originalPath: orig, relativePath: `restored/${targetName}`, external: true });
      }
    } catch { throw new Error('Missing or unreadable attachment. Check ' + orig); }
  }

  if (missing.length) fs.writeFileSync(path.join(assetsRoot, '_missing.json'), JSON.stringify(missing));
  fs.writeFileSync(path.join(assetsRoot, '_manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
}

// Never overwrite a file still used by the current database during restore.
export function restoreAttachment(relativePath: string, data: Buffer, createdFiles: string[]): string {
  const root = fs.realpathSync(getUploadsPath());
  const parts = relativePath.split(/[\\/]/);
  if (parts.some(p => !p || p === '.' || p === '..' || /[:\0]/.test(p))) {
    throw new Error('Invalid backup attachment path.');
  }
  let dest = path.join(root, ...parts);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (!isPathUnderRoot(fs.realpathSync(path.dirname(dest)), root)) throw new Error('Invalid upload folder.');
  if (fs.existsSync(dest)) {
    if (fs.lstatSync(dest).isFile() && fs.readFileSync(dest).equals(data)) return dest;
    dest = path.join(path.dirname(dest), randomUUID() + path.extname(dest));
  }
  const fd = fs.openSync(dest, 'wx');
  createdFiles.push(dest);
  try { fs.writeFileSync(fd, data); } finally { fs.closeSync(fd); }
  return dest;
}

export async function restoreUploadAssetsFromDbBackup(backupDbPath: string, db: ReturnType<typeof getPrismaClient>, createdFiles: string[]): Promise<void> {
  const assetsRoot = resolveExistingBackupAssetsDir(backupDbPath);
  const schoolSnapshot = await db.systemConfig.findUnique({ where: { key: 'backup_school_id' } });
  if (schoolSnapshot && (!assetsRoot || !fs.existsSync(path.join(assetsRoot, '_manifest.json')))) {
    throw new Error('Missing school backup files. Copy the matching .assets folder alongside the database.');
  }
  const pathMap = new Map<string, string>();

  if (assetsRoot) {
    const folder = path.join(assetsRoot, 'uploads');
    const restored = new Map<string, string>();
    for (const file of collectFilesRecursive(folder)) {
      const relative = path.relative(folder, file);
      restored.set(normalizePathKey(file), restoreAttachment(relative, fs.readFileSync(file), createdFiles));
    }
    const manifestPath = path.join(assetsRoot, '_manifest.json');
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Array<{
        originalPath: string; relativePath: string; external?: boolean;
      }>;
      for (const item of manifest) {
        const dest = item.external
          ? restoreAttachment(item.relativePath, fs.readFileSync(path.join(assetsRoot, 'external', path.basename(item.relativePath))), createdFiles)
          : restored.get(normalizePathKey(path.join(folder, item.relativePath)));
        if (!dest) throw new Error('Missing backup attachment ' + item.relativePath);
        pathMap.set(normalizePathKey(item.originalPath), dest);
      }
    }
  }

  const resolveReplacement = (val: string | null | undefined): string | null => {
    if (!val || val.startsWith('data:') || val.startsWith('http://') || val.startsWith('https://')) return null;
    const mapped = pathMap.get(normalizePathKey(val));
    if (mapped && fs.existsSync(mapped)) {
      return mapped === val ? null : mapped;
    }
    if (!schoolSnapshot && fs.existsSync(val)) return null;
    throw new Error('Missing attachment ' + path.basename(val) + '. Copy the matching .assets folder alongside the database.');
  };

  const [students, teachers, admissions, documents, schools, schoolSettings] = await Promise.all([
    db.student.findMany({ select: { id: true, photoPath: true } }),
    db.teacher.findMany({ select: { id: true, photoPath: true } }),
    db.admission.findMany({ select: { id: true, photoPath: true } }),
    db.document.findMany({ select: { id: true, filePath: true } }),
    db.school.findMany({ select: { id: true, logoPath: true, faviconPath: true, signaturePath: true, stampPath: true } }),
    db.schoolSetting.findMany({ select: { id: true, logoPath: true } }),
  ]);

  for (const s of students) {
    const next = resolveReplacement(s.photoPath);
    if (next) await db.student.update({ where: { id: s.id }, data: { photoPath: next } });
  }
  for (const t of teachers) {
    const next = resolveReplacement(t.photoPath);
    if (next) await db.teacher.update({ where: { id: t.id }, data: { photoPath: next } });
  }
  for (const a of admissions) {
    const next = resolveReplacement(a.photoPath);
    if (next) await db.admission.update({ where: { id: a.id }, data: { photoPath: next } });
  }
  for (const d of documents) {
    const next = resolveReplacement(d.filePath);
    if (next) await db.document.update({ where: { id: d.id }, data: { filePath: next } });
  }
  for (const sc of schools) {
    const updates: Record<string, string> = {};
    const l = resolveReplacement(sc.logoPath); if (l) updates.logoPath = l;
    const f = resolveReplacement(sc.faviconPath); if (f) updates.faviconPath = f;
    const sg = resolveReplacement(sc.signaturePath); if (sg) updates.signaturePath = sg;
    const st = resolveReplacement(sc.stampPath); if (st) updates.stampPath = st;
    if (Object.keys(updates).length > 0) await db.school.update({ where: { id: sc.id }, data: updates });
  }
  for (const ss of schoolSettings) {
    const next = resolveReplacement(ss.logoPath);
    if (next) await db.schoolSetting.update({ where: { id: ss.id }, data: { logoPath: next } });
  }
}

async function withSnapshot<T>(file: string, schoolId: string | undefined, read: (db: PrismaClient) => Promise<T>) {
  if (schoolId) await createSchoolSnapshot(file, schoolId);
  else await snapshotDatabase(file);
  const db = new PrismaClient({ datasources: { db: { url: 'file:' + file.replace(/\\/g, '/') } } });
  try {
    return await read(db);
  } finally {
    await db.$disconnect();
  }
}

export async function saveSqliteBackup(backupPath: string, schoolId?: string, safety = false) {
  if (isPathUnderRoot(backupPath, getUploadsPath())) throw new Error('Choose a backup folder outside uploads.');
  const temp = backupPath + '.' + randomUUID() + '.tmp';
  const assets = getBackupAssetsDir(backupPath);
  if (fs.existsSync(backupPath) || fs.existsSync(assets)) throw new Error('Backup already exists.');
  let assetsMoved = false;
  try {
    await withSnapshot(temp, schoolId, db => backupUploadAssetsAlongsideDb(temp, db, !!schoolId, safety));
    fs.renameSync(getBackupAssetsDir(temp), assets);
    assetsMoved = true;
    fs.renameSync(temp, backupPath);
  } catch (err) {
    if (assetsMoved) {
      fs.rmSync(assets, { recursive: true, force: true });
    }
    throw err;
  } finally {
    fs.rmSync(temp, { force: true });
    fs.rmSync(getBackupAssetsDir(temp), { recursive: true, force: true });
  }
}

function formatBackupTimestamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  return `${date}_${time}-${randomUUID().slice(0, 8)}`;
}

export async function createBackup(
  customPath?: string,
  prefix: string = 'school-backup',
  schoolId?: string
): Promise<string> {
  const backupDir = customPath || await getBackupsPath(schoolId);
  const backupName = `${prefix}-${formatBackupTimestamp()}.db`;
  const backupPath = path.join(backupDir, backupName);

  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
  await saveSqliteBackup(backupPath, schoolId, prefix === 'pre-restore-safety');

  if (prefix !== 'pre-restore-safety') {
    await createAuditLog(null, 'BACKUP', 'Database', undefined, `Backup created: ${backupName}`, schoolId);
  }
  return backupPath;
}

export async function createJsonBackup(
  customPath?: string,
  prefix: string = 'school-backup',
  schoolId?: string
): Promise<string> {
  const backupDir = customPath || await getBackupsPath(schoolId);
  const backupName = `${prefix}-${formatBackupTimestamp()}.json`;
  const backupPath = path.join(backupDir, backupName);

  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
  if (isPathUnderRoot(backupPath, getUploadsPath())) throw new Error('Choose a backup folder outside uploads.');
  const { exportFullJsonSnapshot } = await import('./localDataSync.service');
  if (schoolId) {
    const temp = backupPath + '.' + randomUUID() + '.tmp';
    try {
      await withSnapshot(temp, schoolId, db => exportFullJsonSnapshot(backupPath, db, true));
    } finally {
      fs.rmSync(temp, { force: true });
    }
  } else {
    await exportFullJsonSnapshot(backupPath);
  }

  await createAuditLog(null, 'BACKUP_JSON', 'Database', undefined, `Saved JSON backup ${backupName}`, schoolId);
  return backupPath;
}

export async function restoreBackup(backupPath: string, schoolId?: string): Promise<void> {
  let targetBackupPath = backupPath;
  if (targetBackupPath.toLowerCase().endsWith('.db.files') && fs.existsSync(targetBackupPath) && fs.statSync(targetBackupPath).isDirectory()) {
    const candidateDb = targetBackupPath.slice(0, -'.files'.length);
    if (fs.existsSync(candidateDb) && fs.statSync(candidateDb).isFile()) {
      targetBackupPath = candidateDb;
    }
  }

  const isJsonBackup = targetBackupPath.toLowerCase().endsWith('.json');
  const { validateJsonBackupFile, restoreFullJsonSnapshot, syncLocalDataFoldersNow, flushPendingLocalDataSync } =
    await import('./localDataSync.service');

  const payload = isJsonBackup ? validateJsonBackupFile(targetBackupPath) : null;
  if (!payload) {
    validateSqliteBackupFile(targetBackupPath);
  }

  await flushPendingLocalDataSync();
  // Use distinct timestamped prefix so safety backup never overwrites the target backup file
  const safetyBackup = await createBackup(undefined, 'pre-restore-safety', schoolId);
  console.log('Safety backup created:', safetyBackup);

  if (payload) {
    await replaceDatabaseFromBackup(safetyBackup, (db, files) => restoreFullJsonSnapshot(payload, db, files), schoolId);
  } else {
    await replaceDatabaseFromBackup(targetBackupPath, (db, files) => restoreUploadAssetsFromDbBackup(targetBackupPath, db, files), schoolId);
  }

  try {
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
      `Database restored from ${isJsonBackup ? 'JSON' : 'SQLite'} backup: ${path.basename(targetBackupPath)}`, schoolId
    );
  } catch {
    // Non-fatal if restored DB audit log table differs
  }
}

export async function selectBackupFile(schoolId?: string): Promise<string | null> {
  let defaultPath: string | undefined;
  try {
    defaultPath = await getBackupsPath(schoolId);
  } catch { /* ignore */ }
  const result = await dialog.showOpenDialog({
    title: 'Select Backup File',
    defaultPath,
    filters: [
      { name: 'School Backups (JSON & SQLite)', extensions: ['json', 'db'] },
      { name: 'JSON Backup', extensions: ['json'] },
      { name: 'SQLite Database Backup', extensions: ['db'] },
    ],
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
 * Opens a managed file with the system default application (e.g. Adobe Acrobat, Microsoft Word, Photos)
 */
export async function openFile(filePath: string): Promise<string> {
  const resolved = await assertManagedFilePath(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error('File does not exist on disk.');
  }
  const err = await shell.openPath(resolved);
  if (err) throw new Error(err);
  return 'OK';
}

/**
 * Reads a managed local file from disk and returns its data URL (base64) so it can be previewed in iframes/img tags.
 */
export async function readFileAsDataUrl(filePath: string): Promise<string> {
  if (typeof filePath === 'string' && filePath.startsWith('data:')) return filePath;
  const resolved = await assertManagedFilePath(filePath);
  if (!fs.existsSync(resolved)) throw new Error('File not found on disk.');
  const buffer = fs.readFileSync(resolved);
  const ext = path.extname(resolved).toLowerCase();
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
