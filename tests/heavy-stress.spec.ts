import fs from 'fs';
import path from 'path';
import { test, expect } from '@playwright/test';
import {
  prepareSandbox,
  launchTestElectron,
  loginAsAdmin,
  openSandboxPrisma,
} from './helpers/electronHarness';

test.describe('Heavy Data Stress & Performance Benchmark (500+ Students)', () => {
  test('Seed 500 students + 1000 payments + 1500 attendance + 1000 results and verify Electron UI stability', async () => {
    const ctx = prepareSandbox('heavy-stress');
    const prisma = openSandboxPrisma(ctx.dbPath);

    let targetClassId = '';
    try {
      const school = await prisma.school.findFirst({ where: { deletedAt: null } });
      const year = await prisma.academicYear.findFirst({ where: { schoolId: school!.id, isCurrent: true } });
      const classes = await prisma.class.findMany({
        where: { schoolId: school!.id, deletedAt: null },
        include: { sections: true },
      });
      const cls = classes[0];
      targetClassId = cls.id;
      const sections = cls.sections;
      const feeCat = await prisma.feeCategory.findFirst({ where: { schoolId: school!.id } });
      const subjects = await prisma.subject.findMany({
        where: { classId: cls.id, deletedAt: null },
        take: 2,
      });
      let exam = await prisma.exam.findFirst({ where: { classId: cls.id, academicYearId: year!.id } });
      if (!exam) {
        exam = await prisma.exam.create({
          data: {
            schoolId: school!.id,
            name: 'Stress Benchmark Exam',
            academicYearId: year!.id,
            classId: cls.id,
            startDate: new Date(),
            endDate: new Date(),
          },
        });
      }

      const startSeed = Date.now();
      const studentCount = 500;
      const batchStudents = [];
      for (let i = 1; i <= studentCount; i++) {
        const sec = sections[i % Math.max(1, sections.length)];
        batchStudents.push({
          id: `stress-stu-${String(i).padStart(4, '0')}`,
          schoolId: school!.id,
          studentId: `STU-STR-${String(i).padStart(4, '0')}`,
          admissionNumber: `ADM-STR-${String(i).padStart(4, '0')}`,
          name: `Stress Student ${String(i).padStart(4, '0')}`,
          fatherName: `Father ${i}`,
          phone: `98000${String(i).padStart(5, '0')}`,
          fatherMobile: `98000${String(i).padStart(5, '0')}`,
          classId: cls.id,
          sectionId: sec?.id || null,
          academicYearId: year!.id,
          rollNumber: String(i),
          status: 'ACTIVE',
          photoPath: ctx.samplePhotoPath,
        });
      }
      await prisma.student.createMany({ data: batchStudents });

      const batchFees = [];
      const batchPayments = [];
      const batchAttendance = [];
      const batchResults = [];

      for (let i = 1; i <= studentCount; i++) {
        const sid = `stress-stu-${String(i).padStart(4, '0')}`;
        const paid = (i % 5) * 200000;
        const total = 1000000;
        batchFees.push({
          schoolId: school!.id,
          studentId: sid,
          academicYearId: year!.id,
          totalPaise: total,
          paidPaise: paid,
          discountPaise: 0,
        });

        for (let p = 1; p <= 2; p++) {
          batchPayments.push({
            schoolId: school!.id,
            receiptNumber: `STR-REC-${i}-${p}`,
            studentId: sid,
            academicYearId: year!.id,
            feeCategoryId: feeCat?.id || null,
            amountPaise: 100000,
            paymentDate: new Date(),
            paymentMethod: p === 1 ? 'CASH' : 'UPI',
            previousDuePaise: total,
            currentDuePaise: Math.max(0, total - paid),
            status: 'COMPLETED',
          });
        }

        const sec = sections[i % Math.max(1, sections.length)];
        if (sec) {
          for (let d = 1; d <= 3; d++) {
            batchAttendance.push({
              schoolId: school!.id,
              studentId: sid,
              sectionId: sec.id,
              academicYearId: year!.id,
              date: new Date(2026, 10, d),
              status: d === 3 && i % 4 === 0 ? 'ABSENT' : 'PRESENT',
            });
          }
        }

        for (const subj of subjects) {
          const marks = 25 + ((i * 17) % 75);
          batchResults.push({
            schoolId: school!.id,
            studentId: sid,
            examId: exam.id,
            subjectId: subj.id,
            academicYearId: year!.id,
            marksObtained: marks,
            maxMarks: subj.maxMarks,
            percentage: Math.round((marks / subj.maxMarks) * 10000) / 100,
            grade: marks >= 80 ? 'A' : marks >= 60 ? 'B' : marks >= 33 ? 'C' : 'F',
          });
        }
      }

      await prisma.studentFee.createMany({ data: batchFees });
      await prisma.feePayment.createMany({ data: batchPayments });
      await prisma.attendance.createMany({ data: batchAttendance });
      if (batchResults.length > 0) {
        await prisma.result.createMany({ data: batchResults });
      }
      console.log(`Seeded 500 students + heavy records in ${Date.now() - startSeed}ms`);
    } finally {
      await prisma.$disconnect();
    }

    const { app, page, pageErrors } = await launchTestElectron(ctx);
    try {
      const t0 = Date.now();
      await loginAsAdmin(page);
      console.log(`Dashboard loaded with 500+ students in ${Date.now() - t0}ms`);
      await expect(page.getByText('Total Students')).toBeVisible();

      // 1. Students list with 500+ rows + search + ID Cards preview
      const tStu = Date.now();
      await page.getByRole('link', { name: 'Students' }).click();
      await expect(page.getByText(/Stress Student 0001/i).first()).toBeVisible();
      console.log(`Students page rendered in ${Date.now() - tStu}ms`);

      await page.getByPlaceholder(/Search by name, admission no, phone/i).fill('Stress Student 0499');
      await expect(page.getByText('Stress Student 0499')).toBeVisible();

      await page.getByRole('button', { name: /ID Cards/i }).click();
      await expect(page.getByText(/STUDENT IDENTITY CARD/i).first()).toBeVisible();
      await page.getByRole('button', { name: 'Close modal' }).click();
      await expect(page.getByText(/STUDENT IDENTITY CARD/i)).toHaveCount(0);

      // 2. Fees Pending Filter under heavy data
      const tFees = Date.now();
      await page.getByRole('link', { name: 'Fees' }).click();
      await expect(page.getByText('Pending Fees')).toBeVisible();
      console.log(`Fees page rendered under heavy data in ${Date.now() - tFees}ms`);

      // 3. Results Class Tabulation Sheet under 500+ students
      const tRes = Date.now();
      await page.getByRole('link', { name: 'Results' }).click();
      await page.getByRole('button', { name: /Class Result Sheet/i }).click();
      await expect(page.getByText('Class Strength')).toBeVisible();
      console.log(`Results broadsheet loaded under heavy data in ${Date.now() - tRes}ms`);

      // 4. Backup heavy SQLite DB
      const tBak = Date.now();
      await page.getByRole('link', { name: 'Backup & Restore' }).click();
      await page.getByRole('button', { name: /Backup SQLite/i }).first().click();
      await expect(page.getByText(/SQLite backup created/i)).toBeVisible();
      console.log(`Heavy DB SQLite backup completed in ${Date.now() - tBak}ms`);

      const backups = fs.readdirSync(path.join(ctx.dataDir, 'backups', 'schools'), { recursive: true, encoding: 'utf8' }).filter((f) => path.basename(f).startsWith('school-backup-') && !f.includes('.assets') && f.endsWith('.db'));
      expect(backups.length).toBeGreaterThanOrEqual(1);
      expect(targetClassId).toBeTruthy();
      expect(pageErrors).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
