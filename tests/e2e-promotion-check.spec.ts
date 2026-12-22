import { test, expect } from '@playwright/test';
import {
  prepareSandbox,
  launchTestElectron,
  loginAsAdmin,
  openSandboxPrisma,
} from './helpers/electronHarness';

test.describe('Promotion UI End-to-End Verification', () => {
  test('Promotes passed students and retains failed students with original sections intact', async () => {
    const ctx = prepareSandbox('e2e-promotion-check');

    // Seed isolated exam marks in sandbox copy: all Class 8 (2025-26) students PASS except 1 sectioned + 1 unsectioned FAIL
    const prisma = openSandboxPrisma(ctx.dbPath);
    let sourceYearId = '';
    let targetYearId = '';
    let class8Id = '';
    let class9Id = '';
    let class9SecAId = '';
    let failWithSecId = '';
    let failWithSecOriginalSectionId: string | null = null;
    let failNoSecId = '';
    let totalClass8 = 0;

    try {
      const school = await prisma.school.findFirst({ where: { code: 'CKCA01' } });
      expect(school).toBeTruthy();

      const years = await prisma.academicYear.findMany({
        where: { schoolId: school!.id },
        orderBy: { startDate: 'asc' },
      });
      const sourceYear = years.find((y) => y.name === '2025-26')!;
      const targetYear = years.find((y) => y.name === '2026-27')!;
      sourceYearId = sourceYear.id;
      targetYearId = targetYear.id;

      const class8 = await prisma.class.findFirst({
        where: { schoolId: school!.id, name: '8', deletedAt: null },
        include: { subjects: { where: { deletedAt: null } }, sections: true },
      });
      const class9 = await prisma.class.findFirst({
        where: { schoolId: school!.id, name: '9', deletedAt: null },
        include: { sections: true },
      });
      expect(class8 && class9).toBeTruthy();
      class8Id = class8!.id;
      class9Id = class9!.id;
      class9SecAId = class9!.sections.find((s) => s.name === 'A')!.id;

      const students = await prisma.student.findMany({
        where: {
          schoolId: school!.id,
          classId: class8Id,
          academicYearId: sourceYearId,
          status: 'ACTIVE',
          deletedAt: null,
        },
        orderBy: [{ rollNumber: 'asc' }, { name: 'asc' }],
      });
      totalClass8 = students.length;
      expect(totalClass8).toBeGreaterThanOrEqual(3);

      const failWithSec = students.find((s) => Boolean(s.sectionId))!;
      const failNoSec = students.find((s) => !s.sectionId)!;
      failWithSecId = failWithSec.id;
      failWithSecOriginalSectionId = failWithSec.sectionId;
      failNoSecId = failNoSec.id;

      const exam = await prisma.exam.create({
        data: {
          schoolId: school!.id,
          name: 'Annual UI Check Exam',
          academicYearId: sourceYearId,
          classId: class8Id,
          startDate: new Date('2026-03-01'),
          endDate: new Date('2026-03-10'),
        },
      });
      await prisma.result.deleteMany({
        where: { studentId: { in: students.map((s) => s.id) }, academicYearId: sourceYearId },
      });

      for (const stu of students) {
        const isFail = stu.id === failWithSecId || stu.id === failNoSecId;
        for (let i = 0; i < class8!.subjects.length; i++) {
          const sub = class8!.subjects[i];
          const passMark = sub.passingMarks ?? 40;
          const marks = isFail && i === 0 ? Math.max(0, passMark - 15) : 82;
          await prisma.result.create({
            data: {
              schoolId: school!.id,
              studentId: stu.id,
              examId: exam.id,
              subjectId: sub.id,
              academicYearId: sourceYearId,
              marksObtained: marks,
              maxMarks: sub.maxMarks || 100,
              percentage: marks,
              grade: marks >= passMark ? 'A' : 'F',
            },
          });
        }
      }
    } finally {
      await prisma.$disconnect();
    }

    const { app, page, pageErrors } = await launchTestElectron(ctx);

    try {
      await loginAsAdmin(page);
      await page.getByRole('link', { name: 'Promotions' }).click();
      await expect(page.getByRole('heading', { name: /Student Promotions & Rollover/i })).toBeVisible();

      // Verify double "Class Class 1" label bug is fixed
      const fromClassSelect = page.locator('select').nth(2); // TopNav session(0), From Session(1), From Class(2)
      await expect(fromClassSelect.locator('option', { hasText: 'Class Class 1' })).toHaveCount(0);

      // Select From Session = 2025-26, From Class = Class 8
      const fromSessionSelect = page.locator('select').nth(1);
      await fromSessionSelect.selectOption(sourceYearId);
      await fromClassSelect.selectOption(class8Id);

      // Wait for preview rows
      await expect(page.getByText(/PASS \(/i).first()).toBeVisible();
      await expect(page.getByText(/FAIL \(/i)).toHaveCount(2);

      // Select Target Session = 2026-27, Target Next Class = Class 9, Target Section = Section A
      const targetSessionSelect = page.locator('select').nth(4);
      const targetClassSelect = page.locator('select').nth(5);
      const targetSectionSelect = page.locator('select').nth(6);
      await targetSessionSelect.selectOption(targetYearId);
      await targetClassSelect.selectOption(class9Id);
      await targetSectionSelect.selectOption(class9SecAId);

      // Execute Promotion via UI button
      await page.getByRole('button', { name: /Execute Promotion/i }).click();
      const expectedPromoted = totalClass8 - 2;
      await expect(
        page.getByText(new RegExp(`Promoted: ${expectedPromoted}, Retained: 2`, 'i'))
      ).toBeVisible();

      // Verify database integrity after UI promotion
      const verifyPrisma = openSandboxPrisma(ctx.dbPath);
      try {
        const retainedSecStu = await verifyPrisma.student.findUnique({ where: { id: failWithSecId } });
        const retainedNullStu = await verifyPrisma.student.findUnique({ where: { id: failNoSecId } });

        expect(retainedSecStu!.classId).toBe(class8Id);
        expect(retainedSecStu!.sectionId).toBe(failWithSecOriginalSectionId);
        expect(retainedSecStu!.academicYearId).toBe(targetYearId);

        expect(retainedNullStu!.classId).toBe(class8Id);
        expect(retainedNullStu!.sectionId).toBeNull();
        expect(retainedNullStu!.academicYearId).toBe(targetYearId);

        const promotedInClass9 = await verifyPrisma.student.count({
          where: {
            classId: class9Id,
            sectionId: class9SecAId,
            academicYearId: targetYearId,
            status: 'ACTIVE',
          },
        });
        expect(promotedInClass9).toBeGreaterThanOrEqual(expectedPromoted);
      } finally {
        await verifyPrisma.$disconnect();
      }

      expect(pageErrors).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
