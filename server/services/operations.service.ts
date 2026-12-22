import { getPrismaClient } from '../database/client';
import { createAuditLog } from './auth.service';
import { calculatePercentage } from '../utils/helpers';
import { scheduleLocalDataSync } from './localDataSync.service';

export interface ExamScheduleEntry {
  subjectId?: string;
  subjectName: string;
  examDate: string;
  startTime: string;
  endTime: string;
  roomNo?: string;
}

export async function saveExamSchedule(
  examId: string,
  schedule: ExamScheduleEntry[],
  userId: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  const exam = await db.exam.findUnique({ where: { id: examId } });
  if (!exam || (schoolId && exam.schoolId && exam.schoolId !== schoolId)) {
    throw new Error('Exam not found.');
  }

  const updated = await db.exam.update({
    where: { id: examId },
    data: { scheduleJson: JSON.stringify(schedule || []) },
    include: { class: true, academicYear: true },
  });

  await createAuditLog(userId, 'EXAM_SCHEDULE_UPDATED', 'Exam', examId, `Updated exam schedule (${schedule.length} entries)`, schoolId);
  scheduleLocalDataSync();
  return updated;
}

export async function getExamAdmitCardsData(examId: string, sectionId?: string, schoolId?: string) {
  const db = getPrismaClient();
  const exam = await db.exam.findUnique({
    where: { id: examId },
    include: { class: true, academicYear: true },
  });
  if (!exam || (schoolId && exam.schoolId && exam.schoolId !== schoolId)) {
    throw new Error('Exam not found.');
  }

  let schedule: ExamScheduleEntry[] = [];
  if (exam.scheduleJson) {
    try {
      const parsed = JSON.parse(exam.scheduleJson);
      if (Array.isArray(parsed)) schedule = parsed;
    } catch {
      schedule = [];
    }
  }

  const [students, subjects] = await Promise.all([
    db.student.findMany({
      where: {
        classId: exam.classId,
        ...(sectionId ? { sectionId } : {}),
        status: 'ACTIVE',
        deletedAt: null,
        OR: [{ academicYearId: exam.academicYearId }, { academicYearId: null }],
        ...(schoolId ? { schoolId } : {}),
      },
      include: { class: true, section: true, academicYear: true },
      orderBy: [{ rollNumber: 'asc' }, { name: 'asc' }],
    }),
    db.subject.findMany({
      where: { classId: exam.classId, deletedAt: null, isActive: true, ...(schoolId ? { schoolId } : {}) },
      orderBy: { name: 'asc' },
    }),
  ]);

  if (schedule.length === 0 && subjects.length > 0) {
    schedule = subjects.map((subj) => ({
      subjectId: subj.id,
      subjectName: subj.name,
      examDate: exam.startDate.toISOString().split('T')[0],
      startTime: '09:00 AM',
      endTime: '12:00 PM',
      roomNo: '',
    }));
  }

  return { exam, schedule, students };
}

// ==================== TIMETABLE ====================

export async function getTimetable(
  filters: { classId?: string; sectionId?: string; teacherId?: string },
  schoolId?: string
) {
  const db = getPrismaClient();
  return db.timetableSlot.findMany({
    where: {
      ...(schoolId ? { schoolId } : {}),
      ...(filters.classId ? { classId: filters.classId } : {}),
      ...(filters.sectionId ? { sectionId: filters.sectionId } : {}),
      ...(filters.teacherId ? { teacherId: filters.teacherId } : {}),
    },
    include: {
      class: true,
      section: true,
      subject: true,
      teacher: true,
    },
    orderBy: [{ dayOfWeek: 'asc' }, { periodNo: 'asc' }],
  });
}

