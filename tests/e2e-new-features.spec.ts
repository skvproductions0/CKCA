import { test, expect } from '@playwright/test';
import {
  prepareSandbox,
  launchTestElectron,
  loginAsAdmin,
  openSandboxPrisma,
} from './helpers/electronHarness';

test.describe('CKCA 5 New Features E2E Verification', () => {
  test('Admit Cards & Date Sheet, TC/Bonafide Certificates, Class Timetable, Staff Payroll & Expenses, Student Promotions', async () => {
    const ctx = prepareSandbox('e2e-new-features');
    const { app, page, pageErrors } = await launchTestElectron(ctx);

    try {
      await loginAsAdmin(page);

      // 1. Examinations -> Create Exam on Class 8 -> Open Admit Cards & Date Sheet
      await page.getByRole('link', { name: 'Examinations' }).click();
      await page.getByRole('button', { name: /Create Exam/i }).click();
      await page.getByPlaceholder('e.g. Half Yearly').fill('Annual Test Exam');
      const examClassSel = page.locator('select').filter({ hasText: 'Select class' }).last();
      const class8Opt = examClassSel.locator('option', { hasText: /Class 8/i }).first();
      const class8Val = await class8Opt.getAttribute('value');
      if (class8Val) await examClassSel.selectOption(class8Val);
      const todayStr = new Date().toISOString().split('T')[0];
      await page.locator('input[type="date"]').first().fill(todayStr);
      await page.locator('input[type="date"]').nth(1).fill(todayStr);
      await page.getByRole('button', { name: 'Create', exact: true }).click();
      await expect(page.getByText('Annual Test Exam')).toBeVisible();

      const examCard = page.locator('div.card', { hasText: 'Annual Test Exam' }).first();
      await examCard.getByRole('button', { name: /Admit Cards/i }).click();
      await expect(page.getByText(/EXAMINATION ADMIT CARD/i).first()).toBeVisible();
      await page.getByRole('button', { name: /Edit Date Sheet/i }).click();
      await page.getByRole('button', { name: /Save Date Sheet/i }).click();
      await expect(page.getByText(/Exam date sheet saved/i)).toBeVisible();
      await page.getByRole('button', { name: 'Close modal' }).click();

      // 2. Student Profile -> TC / Certificates Modal
      await page.getByRole('link', { name: 'Students' }).click();
      const firstRow = page.locator('tbody tr').first();
      await expect(firstRow).toBeVisible();
      await firstRow.locator('button[title="Actions"]').click();
      await page.getByRole('button', { name: 'View Details' }).click();
      await page.getByRole('button', { name: /TC \/ Certificates/i }).click();
      await expect(page.getByRole('heading', { name: /Issue Student Certificate/i })).toBeVisible();
      await page.locator('select').last().selectOption('TC');
      await expect(page.getByText('Date of Leaving')).toBeVisible();
      await page.getByRole('button', { name: 'Close modal' }).click();

      // 3. Timetable & Teacher Routine -> Select Class 8 (which has subjects), Assign Period + Check Conflict-Free Save
      await page.getByRole('link', { name: 'Timetable' }).click();
      await expect(page.getByRole('heading', { name: /Class Timetable & Routine/i })).toBeVisible();
      const ttClassSel = page.locator('select').filter({ hasText: 'Select class' }).first();
      const ttClass8Val = await ttClassSel.locator('option', { hasText: /Class 8/i }).first().getAttribute('value');
      if (ttClass8Val) await ttClassSel.selectOption(ttClass8Val);
      const monP1Cell = page.locator('tbody tr').first().locator('td').nth(1);
      await monP1Cell.click();
      await expect(page.getByText(/Monday — Period 1/i)).toBeVisible();
      const subjSelect = page.locator('select').filter({ hasText: 'Select subject' }).last();
      const firstSubjVal = await subjSelect.locator('option:not([value=""])').first().getAttribute('value');
      if (firstSubjVal) await subjSelect.selectOption(firstSubjVal);
      const teachSelect = page.locator('select').filter({ hasText: 'Select teacher' }).last();
      const firstTeachVal = await teachSelect.locator('option:not([value=""])').first().getAttribute('value');
      if (firstTeachVal) await teachSelect.selectOption(firstTeachVal);
      await page.getByRole('button', { name: 'Save Period' }).click();
      await expect(page.getByText(/Timetable period saved/i)).toBeVisible();

      await page.getByRole('button', { name: /Teacher Routine/i }).click();
      await expect(page.locator('tbody tr').first()).toBeVisible();

      // 4. Payroll & School Expenses -> Pay Teacher Salary + Add Expense
      await page.getByRole('link', { name: 'Payroll & Expenses' }).click();
      await expect(page.getByRole('heading', { name: /Payroll & School Expenses/i })).toBeVisible();
      const payBtn = page.getByRole('button', { name: /Pay Salary/i }).first();
      await expect(payBtn).toBeVisible();
      await payBtn.click();
      await page.getByRole('button', { name: /Confirm Salary Payment/i }).click();
      await expect(page.getByText(/Salary paid to/i)).toBeVisible();
      await expect(page.getByRole('button', { name: /Salary Slip/i }).first()).toBeVisible();

      await page.getByRole('button', { name: /Expenses & Cashbook/i }).click();
      await page.getByRole('button', { name: /Add Expense/i }).first().click();
      await page.getByPlaceholder('e.g. Monthly Electricity Bill').fill('Lab Equipment Purchase');
      await page.getByPlaceholder('e.g. 2500').fill('1850');
      await page.getByRole('button', { name: 'Save Expense' }).click();
      await expect(page.getByText('Lab Equipment Purchase')).toBeVisible();

      // 5. Promotions -> Select Class 8 (seeded students), Preview & Execute Bulk Promotion
      await page.getByRole('link', { name: 'Promotions' }).click();
      await expect(page.getByRole('heading', { name: /Student Promotions & Rollover/i })).toBeVisible();
      const promoFromClass = page.locator('select').filter({ hasText: 'Select source class' }).first();
      const promoClass8Val = await promoFromClass.locator('option', { hasText: /Class 8/i }).first().getAttribute('value');
      if (promoClass8Val) await promoFromClass.selectOption(promoClass8Val);
      await expect(page.getByRole('button', { name: /Execute Promotion/i })).toBeVisible();
      await page.getByRole('button', { name: /Execute Promotion/i }).click();
      await expect(page.getByText(/Promotion completed/i)).toBeVisible();

      // Verify DB rows persisted properly
      const prisma = openSandboxPrisma(ctx.dbPath);
      try {
        const slotCount = await prisma.timetableSlot.count();
        const salCount = await prisma.salaryPayment.count({ where: { status: 'PAID' } });
        const expRow = await prisma.expense.findFirst({ where: { title: 'Lab Equipment Purchase' } });
        expect(slotCount).toBeGreaterThanOrEqual(1);
        expect(salCount).toBeGreaterThanOrEqual(1);
        expect(expRow).toBeTruthy();
        expect(expRow!.amountPaise).toBe(185000);
      } finally {
        await prisma.$disconnect();
      }

      expect(pageErrors).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
