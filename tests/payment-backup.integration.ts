import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from '../server/services/auth.service';
import { createSchool } from '../server/services/creator.service';
import { TEST_ADMIN } from './helpers/electronHarness';
import { getTemplatePath } from '../server/database/client';
import { initializeDatabase, getPrismaClient, disconnectDatabase } from '../server/database/client';
import { recordPayment, cancelPayment, getPayments, getFeeReports } from '../server/services/fee.service';
import { createBackup, createJsonBackup, restoreBackup, getUploadsPath, autoBackupIfEnabled } from '../server/services/file.service';
import { createCreatorBackup, restoreCreatorBackup } from '../server/services/system.service';
import { flushPendingLocalDataSync } from '../server/services/localDataSync.service';

test('payment reversal and recovery on an isolated SQLite database', async t => {
  const parent = path.resolve('.test-sandbox');
  fs.mkdirSync(parent, { recursive: true });
  const root = fs.mkdtempSync(path.join(parent, 'recovery-'));
  const live = path.join(root, 'live.db');
  process.env.CKCA_TEST_DB_PATH = live;
  process.env.CKCA_TEST_DATA_DIR = root;
  fs.copyFileSync(getTemplatePath(), live);
  t.after(async () => {
    await flushPendingLocalDataSync();
    await disconnectDatabase();
    fs.rmSync(root, { recursive: true, force: true });
  });
  await initializeDatabase();
  const db = getPrismaClient();
  const creator = await getPrismaClient().creatorAccount.findFirstOrThrow();
  await createSchool({ name: 'CK Career Academy', code: 'CKCA01' }, creator.id);
  const { id: schoolId } = await db.school.findFirstOrThrow();
  const { id: collectedById } = await db.user.create({
    data: {
      schoolId,
      username: 'admin',
      email: 'admin@school.edu',
      fullName: 'Super Admin',
      role: 'SUPER_ADMIN',
      passwordHash: await hashPassword(TEST_ADMIN),
      isActive: true,
    },
  });
  await db.$queryRawUnsafe('PRAGMA journal_mode=WAL');
  const photoPath = path.join(getUploadsPath(), 'sample.png');
  fs.writeFileSync(photoPath, 'original');
  const student = await db.student.create({ data: {
    schoolId, studentId: '1', admissionNumber: '1', name: 'Test', photoPath,
  } });
  const input = { studentId: student.id, paymentDate: new Date(), paymentMethod: 'CASH', collectedById };
  const first = await recordPayment({ ...input, amountPaise: 2500 }, schoolId);
  const second = await recordPayment({ ...input, amountPaise: 4000 }, schoolId);
  const paid = async () => (await getPrismaClient().studentFee.findFirstOrThrow()).paidPaise;
  await assert.rejects(cancelPayment(first.id, collectedById, 'other'));
  const cancel = () => cancelPayment(first.id, collectedById, schoolId);
  const results = await Promise.allSettled([cancel(), cancel()]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(await paid(), 4000);
  const daily = await getFeeReports('daily', undefined, schoolId);
  assert.ok(daily && 'totalPaise' in daily && daily.totalPaise === 4000);
  await assert.rejects(cancel(), /already cancelled/);
  assert.equal((await getPayments({}, schoolId)).payments.find(p => p.id === first.id)?.status, 'CANCELLED');
  await db.studentFee.updateMany({ data: { paidPaise: 0 } });
  await assert.rejects(cancelPayment(second.id, collectedById, schoolId), /paid balance/);
  assert.equal((await db.feePayment.findUniqueOrThrow({ where: { id: second.id } })).status, 'COMPLETED');
  await db.studentFee.updateMany({ data: { paidPaise: 4000 } });
  await flushPendingLocalDataSync();
  const sqlite = await createBackup();
  const json = await createJsonBackup();
  const bad = path.join(root, 'bad.json');
  const payload = JSON.parse(fs.readFileSync(json, 'utf8'));
  fs.writeFileSync(bad, JSON.stringify({ ...payload, tables: { schools: payload.tables.schools, users: [] } }));
  await assert.rejects(restoreBackup(bad), /Incomplete/);
  payload.tables.feePayments[0].studentId = 'missing';
  fs.writeFileSync(bad, JSON.stringify(payload));
  fs.writeFileSync(photoPath, 'newer');
  await assert.rejects(restoreBackup(bad));
  assert.deepEqual(fs.readdirSync(getUploadsPath()), ['sample.png']);
  const corrupt = path.join(root, 'bad.db');
  fs.writeFileSync(corrupt, Buffer.from('SQLite format 3\0corrupt'));
  await assert.rejects(restoreBackup(corrupt));
  assert.equal(await paid(), 4000);
  assert.equal(fs.readFileSync(photoPath, 'utf8'), 'newer');
  // Force a failure after the transaction has started replacing live rows.
  await db.$executeRawUnsafe("CREATE TRIGGER fail_import BEFORE INSERT ON FeePayment BEGIN SELECT RAISE(ABORT, 'test rollback'); END");
  await assert.rejects(restoreBackup(sqlite), /test rollback/);
  assert.equal(await paid(), 4000);
  assert.equal(await db.feePayment.count(), 2);
  await db.$executeRawUnsafe('DROP TRIGGER fail_import');
  for (const file of [sqlite, json]) {
    await cancelPayment(second.id, collectedById, schoolId);
    assert.equal(await paid(), 0);
    await restoreBackup(file);
    assert.equal(await paid(), 4000);
    assert.equal(await getPrismaClient().feePayment.count({ where: { status: 'CANCELLED' } }), 1);
    const restored = await getPrismaClient().student.findFirstOrThrow();
    assert.equal(fs.readFileSync(restored.photoPath!, 'utf8'), 'original');
    assert.equal(fs.readFileSync(photoPath, 'utf8'), 'newer');
  }
  const snapshot = await createCreatorBackup('integration', creator.id);
  await cancelPayment(second.id, collectedById, schoolId);
  await assert.rejects(restoreCreatorBackup(snapshot.backupPath, 'wrong', creator.id), /Invalid Creator password/);
  assert.equal(await paid(), 0);
  const result = await restoreCreatorBackup(snapshot.backupPath, 'creator', creator.id);
  assert.ok(fs.existsSync(result.safetyBackupPath));
  assert.equal(await paid(), 4000);
  await getPrismaClient().schoolSetting.updateMany({ data: { autoBackupEnabled: true } });
  assert.ok(await autoBackupIfEnabled());
  assert.ok(fs.readdirSync(path.join(root, 'backups')).some(f => f.startsWith('pre-restore-safety-')));

  // Optional desktop smoke test against the compiled app, with its own browser profile.
  if (process.env.CKCA_TEST_DESKTOP === '1') {
    const schoolClass = await getPrismaClient().class.create({ data: { schoolId, name: 'Test Class' } });
    const section = await getPrismaClient().section.create({ data: { schoolId, name: 'A', classId: schoolClass.id } });
    await getPrismaClient().student.update({ where: { id: student.id }, data: { classId: schoolClass.id, sectionId: section.id } });
    await disconnectDatabase();
    const { _electron: electron, expect } = await import('@playwright/test');
    const { loginAsAdmin } = await import('./helpers/electronHarness');
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production' };
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await electron.launch({
      args: ['--user-data-dir=' + path.join(root, 'profile'), process.cwd()], env,
    });
    try {
      const page = await app.firstWindow();
      page.on('pageerror', err => console.error(err.message));
      page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text()); });
      page.setDefaultTimeout(12000);
      await loginAsAdmin(page);
      await page.getByRole('link', { name: 'Attendance', exact: true }).click();
      await expect(page.getByText('Unmarked', { exact: true })).toBeVisible();
      const save = page.getByRole('button', { name: 'Save Attendance' });
      await expect(save).toBeDisabled();
      await page.getByRole('button', { name: 'All Present' }).click();
      await save.click();
      await expect(page.getByText('Daily attendance saved successfully!')).toBeVisible();
      await page.getByRole('link', { name: 'Payments', exact: true }).click();
      await page.getByTitle('Cancel Payment', { exact: true }).click();
      await page.getByRole('button', { name: 'Yes, Cancel Payment' }).click();
      await expect(page.getByText('CANCELLED', { exact: true })).toHaveCount(2);
      await page.getByRole('link', { name: 'Backup & Restore' }).click();
      await page.getByRole('button', { name: /Backup SQLite/ }).click();
      await expect(page.getByText(/SQLite backup created/)).toBeVisible();
      await page.getByRole('button', { name: /Backup as JSON/ }).click();
      await expect(page.getByText(/JSON backup created/)).toBeVisible();
      for (const backup of [json, sqlite]) {
        if (backup === sqlite) await page.getByRole('link', { name: 'Backup & Restore' }).click();
        await app.evaluate(({ dialog }, file) => {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
        }, backup);
        await page.getByRole('button', { name: /Select Backup File/ }).click();
        await page.getByRole('button', { name: 'Restore', exact: true }).click();
        await page.getByRole('button', { name: 'Restore', exact: true }).waitFor({ state: 'hidden' });
        await page.waitForFunction(() => !document.body.innerText.includes('Processing...'), undefined, { timeout: 30000 });
        if (await page.getByRole('button', { name: 'Restore', exact: true }).isVisible()) throw Error(await page.locator('body').innerText());
        await page.getByPlaceholder('Enter username').waitFor({ timeout: 30000 });
        await loginAsAdmin(page);
        await page.getByRole('link', { name: 'Payments', exact: true }).click();
        await expect(page.getByTitle('Cancel Payment', { exact: true })).toHaveCount(1);
      }
    } finally {
      await app.close();
    }
    assert.equal(await paid(), 4000);
  }
});