export async function saveTimetableSlot(
  data: {
    classId: string;
    sectionId: string;
    dayOfWeek: number;
    periodNo: number;
    startTime: string;
    endTime: string;
    subjectId?: string | null;
    teacherId?: string | null;
    roomNo?: string | null;
  },
  userId: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  if (!data.classId || !data.sectionId) {
    throw new Error('Class and section are required.');
  }

  const targetSchoolId = schoolId || null;
  const cleanTeacherId = data.teacherId?.trim() || null;
  const cleanSubjectId = data.subjectId?.trim() || null;

  // Check teacher double-booking across other sections at the same day & period
  if (cleanTeacherId) {
    const conflict = await db.timetableSlot.findFirst({
      where: {
        teacherId: cleanTeacherId,
        dayOfWeek: data.dayOfWeek,
        periodNo: data.periodNo,
        NOT: { sectionId: data.sectionId },
        ...(targetSchoolId ? { schoolId: targetSchoolId } : {}),
      },
      include: { class: true, section: true, teacher: true },
    });
    if (conflict) {
      throw new Error(
        `${conflict.teacher?.name || 'Teacher'} is already assigned to Class ${conflict.class?.name || ''}-${conflict.section?.name || ''} in Period ${data.periodNo}.`
      );
    }
  }

  const slot = await db.timetableSlot.upsert({
    where: {
      sectionId_dayOfWeek_periodNo: {
        sectionId: data.sectionId,
        dayOfWeek: data.dayOfWeek,
        periodNo: data.periodNo,
      },
    },
    create: {
      schoolId: targetSchoolId,
      classId: data.classId,
      sectionId: data.sectionId,
      dayOfWeek: data.dayOfWeek,
      periodNo: data.periodNo,
      startTime: data.startTime,
      endTime: data.endTime,
      subjectId: cleanSubjectId,
      teacherId: cleanTeacherId,
      roomNo: data.roomNo?.trim() || null,
    },
    update: {
      classId: data.classId,
      startTime: data.startTime,
      endTime: data.endTime,
      subjectId: cleanSubjectId,
      teacherId: cleanTeacherId,
      roomNo: data.roomNo?.trim() || null,
    },
    include: { class: true, section: true, subject: true, teacher: true },
  });

  await createAuditLog(userId, 'TIMETABLE_UPDATED', 'TimetableSlot', slot.id, `Day ${data.dayOfWeek} Period ${data.periodNo}`, schoolId);
  scheduleLocalDataSync();
  return slot;
}

export async function deleteTimetableSlot(id: string, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  const existing = await db.timetableSlot.findUnique({ where: { id } });
  if (!existing || (schoolId && existing.schoolId && existing.schoolId !== schoolId)) {
    throw new Error('Timetable slot not found.');
  }
  await db.timetableSlot.delete({ where: { id } });
  await createAuditLog(userId, 'TIMETABLE_DELETED', 'TimetableSlot', id, `Deleted period ${existing.periodNo}`, schoolId);
  scheduleLocalDataSync();
  return true;
}

// ==================== TEACHER PAYROLL & EXPENSES ====================

export async function getPayrollSummary(month: number, year: number, schoolId?: string) {
  const db = getPrismaClient();
  const [teachers, payments] = await Promise.all([
    db.teacher.findMany({
      where: {
        deletedAt: null,
        status: 'ACTIVE',
        ...(schoolId ? { schoolId } : {}),
      },
      orderBy: { name: 'asc' },
    }),
    db.salaryPayment.findMany({
      where: {
        month,
        year,
        ...(schoolId ? { schoolId } : {}),
      },
      include: { teacher: true, paidBy: { select: { fullName: true } } },
    }),
  ]);

  const byTeacher = new Map(payments.map((p) => [p.teacherId, p]));
  const rows = teachers.map((t) => {
    const payment = byTeacher.get(t.id) || null;
    return {
      teacher: t,
      payment,
      isPaid: payment?.status === 'PAID',
    };
  });

  const totalBudgetPaise = teachers.reduce((s, t) => s + (t.salaryPaise || 0), 0);
  const totalPaidPaise = payments
    .filter((p) => p.status === 'PAID')
    .reduce((s, p) => s + p.netPaise, 0);
  const paidCount = rows.filter((r) => r.isPaid).length;

  return {
    month,
    year,
    rows,
    summary: {
      totalTeachers: teachers.length,
      paidCount,
      pendingCount: teachers.length - paidCount,
      totalBudgetPaise,
      totalPaidPaise,
    },
  };
}

