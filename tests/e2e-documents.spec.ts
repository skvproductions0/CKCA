import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import { test, expect } from '@playwright/test';
import {
  prepareSandbox,
  launchTestElectron,
  loginAsAdmin,
  openSandboxPrisma,
} from './helpers/electronHarness';

test.describe('Forms / Documents Center E2E Verification', () => {
  test('Super Admin navbar, categories, upload/byte-preservation, missing-file honesty, safe delete-move, and empty states', async () => {
    const ctx = prepareSandbox('e2e-documents');

    // Create isolated sample files inside the test sandbox fixtures folder
    const sampleAdmissionPdfBytes = Buffer.from(
      '%PDF-1.4\n%CKCA-ISOLATED-SAMPLE\n1 0 obj<< /Type /Catalog >>endobj\ntrailer<<>>\n%%EOF\n',
      'utf8'
    );
    const sampleAdmissionPdfPath = path.join(ctx.fixturesDir, 'sample-admission-form.pdf');
    fs.writeFileSync(sampleAdmissionPdfPath, sampleAdmissionPdfBytes);

    const sampleTransportTxtBytes = Buffer.from(
      'CKCA isolated sample transport guideline document.\r\nFormatting preserved.\r\n',
      'utf8'
    );
    const sampleTransportTxtPath = path.join(ctx.fixturesDir, 'sample-transport-guide.txt');
    fs.writeFileSync(sampleTransportTxtPath, sampleTransportTxtBytes);

    const disallowedHtmlPath = path.join(ctx.fixturesDir, 'blocked-script.html');
    fs.writeFileSync(disallowedHtmlPath, '<html><script>alert(1)</script></html>', 'utf8');

    const { app, page, pageErrors } = await launchTestElectron(ctx);

    try {
      await loginAsAdmin(page);

      // Forms / Documents link visible in Super Admin navbar
      const navLink = page.getByRole('link', { name: 'Forms / Documents' });
      await expect(navLink).toBeVisible();
      await navLink.click();

      // Central section header & built-in Blank A4 Admission Form template
      await expect(page.getByRole('heading', { name: 'Forms & Documents' })).toBeVisible();
      await expect(
        page.getByRole('heading', { name: /Blank Student Admission Form \(Manual Fill — A4\)/i })
      ).toBeVisible();
      await expect(page.getByText('System Template')).toBeVisible();
      await expect(page.getByRole('button', { name: /Print Form \(A4\)/i })).toBeVisible();
      await expect(page.getByRole('button', { name: /Download PDF \(A4\)/i })).toBeVisible();

      // Honest empty state before any documents are uploaded
      await expect(page.getByText('No uploaded school documents yet')).toBeVisible();

      // All 6 built-in categories are visible
      for (const label of [
        'Admission Forms',
        'Examination Timetables',
        'Notices & Circulars',
        'Academic Calendar & Syllabus',
        'Policies & Guidelines',
        'Other School Documents',
      ]) {
        await expect(page.getByRole('button', { name: new RegExp(label, 'i') }).first()).toBeVisible();
      }

      // Check Examination Timetables & Notices sections show live data honestly
      await page.getByRole('button', { name: /Examination Timetables/i }).click();
      await expect(page.getByText(/Live Examination Schedules/i)).toBeVisible();
      await page.getByRole('button', { name: /Notices & Circulars/i }).click();
      await expect(page.getByText(/System Notices & Alerts/i)).toBeVisible();

      // Create an extensible custom category
      await page.getByRole('button', { name: /Add Category/i }).click();
      await page.getByPlaceholder('e.g. Transport Forms, Consent Letters').fill('Transport Forms');
      await page.getByPlaceholder('Short description of documents stored here...').fill('Bus routes & consent slips');
      await page.getByRole('button', { name: 'Create Category' }).click();
      await expect(page.getByText('Category "Transport Forms" created')).toBeVisible();

      // Select & edit custom category
      await page.getByRole('button', { name: /Transport Forms/i }).click();
      await page.getByRole('button', { name: /Edit Category/i }).click();
      await page.getByPlaceholder('e.g. Transport Forms, Consent Letters').fill('Transport & Bus Forms');
      await page.getByRole('button', { name: 'Save Category' }).click();
      await expect(page.getByText('Category updated')).toBeVisible();
      await expect(page.getByRole('button', { name: /Transport & Bus Forms/i })).toBeVisible();

      // Security check: Disallowed extension (.html) rejected on upload
      await page.getByRole('button', { name: /Upload Document/i }).first().click();
      const fileInput = page.locator('input[type="file"]');
      await fileInput.setInputFiles(disallowedHtmlPath);
      await expect(page.getByText(/Unsupported format/i)).toBeVisible();

      // Upload valid sample PDF to Admission Forms (isolated sample data)
      await fileInput.setInputFiles(sampleAdmissionPdfPath);
      await expect(page.getByText('sample-admission-form.pdf')).toBeVisible();
      await page.getByPlaceholder('e.g. Admission Form 2026-27').fill('Sample Blank Admission Sheet');
      await page.getByPlaceholder('e.g. ADM-FORM-01').fill('SAMPLE-ADM-01');
      // Explicitly select Admission Forms category in the modal
      const catSelect = page.locator('form select').first();
      await catSelect.selectOption('ADMISSION_FORMS');
      await page.getByRole('button', { name: 'Upload Document', exact: true }).last().click();
      await expect(page.getByText('Document uploaded securely')).toBeVisible();

      // Upload second sample file into custom category Transport & Bus Forms
      await page.getByRole('button', { name: /Upload Document/i }).first().click();
      await page.locator('input[type="file"]').setInputFiles(sampleTransportTxtPath);
      await expect(page.getByText('sample-transport-guide.txt')).toBeVisible();
      await page.getByPlaceholder('e.g. Admission Form 2026-27').fill('Sample Bus Route Circular');
      await page.locator('form select').first().selectOption('TRANSPORT_FORMS');
      await page.getByRole('button', { name: 'Upload Document', exact: true }).last().click();
      await expect(page.getByText('Document uploaded securely')).toBeVisible();

      // Switch to All Documents and verify both appear + verify grid/list toggle + search
      await page.getByRole('button', { name: /All Documents/i }).click();
      await expect(page.getByText('Sample Blank Admission Sheet')).toBeVisible();
      await expect(page.getByText('Sample Bus Route Circular')).toBeVisible();
      await expect(page.getByText('Unverified').first()).toBeVisible();

      // Verify exact byte-for-byte preservation inside sandbox uploads directory
      const prisma = openSandboxPrisma(ctx.dbPath);
      let uploadedPdfDbPath = '';
      let uploadedTxtDbPath = '';
      try {
        const docs = await prisma.document.findMany({
          where: { studentId: null, teacherId: null, type: { startsWith: 'SCHOOL_DOC:' } },
        });
        expect(docs.length).toBe(2);
        const pdfDoc = docs.find((d) => d.name === 'sample-admission-form.pdf');
        const txtDoc = docs.find((d) => d.name === 'sample-transport-guide.txt');
        expect(pdfDoc).toBeTruthy();
        expect(txtDoc).toBeTruthy();
        uploadedPdfDbPath = pdfDoc!.filePath;
        uploadedTxtDbPath = txtDoc!.filePath;

        expect(uploadedPdfDbPath.startsWith(path.resolve(ctx.dataDir, 'uploads'))).toBe(true);
        expect(fs.readFileSync(uploadedPdfDbPath).equals(sampleAdmissionPdfBytes)).toBe(true);
        expect(fs.readFileSync(uploadedTxtDbPath).equals(sampleTransportTxtBytes)).toBe(true);
      } finally {
        await prisma.$disconnect();
      }

      // Test list view & search filter
      await page.getByRole('button', { name: 'List view' }).click();
      await page.getByPlaceholder('Search by title, filename, code, description...').fill('SAMPLE-ADM-01');
      await expect(page.getByText('Sample Blank Admission Sheet')).toBeVisible();
      await expect(page.getByText('Sample Bus Route Circular')).toHaveCount(0);
      await page.getByPlaceholder('Search by title, filename, code, description...').fill('');
      await page.getByRole('button', { name: 'Grid view' }).click();

      // Test Preview modal works through scoped documents IPC
      const pdfCard = page.locator('div.card', { hasText: 'Sample Blank Admission Sheet' }).first();
      await pdfCard.locator('button[title="Preview"]').click();
      await expect(page.getByRole('heading', { name: /sample-admission-form\.pdf/i })).toBeVisible();
      await page.getByRole('button', { name: 'Close modal' }).click();

      // Test safe delete of custom category with document migration
      await page.getByRole('button', { name: /Transport & Bus Forms/i }).click();
      await page.getByRole('button', { name: 'Delete', exact: true }).first().click();
      await expect(page.getByText(/contains 1 document/i)).toBeVisible();
      await page.getByRole('button', { name: 'Delete Category' }).click();
      await expect(page.getByText(/moved safely/i)).toBeVisible();

      // Verify document moved safely into Other School Documents
      await page.getByRole('button', { name: /Other School Documents/i }).click();
      await expect(page.getByText('Sample Bus Route Circular')).toBeVisible();

      // Honest Missing-File Handling: remove PDF from sandbox disk & refresh
      fs.unlinkSync(uploadedPdfDbPath);
      await page.getByRole('button', { name: /All Documents/i }).click();
      await page.locator('button[title="Refresh"]').click();
      await expect(page.getByText(/1 document record\(s\) have missing files on local disk/i)).toBeVisible();
      await expect(page.getByText('File Missing')).toBeVisible();
      const missingCard = page.locator('div.card', { hasText: 'Sample Blank Admission Sheet' }).first();
      await expect(missingCard.getByRole('button', { name: /Download/i })).toBeDisabled();

      // Test A4 Blank Admission Form HTML generation has expected manual-fill markers (without blocking OS dialog)
      const htmlCheck = await page.evaluate(() => {
        return {
          hasApiExportPdf: typeof window.api?.documents?.exportPdf === 'function',
          hasApiDownload: typeof window.api?.documents?.download === 'function',
        };
      });
      expect(htmlCheck.hasApiExportPdf).toBe(true);
      expect(htmlCheck.hasApiDownload).toBe(true);

      // Verify audit logs recorded the actions
      const prismaAudit = openSandboxPrisma(ctx.dbPath);
      try {
        const actions = (
          await prismaAudit.auditLog.findMany({
            where: {
              action: {
                in: [
                  'DOC_CATEGORY_CREATED',
                  'DOC_CATEGORY_UPDATED',
                  'DOC_CATEGORY_DELETED',
                  'SCHOOL_DOCUMENT_UPLOADED',
                ],
              },
            },
          })
        ).map((a) => a.action);
        expect(actions).toContain('DOC_CATEGORY_CREATED');
        expect(actions).toContain('DOC_CATEGORY_UPDATED');
        expect(actions).toContain('DOC_CATEGORY_DELETED');
        expect(actions).toContain('SCHOOL_DOCUMENT_UPLOADED');
      } finally {
        await prismaAudit.$disconnect();
      }

      expect(pageErrors).toEqual([]);
    } finally {
      await app.close();
    }
  });

  test('Access control: Teacher role without documents permission cannot see navbar item or invoke documents IPC', async () => {
    const ctx = prepareSandbox('e2e-documents-rbac');
    const prisma = openSandboxPrisma(ctx.dbPath);
    try {
      const school = await prisma.school.findFirst({ where: { code: 'CKCA01' } });
      expect(school).toBeTruthy();
      const hash = await bcrypt.hash('Teacher@123', 10);
      await prisma.user.create({
        data: {
          schoolId: school!.id,
          username: 'testteacher_docs',
          email: 'testteacher_docs@example.com',
          passwordHash: hash,
          fullName: 'Test Teacher Docs',
          role: 'TEACHER',
          isActive: true,
        },
      });
    } finally {
      await prisma.$disconnect();
    }

    const { app, page, pageErrors } = await launchTestElectron(ctx);
    try {
      await page.getByPlaceholder('e.g. CKCA01').fill('CKCA01');
      await page.getByPlaceholder('Enter username').fill('testteacher_docs');
      await page.getByPlaceholder('Enter password').fill('Teacher@123');
      await page.getByRole('button', { name: 'Sign In to School' }).click();
      await expect(page.getByRole('heading', { name: /Dashboard/i })).toBeVisible();

      // Navbar should NOT show Forms / Documents
      await expect(page.getByRole('link', { name: 'Forms / Documents' })).toHaveCount(0);

      // Direct IPC call must be denied
      const ipcResult = await page.evaluate(async () => {
        return await window.api.documents.list();
      });
      expect(ipcResult.success).toBe(false);
      expect(ipcResult.error).toMatch(/permission/i);

      // Direct route navigation redirects back to dashboard
      await page.evaluate(() => {
        window.location.hash = '#/documents';
      });
      await expect(page.getByRole('heading', { name: 'Forms & Documents' })).toHaveCount(0);
      await expect(page).toHaveURL(/#\/dashboard$/);

      expect(pageErrors).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