test('desktop setup on a clean installation', { skip: process.env.CKCA_TEST_DESKTOP !== '1' }, async t => {
  const { _electron: electron, expect } = await import('@playwright/test');
  const { loginAsAdmin } = await import('./helpers/electronHarness');
  fs.mkdirSync(path.resolve('.test-sandbox'), { recursive: true });
  const root = fs.mkdtempSync(path.resolve('.test-sandbox', 'clean-'));
  const live = path.join(root, 'empty.db');
  const executablePath = process.env.CKCA_TEST_EXECUTABLE;
  const template = executablePath
    ? path.join(path.dirname(executablePath), 'resources/app/dist-electron/server/database/template.db')
    : getTemplatePath();
  fs.copyFileSync(template, live);
  const env: NodeJS.ProcessEnv = {
    ...process.env, CKCA_TEST_DB_PATH: live, CKCA_TEST_DATA_DIR: root, NODE_ENV: 'production',
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    executablePath,
    args: ['--user-data-dir=' + path.join(root, 'profile'), ...(executablePath ? [] : [process.cwd()])], env,
  });
  t.after(async () => {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const page = await app.firstWindow();
  await page.locator('#admin').fill(TEST_ADMIN);
  await page.locator('#adminConfirm').fill(TEST_ADMIN);
  await page.locator('#creator').fill(TEST_CREATOR);
  await page.locator('#creatorConfirm').fill(TEST_CREATOR);
  await page.getByRole('button', { name: 'Create offline accounts' }).click();
  await page.getByRole('button', { name: /Creator Portal/ }).click();
  await expect(page.getByPlaceholder('Enter password')).toHaveValue('');
  await page.getByRole('button', { name: /School Staff/ }).click();
  await loginAsAdmin(page);
  // Simulate a renderer reload against a main process predating the setup handler.
  await app.evaluate(({ ipcMain }) => ipcMain.removeHandler('auth:needsSetup'));
  await page.locator('button:has-text("Super Admin")').first().click();
  await page.getByRole('button', { name: 'Logout' }).click();
  await expect(page.getByPlaceholder('Enter username')).toBeVisible();
  await expect(page.getByText(/No handler registered/)).toHaveCount(0);
  await page.getByRole('button', { name: /Creator Portal/ }).click();
  await page.getByPlaceholder('Enter password').fill(TEST_CREATOR);
  await page.getByRole('button', { name: /Enter Creator Console/ }).click();
  await page.getByRole('button', { name: 'Logout', exact: true }).last().click();
  await expect(page.getByPlaceholder('Enter username')).toBeVisible();
  await expect(page.getByText(/No handler registered/)).toHaveCount(0);
});