export async function payTeacherSalary(
  data: {
    teacherId: string;
    month: number;
    year: number;
    basePaise: number;
    bonusPaise?: number;
    deductPaise?: number;
    paymentDate?: string;
    paymentMethod?: string;
    referenceNo?: string;
    remarks?: string;
  },
  userId: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  const teacher = await db.teacher.findUnique({ where: { id: data.teacherId } });
  if (!teacher || (schoolId && teacher.schoolId && teacher.schoolId !== schoolId)) {
    throw new Error('Teacher not found.');
  }

  const bonusPaise = Math.max(0, Math.round(data.bonusPaise || 0));
  const deductPaise = Math.max(0, Math.round(data.deductPaise || 0));
  const basePaise = Math.max(0, Math.round(data.basePaise));
  const netPaise = Math.max(0, basePaise + bonusPaise - deductPaise);

  const existing = await db.salaryPayment.findUnique({
    where: {
      teacherId_month_year: {
        teacherId: data.teacherId,
        month: data.month,
        year: data.year,
      },
    },
  });
  if (existing && existing.status === 'PAID') {
    throw new Error(`Salary for ${teacher.name} (${data.month}/${data.year}) is already paid.`);
  }

  const validUser = userId ? await db.user.findUnique({ where: { id: userId } }) : null;

  const payment = await db.salaryPayment.upsert({
    where: {
      teacherId_month_year: {
        teacherId: data.teacherId,
        month: data.month,
        year: data.year,
      },
    },
    create: {
      schoolId: schoolId || teacher.schoolId || null,
      teacherId: data.teacherId,
      month: data.month,
      year: data.year,
      basePaise,
      bonusPaise,
      deductPaise,
      netPaise,
      paymentDate: data.paymentDate ? new Date(data.paymentDate) : new Date(),
      paymentMethod: data.paymentMethod || 'BANK_TRANSFER',
      referenceNo: data.referenceNo?.trim() || null,
      remarks: data.remarks?.trim() || null,
      status: 'PAID',
      paidById: validUser?.id || null,
    },
    update: {
      basePaise,
      bonusPaise,
      deductPaise,
      netPaise,
      paymentDate: data.paymentDate ? new Date(data.paymentDate) : new Date(),
      paymentMethod: data.paymentMethod || 'BANK_TRANSFER',
      referenceNo: data.referenceNo?.trim() || null,
      remarks: data.remarks?.trim() || null,
      status: 'PAID',
      paidById: validUser?.id || null,
    },
    include: { teacher: true },
  });

  await createAuditLog(userId, 'SALARY_PAID', 'SalaryPayment', payment.id, `Paid salary to ${teacher.name} (${data.month}/${data.year})`, schoolId);
  scheduleLocalDataSync();
  return payment;
}

export async function cancelSalaryPayment(id: string, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  const existing = await db.salaryPayment.findUnique({ where: { id } });
  if (!existing || (schoolId && existing.schoolId && existing.schoolId !== schoolId)) {
    throw new Error('Salary payment not found.');
  }
  const updated = await db.salaryPayment.update({
    where: { id },
    data: { status: 'CANCELLED' },
  });
  await createAuditLog(userId, 'SALARY_CANCELLED', 'SalaryPayment', id, `Cancelled salary payment`, schoolId);
  scheduleLocalDataSync();
  return updated;
}

export async function getExpenses(
  filters: { category?: string; startDate?: string; endDate?: string; search?: string },
  schoolId?: string
) {
  const db = getPrismaClient();
  const dateFilter: Record<string, Date> = {};
  if (filters.startDate) dateFilter.gte = new Date(filters.startDate);
  if (filters.endDate) {
    const end = new Date(filters.endDate);
    end.setHours(23, 59, 59, 999);
    dateFilter.lte = end;
  }

  const where: Record<string, unknown> = {
    ...(schoolId ? { schoolId } : {}),
    ...(filters.category ? { category: filters.category } : {}),
    ...(Object.keys(dateFilter).length > 0 ? { expenseDate: dateFilter } : {}),
    ...(filters.search
      ? {
          OR: [
            { title: { contains: filters.search } },
            { paidTo: { contains: filters.search } },
            { voucherNumber: { contains: filters.search } },
          ],
        }
      : {}),
  };

  const [expenses, feeCollections, salaryPaid] = await Promise.all([
    db.expense.findMany({
      where,
      include: { recordedBy: { select: { fullName: true } } },
      orderBy: { expenseDate: 'desc' },
    }),
    db.feePayment.aggregate({
      where: {
        status: 'COMPLETED',
        ...(schoolId ? { schoolId } : {}),
        ...(Object.keys(dateFilter).length > 0 ? { paymentDate: dateFilter } : {}),
      },
      _sum: { amountPaise: true },
    }),
    db.salaryPayment.aggregate({
      where: {
        status: 'PAID',
        ...(schoolId ? { schoolId } : {}),
        ...(Object.keys(dateFilter).length > 0 ? { paymentDate: dateFilter } : {}),
      },
      _sum: { netPaise: true },
    }),
  ]);

  const totalExpensePaise = expenses.reduce((s, e) => s + e.amountPaise, 0);
  const totalFeeCollectionPaise = feeCollections._sum.amountPaise || 0;
  const totalSalaryPaidPaise = salaryPaid._sum.netPaise || 0;
  const netCashflowPaise = totalFeeCollectionPaise - (totalExpensePaise + totalSalaryPaidPaise);

  const byCategory: Record<string, number> = {};
  for (const e of expenses) {
    byCategory[e.category] = (byCategory[e.category] || 0) + e.amountPaise;
  }

  return {
    expenses,
    byCategory,
    summary: {
      totalExpensePaise,
      totalFeeCollectionPaise,
      totalSalaryPaidPaise,
      netCashflowPaise,
    },
  };
}

