import fs from 'fs';
import path from 'path';
import { getDatabasePath, getPrismaClient } from '../database/client';
import { getLocalDataPath, getUploadsPath } from './file.service';

export interface LocalDataSyncResult {
  localDataPath: string;
  schoolsSynced: number;
  studentsCount: number;
  teachersCount: number;
  classesCount: number;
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

  // 1. Students photos & documents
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

  // 2. Teachers photos & documents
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

  // 3. Admissions photos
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

  // Remove old copies only when no remaining DB row references them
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

/**
 * Writes structured students/, teachers/, and classes/ folders for a single school scope.
 */
async function syncSchoolScope(
  baseDir: string,
  schoolFilter: { schoolId?: string | null },
  includeUnassignedSchool: boolean
): Promise<{ studentsCount: number; teachersCount: number; classesCount: number }> {
  const db = getPrismaClient();

  const whereScope =
    schoolFilter.schoolId !== undefined
      ? includeUnassignedSchool
        ? { OR: [{ schoolId: schoolFilter.schoolId }, { schoolId: null }] }
        : { schoolId: schoolFilter.schoolId }
      : {};

  const studentsDir = path.join(baseDir, 'students');
  const teachersDir = path.join(baseDir, 'teachers');
  const classesDir = path.join(baseDir, 'classes');

  clearAndEnsureDir(studentsDir);
  clearAndEnsureDir(teachersDir);
  clearAndEnsureDir(classesDir);

  const [students, teachers, classes] = await Promise.all([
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
          where: { status: 'COMPLETED' },
          include: { feeCategory: true },
          orderBy: { paymentDate: 'desc' },
          take: 25,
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
      where: { ...whereScope, deletedAt: null },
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
  ]);

  // ── 1. STUDENTS FOLDER ──
  const activeStudentsSummary: Array<Record<string, unknown>> = [];
  const usedStudentFolders = new Set<string>();

  for (const stu of students) {
    const isArchived = Boolean(stu.deletedAt) || stu.status === 'ARCHIVED';
    const classFolderName = sanitizeFolderName(stu.class?.name, 'Unassigned');
    const rawStudentFolder = sanitizeFolderName(`${stu.name}__${stu.studentId || stu.admissionNumber || stu.id.slice(0, 8)}`, stu.id);

    const parentDir = isArchived
      ? path.join(studentsDir, '_recycle-bin')
      : path.join(studentsDir, classFolderName);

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
      recentPayments: stu.feePayments.map((p) => ({
        receiptNumber: p.receiptNumber,
        amountRs: paiseToRupees(p.amountPaise),
        paymentDate: p.paymentDate,
        paymentMethod: p.paymentMethod,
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
      activeStudentsSummary.push({
        id: stu.id,
        studentId: stu.studentId,
        admissionNumber: stu.admissionNumber,
        name: stu.name,
        class: stu.class?.name || 'Unassigned',
        section: stu.section?.name || null,
        rollNumber: stu.rollNumber,
        phone: stu.phone || stu.fatherMobile || null,
        status: stu.status,
        folder: path.relative(studentsDir, studentFolderPath).replace(/\\/g, '/'),
      });
    }
  }

  writeJsonFile(path.join(studentsDir, '_all_students.json'), {
    totalActive: activeStudentsSummary.length,
    totalArchived: students.length - activeStudentsSummary.length,
    students: activeStudentsSummary,
  });

  // ── 2. TEACHERS FOLDER ──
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

  // ── 3. CLASSES FOLDER ──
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

  return {
    studentsCount: activeStudentsSummary.length,
    teachersCount: activeTeachersSummary.length,
    classesCount: classesSummary.length,
  };
}

async function runSyncInternal(): Promise<LocalDataSyncResult> {
  const db = getPrismaClient();
  const localDataPath = path.resolve(getLocalDataPath());
  fs.mkdirSync(localDataPath, { recursive: true });

  const migratedUploadFiles = await migrateLegacyUploadsToEntityFolders();
  const schools = await db.school.findMany({ orderBy: { createdAt: 'asc' } });

  let totalStudents = 0;
  let totalTeachers = 0;
  let totalClasses = 0;
  const syncedAt = new Date().toISOString();

  if (schools.length <= 1) {
    // Single-school layout: keep students/, teachers/, classes/ right at local-data root
    const staleSchoolsDir = path.join(localDataPath, 'schools');
    if (fs.existsSync(staleSchoolsDir)) {
      fs.rmSync(staleSchoolsDir, { recursive: true, force: true });
    }
    const singleSchoolId = schools[0]?.id;
    const stats = await syncSchoolScope(
      localDataPath,
      singleSchoolId ? { schoolId: singleSchoolId } : {},
      true
    );
    totalStudents = stats.studentsCount;
    totalTeachers = stats.teachersCount;
    totalClasses = stats.classesCount;
  } else {
    // Multi-school layout: scope each school under local-data/schools/<SchoolName>__<Code>/
    for (const rootFolder of ['students', 'teachers', 'classes']) {
      const stale = path.join(localDataPath, rootFolder);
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

      const stats = await syncSchoolScope(
        schoolDir,
        { schoolId: sch.id },
        i === 0
      );
      totalStudents += stats.studentsCount;
      totalTeachers += stats.teachersCount;
      totalClasses += stats.classesCount;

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

  const readmeLines = [
    'CK CAREER ACADEMY - Local Structured Data Folder',
    '================================================',
    `Last Synced : ${syncedAt}`,
    `Source DB   : ${path.resolve(getDatabasePath())}`,
    `Uploads Dir : ${path.resolve(getUploadsPath())}`,
    '',
    'Folder Structure:',
    schools.length <= 1
      ? [
          '  - students/  -> Organized by Class (<ClassName>/<StudentName>__<ID>/student.json + documents/)',
          '  - teachers/  -> Organized by Teacher (<TeacherName>__<EmpID>/teacher.json + documents/)',
          '  - classes/   -> Organized by Class (<ClassName>/class.json + sections/*.json)',
        ].join('\n')
      : [
          '  - schools/<SchoolName>__<Code>/students/  -> Class-wise student profiles & documents',
          '  - schools/<SchoolName>__<Code>/teachers/  -> Teacher profiles, assignments & documents',
          '  - schools/<SchoolName>__<Code>/classes/   -> Class details, sections, subjects & rosters',
        ].join('\n'),
    '',
    `Summary: ${totalStudents} active students | ${totalTeachers} active teachers | ${totalClasses} active classes`,
    '',
    'Note: This folder is automatically updated when you create, edit, or delete records in the app.',
    'The primary database remains SQLite (dev.db / school.db).',
  ];
  fs.writeFileSync(path.join(localDataPath, 'README.txt'), readmeLines.join('\n'), 'utf8');

  return {
    localDataPath,
    schoolsSynced: Math.max(1, schools.length),
    studentsCount: totalStudents,
    teachersCount: totalTeachers,
    classesCount: totalClasses,
    migratedUploadFiles,
    syncedAt,
  };
}

/**
 * Runs an immediate serialized sync of the SQLite database to structured local folders.
 */
export async function syncLocalDataFoldersNow(): Promise<LocalDataSyncResult> {
  const next = syncQueue.then(() => runSyncInternal());
  // Keep queue alive even if a single sync throws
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
