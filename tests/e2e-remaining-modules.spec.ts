import { TEST_CREATOR } from './helpers/electronHarness';
import fs from 'fs';
import path from 'path';
import { test, expect } from '@playwright/test';
import {
  prepareSandbox,
  launchTestElectron,
  loginAsAdmin,
  openSandboxPrisma,
} from './helpers/electronHarness';

test.describe('CKCA Remaining Modules Full UI E2E', () => {
  test('Student Edit + Recycle Bin, Teachers, Classes + Subjects, Attendance, Payments + Cancel, Reports, Settings/DarkMode, JSON Backup, Creator Console', async () => {
    const ctx = prepareSandbox('e2e-remaining');
    const { app, page, pageErrors } = await launchTestElectron(ctx);

    try {
      await loginAsAdmin(page);

      // 1. Add Student directly (/students/add) -> Edit Student -> Archive -> Restore from Recycle Bin
      await page.getByRole('link', { name: 'Students' }).click();
      await page.getByRole('button', { name: /Add Student/i }).click();
      const nameInput = page.locator('input[required]').first();
      await expect(nameInput).toBeVisible();
      await nameInput.fill('Direct Flow Student');
      await page.locator('input[placeholder="10-digit number"]').first().fill('9811112222');

      const stuClassSel = page.locator('select').filter({ hasText: 'Select class' }).first();
      const class8Opt = stuClassSel.locator('option', { hasText: /Class 8/i }).first();
      const class8Val = await class8Opt.getAttribute('value');
      if (class8Val) await stuClassSel.selectOption(class8Val);

      // Set total fee ₹5000 on direct student creation so payment can be tested later
      await page.getByPlaceholder('e.g. 5000').first().fill('5000');

      const [stuPhotoChooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.getByRole('button', { name: /Upload Photo|Upload/i }).first().click(),
      ]);
      await stuPhotoChooser.setFiles(ctx.samplePhotoPath);
      await page.getByRole('button', { name: /Create Student/i }).click();
      await expect(page.getByRole('heading', { name: 'Students' })).toBeVisible();

      // Search & Edit
      await page.getByPlaceholder(/Search by name, admission no, phone/i).fill('Direct Flow Student');
      const row = page.locator('tr', { hasText: 'Direct Flow Student' }).first();
      await expect(row).toBeVisible();
      await row.locator('button[title="Actions"]').click();
      await page.getByRole('button', { name: 'View Details' }).click();
      await expect(page.getByRole('heading', { name: 'Direct Flow Student' }).first()).toBeVisible();

      await page.locator('button[title="More options"]').click();
      await page.getByRole('button', { name: 'Edit Student' }).click();
      const editNameInput = page.locator('input[required]').first();
      await expect(editNameInput).toBeVisible();
      await editNameInput.fill('Direct Flow Student Edited');
      await page.getByRole('button', { name: /Save Changes & Update/i }).click();
      await expect(page.getByRole('heading', { name: 'Direct Flow Student Edited' }).first()).toBeVisible();

      // Move to Recycle Bin from Students page -> Restore back
      await page.getByRole('heading', { name: 'Direct Flow Student Edited' }).first().waitFor();
      await page.getByRole('link', { name: 'Students' }).click();
      await expect(page.getByRole('heading', { name: 'Students' })).toBeVisible();
      await page.getByPlaceholder(/Search by name, admission no, phone/i).fill('Direct Flow Student Edited');
      const editedRow = page.locator('tr', { hasText: 'Direct Flow Student Edited' }).first();
      await expect(editedRow).toBeVisible();
      await editedRow.locator('button[title="Actions"]').click();
      await page.getByRole('button', { name: 'Delete' }).click();
      await page.locator('input[type="checkbox"]').last().uncheck();
      await page.getByPlaceholder('Direct Flow Student Edited').fill('Direct Flow Student Edited');
      await page.getByRole('button', { name: /Move to Recycle Bin/i }).click();
      await expect(page.getByText(/Student moved to Recycle Bin successfully/i)).toBeVisible();

      await page.getByRole('button', { name: /Recycle Bin/i }).click();
      await expect(page.getByText('Direct Flow Student Edited')).toBeVisible();
      await page
        .locator('tr', { hasText: 'Direct Flow Student Edited' })
        .getByRole('button', { name: /Restore/i })
        .click();
      await expect(page.getByText(/restored successfully/i)).toBeVisible();

      // 2. Classes & Sections + Subjects
      await page.getByRole('link', { name: 'Classes & Sections' }).click();
      await page.getByRole('button', { name: /Add Class/i }).click();
      await page.getByPlaceholder('e.g. 10').fill('12');
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(page.getByText('Class 12')).toBeVisible();

      const cls12Card = page.locator('div.card', { hasText: 'Class 12' }).first();
      await cls12Card.getByRole('button', { name: /Add Section/i }).click();
      await page.getByPlaceholder('e.g. A').fill('A');
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(cls12Card.getByText('Section A')).toBeVisible();

      await page.getByRole('link', { name: 'Subjects' }).click();
      await page.getByRole('button', { name: /Add Subject/i }).first().click();
      await page.getByPlaceholder('e.g. Mathematics, Science, English').fill('Computer Science E2E');
      await page.getByPlaceholder('e.g. MATH, ENG, CS').fill('CS12E2E');
      const subjClassSel = page.locator('select').filter({ hasText: 'Select Class' }).last();
      const cls12Val = await subjClassSel.locator('option', { hasText: /Class 12/i }).first().getAttribute('value');
      if (cls12Val) await subjClassSel.selectOption(cls12Val);
      await page.getByRole('button', { name: 'Save Subject' }).click();
      await expect(page.getByText('Computer Science E2E')).toBeVisible();

      // 3. Teachers Add
      await page.getByRole('link', { name: 'Teachers' }).click();
      await page.getByRole('button', { name: /Add Teacher/i }).first().click();
      await page.getByPlaceholder('e.g. Amit Kumar Sharma').fill('E2E Teacher One');
      await page.getByPlaceholder('10-digit mobile number').fill('9822223333');
      await page.getByPlaceholder('e.g. Mathematics, Science').fill('Physics');
      await page.getByRole('button', { name: /Save & Add Teacher/i }).click();
      await expect(page.getByRole('heading', { name: 'Teachers' })).toBeVisible();
      await page.getByPlaceholder(/Search teachers/i).fill('E2E Teacher One');
      await expect(page.getByText('E2E Teacher One')).toBeVisible();

      // 4. Attendance Marking -> Verify saves & Dashboard Attendance Trend updates
      await page.getByRole('link', { name: 'Attendance' }).click();
      const attClassSel = page.locator('select').filter({ hasText: 'Select class' }).first();
      if (class8Val) await attClassSel.selectOption(class8Val);
      await expect(page.getByRole('button', { name: /Save Attendance/i })).toBeVisible();
      await page.getByRole('button', { name: 'All Present' }).click();
      await page.getByRole('button', { name: /Save Attendance/i }).click();
      await expect(page.getByText(/Attendance saved/i)).toBeVisible();

      await page.getByRole('link', { name: 'Dashboard' }).click();
      await expect(page.getByText('Attendance Trend')).toBeVisible();
      await expect(page.getByText('No attendance data yet')).toHaveCount(0);

      // 5. Payments -> Record Payment for Student -> Cancel Payment -> Verify Reversal
      await page.getByRole('link', { name: 'Payments' }).click();
      await page.getByRole('button', { name: /Record Payment/i }).first().click();
      await page.getByPlaceholder(/Type student name, admission no/i).fill('Direct Flow Student Edited');
      const stuSelect = page.locator('select').filter({ hasText: '-- Choose Student from list --' }).first();
      const targetOpt = stuSelect.locator('option', { hasText: /Direct Flow Student Edited/i }).first();
      const targetVal = await targetOpt.getAttribute('value');
      expect(targetVal).toBeTruthy();
      await stuSelect.selectOption(targetVal!);

      await page.getByPlaceholder('Enter payment amount').fill('1500');
      await page.getByRole('button', { name: /Record Payment & Generate Receipt/i }).click();
      await expect(page.getByText(/Payment recorded successfully/i)).toBeVisible();

      // Go back to Payments table & cancel that payment -> verify status & fee reversal
      await page.getByRole('link', { name: 'Payments' }).click();
      await page.getByPlaceholder(/Search by receipt number, student name/i).fill('Direct Flow Student Edited');
      const payRow = page.locator('tr', { hasText: 'Direct Flow Student Edited' }).first();
      await expect(payRow).toBeVisible();
      await payRow.locator('button[title="Cancel Payment"]').click();
      await page.getByRole('button', { name: 'Yes, Cancel Payment' }).click();
      await expect(page.getByText(/No payments recorded|CANCELLED/i).first()).toBeVisible();

      // 6. Reports, Notifications, Settings + Dark Mode Toggle + JSON Backup
      await page.getByRole('link', { name: 'Reports' }).click();
      await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible();

      await page.getByRole('link', { name: 'Notifications' }).click();
      await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();

      await page.getByRole('link', { name: 'Settings' }).click();
      await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();

      const themeBtn = page
        .locator('header button[title*="mode" i], header button:has(svg.lucide-moon), header button:has(svg.lucide-sun)')
        .first();
      await themeBtn.click();
      const isDarkAfter = await page.evaluate(() => document.documentElement.classList.contains('dark'));
      expect(isDarkAfter).toBe(true);
      await themeBtn.click();

      await page.getByRole('link', { name: 'Backup & Restore' }).click();
      await page.getByRole('button', { name: /Backup as JSON/i }).click();
      await expect(page.getByText(/JSON backup created/i)).toBeVisible();
      const jsonBackups = fs.readdirSync(path.join(ctx.dataDir, 'backups', 'schools'), { recursive: true, encoding: 'utf8' }).filter((f) => path.basename(f).startsWith('school-backup-') && !f.includes('.assets') && f.endsWith('.json'));
      expect(jsonBackups.length).toBeGreaterThanOrEqual(1);
      const parsedBackup = JSON.parse(fs.readFileSync(path.join(ctx.dataDir, 'backups', 'schools', jsonBackups[0]), 'utf8'));
      expect(parsedBackup?.format).toBe('ckca-json-backup');
      expect(Array.isArray(parsedBackup?.tables?.students)).toBe(true);
      expect(Array.isArray(parsedBackup?.attachments)).toBe(true);

      // Verify DB state cleanly
      const prisma = openSandboxPrisma(ctx.dbPath);
      try {
        const restoredStu = await prisma.student.findFirst({
          where: { name: 'Direct Flow Student Edited', deletedAt: null },
          include: { studentFees: true, feePayments: true },
        });
        const createdTeacher = await prisma.teacher.findFirst({ where: { name: 'E2E Teacher One', deletedAt: null } });
        const createdSubject = await prisma.subject.findFirst({ where: { code: 'CS12E2E' } });
        expect(restoredStu).toBeTruthy();
        // After cancelled payment, paidPaise should be reversed back to 0 and payment marked CANCELLED!
        expect(restoredStu!.studentFees[0]?.paidPaise).toBe(0);
        expect(restoredStu!.feePayments[0]?.status).toBe('CANCELLED');
        expect(createdTeacher).toBeTruthy();
        expect(createdSubject).toBeTruthy();
      } finally {
        await prisma.$disconnect();
      }

      // 7. Creator Console Login
      await page.locator('button:has-text("Super Admin")').first().click();
      await page.getByRole('button', { name: 'Logout' }).click();
      await expect(page.getByRole('button', { name: /Creator Portal/i })).toBeVisible();
      await page.getByRole('button', { name: /Creator Portal/i }).click();
      await page.getByPlaceholder('Enter password').fill(TEST_CREATOR);
      await page.getByRole('button', { name: /Enter Creator Console/i }).click();
      await expect(page.getByText('Creator Level Control Centre')).toBeVisible();

      expect(pageErrors).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