export async function createExpense(
  data: {
    title: string;
    category: string;
    amountPaise: number;
    expenseDate?: string;
    paymentMethod?: string;
    voucherNumber?: string;
    paidTo?: string;
    remarks?: string;
  },
  userId: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  if (!data.title?.trim() || data.amountPaise <= 0) {
    throw new Error('Expense title and positive amount are required.');
  }
  const validUser = userId ? await db.user.findUnique({ where: { id: userId } }) : null;
  const exp = await db.expense.create({
    data: {
      schoolId: schoolId || null,
      title: data.title.trim(),
      category: data.category || 'Other',
      amountPaise: Math.round(data.amountPaise),
      expenseDate: data.expenseDate ? new Date(data.expenseDate) : new Date(),
      paymentMethod: data.paymentMethod || 'CASH',
      voucherNumber: data.voucherNumber?.trim() || null,
      paidTo: data.paidTo?.trim() || null,
      remarks: data.remarks?.trim() || null,
      recordedById: validUser?.id || null,
    },
  });
  await createAuditLog(userId, 'EXPENSE_CREATED', 'Expense', exp.id, `${exp.title}: ${exp.amountPaise}`, schoolId);
  scheduleLocalDataSync();
  return exp;
}

export async function deleteExpense(id: string, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  const existing = await db.expense.findUnique({ where: { id } });
  if (!existing || (schoolId && existing.schoolId && existing.schoolId !== schoolId)) {
    throw new Error('Expense not found.');
  }
  await db.expense.delete({ where: { id } });
  await createAuditLog(userId, 'EXPENSE_DELETED', 'Expense', id, existing.title, schoolId);
  scheduleLocalDataSync();
  return true;
}

// ==================== STUDENT PROMOTION & BULK CLASS ROLLOVER ====================

export async function getPromotionPreview(
  sourceYearId: string,
  sourceClassId: string,
  sectionId?: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  const students = await db.student.findMany({
    where: {
      classId: sourceClassId,
      ...(sectionId ? { sectionId } : {}),
      status: 'ACTIVE',
      deletedAt: null,
      OR: [{ academicYearId: sourceYearId }, { academicYearId: null }],
      ...(schoolId ? { schoolId } : {}),
    },
    include: {
      class: true,
      section: true,
      studentFees: { where: { academicYearId: sourceYearId } },
      results: {
        where: { academicYearId: sourceYearId },
        include: { subject: true },
      },
    },
    orderBy: [{ rollNumber: 'asc' }, { name: 'asc' }],
  });

  return students.map((s) => {
    const fee = s.studentFees[0];
    const netPayablePaise = fee
      ? Math.max(0, fee.totalPaise + (fee.previousDuePaise || 0) - (fee.discountPaise || 0))
      : 0;
    const pendingDuePaise = fee ? Math.max(0, netPayablePaise - fee.paidPaise) : 0;

    const totalObtained = s.results.reduce((sum, r) => sum + r.marksObtained, 0);
    const totalMax = s.results.reduce((sum, r) => sum + r.maxMarks, 0);
    const percentage = totalMax > 0 ? calculatePercentage(totalObtained, totalMax) : null;
    const passed =
      s.results.length === 0
        ? null
        : s.results.every((r) => r.marksObtained >= (r.subject?.passingMarks ?? 33));
    const examStatus = passed === null ? 'PENDING' : passed ? 'PASS' : 'FAIL';

    return {
      student: {
        id: s.id,
        name: s.name,
        admissionNumber: s.admissionNumber,
        rollNumber: s.rollNumber,
        photoPath: s.photoPath,
        class: s.class,
        section: s.section,
      },
      examStatus,
      percentage,
      pendingDuePaise,
      recommendedAction: examStatus === 'FAIL' ? 'RETAIN' : 'PROMOTE',
    };
  });
}

