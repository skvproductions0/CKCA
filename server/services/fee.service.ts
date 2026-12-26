import type { Prisma } from '@prisma/client';
import { getPrismaClient } from '../database/client';
import { createAuditLog } from './auth.service';
import {
  generateReceiptNumber,
  rupeesToPaise,
  calculateGrade,
  calculatePercentage,
  getErrorMessage,
} from '../utils/helpers';
import { startOfDay, endOfDay, startOfMonth, endOfMonth, startOfYear, endOfYear } from 'date-fns';
import { assertSessionWritable } from './session.service';
import { scheduleLocalDataSync } from './localDataSync.service';

export async function getFeeCategories(schoolId?: string) {
  const db = getPrismaClient();
  if (schoolId) {
    const scoped = await db.feeCategory.findMany({
      where: {
        isActive: true,
        OR: [{ schoolId }, { schoolId: null }],
      },
      orderBy: { sortOrder: 'asc' },
    });
    return scoped;
  }
  return db.feeCategory.findMany({
    where: { isActive: true },
    orderBy: { sortOrder: 'asc' },
  });
}

export async function getFeeStructures(academicYearId?: string, schoolId?: string) {
  const db = getPrismaClient();
  return db.feeStructure.findMany({
    where: {
      isActive: true,
      ...(academicYearId ? { academicYearId } : {}),
      ...(schoolId ? { schoolId } : {}),
    },
    include: {
      class: true,
      items: { include: { feeCategory: true } },
      academicYear: true,
    },
  });
}

async function syncClassFeeStructureToStudents(
  feeStructureId: string,
  classId: string | null | undefined,
  academicYearId: string,
  totalPaise: number,
  schoolId?: string
) {
  if (!classId) return;
  const db = getPrismaClient();
  const students = await db.student.findMany({
    where: {
      classId,
      status: 'ACTIVE',
      deletedAt: null,
      OR: [{ academicYearId }, { academicYearId: null }],
      ...(schoolId ? { schoolId } : {}),
    },
    select: { id: true, schoolId: true },
  });

  for (const stu of students) {
    const targetSchoolId = schoolId || stu.schoolId || undefined;
    const existing = await db.studentFee.findUnique({
      where: { studentId_academicYearId: { studentId: stu.id, academicYearId } },
    });
    if (!existing) {
      await db.studentFee.create({
        data: {
          studentId: stu.id,
          feeStructureId,
          academicYearId,
          totalPaise,
          paidPaise: 0,
          ...(targetSchoolId ? { schoolId: targetSchoolId } : {}),
        },
      });
    } else if (existing.paidPaise === 0 && (!existing.feeStructureId || existing.feeStructureId === feeStructureId)) {
      await db.studentFee.update({
        where: { id: existing.id },
        data: { feeStructureId, totalPaise },
      });
    }
  }
}

