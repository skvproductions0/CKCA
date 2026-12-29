import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { getTemplatePath, getPrismaClient, disconnectDatabase, initializeDatabase } from '../server/database/client';
import { hashPassword } from '../server/services/auth.service';
import { createSchool } from '../server/services/creator.service';
import { flushPendingLocalDataSync } from '../server/services/localDataSync.service';
import {
  generateVendorKeyPair,
  setTrustedPublicKey,
  issueLifetimeLicenseKey,
  verifyLicenseKey,
  getLicenseStatus,
  activateLicense,
  deactivateForTransfer,
  verifyTransferReceipt,
  reissueLicenseForNewMachine,
} from '../server/services/license.service';
import { startLanServer, stopLanServer, getLanServerStatus } from '../server/services/lan.service';
import {
  generateImportTemplateBuffer,
  previewExcelImport,
  commitExcelImport,
} from '../server/services/import.service';

const ADMIN_PASS = 'Phase3-Admin-Pass!9';
const CREATOR_PASS = 'Phase3-Creator-Pass!9';
const MACHINE_OLD = 'CKCA-1111-2222-3333-4444';
const MACHINE_NEW = 'CKCA-AAAA-BBBB-CCCC-DDDD';

test('Phase 3 commercial features end-to-end verification', async (t) => {
  const parent = path.resolve('.test-sandbox');
  fs.mkdirSync(parent, { recursive: true });
  const root = fs.mkdtempSync(path.join(parent, 'phase3-'));
  const live = path.join(root, 'live.db');

  process.env.CKCA_TEST_DB_PATH = live;
  process.env.CKCA_TEST_DATA_DIR = root;
  fs.copyFileSync(getTemplatePath(), live);

  t.after(async () => {
    await stopLanServer().catch(() => {});
    await flushPendingLocalDataSync().catch(() => {});
    await disconnectDatabase().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  });

  await initializeDatabase();
  const db = getPrismaClient();
  const creator = await db.creatorAccount.findFirstOrThrow();
  const schoolA = await createSchool({ name: 'First Campus', code: 'CKCA01' }, creator.id);
  const schoolB = await db.school.create({ data: { name: 'Second Campus', code: 'CMP02' } });
  const adminA = await db.user.create({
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

  await db.student.create({
    data: {
      schoolId: schoolA.id,
      studentId: 'P3-EXISTING-A',
      admissionNumber: 'ADM-EXIST-A',
      name: 'School A Existing Student',
    },
  });
  await db.student.create({
    data: {
      schoolId: schoolB.id,
      studentId: 'P3-EXISTING-B',
      admissionNumber: 'ADM-EXIST-B',
      name: 'School B Private Student',
    },
  });
  await db.teacher.create({
    data: {
      schoolId: schoolA.id,
      employeeId: 'EMP-EXIST-1',
      name: 'Existing Teacher',
    },
  });

  await t.test('offline Ed25519 lifetime license activation, tamper checks, and PC transfer', async () => {
    const initial = await getLicenseStatus(MACHINE_OLD);
    assert.equal(initial.status, 'UNLICENSED');

    const vendor = generateVendorKeyPair();
    const wrongVendor = generateVendorKeyPair();
    await setTrustedPublicKey(vendor.publicKeyPem, creator.id);

    const { licenseKey: oldKey, payload } = issueLifetimeLicenseKey(vendor.privateKeyPem, {
      schoolName: schoolA.name,
      schoolCode: schoolA.code,
      machineId: MACHINE_OLD,
      plan: 'LIFETIME',
      maxStudents: 3500,
      maxStaff: 250,
    });

    // Tampered key rejected
    const tampered = oldKey.slice(0, -2) + (oldKey.endsWith('AA') ? 'BB' : 'AA');
    assert.throws(() => verifyLicenseKey(tampered, vendor.publicKeyPem, MACHINE_OLD), /invalid|tampered/i);

    // Key signed by different private key rejected
    const { licenseKey: forgedKey } = issueLifetimeLicenseKey(wrongVendor.privateKeyPem, {
      schoolName: schoolA.name,
      schoolCode: schoolA.code,
      machineId: MACHINE_OLD,
    });
    assert.throws(() => verifyLicenseKey(forgedKey, vendor.publicKeyPem, MACHINE_OLD), /invalid|tampered/i);

    // Wrong Machine ID rejected
    assert.throws(() => verifyLicenseKey(oldKey, vendor.publicKeyPem, MACHINE_NEW), /different computer/i);

    // Valid activation updates status and school limits (lifetime = null expiry)
    const activated = await activateLicense(oldKey, {
      userId: creator.id,
      isCreator: true,
      machineIdOverride: MACHINE_OLD,
    });
    assert.equal(activated.status, 'ACTIVE');
    assert.equal(activated.license?.type, 'LIFETIME');
    assert.equal(activated.license?.licenseId, payload.licenseId);

    const refreshedSchool = await db.school.findUniqueOrThrow({ where: { id: schoolA.id } });
    assert.equal(refreshedSchool.maxStudents, 3500);
    assert.equal(refreshedSchool.maxStaff, 250);
    assert.equal(refreshedSchool.licenseExpiresAt, null);

    // Opening on a new PC reports WRONG_MACHINE
    assert.equal((await getLicenseStatus(MACHINE_NEW)).status, 'WRONG_MACHINE');

    // Deactivate on old PC -> produces transfer receipt
    const { transferReceipt, payload: xfer } = await deactivateForTransfer({
      userId: creator.id,
      isCreator: true,
      machineIdOverride: MACHINE_OLD,
    });
    assert.ok(transferReceipt.startsWith('CKCAXFER1.'));
    assert.equal(xfer.oldMachineId, MACHINE_OLD);
    assert.equal((await getLicenseStatus(MACHINE_OLD)).status, 'UNLICENSED');

    // Verify transfer receipt detects tampering
    assert.throws(
      () => verifyTransferReceipt(transferReceipt.slice(0, -1) + (transferReceipt.endsWith('0') ? '1' : '0')),
      /checksum/i
    );

    // Vendor re-issues license for new Machine ID
    const reissued = reissueLicenseForNewMachine(vendor.privateKeyPem, transferReceipt, MACHINE_NEW);
    assert.equal(reissued.payload.licenseId, payload.licenseId);
    assert.equal(reissued.payload.machineId, MACHINE_NEW);

    // Old PC cannot use the re-issued key; new PC activates cleanly
    assert.throws(
      () => verifyLicenseKey(reissued.licenseKey, vendor.publicKeyPem, MACHINE_OLD),
      /different computer/i
    );
    const activeNew = await activateLicense(reissued.licenseKey, {
      userId: creator.id,
      isCreator: true,
      machineIdOverride: MACHINE_NEW,
    });
    assert.equal(activeNew.status, 'ACTIVE');
    assert.equal(activeNew.machineId, MACHINE_NEW);
  });

  await t.test('offline LAN server serves portal, enforces auth, blocks Creator, and isolates schools', async () => {
    const status = await startLanServer(0, { userId: adminA.id, schoolId: schoolA.id });
    assert.equal(status.running, true);
    assert.ok(status.port && status.port > 0);
    const base = `http://127.0.0.1:${status.port}`;

    // Health & HTML portal
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal((await healthRes.json()).ok, true);

    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers.get('x-frame-options'), 'DENY');
    assert.ok((await htmlRes.text()).includes('CKCA Offline LAN Portal'));

    // Unauthenticated rejected
    assert.equal((await fetch(`${base}/api/students`)).status, 401);

    // Creator login blocked over LAN
    const creatorRes = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'creator', password: CREATOR_PASS, schoolCode: schoolA.code }),
    });
    assert.ok(creatorRes.status === 401 || creatorRes.status === 403);

    // Valid school admin login
    const loginRes = await fetch(`${base}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: ADMIN_PASS, schoolCode: schoolA.code }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = (await loginRes.json()) as { token: string };
    assert.ok(token);

    // Summary & students scoped ONLY to School A
    const sumRes = await fetch(`${base}/api/summary`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(sumRes.status, 200);
    const summary = (await sumRes.json()) as { students: number; teachers: number };
    assert.equal(summary.students, 1);
    assert.equal(summary.teachers, 1);

    const stuRes = await fetch(`${base}/api/students`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(stuRes.status, 200);
    const stuData = (await stuRes.json()) as { students: Array<{ name: string }> };
    assert.deepEqual(stuData.students.map((s) => s.name), ['School A Existing Student']);

    // Logout revokes token
    const outRes = await fetch(`${base}/api/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(outRes.status, 200);
    assert.equal((await fetch(`${base}/api/summary`, { headers: { Authorization: `Bearer ${token}` } })).status, 401);

    await stopLanServer({ userId: adminA.id, schoolId: schoolA.id });
    assert.equal(getLanServerStatus().running, false);
  });

  await t.test('Excel bulk import previews duplicates/errors and commits valid rows transactionally', async () => {
    // --- Students ---
    const stuTpl = await generateImportTemplateBuffer('students');
    const wbS = new ExcelJS.Workbook();
    await wbS.xlsx.load(stuTpl as unknown as ArrayBuffer);
    const wsS = wbS.getWorksheet('Students')!;
    // Remove example row and fill rows positionally just like a real user editing the template
    wsS.spliceRows(2, 1);
    // Columns: Full Name, Admission No, Class, Section, Roll No, Gender, DOB, Father Name, Father Mobile, Mother Name, Phone, Email, Aadhaar, Blood Group, Address
    wsS.addRow(['Valid Student One', 'ADM-IMP-101', '9', 'A', '1', 'MALE', '2011-03-10', 'Father One', '9876543210', '', '', 'one@example.com', '123456789012', '', '']);
    wsS.addRow(['Valid Student Two', 'ADM-IMP-102', '9', 'B', '', 'FEMALE', '', '', '', '', '', '', '', '', '']);
    wsS.addRow(['Duplicate In DB', 'ADM-EXIST-A', '9', 'A', '', '', '', '', '', '', '', '', '', '', '']);
    wsS.addRow(['Duplicate In File', 'ADM-IMP-101', '9', 'A', '', '', '', '', '', '', '', '', '', '', '']);
    wsS.addRow(['Bad Student Row', 'ADM-IMP-BAD', '', '', '', 'UNKNOWN_X', '', '', '', '', '', 'not-an-email', '12345', '', '']);
    const stuBuf = Buffer.from(await wbS.xlsx.writeBuffer());

    const stuPreview = await previewExcelImport('students', stuBuf, schoolA.id);
    assert.equal(stuPreview.totalRows, 5);
    assert.equal(stuPreview.validCount, 2);
    assert.equal(stuPreview.duplicateCount, 2);
    assert.equal(stuPreview.errorCount, 1);

    const stuCommit = await commitExcelImport('students', stuBuf, {
      userId: adminA.id,
      schoolId: schoolA.id,
      createMissingClasses: true,
    });
    assert.equal(stuCommit.importedCount, 2);
    assert.equal(stuCommit.skippedCount, 3);
    assert.deepEqual(stuCommit.createdClasses, ['9']);
    assert.deepEqual(stuCommit.createdSections, ['9-A', '9-B']);

    // Verify School A count = 1 existing + 2 imported = 3, School B untouched = 1, and DOB parsed from template header
    assert.equal(await db.student.count({ where: { schoolId: schoolA.id, deletedAt: null } }), 3);
    assert.equal(await db.student.count({ where: { schoolId: schoolB.id, deletedAt: null } }), 1);
    const stuOne = await db.student.findFirstOrThrow({ where: { schoolId: schoolA.id, admissionNumber: 'ADM-IMP-101' } });
    assert.ok(stuOne.dateOfBirth instanceof Date && stuOne.dateOfBirth.getFullYear() === 2011);

    // --- Teachers ---
    const tchTpl = await generateImportTemplateBuffer('teachers');
    const wbT = new ExcelJS.Workbook();
    await wbT.xlsx.load(tchTpl as unknown as ArrayBuffer);
    const wsT = wbT.getWorksheet('Teachers')!;
    wsT.spliceRows(2, 1);
    // Columns: Full Name, Employee ID, Subject, Qualification, Gender, Phone, Email, Monthly Salary, Joining Date, Address
    wsT.addRow(['Valid Teacher One', 'EMP-IMP-201', 'Physics', 'M.Sc', 'FEMALE', '', 'physics@example.com', '32000', '2026-04-01', '']);
    wsT.addRow(['Duplicate Teacher DB', 'EMP-EXIST-1', '', '', '', '', '', '', '', '']);
    wsT.addRow(['Missing Emp ID Teacher', '', '', '', '', '', '', '', '', '']);
    const tchBuf = Buffer.from(await wbT.xlsx.writeBuffer());

    const tchPreview = await previewExcelImport('teachers', tchBuf, schoolA.id);
    assert.equal(tchPreview.totalRows, 3);
    assert.equal(tchPreview.validCount, 1);
    assert.equal(tchPreview.duplicateCount, 1);
    assert.equal(tchPreview.errorCount, 1);

    const tchCommit = await commitExcelImport('teachers', tchBuf, {
      userId: adminA.id,
      schoolId: schoolA.id,
    });
    assert.equal(tchCommit.importedCount, 1);
    assert.equal(tchCommit.skippedCount, 2);

    const importedTeacher = await db.teacher.findFirstOrThrow({
      where: { schoolId: schoolA.id, employeeId: 'EMP-IMP-201' },
    });
    assert.equal(importedTeacher.salaryPaise, 3200000);
    assert.ok(importedTeacher.joiningDate instanceof Date && importedTeacher.joiningDate.getFullYear() === 2026);

    // Audit logs recorded
    const auditLogs = await db.auditLog.findMany({
      where: {
        schoolId: schoolA.id,
        action: { in: ['EXCEL_IMPORT_STUDENTS', 'EXCEL_IMPORT_TEACHERS'] },
      },
    });
    assert.equal(auditLogs.length, 2);
  });
});
