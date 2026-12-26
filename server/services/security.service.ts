import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFileSync } from 'child_process';
import { dialog, safeStorage } from 'electron';
import {
  getDatabasePath,
  getPrismaClient,
  replaceDatabaseFromBackup,
  validateSqliteBackupFile,
} from '../database/client';
import {
  createAuditLog,
  createCreatorAuditLog,
  hashPassword,
  verifyPassword,
  validatePasswordStrength,
  assertNotRateLimited,
  recordFailedAuthAttempt,
  clearFailedAuthAttempts,
} from './auth.service';
import { createBackup, getBackupsPath, getUploadsPath } from './file.service';
import {
  exportFullJsonSnapshot,
  flushPendingLocalDataSync,
  restoreFullJsonSnapshot,
  validateJsonBackupFile,
  type JsonBackupPayload,
} from './localDataSync.service';

// ==================== CONSTANTS & FORMATS ====================

const ENCRYPTED_BACKUP_MAGIC = Buffer.from('CKCABAK1', 'ascii'); // 8 bytes
const DB_VAULT_MAGIC = Buffer.from('CKCAENC1', 'ascii'); // 8 bytes
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keyLen: 32 };
const GCM_IV_LEN = 12;
const GCM_TAG_LEN = 16;
const SALT_LEN = 32;
const VALID_LOCK_TIMEOUTS = [1, 5, 10, 15, 30] as const;

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // excludes confusing 0/O/1/I

export interface EncryptedBackupHeader {
  version: 1;
  kdf: 'scrypt';
  N: number;
  r: number;
  p: number;
  salt: string; // base64
  iv: string; // base64
  tag: string; // base64
  payloadFormat: 'ckca-json-backup';
  scope: 'school' | 'system';
  schoolId: string | null;
  schoolCode: string | null;
  createdAt: string;
  plainSizeBytes: number;
  plainSha256: string;
}

export interface DbVaultConfig {
  enabled: boolean;
  algorithm: 'aes-256-gcm';
  vaultPath: string;
  createdAt: string;
  lastSealedAt: string | null;
  dpapiProtected: boolean;
  dpapiKeyBase64: string | null;
  recoveryKeyWrap: {
    salt: string;
    iv: string;
    tag: string;
    ciphertext: string;
    N: number;
    r: number;
    p: number;
  };
}

export interface RemovableDriveInfo {
  driveLetter: string;
  mountPath: string;
  label: string;
  freeBytes: number;
  totalBytes: number;
  freeFormatted: string;
  totalFormatted: string;
}

