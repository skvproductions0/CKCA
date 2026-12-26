import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  getDatabasePath,
  getPrismaClient,
} from '../database/client';
import { getUploadsPath, resolveLocalDataPath, restoreAttachment } from './file.service';

export interface LocalDataSyncResult {
  localDataPath: string;
  isCustomPath: boolean;
  schoolsSynced: number;
  studentsCount: number;
  teachersCount: number;
  classesCount: number;
  admissionsCount: number;
  paymentsCount: number;
  attendanceCount: number;
  examsCount: number;
  resultsCount: number;
  migratedUploadFiles: number;
  syncedAt: string;
}

const WINDOWS_RESERVED_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);

let syncQueue: Promise<unknown> = Promise.resolve();
let debounceTimer: NodeJS.Timeout | null = null;

/**
 * Converts an arbitrary entity name into a safe cross-platform directory/file segment.
 */
function sanitizeFolderName(name: string | null | undefined, fallback = 'Unnamed'): string {
  const cleaned = (name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');

  const base = cleaned || fallback;
  if (WINDOWS_RESERVED_NAMES.has(base.toUpperCase())) {
    return `_${base}`;
  }
  return base.slice(0, 80);
}

function writeJsonFile(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function clearAndEnsureDir(dirPath: string): void {
  if (fs.existsSync(dirPath)) {
    fs.rmSync(dirPath, { recursive: true, force: true });
  }
  fs.mkdirSync(dirPath, { recursive: true });
}

function copyLocalAttachment(srcPath: string | null | undefined, destDir: string, preferredName?: string): string | null {
  if (!srcPath || srcPath.startsWith('data:') || srcPath.startsWith('http')) {
    return null;
  }
  const resolvedSrc = path.resolve(srcPath);
  if (!fs.existsSync(resolvedSrc) || !fs.statSync(resolvedSrc).isFile()) {
    return null;
  }

  fs.mkdirSync(destDir, { recursive: true });
  const ext = path.extname(resolvedSrc);
  const safeBase = sanitizeFolderName(
    preferredName ? path.basename(preferredName, path.extname(preferredName)) : path.basename(resolvedSrc, ext),
    'file'
  );
  let destFile = path.join(destDir, `${safeBase}${ext}`);
  if (fs.existsSync(destFile)) {
    destFile = path.join(destDir, `${safeBase}-${Date.now()}${ext}`);
  }
  fs.copyFileSync(resolvedSrc, destFile);
  return destFile;
}

function paiseToRupees(paise: number | null | undefined): number {
  return Math.round(((paise || 0) / 100) * 100) / 100;
}

function toMonthKey(value: Date | string | null | undefined): string {
  if (!value) return 'unknown';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function toDateKey(value: Date | string | null | undefined): string {
  if (!value) return 'unknown';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return d.toISOString().split('T')[0];
}

function groupByMonth<T>(items: T[], getDate: (item: T) => Date | string | null | undefined): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = toMonthKey(getDate(item));
    const list = map.get(key) || [];
    list.push(item);
    map.set(key, list);
  }
  return map;
}

/**
 * Moves any legacy flat upload files (uploads/photos/* or uploads/documents/*)
 * into structured entity upload folders (uploads/students/* or uploads/teachers/*)
 * and updates database references safely.
 */
async function migrateLegacyUploadsToEntityFolders(): Promise<number> {
  const db = getPrismaClient();
  const uploadsRoot = path.resolve(getUploadsPath());
  const legacyPhotosDir = path.join(uploadsRoot, 'photos');
  const legacyDocsDir = path.join(uploadsRoot, 'documents');

  if (!fs.existsSync(legacyPhotosDir) && !fs.existsSync(legacyDocsDir)) {
    return 0;
  }

  let migratedCount = 0;

  const isUnderDir = (filePath: string, dirPath: string): boolean => {
    const resolvedFile = path.resolve(filePath);
    const prefix = path.resolve(dirPath) + path.sep;
    return process.platform === 'win32'
      ? resolvedFile.toLowerCase().startsWith(prefix.toLowerCase())
      : resolvedFile.startsWith(prefix);
  };

  const moveFileToEntitySubfolder = (oldPath: string, targetSubfolder: string): string | null => {
    if (!oldPath || oldPath.startsWith('data:') || oldPath.startsWith('http')) return null;
    const resolvedOld = path.resolve(oldPath);
    const inLegacyPhotos = isUnderDir(resolvedOld, legacyPhotosDir);
    const inLegacyDocs = isUnderDir(resolvedOld, legacyDocsDir);
    if (!inLegacyPhotos && !inLegacyDocs) return null;
    if (!fs.existsSync(resolvedOld) || !fs.statSync(resolvedOld).isFile()) return null;

    const targetDir = path.join(uploadsRoot, targetSubfolder);
    fs.mkdirSync(targetDir, { recursive: true });
    let destPath = path.join(targetDir, path.basename(resolvedOld));
    if (fs.existsSync(destPath)) {
      const ext = path.extname(resolvedOld);
      const base = path.basename(resolvedOld, ext);
      destPath = path.join(targetDir, `${base}-${Date.now()}${ext}`);
    }
    fs.copyFileSync(resolvedOld, destPath);
    return destPath;
  };

  const oldPathsToCheckForCleanup = new Set<string>();

  const students = await db.student.findMany({
    select: { id: true, photoPath: true, documents: { select: { id: true, filePath: true } } },
  });
  for (const s of students) {
    if (s.photoPath) {
      const moved = moveFileToEntitySubfolder(s.photoPath, path.join('students', 'photos'));
      if (moved) {
        oldPathsToCheckForCleanup.add(path.resolve(s.photoPath));
        await db.student.update({ where: { id: s.id }, data: { photoPath: moved } });
        migratedCount++;
      }
    }
    for (const doc of s.documents) {
      const moved = moveFileToEntitySubfolder(doc.filePath, path.join('students', 'documents'));
      if (moved) {
        oldPathsToCheckForCleanup.add(path.resolve(doc.filePath));
        await db.document.update({ where: { id: doc.id }, data: { filePath: moved } });
        migratedCount++;
      }
    }
  }

  const teachers = await db.teacher.findMany({
    select: { id: true, photoPath: true, documents: { select: { id: true, filePath: true } } },
  });
  for (const t of teachers) {
    if (t.photoPath) {
      const moved = moveFileToEntitySubfolder(t.photoPath, path.join('teachers', 'photos'));
      if (moved) {
        oldPathsToCheckForCleanup.add(path.resolve(t.photoPath));
        await db.teacher.update({ where: { id: t.id }, data: { photoPath: moved } });
        migratedCount++;
      }
    }
    for (const doc of t.documents) {
      const moved = moveFileToEntitySubfolder(doc.filePath, path.join('teachers', 'documents'));
      if (moved) {
        oldPathsToCheckForCleanup.add(path.resolve(doc.filePath));
        await db.document.update({ where: { id: doc.id }, data: { filePath: moved } });
        migratedCount++;
      }
    }
  }

  const admissions = await db.admission.findMany({
    where: { photoPath: { not: null } },
    select: { id: true, photoPath: true },
  });
  for (const adm of admissions) {
    if (adm.photoPath) {
      const moved = moveFileToEntitySubfolder(adm.photoPath, path.join('students', 'photos'));
      if (moved) {
        oldPathsToCheckForCleanup.add(path.resolve(adm.photoPath));
        await db.admission.update({ where: { id: adm.id }, data: { photoPath: moved } });
        migratedCount++;
      }
    }
  }

  for (const oldPath of oldPathsToCheckForCleanup) {
    const [stuRef, teaRef, docRef, admRef] = await Promise.all([
      db.student.count({ where: { photoPath: oldPath } }),
      db.teacher.count({ where: { photoPath: oldPath } }),
      db.document.count({ where: { filePath: oldPath } }),
      db.admission.count({ where: { photoPath: oldPath } }),
    ]);
    if (stuRef + teaRef + docRef + admRef === 0 && fs.existsSync(oldPath)) {
      try {
        fs.unlinkSync(oldPath);
      } catch {
        // non-fatal
      }
    }
  }

  for (const legacyDir of [legacyPhotosDir, legacyDocsDir]) {
    if (fs.existsSync(legacyDir) && fs.readdirSync(legacyDir).length === 0) {
      try {
        fs.rmdirSync(legacyDir);
      } catch {
        // non-fatal
      }
    }
  }

  return migratedCount;
}

interface ScopeStats {
  studentsCount: number;
  teachersCount: number;
  classesCount: number;
  admissionsCount: number;
  paymentsCount: number;
  attendanceCount: number;
  examsCount: number;
  resultsCount: number;
}

/**
 * Writes structured JSON folders for all school entities in a single school scope.
 */
async function syncSchoolScope(
  baseDir: string,
  schoolId: string | undefined,
  includeUnassignedSchool: boolean
): Promise<ScopeStats> {
  const db = getPrismaClient();

  const whereScope = schoolId !== undefined
    ? includeUnassignedSchool
      ? { OR: [{ schoolId }, { schoolId: null }] }
      : { schoolId }
    : {};

  const managedFolders = [
    'students',
    'teachers',
    'classes',
    'subjects',
    'admissions',
    'fees',
    'attendance',
    'exams-and-results',
    'users',
    'notifications',
    'audit-logs',
    'settings',
    'academic-years',
    'grading-rules',
  ];
  for (const folder of managedFolders) {
    clearAndEnsureDir(path.join(baseDir, folder));
  }

  const studentsDir = path.join(baseDir, 'students');
  const teachersDir = path.join(baseDir, 'teachers');
  const classesDir = path.join(baseDir, 'classes');

  const [
    schoolRecord,
    schoolSettings,
    schoolFeatures,
    receiptCounters,
    admissionCounters,
    academicYears,
    gradingRules,
    students,
    teachers,
    classes,
    subjects,
    admissions,
    feeCategories,
    feeStructures,
    studentFees,
    feePayments,
    attendances,
    exams,
    results,
    users,
    notifications,
    auditLogs,
  ] = await Promise.all([
    schoolId ? db.school.findUnique({ where: { id: schoolId } }) : db.school.findFirst({ orderBy: { createdAt: 'asc' } }),
    db.schoolSetting.findMany({ where: whereScope, orderBy: { createdAt: 'asc' } }),
    schoolId ? db.schoolFeature.findMany({ where: { schoolId }, orderBy: { featureId: 'asc' } }) : Promise.resolve([]),
    db.receiptCounter.findMany({ where: whereScope, orderBy: { year: 'asc' } }),
    db.admissionCounter.findMany({ where: whereScope, orderBy: { year: 'asc' } }),
    db.academicYear.findMany({ where: whereScope, orderBy: { startDate: 'desc' } }),
    db.gradingRule.findMany({ where: whereScope, orderBy: { sortOrder: 'asc' } }),
    db.student.findMany({
      where: whereScope,
      include: {
        class: true,
        section: true,
        academicYear: true,
        documents: true,
        studentFees: {
          include: { academicYear: true },
          orderBy: { createdAt: 'desc' },
        },
        feePayments: {
          include: { feeCategory: true, academicYear: true },
          orderBy: { paymentDate: 'desc' },
        },
      },
      orderBy: [{ class: { numericOrder: 'asc' } }, { name: 'asc' }],
    }),
    db.teacher.findMany({
      where: whereScope,
      include: {
        sections: { include: { class: true } },
        subjects: { include: { class: true } },
        documents: true,
      },
      orderBy: { name: 'asc' },
    }),
    db.class.findMany({
      where: whereScope,
      include: {
        sections: {
          where: { deletedAt: null },
          include: {
            classTeacher: { select: { id: true, employeeId: true, name: true, phone: true } },
          },
          orderBy: { name: 'asc' },
        },
        subjects: {
          where: { deletedAt: null },
          include: {
            teacher: { select: { id: true, employeeId: true, name: true } },
          },
          orderBy: { name: 'asc' },
        },
        feeStructures: {
          where: { isActive: true },
          include: {
            academicYear: { select: { id: true, name: true } },
            items: { include: { feeCategory: { select: { name: true } } } },
          },
        },
      },
      orderBy: { numericOrder: 'asc' },
    }),
    db.subject.findMany({
      where: whereScope,
      include: {
        class: { select: { id: true, name: true } },
        teacher: { select: { id: true, employeeId: true, name: true } },
      },
      orderBy: [{ class: { numericOrder: 'asc' } }, { name: 'asc' }],
    }),
    db.admission.findMany({
      where: whereScope,
      include: {
        academicYear: { select: { id: true, name: true } },
        student: { select: { id: true, studentId: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    db.feeCategory.findMany({ where: whereScope, orderBy: { sortOrder: 'asc' } }),
    db.feeStructure.findMany({
      where: whereScope,
      include: {
        academicYear: { select: { id: true, name: true } },
        class: { select: { id: true, name: true } },
        items: { include: { feeCategory: { select: { id: true, name: true } } } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    db.studentFee.findMany({
      where: whereScope,
      include: {
        student: { select: { id: true, studentId: true, admissionNumber: true, name: true } },
        academicYear: { select: { id: true, name: true } },
        feeStructure: { select: { id: true, name: true } },
      },
      orderBy: { updatedAt: 'desc' },
    }),
    db.feePayment.findMany({
      where: whereScope,
      include: {
        student: { select: { id: true, studentId: true, admissionNumber: true, name: true } },
        academicYear: { select: { id: true, name: true } },
        feeCategory: { select: { id: true, name: true } },
        collectedBy: { select: { id: true, username: true, fullName: true } },
      },
      orderBy: { paymentDate: 'desc' },
    }),
    db.attendance.findMany({
      where: whereScope,
      include: {
        student: { select: { id: true, studentId: true, admissionNumber: true, name: true, rollNumber: true } },
        section: { include: { class: { select: { id: true, name: true } } } },
        academicYear: { select: { id: true, name: true } },
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    }),
    db.exam.findMany({
      where: whereScope,
      include: {
        academicYear: { select: { id: true, name: true } },
        class: { select: { id: true, name: true } },
        section: { select: { id: true, name: true } },
      },
      orderBy: { startDate: 'desc' },
    }),
    db.result.findMany({
      where: whereScope,
      include: {
        student: { select: { id: true, studentId: true, admissionNumber: true, name: true, rollNumber: true } },
        subject: { select: { id: true, name: true, code: true, passingMarks: true } },
        exam: { select: { id: true, name: true } },
        academicYear: { select: { id: true, name: true } },
      },
      orderBy: [{ examId: 'asc' }, { subjectId: 'asc' }],
    }),
    db.user.findMany({
      where: { ...whereScope, role: { not: 'CREATOR' } },
      select: {
        id: true,
        schoolId: true,
        username: true,
        email: true,
        fullName: true,
        role: true,
        isActive: true,
        isLocked: true,
        lockReason: true,
        forcePasswordChange: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
        deletedAt: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    db.notification.findMany({ where: whereScope, orderBy: { createdAt: 'desc' } }),
    db.auditLog.findMany({
      where: whereScope,
      include: { user: { select: { id: true, username: true, fullName: true, role: true } } },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  // ── 1. SCHOOL SETTINGS & METADATA ──
  const settingsDir = path.join(baseDir, 'settings');
  const assetsDir = path.join(settingsDir, 'assets');
  const copiedAssets = schoolRecord
    ? {
      logo: copyLocalAttachment(schoolRecord.logoPath, assetsDir, 'school_logo'),
      favicon: copyLocalAttachment(schoolRecord.faviconPath, assetsDir, 'school_favicon'),
      signature: copyLocalAttachment(schoolRecord.signaturePath, assetsDir, 'principal_signature'),
      stamp: copyLocalAttachment(schoolRecord.stampPath, assetsDir, 'school_stamp'),
    }
    : null;

  writeJsonFile(path.join(settingsDir, 'school.json'), {
    school: schoolRecord,
    settings: schoolSettings,
    features: schoolFeatures,
    receiptCounters,
    admissionCounters,
    copiedAssets,
  });

  writeJsonFile(path.join(baseDir, 'academic-years', 'academic-years.json'), {
    total: academicYears.length,
    academicYears,
  });

  writeJsonFile(path.join(baseDir, 'grading-rules', 'grading-rules.json'), {
    total: gradingRules.length,
    gradingRules,
  });

  writeJsonFile(path.join(baseDir, 'users', 'users.json'), {
    total: users.length,
    users,
  });

  writeJsonFile(path.join(baseDir, 'notifications', 'notifications.json'), {
    total: notifications.length,
    notifications,
  });

  // ── 2. STUDENTS FOLDER (Class -> Section -> Student) ──
  const activeStudentsFull: Array<Record<string, unknown>> = [];
  const classStudentsMap = new Map<string, Array<Record<string, unknown>>>();
  const sectionStudentsMap = new Map<string, Array<Record<string, unknown>>>();
  const usedStudentFolders = new Set<string>();

  // Ensure folders exist for all active classes and their sections
  for (const cls of classes) {
    if (cls.deletedAt) continue;
    const clsFolder = path.join(studentsDir, sanitizeFolderName(cls.name, 'Unassigned'));
    fs.mkdirSync(clsFolder, { recursive: true });
    for (const sec of cls.sections) {
      if (sec.deletedAt) continue;
      const secFolder = path.join(clsFolder, sanitizeFolderName(sec.name, 'Unassigned'));
      fs.mkdirSync(secFolder, { recursive: true });
      if (!sectionStudentsMap.has(secFolder)) {
        sectionStudentsMap.set(secFolder, []);
      }
    }
    if (!classStudentsMap.has(clsFolder)) {
      classStudentsMap.set(clsFolder, []);
    }
  }

  for (const stu of students) {
    const isArchived = Boolean(stu.deletedAt) || stu.status === 'ARCHIVED';
    const classFolderName = sanitizeFolderName(stu.class?.name, 'Unassigned');
    const sectionFolderName = sanitizeFolderName(stu.section?.name, 'Unassigned');
    const rawStudentFolder = sanitizeFolderName(`${stu.name}__${stu.studentId || stu.admissionNumber || stu.id.slice(0, 8)}`, stu.id);

    const classDir = path.join(studentsDir, classFolderName);
    const sectionDir = path.join(classDir, sectionFolderName);
    const parentDir = isArchived
      ? path.join(studentsDir, '_recycle-bin')
      : sectionDir;

    let studentFolderPath = path.join(parentDir, rawStudentFolder);
    if (usedStudentFolders.has(studentFolderPath.toLowerCase())) {
      studentFolderPath = path.join(parentDir, `${rawStudentFolder}__${stu.id.slice(0, 6)}`);
    }
    usedStudentFolders.add(studentFolderPath.toLowerCase());
    fs.mkdirSync(studentFolderPath, { recursive: true });

    const docsDestDir = path.join(studentFolderPath, 'documents');
    const copiedPhoto = copyLocalAttachment(stu.photoPath, docsDestDir, `photo_${stu.name}`);
    const copiedDocs = stu.documents.map((doc) => ({
      id: doc.id,
      name: doc.name,
      type: doc.type,
      originalPath: doc.filePath,
      localCopyPath: copyLocalAttachment(doc.filePath, docsDestDir, doc.name),
      mimeType: doc.mimeType,
      fileSize: doc.fileSize,
    }));

    const studentPayload = {
      id: stu.id,
      studentId: stu.studentId,
      admissionNumber: stu.admissionNumber,
      name: stu.name,
      status: stu.status,
      deletedAt: stu.deletedAt,
      class: stu.class ? { id: stu.class.id, name: stu.class.name } : null,
      section: stu.section ? { id: stu.section.id, name: stu.section.name } : null,
      rollNumber: stu.rollNumber,
      academicYear: stu.academicYear ? { id: stu.academicYear.id, name: stu.academicYear.name } : null,
      admissionDate: stu.admissionDate,
      personal: {
        dateOfBirth: stu.dateOfBirth,
        gender: stu.gender,
        bloodGroup: stu.bloodGroup,
        aadhaarNumber: stu.aadhaarNumber,
        phone: stu.phone,
        email: stu.email,
        address: stu.address,
        city: stu.city,
        state: stu.state,
        pincode: stu.pincode,
        emergencyContact: stu.emergencyContact,
      },
      family: {
        fatherName: stu.fatherName,
        fatherMobile: stu.fatherMobile,
        fatherOccupation: stu.fatherOccupation,
        fatherEmail: stu.fatherEmail,
        motherName: stu.motherName,
        motherMobile: stu.motherMobile,
        motherOccupation: stu.motherOccupation,
        motherEmail: stu.motherEmail,
        guardianName: stu.guardianName,
        guardianMobile: stu.guardianMobile,
        guardianEmail: stu.guardianEmail,
        guardianRelation: stu.guardianRelation,
      },
      previousAcademic: {
        previousSchool: stu.previousSchool,
        previousClass: stu.previousClass,
        tcNumber: stu.tcNumber,
      },
      fees: stu.studentFees.map((f) => {
        const netTotalPaise = Math.max(0, f.totalPaise + (f.previousDuePaise || 0) - (f.discountPaise || 0));
        return {
          academicYear: f.academicYear?.name || null,
          totalRs: paiseToRupees(f.totalPaise),
          previousDueRs: paiseToRupees(f.previousDuePaise),
          discountRs: paiseToRupees(f.discountPaise),
          paidRs: paiseToRupees(f.paidPaise),
          balanceRs: paiseToRupees(Math.max(0, netTotalPaise - f.paidPaise)),
        };
      }),
      payments: stu.feePayments.map((p) => ({
        id: p.id,
        receiptNumber: p.receiptNumber,
        status: p.status,
        amountRs: paiseToRupees(p.amountPaise),
        paymentDate: p.paymentDate,
        paymentMethod: p.paymentMethod,
        academicYear: p.academicYear?.name || null,
        category: p.feeCategory?.name || null,
        remarks: p.remarks,
      })),
      photoPath: stu.photoPath,
      localPhotoCopy: copiedPhoto,
      documents: copiedDocs,
      remarks: stu.remarks,
      createdAt: stu.createdAt,
      updatedAt: stu.updatedAt,
    };

    writeJsonFile(path.join(studentFolderPath, 'student.json'), studentPayload);

    if (!isArchived) {
      const relativeFolder = path.relative(studentsDir, studentFolderPath).replace(/\\/g, '/');
      const fullEntry = {
        ...studentPayload,
        folder: relativeFolder,
      };
      activeStudentsFull.push(fullEntry);

      const clsList = classStudentsMap.get(classDir) || [];
      clsList.push(fullEntry);
      classStudentsMap.set(classDir, clsList);

      const secList = sectionStudentsMap.get(sectionDir) || [];
      secList.push(fullEntry);
      sectionStudentsMap.set(sectionDir, secList);
    }
  }

  // Write section-level all-students JSON files inside each class/section folder
  for (const [secDir, secStudents] of sectionStudentsMap.entries()) {
    writeJsonFile(path.join(secDir, '_section_students.json'), {
      class: path.basename(path.dirname(secDir)),
      section: path.basename(secDir),
      totalStudents: secStudents.length,
      students: secStudents,
    });
  }

  // Write class-level all-students JSON files inside each class folder
  for (const [clsDir, clsStudents] of classStudentsMap.entries()) {
    writeJsonFile(path.join(clsDir, '_class_students.json'), {
      class: path.basename(clsDir),
      totalStudents: clsStudents.length,
      students: clsStudents,
    });
  }

  writeJsonFile(path.join(studentsDir, '_all_students.json'), {
    totalActive: activeStudentsFull.length,
    totalArchived: students.length - activeStudentsFull.length,
    students: activeStudentsFull,
  });

  // ── 3. TEACHERS FOLDER ──
  const activeTeachersSummary: Array<Record<string, unknown>> = [];
  const usedTeacherFolders = new Set<string>();

  for (const t of teachers) {
    const isArchived = Boolean(t.deletedAt);
    const rawTeacherFolder = sanitizeFolderName(`${t.name}__${t.employeeId || t.id.slice(0, 8)}`, t.id);
    const parentDir = isArchived ? path.join(teachersDir, '_recycle-bin') : teachersDir;

    let teacherFolderPath = path.join(parentDir, rawTeacherFolder);
    if (usedTeacherFolders.has(teacherFolderPath.toLowerCase())) {
      teacherFolderPath = path.join(parentDir, `${rawTeacherFolder}__${t.id.slice(0, 6)}`);
    }
    usedTeacherFolders.add(teacherFolderPath.toLowerCase());
    fs.mkdirSync(teacherFolderPath, { recursive: true });

    const docsDestDir = path.join(teacherFolderPath, 'documents');
    const copiedPhoto = copyLocalAttachment(t.photoPath, docsDestDir, `photo_${t.name}`);
    const copiedDocs = t.documents.map((doc) => ({
      id: doc.id,
      name: doc.name,
      type: doc.type,
      originalPath: doc.filePath,
      localCopyPath: copyLocalAttachment(doc.filePath, docsDestDir, doc.name),
      mimeType: doc.mimeType,
      fileSize: doc.fileSize,
    }));

    const teacherPayload = {
      id: t.id,
      employeeId: t.employeeId,
      name: t.name,
      status: t.status,
      deletedAt: t.deletedAt,
      qualification: t.qualification,
      subject: t.subject,
      experience: t.experience,
      joiningDate: t.joiningDate,
      salaryRs: paiseToRupees(t.salaryPaise),
      personal: {
        fatherName: t.fatherName,
        motherName: t.motherName,
        dateOfBirth: t.dateOfBirth,
        gender: t.gender,
        maritalStatus: t.maritalStatus,
        bloodGroup: t.bloodGroup,
        aadhaarNumber: t.aadhaarNumber,
        panNumber: t.panNumber,
        phone: t.phone,
        email: t.email,
        emergencyContact: t.emergencyContact,
        address: t.address,
        city: t.city,
        state: t.state,
        pincode: t.pincode,
      },
      assignedSections: t.sections.map((sec) => ({
        sectionId: sec.id,
        sectionName: sec.name,
        className: sec.class?.name || null,
      })),
      assignedSubjects: t.subjects.map((sub) => ({
        subjectId: sub.id,
        name: sub.name,
        code: sub.code,
        className: sub.class?.name || null,
      })),
      photoPath: t.photoPath,
      localPhotoCopy: copiedPhoto,
      documents: copiedDocs,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    };

    writeJsonFile(path.join(teacherFolderPath, 'teacher.json'), teacherPayload);

    if (!isArchived) {
      activeTeachersSummary.push({
        id: t.id,
        employeeId: t.employeeId,
        name: t.name,
        subject: t.subject,
        phone: t.phone,
        email: t.email,
        salaryRs: paiseToRupees(t.salaryPaise),
        status: t.status,
        folder: path.relative(teachersDir, teacherFolderPath).replace(/\\/g, '/'),
      });
    }
  }

  writeJsonFile(path.join(teachersDir, '_all_teachers.json'), {
    totalActive: activeTeachersSummary.length,
    totalArchived: teachers.length - activeTeachersSummary.length,
    teachers: activeTeachersSummary,
  });

  // ── 4. CLASSES & SUBJECTS ──
  const activeStudentsByClass = new Map<string, typeof students>();
  for (const s of students) {
    if (s.deletedAt || s.status === 'ARCHIVED' || !s.classId) continue;
    const list = activeStudentsByClass.get(s.classId) || [];
    list.push(s);
    activeStudentsByClass.set(s.classId, list);
  }

  const classesSummary: Array<Record<string, unknown>> = [];
  const usedClassFolders = new Set<string>();

  for (const cls of classes) {
    if (cls.deletedAt) continue;
    const rawClassFolder = sanitizeFolderName(cls.name, cls.id);
    let classFolderPath = path.join(classesDir, rawClassFolder);
    if (usedClassFolders.has(classFolderPath.toLowerCase())) {
      classFolderPath = path.join(classesDir, `${rawClassFolder}__${cls.id.slice(0, 6)}`);
    }
    usedClassFolders.add(classFolderPath.toLowerCase());
    fs.mkdirSync(classFolderPath, { recursive: true });

    const classStudents = activeStudentsByClass.get(cls.id) || [];

    const sectionsData = cls.sections.map((sec) => {
      const secStudents = classStudents.filter((s) => s.sectionId === sec.id);
      const sectionDetail = {
        id: sec.id,
        name: sec.name,
        className: cls.name,
        isActive: sec.isActive,
        classTeacher: sec.classTeacher,
        studentCount: secStudents.length,
        students: secStudents.map((s) => ({
          id: s.id,
          studentId: s.studentId,
          admissionNumber: s.admissionNumber,
          rollNumber: s.rollNumber,
          name: s.name,
          phone: s.phone || s.fatherMobile || null,
        })),
      };

      writeJsonFile(
        path.join(classFolderPath, 'sections', `${sanitizeFolderName(sec.name, sec.id)}.json`),
        sectionDetail
      );

      return {
        id: sec.id,
        name: sec.name,
        classTeacher: sec.classTeacher?.name || null,
        studentCount: secStudents.length,
      };
    });

    const classPayload = {
      id: cls.id,
      name: cls.name,
      numericOrder: cls.numericOrder,
      isActive: cls.isActive,
      studentCount: classStudents.length,
      sections: sectionsData,
      subjects: cls.subjects.map((sub) => ({
        id: sub.id,
        name: sub.name,
        code: sub.code,
        maxMarks: sub.maxMarks,
        passingMarks: sub.passingMarks,
        teacher: sub.teacher ? `${sub.teacher.name} (${sub.teacher.employeeId})` : null,
      })),
      feeStructures: cls.feeStructures.map((fsItem) => ({
        id: fsItem.id,
        name: fsItem.name,
        academicYear: fsItem.academicYear?.name || null,
        totalRs: paiseToRupees(fsItem.items.reduce((acc, item) => acc + item.amountPaise, 0)),
        items: fsItem.items.map((item) => ({
          category: item.feeCategory?.name || 'Fee',
          amountRs: paiseToRupees(item.amountPaise),
        })),
      })),
      students: classStudents.map((s) => ({
        id: s.id,
        studentId: s.studentId,
        admissionNumber: s.admissionNumber,
        name: s.name,
        section: s.section?.name || null,
        rollNumber: s.rollNumber,
        phone: s.phone || s.fatherMobile || null,
      })),
    };

    writeJsonFile(path.join(classFolderPath, 'class.json'), classPayload);

    classesSummary.push({
      id: cls.id,
      name: cls.name,
      numericOrder: cls.numericOrder,
      sectionsCount: cls.sections.length,
      subjectsCount: cls.subjects.length,
      studentsCount: classStudents.length,
      folder: path.relative(classesDir, classFolderPath).replace(/\\/g, '/'),
    });
  }

  writeJsonFile(path.join(classesDir, '_all_classes.json'), {
    totalClasses: classesSummary.length,
    classes: classesSummary,
  });

  writeJsonFile(path.join(baseDir, 'subjects', 'subjects.json'), {
    total: subjects.length,
    subjects,
  });

  // ── 5. ADMISSIONS ──
  const admissionsDir = path.join(baseDir, 'admissions');
  const admissionStatusCounts: Record<string, number> = {};
  const usedAdmissionFiles = new Set<string>();

  for (const adm of admissions) {
    const statusKey = sanitizeFolderName(adm.status || 'PENDING', 'PENDING');
    admissionStatusCounts[statusKey] = (admissionStatusCounts[statusKey] || 0) + 1;
    const rawName = sanitizeFolderName(`${adm.admissionNumber}__${adm.name}`, adm.id);
    let filePath = path.join(admissionsDir, statusKey, `${rawName}.json`);
    if (usedAdmissionFiles.has(filePath.toLowerCase())) {
      filePath = path.join(admissionsDir, statusKey, `${rawName}__${adm.id.slice(0, 6)}.json`);
    }
    usedAdmissionFiles.add(filePath.toLowerCase());
    writeJsonFile(filePath, adm);
  }

  writeJsonFile(path.join(admissionsDir, '_all_admissions.json'), {
    total: admissions.length,
    statusCounts: admissionStatusCounts,
    admissions: admissions.map((a) => ({
      id: a.id,
      admissionNumber: a.admissionNumber,
      name: a.name,
      status: a.status,
      academicYear: a.academicYear?.name || null,
      studentId: a.student?.studentId || null,
      admissionDate: a.admissionDate,
      phone: a.phone || a.fatherMobile || null,
    })),
  });

  // ── 6. FEES & PAYMENTS ──
  const feesDir = path.join(baseDir, 'fees');
  const paymentsDir = path.join(feesDir, 'payments');

  writeJsonFile(path.join(feesDir, 'fee-categories.json'), {
    total: feeCategories.length,
    categories: feeCategories,
  });

  writeJsonFile(path.join(feesDir, 'fee-structures.json'), {
    total: feeStructures.length,
    structures: feeStructures.map((fsItem) => ({
      ...fsItem,
      totalRs: paiseToRupees(fsItem.totalPaise),
      items: fsItem.items.map((item) => ({
        ...item,
        amountRs: paiseToRupees(item.amountPaise),
      })),
    })),
  });

  writeJsonFile(path.join(feesDir, 'student-fees.json'), {
    total: studentFees.length,
    studentFees: studentFees.map((sf) => {
      const netTotal = Math.max(0, sf.totalPaise + (sf.previousDuePaise || 0) - (sf.discountPaise || 0));
      return {
        ...sf,
        totalRs: paiseToRupees(sf.totalPaise),
        previousDueRs: paiseToRupees(sf.previousDuePaise),
        discountRs: paiseToRupees(sf.discountPaise),
        paidRs: paiseToRupees(sf.paidPaise),
        balanceRs: paiseToRupees(Math.max(0, netTotal - sf.paidPaise)),
      };
    }),
  });

  const paymentsWithRs = feePayments.map((p) => ({
    ...p,
    amountRs: paiseToRupees(p.amountPaise),
    previousDueRs: paiseToRupees(p.previousDuePaise),
    currentDueRs: paiseToRupees(p.currentDuePaise),
  }));

  const paymentsByMonth = groupByMonth(paymentsWithRs, (p) => p.paymentDate);
  for (const [month, monthPayments] of paymentsByMonth.entries()) {
    writeJsonFile(path.join(paymentsDir, `payments-${month}.json`), {
      month,
      count: monthPayments.length,
      totalCompletedRs: paiseToRupees(
        monthPayments.filter((p) => p.status === 'COMPLETED').reduce((sum, p) => sum + p.amountPaise, 0)
      ),
      payments: monthPayments,
    });
  }

  writeJsonFile(path.join(paymentsDir, '_all_payments.json'), {
    totalPayments: paymentsWithRs.length,
    totalCompletedRs: paiseToRupees(
      paymentsWithRs.filter((p) => p.status === 'COMPLETED').reduce((sum, p) => sum + p.amountPaise, 0)
    ),
    months: Array.from(paymentsByMonth.keys()).sort().reverse(),
    payments: paymentsWithRs,
  });

  // ── 7. ATTENDANCE ──
  const attendanceDir = path.join(baseDir, 'attendance');
  const attendanceByMonth = groupByMonth(attendances, (a) => a.date);
  const attendanceStatusTotals: Record<string, number> = {};

  for (const record of attendances) {
    attendanceStatusTotals[record.status] = (attendanceStatusTotals[record.status] || 0) + 1;
  }

  for (const [month, monthRecords] of attendanceByMonth.entries()) {
    const byDate: Record<string, typeof monthRecords> = {};
    for (const rec of monthRecords) {
      const dateKey = toDateKey(rec.date);
      if (!byDate[dateKey]) byDate[dateKey] = [];
      byDate[dateKey].push(rec);
    }
    writeJsonFile(path.join(attendanceDir, `attendance-${month}.json`), {
      month,
      totalRecords: monthRecords.length,
      dates: byDate,
    });
  }

  writeJsonFile(path.join(attendanceDir, '_summary.json'), {
    totalRecords: attendances.length,
    statusCounts: attendanceStatusTotals,
    months: Array.from(attendanceByMonth.keys()).sort().reverse(),
  });

  // ── 8. EXAMS & RESULTS ──
  const examsDir = path.join(baseDir, 'exams-and-results');
  const resultsByExam = new Map<string, typeof results>();
  for (const r of results) {
    const list = resultsByExam.get(r.examId) || [];
    list.push(r);
    resultsByExam.set(r.examId, list);
  }

  const usedExamFolders = new Set<string>();
  const examsSummary: Array<Record<string, unknown>> = [];

  for (const ex of exams) {
    const rawExamFolder = sanitizeFolderName(`${ex.name}__${ex.class?.name || 'Class'}__${ex.id.slice(0, 6)}`, ex.id);
    let examFolder = path.join(examsDir, rawExamFolder);
    if (usedExamFolders.has(examFolder.toLowerCase())) {
      examFolder = path.join(examsDir, `${rawExamFolder}__${ex.id.slice(0, 8)}`);
    }
    usedExamFolders.add(examFolder.toLowerCase());

    const examResults = resultsByExam.get(ex.id) || [];
    writeJsonFile(path.join(examFolder, 'exam.json'), {
      exam: ex,
      resultsCount: examResults.length,
      results: examResults,
    });

    examsSummary.push({
      id: ex.id,
      name: ex.name,
      class: ex.class?.name || null,
      section: ex.section?.name || null,
      academicYear: ex.academicYear?.name || null,
      startDate: ex.startDate,
      endDate: ex.endDate,
      isActive: ex.isActive,
      resultsCount: examResults.length,
      folder: path.relative(examsDir, examFolder).replace(/\\/g, '/'),
    });
  }

  writeJsonFile(path.join(examsDir, '_all_exams.json'), {
    totalExams: exams.length,
    totalResults: results.length,
    exams: examsSummary,
  });

  // ── 9. AUDIT LOGS ──
  const auditDir = path.join(baseDir, 'audit-logs');
  const auditByMonth = groupByMonth(auditLogs, (log) => log.createdAt);

  for (const [month, monthLogs] of auditByMonth.entries()) {
    writeJsonFile(path.join(auditDir, `audit-logs-${month}.json`), {
      month,
      total: monthLogs.length,
      logs: monthLogs,
    });
  }

  writeJsonFile(path.join(auditDir, '_latest.json'), {
    totalLogs: auditLogs.length,
    months: Array.from(auditByMonth.keys()).sort().reverse(),
    latestLogs: auditLogs.slice(0, 200),
  });

  return {
    studentsCount: activeStudentsFull.length,
    teachersCount: activeTeachersSummary.length,
    classesCount: classesSummary.length,
    admissionsCount: admissions.length,
    paymentsCount: feePayments.length,
    attendanceCount: attendances.length,
    examsCount: exams.length,
    resultsCount: results.length,
  };
}

async function syncGlobalScope(
  localDataPath: string,
  syncedAt: string,
  isCustomPath: boolean,
  totals: ScopeStats & { schoolsSynced: number; migratedUploadFiles: number }
): Promise<void> {
  const db = getPrismaClient();
  const globalDir = path.join(localDataPath, '_global');
  clearAndEnsureDir(globalDir);

  const [schools, creatorAccounts, systemConfigs, globalAuditLogs, creatorAuditLogs] = await Promise.all([
    db.school.findMany({ orderBy: { createdAt: 'asc' } }),
    db.creatorAccount.findMany({
      select: {
        id: true,
        username: true,
        email: true,
        fullName: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
        deletedAt: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    db.systemConfig.findMany({ orderBy: { key: 'asc' } }),
    db.auditLog.findMany({
      where: { schoolId: null },
      include: { user: { select: { id: true, username: true, fullName: true, role: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    db.creatorAuditLog.findMany({
      include: {
        creator: { select: { id: true, username: true, fullName: true } },
        school: { select: { id: true, name: true, code: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  writeJsonFile(path.join(globalDir, 'schools.json'), {
    total: schools.length,
    schools,
  });

  writeJsonFile(path.join(globalDir, 'creator-accounts.json'), {
    total: creatorAccounts.length,
    accounts: creatorAccounts,
  });

  writeJsonFile(path.join(globalDir, 'creator-audit-logs.json'), {
    total: creatorAuditLogs.length,
    logs: creatorAuditLogs,
  });

  writeJsonFile(path.join(globalDir, 'system-config.json'), {
    total: systemConfigs.length,
    configs: systemConfigs,
  });

  writeJsonFile(path.join(globalDir, 'global-audit-logs.json'), {
    total: globalAuditLogs.length,
    logs: globalAuditLogs,
  });

  writeJsonFile(path.join(globalDir, 'manifest.json'), {
    schemaVersion: 3,
    syncedAt,
    localDataPath,
    isCustomPath,
    databasePath: path.resolve(getDatabasePath()),
    uploadsPath: path.resolve(getUploadsPath()),
    totals,
  });
}

async function runSyncInternal(): Promise<LocalDataSyncResult> {
  const db = getPrismaClient();
  const resolved = await resolveLocalDataPath();
  const localDataPath = path.resolve(resolved.localDataPath);
  fs.mkdirSync(localDataPath, { recursive: true });

  const migratedUploadFiles = await migrateLegacyUploadsToEntityFolders();
  const schools = await db.school.findMany({ orderBy: { createdAt: 'asc' } });

  const totals: ScopeStats = {
    studentsCount: 0,
    teachersCount: 0,
    classesCount: 0,
    admissionsCount: 0,
    paymentsCount: 0,
    attendanceCount: 0,
    examsCount: 0,
    resultsCount: 0,
  };
  const syncedAt = new Date().toISOString();

  if (schools.length <= 1) {
    const staleSchoolsDir = path.join(localDataPath, 'schools');
    if (fs.existsSync(staleSchoolsDir)) {
      fs.rmSync(staleSchoolsDir, { recursive: true, force: true });
    }
    const stats = await syncSchoolScope(localDataPath, schools[0]?.id, true);
    Object.assign(totals, stats);
  } else {
    for (const staleRootFolder of [
      'students', 'teachers', 'classes', 'subjects', 'admissions', 'fees',
      'attendance', 'exams-and-results', 'users', 'notifications', 'audit-logs',
      'settings', 'academic-years', 'grading-rules',
    ]) {
      const stale = path.join(localDataPath, staleRootFolder);
      if (fs.existsSync(stale)) {
        fs.rmSync(stale, { recursive: true, force: true });
      }
    }

    const schoolsRoot = path.join(localDataPath, 'schools');
    clearAndEnsureDir(schoolsRoot);

    const schoolSummaries: Array<Record<string, unknown>> = [];
    for (let i = 0; i < schools.length; i++) {
      const sch = schools[i];
      const folderName = sanitizeFolderName(`${sch.name}__${sch.code}`, sch.id);
      const schoolDir = path.join(schoolsRoot, folderName);
      fs.mkdirSync(schoolDir, { recursive: true });

      const stats = await syncSchoolScope(schoolDir, sch.id, i === 0);
      totals.studentsCount += stats.studentsCount;
      totals.teachersCount += stats.teachersCount;
      totals.classesCount += stats.classesCount;
      totals.admissionsCount += stats.admissionsCount;
      totals.paymentsCount += stats.paymentsCount;
      totals.attendanceCount += stats.attendanceCount;
      totals.examsCount += stats.examsCount;
      totals.resultsCount += stats.resultsCount;

      schoolSummaries.push({
        id: sch.id,
        name: sch.name,
        code: sch.code,
        status: sch.status,
        folder: folderName,
        ...stats,
      });
    }

    writeJsonFile(path.join(schoolsRoot, '_all_schools.json'), {
      totalSchools: schools.length,
      schools: schoolSummaries,
    });
  }

  const schoolsSynced = Math.max(1, schools.length);
  await syncGlobalScope(localDataPath, syncedAt, resolved.isCustom, {
    ...totals,
    schoolsSynced,
    migratedUploadFiles,
  });

  const readmeLines = [
    'CK CAREER ACADEMY - Local JSON Data Storage',
    '===========================================',
    `Last Synced : ${syncedAt}`,
    `JSON Folder : ${localDataPath}${resolved.isCustom ? ' (Custom)' : ' (Default)'}`,
    `Source DB   : ${path.resolve(getDatabasePath())}`,
    `Uploads Dir : ${path.resolve(getUploadsPath())}`,
    '',
    'Folder Structure:',
    schools.length <= 1
      ? [
        '  - students/          -> Class -> Section -> Student JSON profiles (<ClassName>/<SectionName>/<StudentName>__<ID>/student.json + _section_students.json + _class_students.json + _all_students.json)',
        '  - teachers/          -> Teacher JSON profiles, assignments & documents',
        '  - classes/           -> Class JSON details, sections, subjects & rosters',
        '  - subjects/          -> Subjects list JSON',
        '  - admissions/        -> Admission records grouped by status',
        '  - fees/              -> Categories, structures, student ledgers & monthly payments JSON',
        '  - attendance/        -> Monthly & daily attendance JSON records',
        '  - exams-and-results/ -> Exams & marks/results JSON per exam',
        '  - academic-years/    -> Academic sessions JSON',
        '  - grading-rules/     -> Grading scale JSON',
        '  - settings/          -> School profile, settings, features & counters JSON',
        '  - users/             -> Staff account metadata JSON',
        '  - notifications/     -> Notifications JSON',
        '  - audit-logs/        -> Monthly & latest audit logs JSON',
        '  - _global/           -> Global schools list, creator accounts/audit logs, system config & sync manifest JSON',
      ].join('\n')
      : [
        '  - schools/<SchoolName>__<Code>/ -> Complete JSON data folders per school',
        '  - _global/                      -> Global schools list, creator accounts/audit logs, system config & sync manifest JSON',
      ].join('\n'),
    '',
    `Summary: ${totals.studentsCount} active students | ${totals.teachersCount} active teachers | ${totals.classesCount} active classes | ${totals.admissionsCount} admissions | ${totals.paymentsCount} payments | ${totals.attendanceCount} attendance records | ${totals.examsCount} exams | ${totals.resultsCount} results`,
    '',
    'Note: Every change saved in the application automatically updates these local JSON files.',
  ];
  fs.writeFileSync(path.join(localDataPath, 'README.txt'), readmeLines.join('\n'), 'utf8');

  return {
    localDataPath,
    isCustomPath: resolved.isCustom,
    schoolsSynced,
    ...totals,
    migratedUploadFiles,
    syncedAt,
  };
}

// ==================== FULL JSON SNAPSHOT BACKUP & RESTORE ====================

export interface JsonBackupAttachment {
  originalPath: string;
  relativePath: string;
  base64: string;
}

export interface JsonBackupPayload {
  format: 'ckca-json-backup';
  version: number;
  exportedAt: string;
  attachments?: JsonBackupAttachment[];
  tables: {
    systemConfigs: unknown[];
    creatorAccounts?: unknown[];
    creatorSessions?: unknown[];
    creatorAuditLogs?: unknown[];
    schools: unknown[];
    users: unknown[];
    sessions: unknown[];
    schoolFeatures: unknown[];
    schoolSettings: unknown[];
    gradingRules: unknown[];
    feeCategories: unknown[];
    academicYears: unknown[];
    classes: unknown[];
    teachers: unknown[];
    sections: unknown[];
    students: unknown[];
    admissions: unknown[];
    subjects: unknown[];
    feeStructures: unknown[];
    feeStructureItems: unknown[];
    studentFees: unknown[];
    feePayments: unknown[];
    attendances: unknown[];
    exams: unknown[];
    results: unknown[];
    documents: unknown[];
    notifications: unknown[];
    auditLogs: unknown[];
    receiptCounters: unknown[];
    admissionCounters: unknown[];
    timetableSlots?: unknown[];
    salaryPayments?: unknown[];
    expenses?: unknown[];
  };
}

function normalizeAttachmentKey(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function collectWalkedFiles(dirPath: string, results: string[] = []): string[] {
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collectWalkedFiles(full, results);
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function collectJsonBackupAttachments(tables: {
  schools: Array<Record<string, unknown>>;
  schoolSettings: Array<Record<string, unknown>>;
  teachers: Array<Record<string, unknown>>;
  students: Array<Record<string, unknown>>;
  admissions: Array<Record<string, unknown>>;
  documents: Array<Record<string, unknown>>;
}, scoped: boolean): JsonBackupAttachment[] {
  const uploadsRoot = path.resolve(getUploadsPath());
  const uploadsPrefix = uploadsRoot + path.sep;
  const candidatePaths = new Set<string>();

  const addIfLocal = (val: unknown) => {
    if (typeof val !== 'string') return;
    const trimmed = val.trim();
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return;
    }
    candidatePaths.add(trimmed);
  };

  for (const s of tables.students) addIfLocal(s.photoPath);
  for (const t of tables.teachers) addIfLocal(t.photoPath);
  for (const a of tables.admissions) addIfLocal(a.photoPath);
  for (const d of tables.documents) addIfLocal(d.filePath);
  for (const sc of tables.schools) {
    addIfLocal(sc.logoPath);
    addIfLocal(sc.faviconPath);
    addIfLocal(sc.signaturePath);
    addIfLocal(sc.stampPath);
  }
  for (const ss of tables.schoolSettings) addIfLocal(ss.logoPath);
  if (!scoped) for (const f of collectWalkedFiles(uploadsRoot)) {
    candidatePaths.add(f);
  }

  const seenResolved = new Set<string>();
  const usedRelPaths = new Set<string>();
  const attachments: JsonBackupAttachment[] = [];

  for (const orig of candidatePaths) {
    try {
      const resolved = path.resolve(orig);
      const key = normalizeAttachmentKey(resolved);
      if (seenResolved.has(key)) continue;
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) throw new Error('Missing attachment.');
      seenResolved.add(key);

      const isInsideUploads = process.platform === 'win32'
        ? resolved.toLowerCase().startsWith(uploadsPrefix.toLowerCase())
        : resolved.startsWith(uploadsPrefix);

      let relPath = isInsideUploads
        ? path.relative(uploadsRoot, resolved).replace(/\\/g, '/')
        : `restored/${path.basename(resolved)}`;

      while (usedRelPaths.has(relPath.toLowerCase())) {
        const ext = path.extname(resolved);
        const base = path.basename(resolved, ext);
        relPath = `restored/${base}-${randomUUID()}${ext}`;
      }
      usedRelPaths.add(relPath.toLowerCase());

      attachments.push({
        originalPath: orig,
        relativePath: relPath,
        base64: fs.readFileSync(resolved).toString('base64'),
      });
    } catch {
      throw new Error('Could not back up file ' + orig);
    }
  }

  return attachments;
}

function restoreJsonBackupAttachments(attachments: JsonBackupAttachment[] | undefined, createdFiles: string[]): Map<string, string> {
  const pathMap = new Map<string, string>();
  for (const att of attachments || []) {
    if (!att || typeof att.base64 !== 'string' || typeof att.relativePath !== 'string' || !att.originalPath) {
      throw new Error('Invalid JSON backup attachment.');
    }
    const data = Buffer.from(att.base64, 'base64');
    if (data.toString('base64') !== att.base64) throw new Error('Invalid attachment data.');
    pathMap.set(normalizeAttachmentKey(att.originalPath), restoreAttachment(att.relativePath, data, createdFiles));
  }
  return pathMap;
}

function remapRestoredFilePath(val: unknown, pathMap: Map<string, string>): unknown {
  if (typeof val !== 'string') return val;
  const trimmed = val.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return val;
  }
  const mapped = pathMap.get(normalizeAttachmentKey(trimmed));
  if (mapped) return mapped;

  if (!fs.existsSync(trimmed)) throw new Error('Missing attachment ' + path.basename(trimmed) + ' in JSON backup.');
  return val;
}

export async function exportFullJsonSnapshot(filePath: string, db = getPrismaClient(), scoped = false): Promise<string> {
  const [
    systemConfigs,
    creatorAccounts,
    creatorSessions,
    creatorAuditLogs,
    schools,
    users,
    sessions,
    schoolFeatures,
    schoolSettings,
    gradingRules,
    feeCategories,
    academicYears,
    classes,
    teachers,
    sections,
    students,
    admissions,
    subjects,
    feeStructures,
    feeStructureItems,
    studentFees,
    feePayments,
    attendances,
    exams,
    results,
    documents,
    notifications,
    auditLogs,
    receiptCounters,
    admissionCounters,
    timetableSlots,
    salaryPayments,
    expenses,
  ] = await db.$transaction([
    db.systemConfig.findMany(),
    db.creatorAccount.findMany(),
    db.creatorSession.findMany(),
    db.creatorAuditLog.findMany(),
    db.school.findMany(),
    db.user.findMany(),
    db.session.findMany(),
    db.schoolFeature.findMany(),
    db.schoolSetting.findMany(),
    db.gradingRule.findMany(),
    db.feeCategory.findMany(),
    db.academicYear.findMany(),
    db.class.findMany(),
    db.teacher.findMany(),
    db.section.findMany(),
    db.student.findMany(),
    db.admission.findMany(),
    db.subject.findMany(),
    db.feeStructure.findMany(),
    db.feeStructureItem.findMany(),
    db.studentFee.findMany(),
    db.feePayment.findMany(),
    db.attendance.findMany(),
    db.exam.findMany(),
    db.result.findMany(),
    db.document.findMany(),
    db.notification.findMany(),
    db.auditLog.findMany(),
    db.receiptCounter.findMany(),
    db.admissionCounter.findMany(),
    db.timetableSlot.findMany(),
    db.salaryPayment.findMany(),
    db.expense.findMany(),
  ]);

  const attachments = collectJsonBackupAttachments({
    schools: schools as unknown as Array<Record<string, unknown>>,
    schoolSettings: schoolSettings as unknown as Array<Record<string, unknown>>,
    teachers: teachers as unknown as Array<Record<string, unknown>>,
    students: students as unknown as Array<Record<string, unknown>>,
    admissions: admissions as unknown as Array<Record<string, unknown>>,
    documents: documents as unknown as Array<Record<string, unknown>>,
  }, scoped);

  const payload: JsonBackupPayload = {
    format: 'ckca-json-backup',
    version: 3,
    exportedAt: new Date().toISOString(),
    attachments,
    tables: {
      systemConfigs,
      creatorAccounts,
      creatorSessions,
      creatorAuditLogs,
      schools,
      users,
      sessions,
      schoolFeatures,
      schoolSettings,
      gradingRules,
      feeCategories,
      academicYears,
      classes,
      teachers,
      sections,
      students,
      admissions,
      subjects,
      feeStructures,
      feeStructureItems,
      studentFees,
      feePayments,
      attendances,
      exams,
      results,
      documents,
      notifications,
      auditLogs,
      receiptCounters,
      admissionCounters,
      timetableSlots,
      salaryPayments,
      expenses,
    },
  };

  const temp = filePath + '.' + randomUUID() + '.tmp';
  try {
    writeJsonFile(temp, payload);
    fs.renameSync(temp, filePath);
  } finally {
    fs.rmSync(temp, { force: true });
  }
  return filePath;
}

export function validateJsonBackupFile(backupPath: string): JsonBackupPayload {
  if (!backupPath || !fs.existsSync(backupPath)) {
    throw new Error('Selected JSON backup file does not exist on disk.');
  }
  const raw = fs.readFileSync(backupPath, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }
  const candidate = parsed as Partial<JsonBackupPayload>;
  if (
    !candidate ||
    candidate.format !== 'ckca-json-backup' ||
    !candidate.tables ||
    !Array.isArray(candidate.tables.schools) ||
    !Array.isArray(candidate.tables.users)
  ) {
    throw new Error('Selected JSON file is not a valid CKCA backup snapshot.');
  }
  const { tables, version = 1, attachments } = candidate;
  const required: Array<keyof JsonBackupPayload['tables']> = [
    'systemConfigs', 'schools', 'users', 'sessions', 'schoolFeatures', 'schoolSettings',
    'gradingRules', 'feeCategories', 'academicYears', 'classes', 'teachers', 'sections',
    'students', 'admissions', 'subjects', 'feeStructures', 'feeStructureItems', 'studentFees',
    'feePayments', 'attendances', 'exams', 'results', 'documents', 'notifications',
    'auditLogs', 'receiptCounters', 'admissionCounters',
  ];
  if (version === 3) {
    required.push('creatorAccounts', 'creatorSessions', 'creatorAuditLogs', 'timetableSlots', 'salaryPayments', 'expenses');
  }
  if (![1, 2, 3].includes(version) || !tables.schools.length ||
      required.some(key => !Array.isArray(tables[key])) ||
      Object.values(tables).some(rows => !Array.isArray(rows)) ||
      ((version === 3 || attachments !== undefined) && !Array.isArray(attachments))) {
    throw new Error('Incomplete or unsupported CKCA JSON backup.');
  }
  return candidate as JsonBackupPayload;
}

async function insertInChunks<T>(
  rows: T[] | undefined,
  inserter: (batch: T[]) => Promise<unknown>,
  chunkSize = 200
): Promise<void> {
  if (!rows || rows.length === 0) return;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const batch = rows.slice(i, i + chunkSize);
    await inserter(batch);
  }
}

export async function restoreFullJsonSnapshot(payload: JsonBackupPayload, db: ReturnType<typeof getPrismaClient>, createdFiles: string[]): Promise<void> {
  const t = payload.tables;
  const restoredPathMap = restoreJsonBackupAttachments(payload.attachments, createdFiles);

  const remapFields = <T extends Record<string, unknown>>(rows: T[] | undefined, fields: string[]): T[] | undefined => {
    if (!rows || rows.length === 0) return rows;
    return rows.map((row) => {
      const copy: Record<string, unknown> = { ...row };
      for (const field of fields) {
        if (field in copy) {
          copy[field] = remapRestoredFilePath(copy[field], restoredPathMap);
        }
      }
      return copy as T;
    });
  };

  const remappedSchools = remapFields(t.schools as Record<string, unknown>[], ['logoPath', 'faviconPath', 'signaturePath', 'stampPath']);
  const remappedSettings = remapFields(t.schoolSettings as Record<string, unknown>[], ['logoPath']);
  const remappedTeachers = remapFields(t.teachers as Record<string, unknown>[], ['photoPath']);
  const remappedStudents = remapFields(t.students as Record<string, unknown>[], ['photoPath']);
  const remappedAdmissions = remapFields(t.admissions as Record<string, unknown>[], ['photoPath']);
  const remappedDocuments = remapFields(t.documents as Record<string, unknown>[], ['filePath']);

  await db.$transaction(
    async (tx) => {
      // Delete in reverse foreign-key order
      await tx.creatorAuditLog.deleteMany();
      await tx.creatorSession.deleteMany();
      await tx.creatorAccount.deleteMany();
      await tx.timetableSlot.deleteMany();
      await tx.salaryPayment.deleteMany();
      await tx.expense.deleteMany();
      await tx.admissionCounter.deleteMany();
      await tx.receiptCounter.deleteMany();
      await tx.auditLog.deleteMany();
      await tx.notification.deleteMany();
      await tx.document.deleteMany();
      await tx.result.deleteMany();
      await tx.exam.deleteMany();
      await tx.attendance.deleteMany();
      await tx.feePayment.deleteMany();
      await tx.studentFee.deleteMany();
      await tx.feeStructureItem.deleteMany();
      await tx.feeStructure.deleteMany();
      await tx.subject.deleteMany();
      await tx.admission.deleteMany();
      await tx.student.deleteMany();
      await tx.section.deleteMany();
      await tx.teacher.deleteMany();
      await tx.class.deleteMany();
      await tx.academicYear.deleteMany();
      await tx.feeCategory.deleteMany();
      await tx.gradingRule.deleteMany();
      await tx.schoolSetting.deleteMany();
      await tx.schoolFeature.deleteMany();
      await tx.session.deleteMany();
      await tx.user.deleteMany();
      await tx.school.deleteMany();
      await tx.systemConfig.deleteMany();

      // Insert in forward foreign-key order
      await insertInChunks(t.systemConfigs as any[], (data) => tx.systemConfig.createMany({ data }));
      if (Array.isArray(t.creatorAccounts)) {
        await insertInChunks(t.creatorAccounts as any[], (data) => tx.creatorAccount.createMany({ data }));
      }
      if (Array.isArray(t.creatorSessions)) {
        await insertInChunks(t.creatorSessions as any[], (data) => tx.creatorSession.createMany({ data }));
      }
      await insertInChunks(remappedSchools as any[], (data) => tx.school.createMany({ data }));
      await insertInChunks(t.users as any[], (data) => tx.user.createMany({ data }));
      await insertInChunks(t.sessions as any[], (data) => tx.session.createMany({ data }));
      await insertInChunks(t.schoolFeatures as any[], (data) => tx.schoolFeature.createMany({ data }));
      await insertInChunks(remappedSettings as any[], (data) => tx.schoolSetting.createMany({ data }));
      await insertInChunks(t.gradingRules as any[], (data) => tx.gradingRule.createMany({ data }));
      await insertInChunks(t.feeCategories as any[], (data) => tx.feeCategory.createMany({ data }));
      await insertInChunks(t.academicYears as any[], (data) => tx.academicYear.createMany({ data }));
      await insertInChunks(t.classes as any[], (data) => tx.class.createMany({ data }));
      await insertInChunks(remappedTeachers as any[], (data) => tx.teacher.createMany({ data }));
      await insertInChunks(t.sections as any[], (data) => tx.section.createMany({ data }));
      await insertInChunks(remappedStudents as any[], (data) => tx.student.createMany({ data }));
      await insertInChunks(remappedAdmissions as any[], (data) => tx.admission.createMany({ data }));
      await insertInChunks(t.subjects as any[], (data) => tx.subject.createMany({ data }));
      await insertInChunks(t.feeStructures as any[], (data) => tx.feeStructure.createMany({ data }));
      await insertInChunks(t.feeStructureItems as any[], (data) => tx.feeStructureItem.createMany({ data }));
      await insertInChunks(t.studentFees as any[], (data) => tx.studentFee.createMany({ data }));
      await insertInChunks(t.feePayments as any[], (data) => tx.feePayment.createMany({ data }));
      await insertInChunks(t.attendances as any[], (data) => tx.attendance.createMany({ data }));
      await insertInChunks(t.exams as any[], (data) => tx.exam.createMany({ data }));
      await insertInChunks(t.results as any[], (data) => tx.result.createMany({ data }));
      await insertInChunks(remappedDocuments as any[], (data) => tx.document.createMany({ data }));
      await insertInChunks(t.notifications as any[], (data) => tx.notification.createMany({ data }));
      await insertInChunks(t.auditLogs as any[], (data) => tx.auditLog.createMany({ data }));
      if (Array.isArray(t.creatorAuditLogs)) {
        await insertInChunks(t.creatorAuditLogs as any[], (data) => tx.creatorAuditLog.createMany({ data }));
      }
      await insertInChunks(t.receiptCounters as any[], (data) => tx.receiptCounter.createMany({ data }));
      await insertInChunks(t.admissionCounters as any[], (data) => tx.admissionCounter.createMany({ data }));
      if (Array.isArray(t.timetableSlots)) {
        await insertInChunks(t.timetableSlots as any[], (data) => tx.timetableSlot.createMany({ data }));
      }
      if (Array.isArray(t.salaryPayments)) {
        await insertInChunks(t.salaryPayments as any[], (data) => tx.salaryPayment.createMany({ data }));
      }
      if (Array.isArray(t.expenses)) {
        await insertInChunks(t.expenses as any[], (data) => tx.expense.createMany({ data }));
      }
    },
    { maxWait: 10000, timeout: 60000 }
  );
}

/**
 * Runs an immediate serialized sync of the SQLite database to structured local JSON folders.
 */
export async function syncLocalDataFoldersNow(): Promise<LocalDataSyncResult> {
  const next = syncQueue.then(() => runSyncInternal());
  syncQueue = next.catch(() => undefined);
  return next;
}

/**
 * Schedules a non-blocking debounced sync after database mutations.
 */
export function scheduleLocalDataSync(): void {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    syncLocalDataFoldersNow().catch((err) => {
      console.error('Non-blocking local data folder sync error:', err);
    });
  }, 350);
}

/**
 * Flushes any pending debounced sync and waits for the active sync queue to complete.
 */
export async function flushPendingLocalDataSync(): Promise<void> {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
    await syncLocalDataFoldersNow();
    return;
  }
  await syncQueue;
}
