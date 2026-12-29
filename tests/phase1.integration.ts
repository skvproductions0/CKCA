import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { PrismaClient, Prisma } from '@prisma/client';
import { getTemplatePath, getPrismaClient, disconnectDatabase, initializeDatabase } from '../server/database/client';
import { login, setupAccounts, needsSetup, hasSchools, validateSession } from '../server/services/auth.service';
import { createSchool } from '../server/services/creator.service';
import { recordPayment, recordAdmissionFeePayments, cancelPayment } from '../server/services/fee.service';
import { getAttendanceForClass, saveAttendance } from '../server/services/attendance.service';
import { createBackup, createJsonBackup, restoreBackup, getUploadsPath, getStorageInfo } from '../server/services/file.service';
import { checkAndRunScheduledDailyBackup, getBackupsDirectory, updateSystemSettings } from '../server/services/system.service';
import { flushPendingLocalDataSync } from '../server/services/localDataSync.service';

test('offline installation and school boundaries', async t => {
  const parent = path.resolve('.test-sandbox');
  fs.mkdirSync(parent, { recursive: true });
  const root = fs.mkdtempSync(path.join(parent, 'phase1-'));
  const file = path.join(root, 'school.db');
  process.env.CKCA_TEST_DB_PATH = file;
  process.env.CKCA_TEST_DATA_DIR = root;
  fs.copyFileSync(getTemplatePath(), file);
  const db = getPrismaClient();
  t.after(async () => {
    await flushPendingLocalDataSync();
    await disconnectDatabase();
    fs.rmSync(root, { recursive: true, force: true });
  });
  await t.test('pre-seeded creator login, disabled end-user setup and required password changes', async () => {
    for (const model of Prisma.dmmf.datamodel.models) {
      const rows = await db.$queryRawUnsafe<any[]>('SELECT 1 FROM "' + model.name + '" LIMIT 1');
      assert.equal(rows.length, 0, model.name);
    }
    await initializeDatabase();
    // Fresh install has no schools and never exposes end-user account setup
    assert.equal(await needsSetup(), false);
    assert.equal(await hasSchools(), false);
    await assert.rejects(setupAccounts('Admin!Test812', 'Owner!Test921'), /disabled/i);

    // Pre-seeded developer Creator account logs in directly (stored bcrypt-hashed)
    const creatorRec = await db.creatorAccount.findFirstOrThrow();
    assert.notEqual(creatorRec.passwordHash, 'creator');
    const creatorSession = await login('creator', 'creator');
    assert.equal(creatorSession.user.role, 'CREATOR');

    // Creator adds the first school and its Super Admin
    const school = await createSchool({ name: 'CK Career Academy', code: 'CKCA01' }, creatorRec.id);
    assert.equal(await hasSchools(), true);
    await db.user.create({
      data: {
        schoolId: school.id,
        username: 'admin',
        email: 'admin@school.edu',
        fullName: 'Super Admin',
        role: 'SUPER_ADMIN',
        passwordHash: await bcrypt.hash('Admin!Test812', 4),
        isActive: true,
      },
    });

    const session = await login('admin', 'Admin!Test812', 'CKCA01');
    await db.user.updateMany({ data: { forcePasswordChange: true } });
    assert.equal(await validateSession(session.token), null);
    await assert.rejects(login('admin', 'Admin!Test812', 'CKCA01'), /PASSWORD_CHANGE_REQUIRED/);
    await login('admin', 'Admin!Test812', 'CKCA01', undefined, 'New!Admin812');
    assert.equal(await validateSession(session.token), null);
    await db.creatorSession.deleteMany();
    await db.creatorAccount.updateMany({ data: { passwordHash: await bcrypt.hash('Creator@2026!', 4) } });
    await assert.rejects(login('creator', 'Creator@2026!'), /PASSWORD_CHANGE_REQUIRED/);
    assert.equal(await db.creatorSession.count(), 0);
    await login('creator', 'Creator@2026!', undefined, undefined, 'New!Owner812');
    await assert.rejects(login('creator', 'Creator@2026!'));
  });

  const { id: a } = await db.school.findFirstOrThrow();
  const { id: b } = await db.school.create({ data: { name: 'Other School', code: 'TEST02' } });
  const admin = await db.user.findFirstOrThrow();
  const creator = await db.creatorAccount.findFirstOrThrow();
  const { id: yearA } = await db.academicYear.findFirstOrThrow();
  const { id: yearB } = await db.academicYear.create({ data: {
    schoolId: b, name: 'Test B', startDate: new Date(), endDate: new Date(), isCurrent: true,
  } });
  const schoolClass = await db.class.create({ data: { schoolId: a, name: '3' } });
  const section = await db.section.create({ data: { schoolId: a, name: 'A', classId: schoolClass.id } });
  const makeStudent = async (schoolId: string, academicYearId: string, name: string) => {
    const photoPath = path.join(getUploadsPath(), name + '.png');
    fs.writeFileSync(photoPath, name);
    return db.student.create({ data: { schoolId, name, photoPath, academicYearId, admissionNumber: name, studentId: name,
      ...(schoolId === a ? { classId: schoolClass.id, sectionId: section.id } : {}) } });
  };
  const alice = await makeStudent(a, yearA, 'Alice');
  const ann = await makeStudent(a, yearA, 'Ann');
  const bob = await makeStudent(b, yearB, 'Bob');
  const payment = (studentId: string, schoolId: string, academicYearId: string) =>
    recordPayment({ studentId, academicYearId, amountPaise: 500, paymentDate: new Date(),
      paymentMethod: 'CASH', collectedById: schoolId === a ? admin.id : '' }, schoolId);

  await t.test('two schools can both collect their first payment and admission fees', async () => {
    const first = await payment(alice.id, a, yearA);
    const other = await payment(bob.id, b, yearB);
    assert.notEqual(first.receiptNumber, other.receiptNumber);
    await assert.rejects(payment(alice.id, a, yearB));
    await assert.rejects(cancelPayment(other.id, admin.id, a));
    for (const student of [alice, bob]) {
      await db.$transaction(tx => recordAdmissionFeePayments(tx, {
        schoolId: student.schoolId, studentId: student.id, academicYearId: student.academicYearId!,
        year: new Date().getFullYear(), initialTotalDuePaise: 1000, fallbackPaidPaise: 200,
      }));
    }
    assert.equal(await db.feePayment.count(), 4);
  });
  await t.test('attendance requires a complete roster with explicit marks', async () => {
    const date = new Date();
    const base = { sectionId: section.id, academicYearId: yearA, date };
    const roster = await getAttendanceForClass(section.id, date, yearA, a);
    assert.equal(roster.records.filter(r => r.attendance === null).length, 2);
    const mark = (studentId: string) => ({ studentId, status: 'PRESENT' as const });
    for (const records of [[mark(alice.id)], [mark(alice.id), mark(bob.id)], [mark(ann.id), mark(ann.id)]]) {
      await assert.rejects(saveAttendance({ ...base, records }, admin.id, a));
    }
    assert.equal(await db.attendance.count(), 0);
    await saveAttendance({ ...base, records: [mark(alice.id), { studentId: ann.id, status: 'LEAVE' }] }, admin.id, a);
    assert.equal(await db.attendance.count(), 2);
  });

  await t.test('manual backups exclude other schools, global credentials and unrelated uploads', async () => {
    await flushPendingLocalDataSync();
    const categoryKey = 'school_doc_categories:' + a;
    await db.systemConfig.create({ data: { key: categoryKey, value: 'original' } });
    await db.systemConfig.create({ data: { key: 'school_doc_meta:' + b, value: 'private' } });
    const json = await createJsonBackup(undefined, undefined, a);
    const sqlite = await createBackup(undefined, undefined, a);
    const data = JSON.parse(fs.readFileSync(json, 'utf8'));
    assert.deepEqual(data.tables.schools.map((s: any) => s.id), [a]);
    assert.equal(data.tables.students.length, 2);
    assert.ok(data.tables.systemConfigs.some((c: any) => c.key === categoryKey));
    assert.ok(!data.tables.systemConfigs.some((c: any) => c.value === 'private'));
    assert.equal(data.tables.feePayments.length, 2);
    for (const key of ['creatorAccounts', 'creatorAuditLogs', 'sessions', 'creatorSessions']) assert.deepEqual(data.tables[key], []);
    assert.deepEqual(data.attachments.map((x: any) => x.relativePath).sort(), ['Alice.png', 'Ann.png']);
    const copy = new PrismaClient({ datasources: { db: { url: 'file:' + sqlite.replace(/\\/g, '/') } } });
    try {
      assert.equal(await copy.student.count(), 2);
      assert.equal(await copy.creatorAccount.count(), 0);
      assert.equal(await copy.school.count(), 1);
    } finally { await copy.$disconnect(); }
    const uploads = path.join(path.dirname(sqlite), '.assets', path.basename(sqlite), 'uploads');
    assert.deepEqual(fs.readdirSync(uploads).sort(), ['Alice.png', 'Ann.png']);
    assert.equal((await getStorageInfo(a)).databasePath, '');
    assert.notEqual((await getStorageInfo(a)).backupsPath, (await getStorageInfo(b)).backupsPath);
    await db.student.update({ where: { id: bob.id }, data: { name: 'After backup' } });
    await db.school.update({ where: { id: a }, data: { maxStudents: 150 } });
    for (const backup of [json, sqlite]) {
      await assert.rejects(restoreBackup(backup, b), /matching this school/);
      await db.student.update({ where: { id: alice.id }, data: { name: 'Change' } });
      await db.systemConfig.update({ where: { key: categoryKey }, data: { value: 'changed' } });
      await restoreBackup(backup, a);
      assert.equal((await db.systemConfig.findUniqueOrThrow({ where: { key: categoryKey } })).value, 'original');
      assert.equal((await db.student.findUniqueOrThrow({ where: { id: alice.id } })).name, 'Alice');
      assert.equal((await db.student.findUniqueOrThrow({ where: { id: bob.id } })).name, 'After backup');
      assert.equal((await db.school.findUniqueOrThrow({ where: { id: a } })).maxStudents, 150);
      assert.equal(await db.creatorAccount.count(), 1);
      assert.equal(await db.feePayment.count(), 4);
    }
    fs.unlinkSync(alice.photoPath!);
    await assert.rejects(createBackup(undefined, undefined, a), /attachment/);
    await assert.rejects(createJsonBackup(undefined, undefined, a), /back up file/);
    await restoreBackup(sqlite, a);
    assert.equal(fs.readFileSync(alice.photoPath!, 'utf8'), 'Alice');
  });
  await t.test('local daily scheduler respects time, duplicate checks and disable switch', async () => {
    await updateSystemSettings({ dailyBackupEnabled: true, dailyBackupTime: '14:00' }, creator.id);
    assert.equal(await checkAndRunScheduledDailyBackup(new Date(2026, 0, 1, 13, 59)), false);
    const now = new Date(2026, 0, 1, 14, 0);
    assert.deepEqual(await Promise.all([checkAndRunScheduledDailyBackup(now), checkAndRunScheduledDailyBackup(now)]), [true, false]);
    assert.equal(await checkAndRunScheduledDailyBackup(now), false);
    assert.equal(fs.readdirSync(getBackupsDirectory()).filter(n => n.startsWith('backup-scheduled-')).length, 1);
    await updateSystemSettings({ dailyBackupEnabled: false }, creator.id);
    assert.equal(await checkAndRunScheduledDailyBackup(new Date(2026, 0, 2, 15, 0)), false);
  });
});