export interface ScreenLockSettings {
  enabled: boolean;
  timeoutMinutes: number;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function randomCode(groups: number, groupLen = 4): string {
  const bytes = crypto.randomBytes(groups * groupLen);
  const parts: string[] = [];
  for (let g = 0; g < groups; g++) {
    let chunk = '';
    for (let i = 0; i < groupLen; i++) {
      chunk += RECOVERY_ALPHABET[bytes[g * groupLen + i] % RECOVERY_ALPHABET.length];
    }
    parts.push(chunk);
  }
  return parts.join('-');
}

function normalizeCode(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function deriveKey(password: string, salt: Buffer, N = SCRYPT_PARAMS.N, r = SCRYPT_PARAMS.r, p = SCRYPT_PARAMS.p): Buffer {
  return crypto.scryptSync(password, salt, SCRYPT_PARAMS.keyLen, { N, r, p, maxmem: 64 * 1024 * 1024 });
}

function validateSecurityPassword(password: unknown, label = 'Backup password'): string {
  const validated = validatePasswordStrength(password, label);
  if (validated.trim().length < 10) {
    throw new Error(`${label} must be at least 10 characters.`);
  }
  return validated;
}

function timestampForFile(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}-${crypto.randomUUID().slice(0, 8)}`;
}

// ==================== 1. PASSWORD-PROTECTED BACKUPS (.ckcabak) ====================

export function encryptBufferWithPassword(
  plainBuffer: Buffer,
  password: string,
  meta: { scope: 'school' | 'system'; schoolId: string | null; schoolCode: string | null }
): Buffer {
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(GCM_IV_LEN);
  const key = deriveKey(password, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  key.fill(0);

  const header: EncryptedBackupHeader = {
    version: 1,
    kdf: 'scrypt',
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    payloadFormat: 'ckca-json-backup',
    scope: meta.scope,
    schoolId: meta.schoolId,
    schoolCode: meta.schoolCode,
    createdAt: new Date().toISOString(),
    plainSizeBytes: plainBuffer.length,
    plainSha256: crypto.createHash('sha256').update(plainBuffer).digest('hex'),
  };

  const headerBytes = Buffer.from(JSON.stringify(header), 'utf8');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(headerBytes.length, 0);
  return Buffer.concat([ENCRYPTED_BACKUP_MAGIC, lenBuf, headerBytes, ciphertext]);
}

export function decryptBufferWithPassword(
  encryptedBuffer: Buffer,
  password: string
): { header: EncryptedBackupHeader; plainBuffer: Buffer } {
  if (!encryptedBuffer || encryptedBuffer.length < ENCRYPTED_BACKUP_MAGIC.length + 4) {
    throw new Error('Selected file is not a valid encrypted CKCA backup.');
  }
  const magic = encryptedBuffer.subarray(0, ENCRYPTED_BACKUP_MAGIC.length);
  if (!magic.equals(ENCRYPTED_BACKUP_MAGIC)) {
    throw new Error('Selected file is not a valid encrypted CKCA backup.');
  }
  const headerLen = encryptedBuffer.readUInt32BE(ENCRYPTED_BACKUP_MAGIC.length);
  const headerStart = ENCRYPTED_BACKUP_MAGIC.length + 4;
  const headerEnd = headerStart + headerLen;
  if (headerLen <= 0 || headerLen > 65536 || headerEnd >= encryptedBuffer.length) {
    throw new Error('Encrypted backup header is damaged or truncated.');
  }

  let header: EncryptedBackupHeader;
  try {
    header = JSON.parse(encryptedBuffer.subarray(headerStart, headerEnd).toString('utf8'));
  } catch {
    throw new Error('Encrypted backup header could not be parsed.');
  }
  if (header.version !== 1 || header.kdf !== 'scrypt' || !header.salt || !header.iv || !header.tag) {
    throw new Error('Unsupported encrypted backup format.');
  }

  const salt = Buffer.from(header.salt, 'base64');
  const iv = Buffer.from(header.iv, 'base64');
  const tag = Buffer.from(header.tag, 'base64');
  if (salt.length !== SALT_LEN || iv.length !== GCM_IV_LEN || tag.length !== GCM_TAG_LEN) {
    throw new Error('Encrypted backup parameters are invalid.');
  }

  const key = deriveKey(password, salt, header.N, header.r, header.p);
  const ciphertext = encryptedBuffer.subarray(headerEnd);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plainBuffer = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const sha256 = crypto.createHash('sha256').update(plainBuffer).digest('hex');
    if (sha256 !== header.plainSha256) {
      throw new Error('Backup integrity check failed.');
    }
    return { header, plainBuffer };
  } catch {
    throw new Error('Incorrect backup password or corrupted backup file.');
  } finally {
    key.fill(0);
  }
}

export function isEncryptedBackupFile(filePath: string): boolean {
  if (!filePath || !fs.existsSync(filePath)) return false;
  const fd = fs.openSync(filePath, 'r');
  try {
    const head = Buffer.alloc(ENCRYPTED_BACKUP_MAGIC.length);
    const bytesRead = fs.readSync(fd, head, 0, head.length, 0);
    return bytesRead === head.length && head.equals(ENCRYPTED_BACKUP_MAGIC);
  } finally {
    fs.closeSync(fd);
  }
}

export function inspectEncryptedBackupHeader(filePath: string): {
  scope: 'school' | 'system';
  schoolCode: string | null;
  createdAt: string;
  plainSizeBytes: number;
} {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 12 || !buf.subarray(0, 8).equals(ENCRYPTED_BACKUP_MAGIC)) {
    throw new Error('Selected file is not an encrypted CKCA backup (.ckcabak).');
  }
  const len = buf.readUInt32BE(8);
  const header = JSON.parse(buf.subarray(12, 12 + len).toString('utf8')) as EncryptedBackupHeader;
  return {
    scope: header.scope,
    schoolCode: header.schoolCode,
    createdAt: header.createdAt,
    plainSizeBytes: header.plainSizeBytes,
  };
}

export async function createEncryptedBackup(
  password: string,
  options: { customDir?: string; prefix?: string; schoolId?: string; userId?: string | null } = {}
): Promise<{ backupPath: string; filename: string; sizeBytes: number; sizeFormatted: string; sha256: string }> {
  const validPassword = validateSecurityPassword(password, 'Backup password');
  const db = getPrismaClient();
  const school = options.schoolId
    ? await db.school.findUnique({ where: { id: options.schoolId }, select: { id: true, code: true } })
    : null;
  if (options.schoolId && !school) {
    throw new Error('School not found.');
  }

  const backupDir = options.customDir ? path.resolve(options.customDir) : await getBackupsPath(options.schoolId);
  fs.mkdirSync(backupDir, { recursive: true });
  const uploadsRoot = path.resolve(getUploadsPath());
  if (backupDir.toLowerCase().startsWith(uploadsRoot.toLowerCase())) {
    throw new Error('Choose a backup folder outside uploads.');
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ckca-encbak-'));
  const tmpJson = path.join(tmpDir, 'snapshot.json');
  const tmpDb = path.join(tmpDir, 'snapshot.db');
  try {
    if (options.schoolId) {
      const { createSchoolSnapshot } = await import('../database/client');
      const { PrismaClient } = await import('@prisma/client');
      await createSchoolSnapshot(tmpDb, options.schoolId);
      const snapDb = new PrismaClient({ datasources: { db: { url: 'file:' + tmpDb.replace(/\\/g, '/') } } });
      try {
        await exportFullJsonSnapshot(tmpJson, snapDb, true);
      } finally {
        await snapDb.$disconnect();
      }
    } else {
      await exportFullJsonSnapshot(tmpJson);
    }

    const plainBytes = fs.readFileSync(tmpJson);
    const encrypted = encryptBufferWithPassword(plainBytes, validPassword, {
      scope: school ? 'school' : 'system',
      schoolId: school?.id || null,
      schoolCode: school?.code || null,
    });
    const sha256 = crypto.createHash('sha256').update(encrypted).digest('hex');

    const safePrefix = (options.prefix || (school ? 'school-encrypted' : 'system-encrypted')).replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `${safePrefix}-${timestampForFile()}.ckcabak`;
    const backupPath = path.join(backupDir, filename);
    const tempOut = `${backupPath}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tempOut, encrypted);
      fs.renameSync(tempOut, backupPath);
    } finally {
      fs.rmSync(tempOut, { force: true });
    }

    const msg = `Created encrypted backup "${filename}" (${formatBytes(encrypted.length)})`;
    if (options.schoolId) {
      await createAuditLog(options.userId || null, 'ENCRYPTED_BACKUP_CREATED', 'Database', undefined, msg, options.schoolId);
    } else if (options.userId) {
      await createCreatorAuditLog(options.userId, 'ENCRYPTED_BACKUP_CREATED', 'Database', undefined, msg);
    }

    return {
      backupPath,
      filename,
      sizeBytes: encrypted.length,
      sizeFormatted: formatBytes(encrypted.length),
      sha256,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function restoreEncryptedBackup(
  filePath: string,
  password: string,
  options: { schoolId?: string; userId?: string | null; creatorPassword?: string } = {}
): Promise<{ safetyBackupPath: string; restoredFrom: string }> {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('Selected encrypted backup file does not exist.');
  }
  const rateKey = `enc-restore:${options.userId || 'anon'}`;
  assertNotRateLimited(rateKey);

  // For Creator full-system restore, also verify Creator root password
  if (!options.schoolId && options.creatorPassword !== undefined) {
    const db = getPrismaClient();
    const creator = options.userId
      ? await db.creatorAccount.findUnique({ where: { id: options.userId } })
      : null;
    if (!creator || !(await verifyPassword(options.creatorPassword, creator.passwordHash))) {
      recordFailedAuthAttempt(rateKey);
      throw new Error('Invalid Creator password. Restore cancelled.');
    }
  }

  let decrypted: { header: EncryptedBackupHeader; plainBuffer: Buffer };
  try {
    const raw = fs.readFileSync(filePath);
    decrypted = decryptBufferWithPassword(raw, password);
  } catch (err) {
    recordFailedAuthAttempt(rateKey);
    throw err;
  }
  clearFailedAuthAttempts(rateKey);

  if (options.schoolId && decrypted.header.scope !== 'school') {
    throw new Error('This is a full-system encrypted backup. Restore it from the Creator console.');
  }
  if (!options.schoolId && decrypted.header.scope === 'school') {
    throw new Error('This is a single-school encrypted backup. Restore it from that school’s Backup & Restore page.');
  }
  if (options.schoolId && decrypted.header.schoolId && decrypted.header.schoolId !== options.schoolId) {
    throw new Error('This encrypted backup belongs to a different school.');
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ckca-encres-'));
  const tmpJson = path.join(tmpDir, 'payload.json');
  try {
    fs.writeFileSync(tmpJson, decrypted.plainBuffer);
    const payload: JsonBackupPayload = validateJsonBackupFile(tmpJson);

    await flushPendingLocalDataSync();
    const safetyBackupPath = await createBackup(undefined, 'pre-restore-safety', options.schoolId);

    await replaceDatabaseFromBackup(
      safetyBackupPath,
      (db, files) => restoreFullJsonSnapshot(payload, db, files),
      options.schoolId
    );

    const msg = `Restored encrypted backup: ${path.basename(filePath)}`;
    try {
      if (options.schoolId) {
        await createAuditLog(options.userId || null, 'ENCRYPTED_BACKUP_RESTORED', 'Database', undefined, msg, options.schoolId);
      } else if (options.userId) {
        await createCreatorAuditLog(options.userId, 'ENCRYPTED_BACKUP_RESTORED', 'Database', undefined, msg);
      }
    } catch {
      // non-fatal audit failure post-restore
    }

    return { safetyBackupPath, restoredFrom: path.basename(filePath) };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function selectEncryptedBackupFile(): Promise<string | null> {
  let defaultPath: string | undefined;
  try {
    defaultPath = await getBackupsPath();
  } catch { /* ignore */ }
  const result = await dialog.showOpenDialog({
    title: 'Select Encrypted Backup (.ckcabak)',
    defaultPath,
    filters: [{ name: 'CKCA Encrypted Backup', extensions: ['ckcabak'] }],
    properties: ['openFile'],
  });
  return result.canceled ? null : result.filePaths[0];
}

// ==================== 2. PENDRIVE / REMOVABLE USB BACKUP ====================

export function detectRemovableDrives(): RemovableDriveInfo[] {
  if (process.platform !== 'win32') return [];
  try {
    const script =
      "Get-CimInstance Win32_LogicalDisk -Filter \"DriveType=2\" | Select-Object DeviceID, VolumeName, FreeSpace, Size | ConvertTo-Json -Compress";
    const stdout = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8', timeout: 8000, windowsHide: true }
    ).trim();
    if (!stdout) return [];
    const parsed = JSON.parse(stdout);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list
      .filter((d) => d && d.DeviceID)
      .map((d) => {
        const free = Number(d.FreeSpace || 0);
        const total = Number(d.Size || 0);
        const letter = String(d.DeviceID).trim();
        return {
          driveLetter: letter,
          mountPath: `${letter}\\`,
          label: String(d.VolumeName || 'USB Drive').trim() || 'USB Drive',
          freeBytes: free,
          totalBytes: total,
          freeFormatted: formatBytes(free),
          totalFormatted: formatBytes(total),
        };
      });
  } catch {
    return [];
  }
}

export async function selectPendriveFolder(): Promise<string | null> {
  const result = await dialog.showOpenDialog({
    title: 'Select Pendrive / External Backup Folder',
    properties: ['openDirectory', 'createDirectory'],
  });
  return result.canceled ? null : result.filePaths[0];
}

export async function backupToPendrive(params: {
  targetRoot: string;
  encrypted: boolean;
  password?: string;
  schoolId?: string;
  userId?: string | null;
}): Promise<{
  backupPath: string;
  filename: string;
  sizeBytes: number;
  sizeFormatted: string;
  sha256: string;
  verified: boolean;
  encrypted: boolean;
}> {
  if (!params.targetRoot || typeof params.targetRoot !== 'string' || params.targetRoot.includes('\0')) {
    throw new Error('Select a valid pendrive or external backup folder.');
  }
  const resolvedRoot = path.resolve(params.targetRoot);
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    throw new Error('Selected pendrive or folder is not accessible. Check if it is plugged in.');
  }

  const db = getPrismaClient();
  const school = params.schoolId
    ? await db.school.findUnique({ where: { id: params.schoolId }, select: { code: true } })
    : null;
  const subFolder = school
    ? `school-${school.code.replace(/[^a-zA-Z0-9_-]/g, '_')}`
    : 'full-system';
  const destDir = path.join(resolvedRoot, 'CKCA-Backups', subFolder);
  fs.mkdirSync(destDir, { recursive: true });
  fs.accessSync(destDir, fs.constants.W_OK);

  let savedPath: string;
  let filename: string;
  let expectedSha256: string;

  if (params.encrypted) {
    const res = await createEncryptedBackup(params.password || '', {
      customDir: destDir,
      prefix: school ? `usb-${school.code}` : 'usb-system',
      schoolId: params.schoolId,
      userId: params.userId,
    });
    savedPath = res.backupPath;
    filename = res.filename;
    expectedSha256 = res.sha256;
  } else {
    const { createJsonBackup } = await import('./file.service');
    savedPath = await createJsonBackup(destDir, school ? `usb-${school.code}` : 'usb-system', params.schoolId);
    filename = path.basename(savedPath);
    expectedSha256 = crypto.createHash('sha256').update(fs.readFileSync(savedPath)).digest('hex');
  }

  // Read back from pendrive to verify no silent USB corruption occurred
  const readBackBytes = fs.readFileSync(savedPath);
  const actualSha256 = crypto.createHash('sha256').update(readBackBytes).digest('hex');
  if (actualSha256 !== expectedSha256) {
    try { fs.unlinkSync(savedPath); } catch { /* ignore */ }
    throw new Error('Pendrive verification failed (checksum mismatch). Try a different USB drive.');
  }

  const auditMsg = `Saved ${params.encrypted ? 'encrypted ' : ''}pendrive backup "${filename}" (SHA-256 verified)`;
  if (params.schoolId) {
    await createAuditLog(params.userId || null, 'PENDRIVE_BACKUP_CREATED', 'Database', undefined, auditMsg, params.schoolId);
  } else if (params.userId) {
    await createCreatorAuditLog(params.userId, 'PENDRIVE_BACKUP_CREATED', 'Database', undefined, auditMsg);
  }

  return {
    backupPath: savedPath,
    filename,
    sizeBytes: readBackBytes.length,
    sizeFormatted: formatBytes(readBackBytes.length),
    sha256: actualSha256,
    verified: true,
    encrypted: params.encrypted,
  };
}

// ==================== 3. DATABASE AT-REST ENCRYPTION VAULT ====================

function getVaultPaths(dbPath = getDatabasePath()) {
  const dir = path.dirname(dbPath);
  return {
    dbPath,
    vaultPath: `${dbPath}.enc`,
    configPath: path.join(dir, 'vault.meta.json'),
  };
}

function readVaultConfig(dbPath = getDatabasePath()): DbVaultConfig | null {
  const { configPath } = getVaultPaths(dbPath);
  if (!fs.existsSync(configPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as DbVaultConfig;
    return parsed && parsed.enabled && parsed.recoveryKeyWrap ? parsed : null;
  } catch {
    return null;
  }
}

function writeVaultConfig(config: DbVaultConfig, dbPath = getDatabasePath()): void {
  const { configPath } = getVaultPaths(dbPath);
  const tmp = `${configPath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2), 'utf8');
  fs.renameSync(tmp, configPath);
}

function wrapDekWithRecoveryKey(dek: Buffer, recoveryKey: string) {
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(GCM_IV_LEN);
  const kek = deriveKey(normalizeCode(recoveryKey), salt);
  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', kek, iv);
    const ciphertext = Buffer.concat([cipher.update(dek), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
      N: SCRYPT_PARAMS.N,
      r: SCRYPT_PARAMS.r,
      p: SCRYPT_PARAMS.p,
    };
  } finally {
    kek.fill(0);
  }
}

function unwrapDekWithRecoveryKey(wrap: DbVaultConfig['recoveryKeyWrap'], recoveryKey: string): Buffer {
  const salt = Buffer.from(wrap.salt, 'base64');
  const iv = Buffer.from(wrap.iv, 'base64');
  const tag = Buffer.from(wrap.tag, 'base64');
  const ciphertext = Buffer.from(wrap.ciphertext, 'base64');
  const kek = deriveKey(normalizeCode(recoveryKey), salt, wrap.N, wrap.r, wrap.p);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', kek, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('Invalid Database Recovery Key.');
  } finally {
    kek.fill(0);
  }
}

function canUseSafeStorage(): boolean {
  try {
    return Boolean(safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' && safeStorage.isEncryptionAvailable());
  } catch {
    return false;
  }
}

function encryptDbBytesWithDek(dbBytes: Buffer, dek: Buffer): Buffer {
  const iv = crypto.randomBytes(GCM_IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', dek, iv);
  const ciphertext = Buffer.concat([cipher.update(dbBytes), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([DB_VAULT_MAGIC, iv, tag, ciphertext]);
}

function decryptDbBytesWithDek(vaultBytes: Buffer, dek: Buffer): Buffer {
  if (vaultBytes.length < DB_VAULT_MAGIC.length + GCM_IV_LEN + GCM_TAG_LEN) {
    throw new Error('Encrypted database vault is corrupted or truncated.');
  }
  if (!vaultBytes.subarray(0, DB_VAULT_MAGIC.length).equals(DB_VAULT_MAGIC)) {
    throw new Error('Encrypted database vault header is invalid.');
  }
  const ivStart = DB_VAULT_MAGIC.length;
  const tagStart = ivStart + GCM_IV_LEN;
  const dataStart = tagStart + GCM_TAG_LEN;
  const iv = vaultBytes.subarray(ivStart, tagStart);
  const tag = vaultBytes.subarray(tagStart, dataStart);
  const ciphertext = vaultBytes.subarray(dataStart);
  const decipher = crypto.createDecipheriv('aes-256-gcm', dek, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function tryLoadDek(cfg: DbVaultConfig, recoveryKey?: string): Buffer {
  if (recoveryKey) {
    return unwrapDekWithRecoveryKey(cfg.recoveryKeyWrap, recoveryKey);
  }
  if (cfg.dpapiProtected && cfg.dpapiKeyBase64 && canUseSafeStorage()) {
    const raw = safeStorage.decryptString(Buffer.from(cfg.dpapiKeyBase64, 'base64'));
    return Buffer.from(raw, 'base64');
  }
  throw new Error('VAULT_RECOVERY_KEY_REQUIRED');
}

function overwriteAndUnlink(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  try {
    const size = fs.statSync(filePath).size;
    if (size > 0 && size <= 100 * 1024 * 1024) {
      const fd = fs.openSync(filePath, 'r+');
      try {
        const zeroChunk = Buffer.alloc(Math.min(size, 64 * 1024), 0);
        let offset = 0;
        while (offset < size) {
          const len = Math.min(zeroChunk.length, size - offset);
          fs.writeSync(fd, zeroChunk, 0, len, offset);
          offset += len;
        }
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
    }
  } catch {
    // proceed to unlink even if overwrite is unsupported on filesystem
  }
  fs.unlinkSync(filePath);
}

export function getDbEncryptionStatus(dbPath = getDatabasePath()) {
  const cfg = readVaultConfig(dbPath);
  const { vaultPath } = getVaultPaths(dbPath);
  return {
    enabled: Boolean(cfg),
    vaultExists: fs.existsSync(vaultPath),
    dpapiAvailable: canUseSafeStorage(),
    dpapiProtected: Boolean(cfg?.dpapiProtected),
    lastSealedAt: cfg?.lastSealedAt || null,
    createdAt: cfg?.createdAt || null,
    note: cfg
      ? 'Protected with AES-256-GCM at rest when sealed/closed. While the desktop app is open, SQLite uses an active local working file.'
      : 'Database is currently stored as plain SQLite. Enable at-rest encryption to seal it with AES-256-GCM and a Recovery Key.',
  };
}

export async function enableDbEncryption(
  options: { dbPath?: string; userId?: string | null; isCreator?: boolean; schoolId?: string } = {}
): Promise<{ recoveryKey: string; dpapiProtected: boolean; vaultPath: string }> {
  const { dbPath, vaultPath } = getVaultPaths(options.dbPath);
  if (readVaultConfig(dbPath)) {
    throw new Error('Database encryption is already enabled.');
  }
  if (!fs.existsSync(dbPath)) {
    throw new Error('Active database file not found.');
  }

  const dek = crypto.randomBytes(32);
  const recoveryKey = randomCode(6, 4); // 24-char recovery key
  const dpapiAvailable = canUseSafeStorage();
  const dpapiKeyBase64 = dpapiAvailable
    ? safeStorage.encryptString(dek.toString('base64')).toString('base64')
    : null;

  const cfg: DbVaultConfig = {
    enabled: true,
    algorithm: 'aes-256-gcm',
    vaultPath,
    createdAt: new Date().toISOString(),
    lastSealedAt: null,
    dpapiProtected: dpapiAvailable,
    dpapiKeyBase64,
    recoveryKeyWrap: wrapDekWithRecoveryKey(dek, recoveryKey),
  };

  try {
    // Immediately seal an initial verified encrypted snapshot (keep active DB open for current session)
    await sealSnapshotInternal(dbPath, cfg, dek, false);
    writeVaultConfig(cfg, dbPath);
  } finally {
    dek.fill(0);
  }

  const msg = `Enabled AES-256-GCM database encryption at rest (DPAPI: ${dpapiAvailable ? 'yes' : 'recovery-key only'})`;
  if (options.isCreator && options.userId) {
    await createCreatorAuditLog(options.userId, 'DB_ENCRYPTION_ENABLED', 'Database', undefined, msg);
  } else {
    await createAuditLog(options.userId || null, 'DB_ENCRYPTION_ENABLED', 'Database', undefined, msg, options.schoolId);
  }

  return { recoveryKey, dpapiProtected: dpapiAvailable, vaultPath };
}

async function sealSnapshotInternal(
  dbPath: string,
  cfg: DbVaultConfig,
  dek: Buffer,
  removePlaintext: boolean
): Promise<void> {
  const { vaultPath } = getVaultPaths(dbPath);
  const tempSnap = path.join(path.dirname(dbPath), `ckca-seal-${crypto.randomUUID()}.tmp`);
  try {
    // Capture a clean SQLite snapshot without locking issues
    if (removePlaintext) {
      fs.copyFileSync(dbPath, tempSnap);
    } else {
      const { snapshotDatabase } = await import('../database/client');
      await snapshotDatabase(tempSnap);
    }
    validateSqliteBackupFile(tempSnap);
    const plainBytes = fs.readFileSync(tempSnap);
    const encrypted = encryptDbBytesWithDek(plainBytes, dek);

    // Round-trip verify BEFORE replacing vault or deleting plaintext
    const checkPlain = decryptDbBytesWithDek(encrypted, dek);
    if (!checkPlain.subarray(0, 16).equals(Buffer.from('SQLite format 3\0', 'utf8'))) {
      throw new Error('Encrypted vault verification failed.');
    }

    const tmpVault = `${vaultPath}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmpVault, encrypted);
    fs.renameSync(tmpVault, vaultPath);
    cfg.lastSealedAt = new Date().toISOString();

    if (removePlaintext) {
      for (const suffix of ['-wal', '-shm', '-journal']) {
        overwriteAndUnlink(`${dbPath}${suffix}`);
      }
      overwriteAndUnlink(dbPath);
    }
  } finally {
    if (fs.existsSync(tempSnap)) {
      overwriteAndUnlink(tempSnap);
    }
  }
}

