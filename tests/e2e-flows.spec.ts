import fs from 'fs';
import path from 'path';
import { test, expect } from '@playwright/test';
import {
  prepareSandbox,
  launchTestElectron,
  loginAsAdmin,
  openSandboxPrisma,
} from './helpers/electronHarness';

test.describe('CKCA Electron Desktop E2E Flows', () => {
  test('Full School Workflow: Login -> Admission (Photo + Docs + Fee) -> Students & ID Card -> Fees -> Results & Report Card -> Backup', async () => {
    const ctx = prepareSandbox('e2e-flows');
    const { app, page, pageErrors } = await launchTestElectron(ctx);

    try {
      // 1. Login & Dashboard
      await loginAsAdmin(page);
      await expect(page.getByText('Class-wise Students')).toBeVisible();

      // 2. New Admission with Photo + Multiple Documents + Fee
      await page.getByRole('link', { name: 'Admissions' }).click();
      await expect(page.getByRole('heading', { name: 'Admissions' })).toBeVisible();
      await page.getByRole('button', { name: /New Admission/i }).click();
      await expect(page.getByPlaceholder("Enter student's full name")).toBeVisible();

      const uniqueName = 'Playwright Test Student';
      await page.getByPlaceholder("Enter student's full name").fill(uniqueName);
      await page.locator('input[type="date"]').first().fill('2013-08-15');
      await page.locator('select').filter({ hasText: 'Male' }).first().selectOption('Male');

      // Select Class (prefer Class 8 which has subjects configured) & Section
      const classSelect = page.locator('select').filter({ hasText: 'Select class' }).first();
      const class8Opt = classSelect.locator('option', { hasText: /Class 8/i }).first();
      const firstClassVal =
        (await class8Opt.count()) > 0
          ? await class8Opt.getAttribute('value')
          : await classSelect.locator('option:not([value=""])').first().getAttribute('value');
      expect(firstClassVal).toBeTruthy();
      await classSelect.selectOption(firstClassVal!);

      // Parent Details
      await page.locator('input[placeholder="10-digit number"]').first().fill('9876543210');

      // Upload Student Photo via FileChooser
      const [photoChooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.getByRole('button', { name: /Upload/i }).first().click(),
      ]);
      await photoChooser.setFiles(ctx.samplePhotoPath);
      await expect(page.getByText('Photo attached')).toBeVisible();

      // Upload Student's Aadhaar Card document via FileChooser
      const aadhaarRow = page
        .locator('div.border-b', {
          has: page.locator('span', { hasText: /^Student's Aadhaar Card$/ }),
        })
        .first();
      const [docChooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        aadhaarRow.getByRole('button', { name: /Upload/i }).click(),
      ]);
      await docChooser.setFiles(ctx.samplePdfPath);
      await expect(aadhaarRow.getByText('Attached')).toBeVisible();

      // Upload Father's Aadhaar Card too
      const fatherAadhaarRow = page
        .locator('div.border-b', {
          has: page.locator('span', { hasText: /^Father's Aadhaar Card$/ }),
        })
        .first();
      const [docChooser2] = await Promise.all([
        page.waitForEvent('filechooser'),
        fatherAadhaarRow.getByRole('button', { name: /Upload/i }).click(),
      ]);
      await docChooser2.setFiles(ctx.samplePhotoPath);
      await expect(fatherAadhaarRow.getByText('Attached')).toBeVisible();

      // Fee Details
      await page.getByPlaceholder('e.g. 5000').first().fill('8000');
      await page.getByPlaceholder('e.g. 5000').nth(1).fill('3000');

      // Submit Admission
      await page.getByRole('button', { name: 'Complete Admission' }).click();
      await expect(page.getByRole('heading', { name: 'Admissions' })).toBeVisible();

      // Verify in DB that student, photo & all documents were saved to sandbox uploads
      const prisma = openSandboxPrisma(ctx.dbPath);
      try {
        const createdStu = await prisma.student.findFirst({
          where: { name: uniqueName },
          include: { documents: true, studentFees: true, feePayments: true },
        });
        expect(createdStu).toBeTruthy();
        expect(createdStu!.photoPath).toBeTruthy();
        expect(fs.existsSync(createdStu!.photoPath!)).toBe(true);
        expect(createdStu!.documents.length).toBeGreaterThanOrEqual(3); // Photo + 2 docs
        expect(createdStu!.studentFees[0]?.paidPaise).toBe(300000);
        expect(createdStu!.feePayments.length).toBe(1);
      } finally {
        await prisma.$disconnect();
      }

      // 3. Students Page -> Search + Open ID Cards Modal -> Download PDF
      await page.getByRole('link', { name: 'Students' }).click();
      await expect(page.getByRole('heading', { name: 'Students' })).toBeVisible();
      await page.getByPlaceholder(/Search by name, admission no, phone/i).fill(uniqueName);
      await expect(page.getByText(uniqueName)).toBeVisible();

      await page.getByRole('button', { name: /ID Cards/i }).click();
      await expect(page.getByText(/STUDENT IDENTITY CARD/i).first()).toBeVisible();
      await page.getByRole('button', { name: 'Close modal' }).click();
      await expect(page.getByText(/STUDENT IDENTITY CARD/i)).toHaveCount(0);

      // Open Student Profile via Row Actions menu -> Verify Documents tab & ID Card button
      const stuRow = page.locator('tr', { hasText: uniqueName }).first();
      await stuRow.locator('button[title="Actions"]').click();
      await page.getByRole('button', { name: 'View Details' }).click();
      await expect(page.getByRole('button', { name: /ID Card/i })).toBeVisible();
      await page.getByRole('button', { name: /Documents/i }).click();
      await expect(page.getByText('student-doc.pdf')).toBeVisible();

      // 4. Fees Page -> Verify Pending Fees Filter works
      await page.getByRole('link', { name: 'Fees' }).click();
      await expect(page.getByRole('heading', { name: 'Fee Management' })).toBeVisible();
      await expect(page.getByText('Pending Fees')).toBeVisible();

      // 5. Examinations -> Create Exam for the active session, then Results -> Marks Entry & Class Result Sheet
      await page.getByRole('link', { name: 'Examinations' }).click();
      await page.getByRole('button', { name: /Create Exam/i }).click();
      await page.getByPlaceholder('e.g. Half Yearly').fill('E2E Half Yearly');
      const examClassSel = page.locator('select').filter({ hasText: 'Select class' }).last();
      await examClassSel.selectOption(firstClassVal!);
      const todayStr = new Date().toISOString().split('T')[0];
      await page.locator('input[type="date"]').first().fill(todayStr);
      await page.locator('input[type="date"]').nth(1).fill(todayStr);
      await page.getByRole('button', { name: 'Create', exact: true }).click();
      await expect(page.getByText('E2E Half Yearly')).toBeVisible();

      await page.getByRole('link', { name: 'Results' }).click();
      await expect(page.getByRole('heading', { name: /Results & Report Cards/i })).toBeVisible();
      const firstMarkInput = page.locator('tbody input[type="number"]').first();
      await expect(firstMarkInput).toBeVisible();
      await firstMarkInput.fill('84');
      await page.getByRole('button', { name: /Save Results/i }).first().click();
      await expect(page.getByText(/Results saved successfully/i)).toBeVisible();
      await page.getByRole('button', { name: /Class Result Sheet/i }).click();
      await expect(page.getByRole('button', { name: /All Report Cards/i })).toBeVisible();
      await page.getByRole('button', { name: /All Report Cards/i }).click();
      await expect(page.getByText(/PROGRESS REPORT CARD/i).first()).toBeVisible();
      await page.getByRole('button', { name: 'Close modal' }).click();
      await expect(page.getByText(/PROGRESS REPORT CARD/i)).toHaveCount(0);

      // 6. Backup & Restore -> Create SQLite Backup inside sandbox
      await page.getByRole('link', { name: 'Backup & Restore' }).click();
      const createBtn = page.getByRole('button', { name: /Backup SQLite/i }).first();
      await createBtn.click();
      await expect(page.getByText(/SQLite backup created/i)).toBeVisible();

      const backups = fs.readdirSync(path.join(ctx.dataDir, 'backups', 'schools'), { recursive: true, encoding: 'utf8' }).filter((f) => path.basename(f).startsWith('school-backup-') && !f.includes('.assets') && f.endsWith('.db'));
      expect(backups.length).toBeGreaterThanOrEqual(1);
      expect(fs.statSync(path.join(ctx.dataDir, 'backups', 'schools', backups[0])).isFile()).toBe(true);

      expect(pageErrors).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