export async function createFeeCategory(
  data: { name: string; description?: string },
  userId: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  const name = data.name.trim();
  if (!name) throw new Error('Category name is required.');
  try {
    const maxOrder = await db.feeCategory.aggregate({
      where: schoolId ? { OR: [{ schoolId }, { schoolId: null }] } : {},
      _max: { sortOrder: true },
    });
    const category = await db.feeCategory.create({
      data: {
        name,
        description: data.description?.trim() || null,
        sortOrder: (maxOrder._max.sortOrder || 0) + 1,
        ...(schoolId ? { schoolId } : {}),
      },
    });
    await createAuditLog(userId, 'FEE_CATEGORY_CREATED', 'FeeCategory', category.id, name, schoolId);
    return category;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
}

export async function createFeeStructure(
  data: {
    name: string;
    academicYearId: string;
    classId?: string;
    items: { feeCategoryId: string; amountPaise: number }[];
  },
  userId: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  if (data.classId && schoolId) {
    const targetClass = await db.class.findUnique({ where: { id: data.classId } });
    if (!targetClass || (targetClass.schoolId && targetClass.schoolId !== schoolId)) {
      throw new Error('Class not found or does not belong to this school.');
    }
  }
  const totalPaise = data.items.reduce((sum, item) => sum + item.amountPaise, 0);

  const structure = await db.feeStructure.create({
    data: {
      name: data.name,
      academicYearId: data.academicYearId,
      classId: data.classId || null,
      totalPaise,
      ...(schoolId ? { schoolId } : {}),
      items: {
        create: data.items,
      },
    },
    include: { items: { include: { feeCategory: true } }, class: true, academicYear: true },
  });

  await syncClassFeeStructureToStudents(structure.id, structure.classId, structure.academicYearId, totalPaise, schoolId);
  await createAuditLog(userId, 'FEE_STRUCTURE_CREATED', 'FeeStructure', structure.id, data.name, schoolId);
  scheduleLocalDataSync();
  return structure;
}

export async function updateFeeStructure(
  id: string,
  data: {
    name: string;
    academicYearId?: string;
    classId?: string | null;
    items: { feeCategoryId: string; amountPaise: number }[];
  },
  userId: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  const existing = await db.feeStructure.findUnique({ where: { id } });
  if (!existing) throw new Error('Fee structure not found.');
  if (schoolId && existing.schoolId && existing.schoolId !== schoolId) {
    throw new Error('Fee structure not found.');
  }

  const totalPaise = data.items.reduce((sum, item) => sum + item.amountPaise, 0);
  const structure = await db.$transaction(async (tx) => {
    await tx.feeStructureItem.deleteMany({ where: { feeStructureId: id } });
    return tx.feeStructure.update({
      where: { id },
      data: {
        name: data.name,
        ...(data.academicYearId ? { academicYearId: data.academicYearId } : {}),
        ...(data.classId !== undefined ? { classId: data.classId || null } : {}),
        totalPaise,
        items: { create: data.items },
      },
      include: { items: { include: { feeCategory: true } }, class: true, academicYear: true },
    });
  });

  await syncClassFeeStructureToStudents(structure.id, structure.classId, structure.academicYearId, totalPaise, schoolId);
  await createAuditLog(userId, 'FEE_STRUCTURE_UPDATED', 'FeeStructure', structure.id, data.name, schoolId);
  scheduleLocalDataSync();
  return structure;
}

export async function deleteFeeStructure(id: string, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  const existing = await db.feeStructure.findUnique({ where: { id } });
  if (!existing) throw new Error('Fee structure not found.');
  if (schoolId && existing.schoolId && existing.schoolId !== schoolId) {
    throw new Error('Fee structure not found.');
  }
  await db.feeStructure.update({
    where: { id },
    data: { isActive: false },
  });
  await createAuditLog(userId, 'FEE_STRUCTURE_DELETED', 'FeeStructure', id, existing.name, schoolId);
  scheduleLocalDataSync();
  return true;
}

export async function updateStudentFee(
  studentId: string,
  academicYearId: string,
  data: { totalPaise?: number; discountPaise?: number; previousDuePaise?: number },
  userId: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  await assertSessionWritable(academicYearId);
  const student = await db.student.findUnique({ where: { id: studentId } });
  if (!student) throw new Error('Student not found.');
  if (schoolId && student.schoolId && student.schoolId !== schoolId) {
    throw new Error('Student not found.');
  }

  const existing = await db.studentFee.findUnique({
    where: { studentId_academicYearId: { studentId, academicYearId } },
  });

  const targetSchoolId = schoolId || student.schoolId || undefined;
  let updated;
  if (existing) {
    updated = await db.studentFee.update({
      where: { id: existing.id },
      data: {
        ...(data.totalPaise !== undefined ? { totalPaise: Math.max(0, data.totalPaise) } : {}),
        ...(data.discountPaise !== undefined ? { discountPaise: Math.max(0, data.discountPaise) } : {}),
        ...(data.previousDuePaise !== undefined ? { previousDuePaise: Math.max(0, data.previousDuePaise) } : {}),
      },
    });
  } else {
    updated = await db.studentFee.create({
      data: {
        studentId,
        academicYearId,
        totalPaise: Math.max(0, data.totalPaise || 0),
        discountPaise: Math.max(0, data.discountPaise || 0),
        previousDuePaise: Math.max(0, data.previousDuePaise || 0),
        paidPaise: 0,
        ...(targetSchoolId ? { schoolId: targetSchoolId } : {}),
      },
    });
  }

  await createAuditLog(
    userId,
    'STUDENT_FEE_UPDATED',
    'Student',
    studentId,
    `Updated fee ledger for ${student.name}: Total ₹${updated.totalPaise / 100}, Discount ₹${updated.discountPaise / 100}, Prev Due ₹${updated.previousDuePaise / 100}`,
    targetSchoolId
  );
  scheduleLocalDataSync();
  return updated;
}

export async function getStudentFees(studentId: string, academicYearId?: string, schoolId?: string) {
  const db = getPrismaClient();
  return db.studentFee.findMany({
    where: {
      studentId,
      ...(academicYearId ? { academicYearId } : {}),
      ...(schoolId ? { schoolId } : {}),
    },
    include: {
      feeStructure: { include: { items: { include: { feeCategory: true } } } },
      academicYear: true,
    },
  });
}

// Existing receipts are globally unique. Use a school code for new receipts
// on multi-school installations without renumbering old receipts.
async function nextReceipt(tx: Prisma.TransactionClient, year: number, schoolId?: string | null) {
  const owner = schoolId ?? null;
  const counter = await tx.receiptCounter.findFirst({ where: { year, schoolId: owner } });
  let sequence = counter?.counter ?? 0;
  const school = owner && await tx.school.count() > 1
    ? await tx.school.findUniqueOrThrow({ where: { id: owner }, select: { code: true } })
    : null;
  let receiptNumber: string;
  do {
    receiptNumber = generateReceiptNumber(year, ++sequence);
    if (school) receiptNumber = receiptNumber.replace('REC-', 'REC-' + school.code + '-');
  } while (await tx.feePayment.findUnique({ where: { receiptNumber }, select: { id: true } }));

  if (counter) {
    await tx.receiptCounter.update({ where: { id: counter.id }, data: { counter: sequence } });
  } else {
    await tx.receiptCounter.create({ data: { schoolId: owner, year, counter: sequence } });
  }
  return receiptNumber;
}

export async function recordPayment(
  data: {
    studentId: string;
    academicYearId?: string;
    amountPaise: number;
    paymentDate: Date;
    paymentMethod: string;
    feeCategoryId?: string;
    remarks?: string;
    collectedById: string;
  },
  schoolId?: string
) {
  try {
    const payment = await getPrismaClient().$transaction(async (db) => {
      if (!Number.isSafeInteger(data.amountPaise) || data.amountPaise <= 0) {
        throw new Error('Enter a positive payment amount.');
      }
      let academicYearId = data.academicYearId;
      if (!academicYearId) {
        const activeYear = (await db.academicYear.findFirst({
          where: { isCurrent: true, ...(schoolId ? { schoolId } : {}) },
        })) || (await db.academicYear.findFirst({
          where: schoolId ? { schoolId } : {},
          orderBy: { startDate: 'desc' },
        }));
        if (!activeYear) {
          throw new Error('No academic year configured. Please configure an academic year first.');
        }
        academicYearId = activeYear.id;
      }

      await assertSessionWritable(academicYearId, db);
      if (schoolId) {
        const student = await db.student.findFirst({ where: { id: data.studentId, schoolId } });
        if (!student) throw new Error('Student not found in this school.');
        if (!await db.academicYear.findFirst({ where: { id: academicYearId, schoolId } })) {
          throw new Error('Academic year not found in this school.');
        }
      }
      const receiptNumber = await nextReceipt(db, new Date().getFullYear(), schoolId);

      const studentFee = await db.studentFee.findFirst({
        where: {
          studentId: data.studentId,
          academicYearId,
          ...(schoolId ? { schoolId } : {}),
        },
      });

      const previousDue = studentFee
        ? Math.max(0, studentFee.totalPaise + (studentFee.previousDuePaise || 0) - studentFee.paidPaise - (studentFee.discountPaise || 0))
        : 0;

      let validCollectedById: string | null = null;
      if (data.collectedById) {
        const user = await db.user.findUnique({ where: { id: data.collectedById } });
        if (user) validCollectedById = user.id;
      }

      let validFeeCategoryId: string | null = null;
      if (data.feeCategoryId) {
        const cat = await db.feeCategory.findUnique({ where: { id: data.feeCategoryId } });
        if (!cat || (schoolId && cat.schoolId && cat.schoolId !== schoolId)) throw new Error('Invalid fee category.');
        validFeeCategoryId = cat.id;
      }

      const payment = await db.feePayment.create({
        data: {
          receiptNumber,
          studentId: data.studentId,
          academicYearId,
          amountPaise: data.amountPaise,
          paymentDate: data.paymentDate,
          paymentMethod: data.paymentMethod as 'CASH' | 'UPI' | 'BANK_TRANSFER' | 'CHEQUE' | 'OTHER',
          feeCategoryId: validFeeCategoryId,
          previousDuePaise: previousDue,
          currentDuePaise: Math.max(0, previousDue - data.amountPaise),
          remarks: data.remarks,
          collectedById: validCollectedById,
          ...(schoolId ? { schoolId } : {}),
        },
        include: {
          student: { include: { class: true, section: true } },
          feeCategory: true,
          academicYear: true,
          collectedBy: { select: { fullName: true } },
        },
      });

      if (studentFee) {
        const newPaid = studentFee.paidPaise + data.amountPaise;
        await db.studentFee.update({
          where: { id: studentFee.id },
          data: { paidPaise: newPaid },
        });
      } else {
        const student = await db.student.findUnique({ where: { id: data.studentId } });
        let structureId: string | null = null;
        let totalPaise = 0;
        if (student?.classId) {
          const fs = await db.feeStructure.findFirst({
            where: {
              classId: student.classId,
              academicYearId,
              isActive: true,
              ...(schoolId ? { schoolId } : {}),
            },
          });
          if (fs) {
            structureId = fs.id;
            totalPaise = fs.totalPaise;
          }
        }
        await db.studentFee.create({
          data: {
            studentId: data.studentId,
            academicYearId,
            feeStructureId: structureId,
            totalPaise,
            paidPaise: data.amountPaise,
            ...(schoolId || student?.schoolId ? { schoolId: schoolId || student?.schoolId } : {}),
          },
        });
      }

      return payment;
    });

    await createAuditLog(
      data.collectedById,
      'FEE_PAYMENT',
      'FeePayment',
      payment.id,
      `Payment of ₹${data.amountPaise / 100} for ${payment.student.name}`,
      schoolId
    );

    scheduleLocalDataSync();
    return payment;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
}

export async function getPayments(
  filters: {
    search?: string;
    academicYearId?: string;
    startDate?: Date;
    endDate?: Date;
    page?: number;
    limit?: number;
    schoolId?: string;
  } = {},
  schoolId?: string
) {
  const db = getPrismaClient();
  const page = filters.page || 1;
  const limit = filters.limit || 20;
  const skip = (page - 1) * limit;

  const targetSchoolId = schoolId || filters.schoolId;
  const where: Record<string, unknown> = {
    status: { in: ['COMPLETED', 'CANCELLED'] },
    ...(targetSchoolId ? { schoolId: targetSchoolId } : {}),
  };

  if (filters.academicYearId) where.academicYearId = filters.academicYearId;
  if (filters.startDate || filters.endDate) {
    where.paymentDate = {};
    if (filters.startDate) (where.paymentDate as Record<string, Date>).gte = filters.startDate;
    if (filters.endDate) (where.paymentDate as Record<string, Date>).lte = filters.endDate;
  }
  if (filters.search) {
    where.OR = [
      { receiptNumber: { contains: filters.search } },
      { student: { name: { contains: filters.search } } },
    ];
  }

  const [payments, total] = await Promise.all([
    db.feePayment.findMany({
      where,
      include: {
        student: { include: { class: true, section: true } },
        feeCategory: true,
        academicYear: true,
        collectedBy: { select: { fullName: true } },
      },
      orderBy: { paymentDate: 'desc' },
      skip,
      take: limit,
    }),
    db.feePayment.count({ where }),
  ]);

  return { payments, total, page, totalPages: Math.ceil(total / limit) };
}

export async function cancelPayment(paymentId: string, userId: string, schoolId?: string) {
  if (!paymentId) throw new Error('Payment not found.');
  const payment = await getPrismaClient().$transaction(async (tx) => {
    const receipt = await tx.feePayment.findFirst({
      where: { id: paymentId, schoolId },
    });
    if (!receipt) throw new Error('Payment not found.');
    if (receipt.status !== 'COMPLETED') throw new Error('Payment is already cancelled.');
    await assertSessionWritable(receipt.academicYearId, tx);

    const cancelled = await tx.feePayment.update({
      where: { id: receipt.id, status: 'COMPLETED' },
      data: { status: 'CANCELLED' },
    });
    const reversal = await tx.studentFee.updateMany({
      where: {
        studentId: receipt.studentId,
        academicYearId: receipt.academicYearId,
        OR: [{ schoolId: receipt.schoolId }, { schoolId: null }],
        paidPaise: { gte: receipt.amountPaise },
      },
      data: { paidPaise: { decrement: receipt.amountPaise } },
    });
    if (reversal.count !== 1) {
      throw new Error('Cannot reverse this receipt. Check the student’s paid balance for this academic year.');
    }
    return cancelled;
  });

  await createAuditLog(
    userId,
    'FEE_PAYMENT_CANCELLED',
    'FeePayment',
    paymentId,
    `Cancelled payment ${payment.receiptNumber}`,
    schoolId
  );
  scheduleLocalDataSync();
  return payment;
}

export async function getFeeReports(type: string, academicYearId?: string, schoolId?: string) {
  const db = getPrismaClient();
  const today = new Date();
  const yearFilter = academicYearId ? { academicYearId } : {};
  const schoolFilter = schoolId ? { schoolId } : {};
  const baseFilter = { ...yearFilter, ...schoolFilter };

  switch (type) {
    case 'daily': {
      const start = startOfDay(today);
      const end = endOfDay(today);
      const payments = await db.feePayment.findMany({
        where: { paymentDate: { gte: start, lte: end }, status: 'COMPLETED', ...baseFilter },
        include: { student: { include: { class: true, section: true } }, feeCategory: true },
      });
      const total = payments.reduce((sum, p) => sum + p.amountPaise, 0);
      return { payments, totalPaise: total, date: today };
    }
    case 'monthly': {
      const start = startOfMonth(today);
      const end = endOfMonth(today);
      const result = await db.feePayment.aggregate({
        where: { paymentDate: { gte: start, lte: end }, status: 'COMPLETED', ...baseFilter },
        _sum: { amountPaise: true },
        _count: true,
      });
      return { totalPaise: result._sum.amountPaise || 0, count: result._count, month: today.getMonth() + 1 };
    }
    case 'yearly': {
      const start = startOfYear(today);
      const end = endOfYear(today);
      const result = await db.feePayment.aggregate({
        where: { paymentDate: { gte: start, lte: end }, status: 'COMPLETED', ...baseFilter },
        _sum: { amountPaise: true },
        _count: true,
      });
      return { totalPaise: result._sum.amountPaise || 0, count: result._count, year: today.getFullYear() };
    }
    case 'pending': {
      const studentFees = await db.studentFee.findMany({
        where: {
          ...baseFilter,
          student: { deletedAt: null, status: { not: 'ARCHIVED' } },
        },
        include: {
          student: { include: { class: true, section: true } },
        },
      });
      return studentFees
        .map(sf => {
          const effectiveTotal = sf.totalPaise + (sf.previousDuePaise || 0) - (sf.discountPaise || 0);
          const pendingPaise = Math.max(0, effectiveTotal - sf.paidPaise);
          return {
            studentId: sf.studentId,
            academicYearId: sf.academicYearId,
            student: sf.student,
            totalPaise: sf.totalPaise,
            previousDuePaise: sf.previousDuePaise || 0,
            discountPaise: sf.discountPaise || 0,
            effectiveTotalPaise: effectiveTotal,
            paidPaise: sf.paidPaise,
            pendingPaise,
          };
        })
        .filter(item => item.pendingPaise > 0);
    }
    case 'classwise': {
      const classes = await db.class.findMany({
        where: { isActive: true, deletedAt: null, ...(schoolId ? { schoolId } : {}) },
      });
      const data = await Promise.all(
        classes.map(async (cls) => {
          const students = await db.student.findMany({
            where: { classId: cls.id, status: 'ACTIVE', deletedAt: null, ...(schoolId ? { schoolId } : {}) },
          });
          const studentIds = students.map(s => s.id);
          const fees = await db.studentFee.findMany({
            where: { studentId: { in: studentIds }, ...baseFilter },
          });
          const total = fees.reduce((s: number, f) => s + Math.max(0, f.totalPaise + (f.previousDuePaise || 0) - (f.discountPaise || 0)), 0);
          const collected = fees.reduce((s: number, f: { paidPaise: number }) => s + f.paidPaise, 0);
          return { class: cls.name, totalPaise: total, collectedPaise: collected, pendingPaise: Math.max(0, total - collected) };
        })
      );
      return data;
    }
    default:
      throw new Error('Invalid report type.');
  }
}

export async function getPaymentById(id: string, schoolId?: string) {
  const db = getPrismaClient();
  const payment = await db.feePayment.findUnique({
    where: { id },
    include: {
      student: { include: { class: true, section: true } },
      feeCategory: true,
      collectedBy: { select: { fullName: true } },
      academicYear: true,
    },
  });
  if (!payment) throw new Error('Payment not found.');
  if (schoolId && payment.schoolId && payment.schoolId !== schoolId) {
    throw new Error('Payment not found.');
  }
  return payment;
}

export interface AdmissionFeeItemInput {
  feeCategoryId?: string;
  customName?: string;
  totalAmount?: number;
  paidAmount?: number;
}

/**
 * Records one or more FeePayment rows for initial payments collected during admission.
 * Supports multi-category fee items and custom "Other" fee labels with atomic receipt numbering.
 */
export async function recordAdmissionFeePayments(
  txOrDb: Prisma.TransactionClient,
  params: {
    schoolId?: string | null;
    studentId: string;
    academicYearId: string;
    year: number;
    initialTotalDuePaise: number;
    paymentMethod?: string;
    paymentDate?: Date;
    remarks?: string | null;
    collectedById?: string;
    fallbackCategoryId?: string;
    fallbackPaidPaise?: number;
    items?: AdmissionFeeItemInput[];
  }
): Promise<number> {
  const {
    schoolId,
    studentId,
    academicYearId,
    year,
    initialTotalDuePaise,
    paymentMethod = 'CASH',
    paymentDate = new Date(),
    remarks,
    collectedById,
    fallbackCategoryId,
    fallbackPaidPaise = 0,
    items,
  } = params;

  const lineItems: Array<{ feeCategoryId?: string; customName?: string; paidPaise: number }> =
    Array.isArray(items) && items.length > 0
      ? items
          .map((item) => ({
            feeCategoryId: item.feeCategoryId,
            customName: item.customName,
            paidPaise: Math.max(0, rupeesToPaise(Number(item.paidAmount || 0))),
          }))
          .filter((item) => item.paidPaise > 0)
      : fallbackPaidPaise > 0
        ? [{ feeCategoryId: fallbackCategoryId, paidPaise: fallbackPaidPaise }]
        : [];

  if (lineItems.length === 0) return 0;

  let validCollectedById: string | null = null;
  if (collectedById) {
    const collector = await txOrDb.user.findUnique({ where: { id: collectedById } });
    if (collector) validCollectedById = collector.id;
  }

  let otherFallbackCatId: string | null = null;
  const needsOtherFallback = lineItems.some((item) => !item.feeCategoryId && item.customName);
  if (needsOtherFallback) {
    const otherCat = await txOrDb.feeCategory.findFirst({
      where: {
        name: { contains: 'Other' },
        ...(schoolId ? { OR: [{ schoolId }, { schoolId: null }] } : {}),
      },
      orderBy: { sortOrder: 'asc' },
    });
    if (otherCat) otherFallbackCatId = otherCat.id;
  }

  let runningDue = Math.max(0, initialTotalDuePaise);
  let totalPaidRecorded = 0;

  for (const item of lineItems) {
    const receiptNumber = await nextReceipt(txOrDb, year, schoolId);

    let validFeeCategoryId: string | null = null;
    if (item.feeCategoryId) {
      const cat = await txOrDb.feeCategory.findUnique({ where: { id: item.feeCategoryId } });
      if (!cat || (schoolId && cat.schoolId && cat.schoolId !== schoolId)) throw new Error('Invalid fee category.');
      validFeeCategoryId = cat.id;
    } else if (item.customName && otherFallbackCatId) {
      validFeeCategoryId = otherFallbackCatId;
    }

    const previousDuePaise = runningDue;
    const currentDuePaise = Math.max(0, previousDuePaise - item.paidPaise);
    runningDue = currentDuePaise;

    const baseRemarks = remarks?.trim() || 'Admission fee payment';
    const itemRemarks = item.customName
      ? `${item.customName.trim()} — ${baseRemarks}`
      : baseRemarks;

    await txOrDb.feePayment.create({
      data: {
        ...(schoolId ? { schoolId } : {}),
        receiptNumber,
        studentId,
        academicYearId,
        feeCategoryId: validFeeCategoryId,
        amountPaise: item.paidPaise,
        paymentDate,
        paymentMethod,
        previousDuePaise,
        currentDuePaise,
        remarks: itemRemarks,
        collectedById: validCollectedById,
        status: 'COMPLETED',
      },
    });

    totalPaidRecorded += item.paidPaise;
  }

  return totalPaidRecorded;
}