export async function sealDatabaseAtRest(options: {
  dbPath?: string;
  recoveryKey?: string;
  removePlaintext?: boolean;
} = {}): Promise<boolean> {
  const { dbPath } = getVaultPaths(options.dbPath);
  const cfg = readVaultConfig(dbPath);
  if (!cfg) return false;
  if (!fs.existsSync(dbPath)) return false;

  const dek = tryLoadDek(cfg, options.recoveryKey);
  try {
    await sealSnapshotInternal(dbPath, cfg, dek, Boolean(options.removePlaintext));
    writeVaultConfig(cfg, dbPath);
    return true;
  } finally {
    dek.fill(0);
  }
}

export function unsealDatabaseAtStartup(options: {
  dbPath?: string;
  recoveryKey?: string;
} = {}): { unsealed: boolean; needsRecoveryKey: boolean } {
  const { dbPath, vaultPath } = getVaultPaths(options.dbPath);
  const cfg = readVaultConfig(dbPath);
  if (!cfg) return { unsealed: false, needsRecoveryKey: false };
  // If working DB already exists (e.g. abrupt power loss before seal), keep it so no writes are lost
  if (fs.existsSync(dbPath) && fs.statSync(dbPath).size >= 16) {
    return { unsealed: false, needsRecoveryKey: false };
  }
  if (!fs.existsSync(vaultPath)) {
    throw new Error('Encrypted database vault (.enc) is missing. Restore from backup.');
  }
  let dek: Buffer;
  try {
    dek = tryLoadDek(cfg, options.recoveryKey);
  } catch (err) {
    if (err instanceof Error && err.message === 'VAULT_RECOVERY_KEY_REQUIRED') {
      return { unsealed: false, needsRecoveryKey: true };
    }
    throw err;
  }
  try {
    const plain = decryptDbBytesWithDek(fs.readFileSync(vaultPath), dek);
    if (!plain.subarray(0, 16).equals(Buffer.from('SQLite format 3\0', 'utf8'))) {
      throw new Error('Decrypted database header is invalid.');
    }
    const tmp = `${dbPath}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmp, plain);
    fs.renameSync(tmp, dbPath);
    return { unsealed: true, needsRecoveryKey: false };
  } finally {
    dek.fill(0);
  }
}

export async function disableDbEncryption(params: {
  dbPath?: string;
  password?: string;
  recoveryKey?: string;
  userId?: string | null;
  isCreator?: boolean;
  schoolId?: string;
}): Promise<boolean> {
  const { dbPath, vaultPath, configPath } = getVaultPaths(params.dbPath);
  const cfg = readVaultConfig(dbPath);
  if (!cfg) return false;

  if (params.recoveryKey) {
    // Verify recovery key can unwrap the DEK
    const dek = unwrapDekWithRecoveryKey(cfg.recoveryKeyWrap, params.recoveryKey);
    dek.fill(0);
  } else if (params.userId && params.password) {
    const db = getPrismaClient();
    const record = params.isCreator
      ? await db.creatorAccount.findUnique({ where: { id: params.userId } })
      : await db.user.findUnique({ where: { id: params.userId } });
    if (!record || !(await verifyPassword(params.password, record.passwordHash))) {
      throw new Error('Invalid password. Cannot disable database encryption.');
    }
  } else {
    throw new Error('Enter your password or Recovery Key to disable encryption.');
  }

  if (!fs.existsSync(dbPath)) {
    unsealDatabaseAtStartup({ dbPath, recoveryKey: params.recoveryKey });
  }
  if (fs.existsSync(vaultPath)) fs.unlinkSync(vaultPath);
  if (fs.existsSync(configPath)) fs.unlinkSync(configPath);

  const msg = 'Disabled database at-rest encryption (plain SQLite active)';
  if (params.isCreator && params.userId) {
    await createCreatorAuditLog(params.userId, 'DB_ENCRYPTION_DISABLED', 'Database', undefined, msg);
  } else {
    await createAuditLog(params.userId || null, 'DB_ENCRYPTION_DISABLED', 'Database', undefined, msg, params.schoolId);
  }
  return true;
}

// ==================== 4. OFFLINE RECOVERY CODES ====================

interface StoredRecoveryEntry {
  hash: string;
  usedAt: string | null;
}

function getRecoveryConfigKey(kind: 'creator' | 'user', accountId: string): string {
  return `recovery_codes:${kind}:${accountId}`;
}

export async function generateRecoveryCodes(params: {
  kind: 'creator' | 'user';
  accountId: string;
  password: string;
  schoolId?: string;
}): Promise<{ codes: string[]; generatedAt: string }> {
  const db = getPrismaClient();
  const account =
    params.kind === 'creator'
      ? await db.creatorAccount.findUnique({ where: { id: params.accountId } })
      : await db.user.findUnique({ where: { id: params.accountId } });
  if (!account) throw new Error('Account not found.');

  const rateKey = `rec-gen:${params.accountId}`;
  assertNotRateLimited(rateKey);
  if (!(await verifyPassword(params.password, account.passwordHash))) {
    recordFailedAuthAttempt(rateKey);
    throw new Error('Incorrect password. Cannot generate recovery codes.');
  }
  clearFailedAuthAttempts(rateKey);

  const codes: string[] = [];
  const entries: StoredRecoveryEntry[] = [];
  for (let i = 0; i < 8; i++) {
    const code = randomCode(4, 4);
    codes.push(code);
    entries.push({
      hash: await hashPassword(normalizeCode(code)),
      usedAt: null,
    });
  }

  const key = getRecoveryConfigKey(params.kind, params.accountId);
  const generatedAt = new Date().toISOString();
  await db.systemConfig.upsert({
    where: { key },
    update: { value: JSON.stringify({ generatedAt, entries }), updatedAt: new Date() },
    create: { key, value: JSON.stringify({ generatedAt, entries }) },
  });

  if (params.kind === 'creator') {
    await createCreatorAuditLog(params.accountId, 'RECOVERY_CODES_GENERATED', 'CreatorAccount', params.accountId, 'Generated 8 single-use offline recovery codes');
  } else {
    await createAuditLog(params.accountId, 'RECOVERY_CODES_GENERATED', 'User', params.accountId, 'Generated 8 single-use offline recovery codes', params.schoolId);
  }

  return { codes, generatedAt };
}

export async function getRecoveryCodesStatus(kind: 'creator' | 'user', accountId: string): Promise<{
  configured: boolean;
  total: number;
  remaining: number;
  generatedAt: string | null;
}> {
  const db = getPrismaClient();
  const row = await db.systemConfig.findUnique({ where: { key: getRecoveryConfigKey(kind, accountId) } });
  if (!row?.value) return { configured: false, total: 0, remaining: 0, generatedAt: null };
  try {
    const parsed = JSON.parse(row.value) as { generatedAt?: string; entries?: StoredRecoveryEntry[] };
    const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    return {
      configured: entries.length > 0,
      total: entries.length,
      remaining: entries.filter((e) => !e.usedAt).length,
      generatedAt: parsed.generatedAt || null,
    };
  } catch {
    return { configured: false, total: 0, remaining: 0, generatedAt: null };
  }
}

export async function resetPasswordWithRecoveryCode(params: {
  isCreator: boolean;
  username: string;
  schoolCode?: string;
  recoveryCode: string;
  newPassword: string;
}): Promise<{ remainingCodes: number }> {
  const normalizedUsername = String(params.username || '').trim();
  const normalizedCode = normalizeCode(params.recoveryCode);
  if (!normalizedUsername || normalizedCode.length < 8) {
    throw new Error('Enter username and a valid recovery code.');
  }
  const newPassword = validateSecurityPassword(params.newPassword, 'New password');
  const rateKey = `rec-reset:${params.isCreator ? 'creator' : (params.schoolCode || '').toUpperCase()}:${normalizedUsername.toLowerCase()}`;
  assertNotRateLimited(rateKey);

  const db = getPrismaClient();
  let accountId: string;
  let schoolId: string | undefined;
  let currentHash: string;

  if (params.isCreator) {
    const creator = await db.creatorAccount.findFirst({
      where: {
        OR: [{ username: normalizedUsername }, { email: normalizedUsername }],
        isActive: true,
        deletedAt: null,
      },
    });
    if (!creator) {
      recordFailedAuthAttempt(rateKey);
      throw new Error('Invalid username or recovery code.');
    }
    accountId = creator.id;
    currentHash = creator.passwordHash;
  } else {
    const code = String(params.schoolCode || '').trim().toUpperCase();
    if (!code) throw new Error('School code is required.');
    const school = await db.school.findFirst({ where: { code, deletedAt: null } });
    if (!school) {
      recordFailedAuthAttempt(rateKey);
      throw new Error('Invalid school code, username, or recovery code.');
    }
    const user = await db.user.findFirst({
      where: {
        schoolId: school.id,
        OR: [{ username: normalizedUsername }, { email: normalizedUsername }],
        isActive: true,
        deletedAt: null,
      },
    });
    if (!user) {
      recordFailedAuthAttempt(rateKey);
      throw new Error('Invalid school code, username, or recovery code.');
    }
    accountId = user.id;
    schoolId = school.id;
    currentHash = user.passwordHash;
  }

  const configKey = getRecoveryConfigKey(params.isCreator ? 'creator' : 'user', accountId);
  const row = await db.systemConfig.findUnique({ where: { key: configKey } });
  if (!row?.value) {
    recordFailedAuthAttempt(rateKey);
    throw new Error('No recovery codes configured for this account.');
  }
  const parsed = JSON.parse(row.value) as { generatedAt?: string; entries?: StoredRecoveryEntry[] };
  const entries = Array.isArray(parsed.entries) ? parsed.entries : [];

  let matchedIdx = -1;
  for (let i = 0; i < entries.length; i++) {
    if (!entries[i].usedAt && (await verifyPassword(normalizedCode, entries[i].hash))) {
      matchedIdx = i;
      break;
    }
  }
  if (matchedIdx === -1) {
    recordFailedAuthAttempt(rateKey);
    throw new Error('Invalid or already-used recovery code.');
  }
  if (await verifyPassword(newPassword, currentHash)) {
    throw new Error('Choose a new password different from your previous password.');
  }

  clearFailedAuthAttempts(rateKey);
  const newHash = await hashPassword(newPassword);
  entries[matchedIdx].usedAt = new Date().toISOString();

  await db.$transaction(async (tx) => {
    await tx.systemConfig.update({
      where: { key: configKey },
      data: { value: JSON.stringify({ ...parsed, entries }), updatedAt: new Date() },
    });
    if (params.isCreator) {
      await tx.creatorAccount.update({ where: { id: accountId }, data: { passwordHash: newHash } });
      await tx.creatorSession.deleteMany({ where: { creatorId: accountId } });
    } else {
      await tx.user.update({
        where: { id: accountId },
        data: { passwordHash: newHash, forcePasswordChange: false, isLocked: false, lockReason: null },
      });
      await tx.session.deleteMany({ where: { userId: accountId } });
    }
  });

  if (params.isCreator) {
    await createCreatorAuditLog(accountId, 'RECOVERY_CODE_USED', 'CreatorAccount', accountId, 'Password reset using offline recovery code');
  } else {
    await createAuditLog(accountId, 'RECOVERY_CODE_USED', 'User', accountId, 'Password reset using offline recovery code', schoolId);
  }

  return { remainingCodes: entries.filter((e) => !e.usedAt).length };
}

// ==================== 5. AUTOMATIC SCREEN LOCK POLICY ====================

function getLockConfigKey(schoolId?: string | null): string {
  return schoolId ? `screen_lock:${schoolId}` : 'screen_lock:global';
}

export async function getScreenLockSettings(schoolId?: string | null): Promise<ScreenLockSettings> {
  const db = getPrismaClient();
  const row = await db.systemConfig.findUnique({ where: { key: getLockConfigKey(schoolId) } });
  if (!row?.value) {
    return { enabled: true, timeoutMinutes: 10 };
  }
  try {
    const parsed = JSON.parse(row.value) as Partial<ScreenLockSettings>;
    const timeout = Number(parsed.timeoutMinutes);
    return {
      enabled: parsed.enabled !== false,
      timeoutMinutes: (VALID_LOCK_TIMEOUTS as readonly number[]).includes(timeout) ? timeout : 10,
    };
  } catch {
    return { enabled: true, timeoutMinutes: 10 };
  }
}

export async function updateScreenLockSettings(
  data: { enabled?: boolean; timeoutMinutes?: number },
  schoolId?: string | null,
  userId?: string | null
): Promise<ScreenLockSettings> {
  const current = await getScreenLockSettings(schoolId);
  const nextTimeout =
    data.timeoutMinutes !== undefined ? Number(data.timeoutMinutes) : current.timeoutMinutes;
  if (!(VALID_LOCK_TIMEOUTS as readonly number[]).includes(nextTimeout)) {
    throw new Error(`Timeout must be one of: ${VALID_LOCK_TIMEOUTS.join(', ')} minutes.`);
  }
  const next: ScreenLockSettings = {
    enabled: data.enabled !== undefined ? Boolean(data.enabled) : current.enabled,
    timeoutMinutes: nextTimeout,
  };
  const db = getPrismaClient();
  const key = getLockConfigKey(schoolId);
  await db.systemConfig.upsert({
    where: { key },
    update: { value: JSON.stringify(next), updatedAt: new Date() },
    create: { key, value: JSON.stringify(next) },
  });
  if (userId) {
    const msg = `Screen lock updated: ${next.enabled ? `enabled (${next.timeoutMinutes} min)` : 'disabled'}`;
    if (schoolId) await createAuditLog(userId, 'SCREEN_LOCK_UPDATED', 'SystemConfig', key, msg, schoolId);
    else await createCreatorAuditLog(userId, 'SCREEN_LOCK_UPDATED', 'SystemConfig', key, msg);
  }
  return next;
}
