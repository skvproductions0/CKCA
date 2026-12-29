import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { getTemplatePath, getPrismaClient, disconnectDatabase, initializeDatabase } from '../server/database/client';
import { login, validateSession, hashPassword } from '../server/services/auth.service';
import { createSchool } from '../server/services/creator.service';
import { getUploadsPath } from '../server/services/file.service';
import { flushPendingLocalDataSync } from '../server/services/localDataSync.service';
import {
  encryptBufferWithPassword,
  decryptBufferWithPassword,
  isEncryptedBackupFile,
  createEncryptedBackup,
  restoreEncryptedBackup,
  backupToPendrive,
  getDbEncryptionStatus,
  enableDbEncryption,
  sealDatabaseAtRest,
  unsealDatabaseAtStartup,
  disableDbEncryption,
  generateRecoveryCodes,
  getRecoveryCodesStatus,
  resetPasswordWithRecoveryCode,
  getScreenLockSettings,
  updateScreenLockSettings,
} from '../server/services/security.service';

const ADMIN_PASS = 'Phase2-Admin-Pass!9';
const CREATOR_PASS = 'Phase2-Creator-Pass!9';
const BACKUP_PASS = 'Strong-Backup-Key!42';

test('Phase 2 offline security end-to-end verification', async (t) => {
  const parent = path.resolve('.test-sandbox');
  fs.mkdirSync(parent, { recursive: true });
  const root = fs.mkdtempSync(path.join(parent, 'phase2-'));
  const live = path.join(root, 'live.db');
  const fakeUsb = path.join(root, 'fake-usb-drive');
  fs.mkdirSync(fakeUsb, { recursive: true });

  process.env.CKCA_TEST_DB_PATH = live;
  process.env.CKCA_TEST_DATA_DIR = root;
  fs.copyFileSync(getTemplatePath(), live);

  t.after(async () => {
    await flushPendingLocalDataSync().catch(() => {});
    await disconnectDatabase().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  });

  await initializeDatabase();
  const db = getPrismaClient();
  const creator = await db.creatorAccount.findFirstOrThrow();
  const schoolA = await createSchool({ name: 'First School', code: 'CKCA01' }, creator.id);
  const schoolB = await db.school.create({ data: { name: 'Second School', code: 'SEC02' } });
  const admin = await db.user.create({
    data: {
      schoolId: schoolA.id,
      username: 'admin',
      email: 'admin@school.edu',
      fullName: 'Super Admin',
      role: 'SUPER_ADMIN',
      passwordHash: await hashPassword(ADMIN_PASS),
      isActive: true,
    },
  });

  const photoPath = path.join(getUploadsPath(), 'alice-phase2.png');
  fs.writeFileSync(photoPath, 'alice-original-bytes');
  const alice = await db.student.create({
    data: {
      schoolId: schoolA.id,
      studentId: 'P2-001',
      admissionNumber: 'P2-001',
      name: 'Alice Original',
      photoPath,
    },
  });
  const bob = await db.student.create({
    data: {
      schoolId: schoolB.id,
      studentId: 'P2-002',
      admissionNumber: 'P2-002',
      name: 'Bob Untouched',
    },
  });

  await t.test('AES-256-GCM buffer encryption rejects wrong password and tampering', async () => {
    const plain = Buffer.from('{"secret":"ckca-records"}', 'utf8');
    const enc = encryptBufferWithPassword(plain, BACKUP_PASS, {
      scope: 'school',
      schoolId: schoolA.id,
      schoolCode: schoolA.code,
    });
    const out = decryptBufferWithPassword(enc, BACKUP_PASS);
    assert.deepEqual(out.plainBuffer, plain);
    assert.equal(out.header.scope, 'school');

    assert.throws(() => decryptBufferWithPassword(enc, 'Wrong-Password-123!'), /Incorrect backup password/);

    const tampered = Buffer.from(enc);
    tampered[tampered.length - 1] ^= 0xff;
    assert.throws(() => decryptBufferWithPassword(tampered, BACKUP_PASS), /Incorrect backup password|corrupted/);

    assert.throws(() => decryptBufferWithPassword(enc.subarray(0, 10), BACKUP_PASS), /not a valid/);
  });

  await t.test('password-protected school backup (.ckcabak) isolates schools and restores cleanly', async () => {
    await flushPendingLocalDataSync();
    await assert.rejects(
      createEncryptedBackup('admin123', { schoolId: schoolA.id, userId: admin.id }),
      /old demo credentials/
    );
    await assert.rejects(
      createEncryptedBackup('short', { schoolId: schoolA.id, userId: admin.id }),
      /at least/
    );

    const created = await createEncryptedBackup(BACKUP_PASS, { schoolId: schoolA.id, userId: admin.id });
    assert.ok(isEncryptedBackupFile(created.backupPath));
    assert.ok(!fs.readFileSync(created.backupPath).includes(Buffer.from('Alice Original')));

    // Mutate both schools
    await db.student.update({ where: { id: alice.id }, data: { name: 'Alice Modified' } });
    await db.student.update({ where: { id: bob.id }, data: { name: 'Bob Updated After' } });

    // Wrong school rejected
    await assert.rejects(
      restoreEncryptedBackup(created.backupPath, BACKUP_PASS, { schoolId: schoolB.id, userId: admin.id }),
      /different school/
    );
    // Wrong password rejected without modifying DB
    await assert.rejects(
      restoreEncryptedBackup(created.backupPath, 'Wrong-Backup-Pass!9', { schoolId: schoolA.id, userId: admin.id }),
      /Incorrect backup password/
    );
    assert.equal((await db.student.findUniqueOrThrow({ where: { id: alice.id } })).name, 'Alice Modified');

    // Valid restore restores ONLY School A, preserves School B
    await restoreEncryptedBackup(created.backupPath, BACKUP_PASS, { schoolId: schoolA.id, userId: admin.id });
    assert.equal((await db.student.findUniqueOrThrow({ where: { id: alice.id } })).name, 'Alice Original');
    assert.equal((await db.student.findUniqueOrThrow({ where: { id: bob.id } })).name, 'Bob Updated After');
  });

  await t.test('pendrive backup writes encrypted archive and verifies SHA-256 read-back', async () => {
    const res = await backupToPendrive({
      targetRoot: fakeUsb,
      encrypted: true,
      password: BACKUP_PASS,
      schoolId: schoolA.id,
      userId: admin.id,
    });
    assert.equal(res.verified, true);
    assert.equal(res.encrypted, true);
    assert.ok(res.backupPath.startsWith(path.join(fakeUsb, 'CKCA-Backups')));
    assert.ok(isEncryptedBackupFile(res.backupPath));

    await assert.rejects(
      backupToPendrive({
        targetRoot: path.join(root, 'missing-usb'),
        encrypted: true,
        password: BACKUP_PASS,
        schoolId: schoolA.id,
      }),
      /not accessible/
    );
  });

  await t.test('offline recovery codes are bcrypt-hashed, single-use, and revoke old sessions', async () => {
    await assert.rejects(
      generateRecoveryCodes({ kind: 'user', accountId: admin.id, password: 'Wrong-Password!1' }),
      /Incorrect password/
    );
    const { codes } = await generateRecoveryCodes({
      kind: 'user',
      accountId: admin.id,
      password: ADMIN_PASS,
      schoolId: schoolA.id,
    });
    assert.equal(codes.length, 8);

    // Ensure plaintext codes are NOT stored anywhere in SystemConfig
    const stored = await db.systemConfig.findUniqueOrThrow({ where: { key: `recovery_codes:user:${admin.id}` } });
    for (const c of codes) {
      assert.ok(!stored.value.includes(c.replace(/-/g, '')), 'Recovery code must never be stored in plaintext');
    }

    const oldSession = await login('admin', ADMIN_PASS, schoolA.code);
    assert.ok(await validateSession(oldSession.token));

    const resetRes = await resetPasswordWithRecoveryCode({
      isCreator: false,
      schoolCode: schoolA.code,
      username: 'admin',
      recoveryCode: codes[0],
      newPassword: 'Recovered-Admin-Pass!7',
    });
    assert.equal(resetRes.remainingCodes, 7);
    assert.equal(await validateSession(oldSession.token), null);

    // Replay of consumed code must fail
    await assert.rejects(
      resetPasswordWithRecoveryCode({
        isCreator: false,
        schoolCode: schoolA.code,
        username: 'admin',
        recoveryCode: codes[0],
        newPassword: 'Another-Admin-Pass!8',
      }),
      /Invalid or already-used/
    );

    const status = await getRecoveryCodesStatus('user', admin.id);
    assert.equal(status.remaining, 7);

    // Verify new password works
    const newSession = await login('admin', 'Recovered-Admin-Pass!7', schoolA.code);
    assert.ok(await validateSession(newSession.token));
  });

  await t.test('automatic screen lock policy validates timeouts and persists per scope', async () => {
    const initial = await getScreenLockSettings(schoolA.id);
    assert.equal(initial.enabled, true);
    assert.equal(initial.timeoutMinutes, 10);

    await assert.rejects(
      updateScreenLockSettings({ timeoutMinutes: 999 }, schoolA.id, admin.id),
      /Timeout must be one of/
    );
    const updated = await updateScreenLockSettings({ enabled: true, timeoutMinutes: 5 }, schoolA.id, admin.id);
    assert.equal(updated.timeoutMinutes, 5);
    assert.equal((await getScreenLockSettings(schoolA.id)).timeoutMinutes, 5);
  });

  await t.test('database at-rest encryption vault seals, removes plaintext, and unseals via Recovery Key', async () => {
    assert.equal(getDbEncryptionStatus(live).enabled, false);
    const enabled = await enableDbEncryption({
      dbPath: live,
      userId: admin.id,
      schoolId: schoolA.id,
    });
    assert.ok(enabled.recoveryKey.length >= 24);
    assert.equal(getDbEncryptionStatus(live).enabled, true);
    assert.ok(fs.existsSync(enabled.vaultPath));
    // Vault file must NOT contain plaintext SQLite magic
    assert.ok(!fs.readFileSync(enabled.vaultPath).subarray(0, 16).equals(Buffer.from('SQLite format 3\0')));

    // Disconnect and seal with removePlaintext: true
    await flushPendingLocalDataSync();
    await disconnectDatabase();
    const sealed = await sealDatabaseAtRest({
      dbPath: live,
      recoveryKey: enabled.recoveryKey,
      removePlaintext: true,
    });
    assert.equal(sealed, true);
    assert.equal(fs.existsSync(live), false, 'Plaintext DB must be removed after sealing');

    // Wrong recovery key rejected
    assert.throws(
      () => unsealDatabaseAtStartup({ dbPath: live, recoveryKey: 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF' }),
      /Invalid Database Recovery Key/
    );
    assert.equal(fs.existsSync(live), false);

    // Valid recovery key restores readable SQLite database
    const unsealed = unsealDatabaseAtStartup({ dbPath: live, recoveryKey: enabled.recoveryKey });
    assert.equal(unsealed.unsealed, true);
    assert.equal(unsealed.needsRecoveryKey, false);
    assert.ok(fs.existsSync(live));
    assert.equal((await getPrismaClient().student.findUniqueOrThrow({ where: { id: alice.id } })).name, 'Alice Original');

    // Disable encryption cleanly using recovery key
    const disabled = await disableDbEncryption({
      dbPath: live,
      recoveryKey: enabled.recoveryKey,
      userId: admin.id,
      schoolId: schoolA.id,
    });
    assert.equal(disabled, true);
    assert.equal(getDbEncryptionStatus(live).enabled, false);
    assert.equal(fs.existsSync(enabled.vaultPath), false);
  });
});