export async function executeBulkPromotion(
  data: {
    sourceYearId: string;
    targetYearId: string;
    items: Array<{
      studentId: string;
      action: 'PROMOTE' | 'RETAIN' | 'ALUMNI';
      targetClassId?: string;
      targetSectionId?: string | null;
      newRollNumber?: string | null;
      carryForwardDue?: boolean;
    }>;
  },
  userId: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  if (!data.targetYearId || !Array.isArray(data.items) || data.items.length === 0) {
    throw new Error('Target academic session and at least one student are required.');
  }

  const targetYear = await db.academicYear.findUnique({ where: { id: data.targetYearId } });
  if (!targetYear) throw new Error('Target academic session not found.');

  // Preload active fee structures for targetYear
  const targetStructures = await db.feeStructure.findMany({
    where: {
      academicYearId: data.targetYearId,
      isActive: true,
      ...(schoolId ? { schoolId } : {}),
    },
    include: { items: true },
  });
  const structureByClass = new Map(targetStructures.map((fs) => [fs.classId, fs]));

  let promoted = 0;
  let retained = 0;
  let graduated = 0;

  await db.$transaction(async (tx) => {
    for (const item of data.items) {
      const stu = await tx.student.findUnique({
        where: { id: item.studentId },
        include: { studentFees: { where: { academicYearId: data.sourceYearId } } },
      });
      if (!stu || (schoolId && stu.schoolId && stu.schoolId !== schoolId)) continue;

      if (item.action === 'ALUMNI') {
        await tx.student.update({
          where: { id: stu.id },
          data: { status: 'PASSED_OUT' },
        });
        graduated++;
        continue;
      }

      const isPromote = item.action === 'PROMOTE';
      const nextClassId = isPromote ? item.targetClassId || stu.classId : stu.classId;
      let nextSectionId: string | null;

      if (isPromote) {
        if (item.targetSectionId) {
          const targetSection = await tx.section.findUnique({
            where: { id: item.targetSectionId },
            select: { id: true, classId: true, deletedAt: true },
          });
          if (!targetSection || targetSection.deletedAt || targetSection.classId !== nextClassId) {
            throw new Error(
              `Selected target section does not belong to the target class for student ${stu.name}.`
            );
          }
          nextSectionId = targetSection.id;
        } else {
          nextSectionId =
            item.targetSectionId === null || nextClassId !== stu.classId ? null : stu.sectionId;
        }
      } else {
        // Retained students stay in their original class and section
        nextSectionId = stu.sectionId;
      }

      await tx.student.update({
        where: { id: stu.id },
        data: {
          classId: nextClassId,
          sectionId: nextSectionId,
          academicYearId: data.targetYearId,
          ...(item.newRollNumber !== undefined ? { rollNumber: item.newRollNumber } : {}),
          status: 'ACTIVE',
        },
      });

      // Compute pending due from source year if carryForwardDue is enabled
      let carryDuePaise = 0;
      if (item.carryForwardDue) {
        const srcFee = stu.studentFees[0];
        if (srcFee) {
          const net = Math.max(0, srcFee.totalPaise + (srcFee.previousDuePaise || 0) - (srcFee.discountPaise || 0));
          carryDuePaise = Math.max(0, net - srcFee.paidPaise);
        }
      }

      const targetStructure = nextClassId ? structureByClass.get(nextClassId) : undefined;
      const targetTotalPaise = targetStructure
        ? targetStructure.items.reduce((sum, it) => sum + it.amountPaise, 0)
        : 0;

      const existingTargetFee = await tx.studentFee.findUnique({
        where: {
          studentId_academicYearId: {
            studentId: stu.id,
            academicYearId: data.targetYearId,
          },
        },
      });

      if (!existingTargetFee) {
        await tx.studentFee.create({
          data: {
            schoolId: stu.schoolId,
            studentId: stu.id,
            academicYearId: data.targetYearId,
            feeStructureId: targetStructure?.id || null,
            totalPaise: targetTotalPaise,
            previousDuePaise: carryDuePaise,
            paidPaise: 0,
            discountPaise: 0,
          },
        });
      } else if (carryDuePaise > 0 && existingTargetFee.previousDuePaise === 0) {
        await tx.studentFee.update({
          where: { id: existingTargetFee.id },
          data: { previousDuePaise: carryDuePaise },
        });
      }

      if (item.action === 'PROMOTE') promoted++;
      else retained++;
    }
  });

  await createAuditLog(
    userId,
    'BULK_PROMOTION',
    'AcademicYear',
    data.targetYearId,
    `Promoted: ${promoted}, Retained: ${retained}, Graduated: ${graduated}`,
    schoolId
  );
  scheduleLocalDataSync();
  return { promoted, retained, graduated };
}
