import { getPrismaClient } from '../database/client';
import { createAuditLog } from './auth.service';
import { calculateGrade, calculatePercentage, getErrorMessage } from '../utils/helpers';
import { assertSessionWritable } from './session.service';
import { deleteManagedUploadFile } from './file.service';
import { scheduleLocalDataSync } from './localDataSync.service';
import { assertValidDateOfBirth } from '../utils/dobValidation';

export async function getClasses(schoolId?: string) {
  const db = getPrismaClient();
  const activeStudentCountWhere = { deletedAt: null, status: { not: 'ARCHIVED' } };
  return db.class.findMany({
    where: {
      deletedAt: null,
      ...(schoolId ? { schoolId } : {}),
    },
    include: {
      sections: {
        where: { deletedAt: null },
        include: {
          classTeacher: true,
          _count: { select: { students: { where: activeStudentCountWhere } } },
        },
      },
      _count: { select: { students: { where: activeStudentCountWhere } } },
    },
    orderBy: { numericOrder: 'asc' },
  });
}

export async function createClass(name: string, numericOrder: number, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  try {
    const cls = await db.class.create({
      data: {
        name,
        numericOrder,
        ...(schoolId ? { schoolId } : {}),
      },
    });
    await createAuditLog(userId, 'CLASS_CREATED', 'Class', cls.id, name, schoolId);
    scheduleLocalDataSync();
    return cls;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
}

export async function updateClass(
  id: string,
  data: { name?: string; numericOrder?: number; isActive?: boolean },
  userId: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  if (schoolId) {
    const existing = await db.class.findUnique({ where: { id } });
    if (!existing || (existing.schoolId && existing.schoolId !== schoolId)) {
      throw new Error('Class not found.');
    }
  }
  const cls = await db.class.update({ where: { id }, data });
  await createAuditLog(userId, 'CLASS_UPDATED', 'Class', id, cls.name, schoolId);
  scheduleLocalDataSync();
  return cls;
}

export async function deleteClass(id: string, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  if (schoolId) {
    const existing = await db.class.findUnique({ where: { id } });
    if (!existing || (existing.schoolId && existing.schoolId !== schoolId)) {
      throw new Error('Class not found.');
    }
  }
  const now = new Date();
  const cls = await db.$transaction(async (tx) => {
    await tx.section.updateMany({
      where: { classId: id, deletedAt: null },
      data: { deletedAt: now, isActive: false },
    });
    return tx.class.update({ where: { id }, data: { deletedAt: now, isActive: false } });
  });
  await createAuditLog(userId, 'CLASS_DELETED', 'Class', id, cls.name, schoolId);
  scheduleLocalDataSync();
  return cls;
}

export async function createSection(
  classId: string,
  name: string,
  classTeacherId?: string,
  userId?: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  try {
    if (schoolId) {
      const cls = await db.class.findUnique({ where: { id: classId } });
      if (!cls || (cls.schoolId && cls.schoolId !== schoolId)) {
        throw new Error('Class not found.');
      }
    }
    const section = await db.section.create({
      data: {
        classId,
        name,
        classTeacherId,
        ...(schoolId ? { schoolId } : {}),
      },
      include: { classTeacher: true },
    });
    if (userId) await createAuditLog(userId, 'SECTION_CREATED', 'Section', section.id, name, schoolId);
    scheduleLocalDataSync();
    return section;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
}

export async function updateSection(
  id: string,
  data: { name?: string; classTeacherId?: string; isActive?: boolean },
  userId: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  if (schoolId) {
    const existing = await db.section.findUnique({ where: { id } });
    if (!existing || (existing.schoolId && existing.schoolId !== schoolId)) {
      throw new Error('Section not found.');
    }
  }
  const section = await db.section.update({ where: { id }, data, include: { classTeacher: true } });
  await createAuditLog(userId, 'SECTION_UPDATED', 'Section', id, section.name, schoolId);
  scheduleLocalDataSync();
  return section;
}

export async function deleteSection(id: string, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  if (schoolId) {
    const existing = await db.section.findUnique({ where: { id } });
    if (!existing || (existing.schoolId && existing.schoolId !== schoolId)) {
      throw new Error('Section not found.');
    }
  }
  const section = await db.$transaction(async (tx) => {
    await tx.student.updateMany({ where: { sectionId: id }, data: { sectionId: null } });
    return tx.section.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
  });
  await createAuditLog(userId, 'SECTION_DELETED', 'Section', id, section.name, schoolId);
  scheduleLocalDataSync();
  return section;
}

export async function getAcademicYears(schoolId?: string) {
  const db = getPrismaClient();
  return db.academicYear.findMany({
    where: { ...(schoolId ? { schoolId } : {}) },
    orderBy: { startDate: 'desc' },
  });
}

export async function getCurrentAcademicYear(schoolId?: string) {
  const db = getPrismaClient();
  return db.academicYear.findFirst({
    where: {
      isCurrent: true,
      ...(schoolId ? { schoolId } : {}),
    },
  });
}

export async function setCurrentAcademicYear(id: string, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  await db.academicYear.updateMany({
    where: { ...(schoolId ? { schoolId } : {}) },
    data: { isCurrent: false },
  });
  const year = await db.academicYear.update({ where: { id }, data: { isCurrent: true } });
  await createAuditLog(userId, 'ACADEMIC_YEAR_SET', 'AcademicYear', id, year.name, schoolId);
  return year;
}

export async function createAcademicYear(
  data: { name: string; startDate: Date | string; endDate: Date | string; isCurrent?: boolean },
  userId: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  if (data.isCurrent) {
    await db.academicYear.updateMany({
      where: { ...(schoolId ? { schoolId } : {}) },
      data: { isCurrent: false },
    });
  }
  const year = await db.academicYear.create({
    data: {
      name: data.name,
      startDate: new Date(data.startDate),
      endDate: new Date(data.endDate),
      isCurrent: Boolean(data.isCurrent),
      ...(schoolId ? { schoolId } : {}),
    },
  });
  await createAuditLog(userId, 'ACADEMIC_YEAR_CREATED', 'AcademicYear', year.id, year.name, schoolId);
  return year;
}

export async function getTeachers(
  filters: { search?: string; status?: string; page?: number; limit?: number; schoolId?: string } = {},
  schoolId?: string
) {
  const db = getPrismaClient();
  const page = filters.page || 1;
  const limit = filters.limit || 20;
  const skip = (page - 1) * limit;

  const targetSchoolId = schoolId || filters.schoolId;
  const where: Record<string, unknown> = {
    deletedAt: null,
    ...(targetSchoolId ? { schoolId: targetSchoolId } : {}),
  };

  if (filters.search) {
    where.OR = [
      { name: { contains: filters.search } },
      { employeeId: { contains: filters.search } },
      { phone: { contains: filters.search } },
      { email: { contains: filters.search } },
    ];
  }
  if (filters.status) where.status = filters.status;

  const [teachers, total] = await Promise.all([
    db.teacher.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take: limit }),
    db.teacher.count({ where }),
  ]);

  return { teachers, total, page, totalPages: Math.ceil(total / limit) };
}

export async function getTeacherById(id: string, schoolId?: string) {
  const db = getPrismaClient();
  const teacher = await db.teacher.findUnique({
    where: { id },
    include: { sections: { include: { class: true } }, subjects: true, documents: true },
  });
  if (!teacher) throw new Error('Teacher not found.');
  if (schoolId && teacher.schoolId && teacher.schoolId !== schoolId) {
    throw new Error('Teacher not found.');
  }
  return teacher;
}

export async function createTeacher(data: Record<string, unknown>, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  try {
    const whereSchool = schoolId ? { schoolId } : {};
    const allTeachers = await db.teacher.findMany({ where: whereSchool, select: { employeeId: true } });
    let maxNum = 0;
    for (const t of allTeachers) {
      const match = t.employeeId?.match(/(\d+)/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (num > maxNum) maxNum = num;
      }
    }
    const employeeId = `EMP-${String(maxNum + 1).padStart(4, '0')}`;

    const cleanData: Parameters<typeof db.teacher.create>[0]['data'] = {
      employeeId,
      ...(schoolId ? { schoolId } : {}),
      name: String(data.name || '').trim(),
      gender: data.gender ? String(data.gender) : null,
      phone: data.phone ? String(data.phone).trim() : null,
      email: data.email ? String(data.email).trim() : null,
      qualification: data.qualification ? String(data.qualification).trim() : null,
      subject: data.subject ? String(data.subject).trim() : null,
      fatherName: data.fatherName ? String(data.fatherName).trim() : null,
      motherName: data.motherName ? String(data.motherName).trim() : null,
      emergencyContact: data.emergencyContact ? String(data.emergencyContact).trim() : null,
      bloodGroup: data.bloodGroup ? String(data.bloodGroup) : null,
      aadhaarNumber: data.aadhaarNumber ? String(data.aadhaarNumber).trim() : null,
      panNumber: data.panNumber ? String(data.panNumber).trim() : null,
      address: data.address ? String(data.address).trim() : null,
      city: data.city ? String(data.city).trim() : null,
      state: data.state ? String(data.state).trim() : null,
      pincode: data.pincode ? String(data.pincode).trim() : null,
      experience: data.experience ? String(data.experience).trim() : null,
      maritalStatus: data.maritalStatus ? String(data.maritalStatus) : null,
      photoPath: data.photoPath ? String(data.photoPath) : null,
      salaryPaise: typeof data.salaryPaise === 'number' ? data.salaryPaise : 0,
      status: data.status ? String(data.status) : 'ACTIVE',
      dateOfBirth: data.dateOfBirth
        ? (() => {
            assertValidDateOfBirth(data.dateOfBirth, 'teacher');
            return new Date(data.dateOfBirth as string | Date);
          })()
        : null,
      joiningDate: data.joiningDate ? new Date(data.joiningDate as string | Date) : null,
    };

    const teacher = await db.teacher.create({
      data: cleanData,
    });

    if (Array.isArray(data.documents)) {
      for (const doc of data.documents as Array<{ name: string; type: string; filePath: string; fileSize?: number; mimeType?: string }>) {
        if (doc.filePath) {
          await db.document.create({
            data: {
              ...(schoolId ? { schoolId } : {}),
              teacherId: teacher.id,
              name: doc.name || 'Document',
              type: doc.type || 'OTHER',
              filePath: doc.filePath,
              fileSize: doc.fileSize || 0,
              mimeType: doc.mimeType || 'application/octet-stream',
            },
          });
        }
      }
    }

    await createAuditLog(userId, 'TEACHER_CREATED', 'Teacher', teacher.id, teacher.name, schoolId);
    scheduleLocalDataSync();
    return teacher;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
}

export async function updateTeacher(id: string, data: Record<string, unknown>, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  const existing = await db.teacher.findUnique({ where: { id } });
  if (!existing) throw new Error('Teacher not found.');
  if (schoolId && existing.schoolId && existing.schoolId !== schoolId) {
    throw new Error('Teacher not found.');
  }

  try {
    const cleanData: Parameters<typeof db.teacher.update>[0]['data'] = {};
    if (data.name !== undefined) cleanData.name = String(data.name).trim();
    if (data.gender !== undefined) cleanData.gender = data.gender ? String(data.gender) : null;
    if (data.phone !== undefined) cleanData.phone = data.phone ? String(data.phone).trim() : null;
    if (data.email !== undefined) cleanData.email = data.email ? String(data.email).trim() : null;
    if (data.qualification !== undefined) cleanData.qualification = data.qualification ? String(data.qualification).trim() : null;
    if (data.subject !== undefined) cleanData.subject = data.subject ? String(data.subject).trim() : null;
    if (data.fatherName !== undefined) cleanData.fatherName = data.fatherName ? String(data.fatherName).trim() : null;
    if (data.motherName !== undefined) cleanData.motherName = data.motherName ? String(data.motherName).trim() : null;
    if (data.emergencyContact !== undefined) cleanData.emergencyContact = data.emergencyContact ? String(data.emergencyContact).trim() : null;
    if (data.bloodGroup !== undefined) cleanData.bloodGroup = data.bloodGroup ? String(data.bloodGroup) : null;
    if (data.aadhaarNumber !== undefined) cleanData.aadhaarNumber = data.aadhaarNumber ? String(data.aadhaarNumber).trim() : null;
    if (data.panNumber !== undefined) cleanData.panNumber = data.panNumber ? String(data.panNumber).trim() : null;
    if (data.address !== undefined) cleanData.address = data.address ? String(data.address).trim() : null;
    if (data.city !== undefined) cleanData.city = data.city ? String(data.city).trim() : null;
    if (data.state !== undefined) cleanData.state = data.state ? String(data.state).trim() : null;
    if (data.pincode !== undefined) cleanData.pincode = data.pincode ? String(data.pincode).trim() : null;
    if (data.experience !== undefined) cleanData.experience = data.experience ? String(data.experience).trim() : null;
    if (data.maritalStatus !== undefined) cleanData.maritalStatus = data.maritalStatus ? String(data.maritalStatus) : null;
    if (data.photoPath !== undefined) cleanData.photoPath = data.photoPath ? String(data.photoPath) : null;
    if (data.salaryPaise !== undefined) cleanData.salaryPaise = typeof data.salaryPaise === 'number' ? data.salaryPaise : 0;
    if (data.status !== undefined) cleanData.status = String(data.status);
    if (data.dateOfBirth !== undefined) {
      if (data.dateOfBirth) {
        assertValidDateOfBirth(data.dateOfBirth, 'teacher');
        cleanData.dateOfBirth = new Date(data.dateOfBirth as string | Date);
      } else {
        cleanData.dateOfBirth = null;
      }
    }
    if (data.joiningDate !== undefined) {
      cleanData.joiningDate = data.joiningDate ? new Date(data.joiningDate as string | Date) : null;
    }

    const teacher = await db.teacher.update({
      where: { id },
      data: cleanData,
    });

    if (Array.isArray(data.documents)) {
      // Delete existing teacher documents and re-insert
      await db.document.deleteMany({ where: { teacherId: id } });
      for (const doc of data.documents as Array<{ name: string; type: string; filePath: string; fileSize?: number; mimeType?: string }>) {
        if (doc.filePath) {
          await db.document.create({
            data: {
              ...(schoolId ? { schoolId } : {}),
              teacherId: id,
              name: doc.name || 'Document',
              type: doc.type || 'OTHER',
              filePath: doc.filePath,
              fileSize: doc.fileSize || 0,
              mimeType: doc.mimeType || 'application/octet-stream',
            },
          });
        }
      }
    }

    await createAuditLog(userId, 'TEACHER_UPDATED', 'Teacher', id, teacher.name, schoolId);
    scheduleLocalDataSync();
    return teacher;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
}

export async function deleteTeacher(id: string, userId: string, schoolId?: string) {
  return archiveTeacher(id, userId, schoolId);
}

export async function archiveTeacher(id: string, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  if (schoolId) {
    const existing = await db.teacher.findUnique({ where: { id } });
    if (!existing || (existing.schoolId && existing.schoolId !== schoolId)) {
      throw new Error('Teacher not found.');
    }
  }
  try {
    const teacher = await db.$transaction(async (tx) => {
      await tx.section.updateMany({ where: { classTeacherId: id }, data: { classTeacherId: null } });
      await tx.subject.updateMany({ where: { teacherId: id }, data: { teacherId: null } });
      return tx.teacher.update({
        where: { id },
        data: { deletedAt: new Date(), status: 'INACTIVE' },
      });
    });
    await createAuditLog(userId, 'TEACHER_ARCHIVED', 'Teacher', id, teacher.name, schoolId);
    scheduleLocalDataSync();
    return teacher;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
}

export async function getDeletedTeachers(filters: { search?: string; page?: number; limit?: number; schoolId?: string } = {}, schoolId?: string) {
  const db = getPrismaClient();
  const page = filters.page || 1;
  const limit = filters.limit || 20;
  const skip = (page - 1) * limit;

  const targetSchoolId = schoolId || filters.schoolId;
  const where: Record<string, unknown> = {
    deletedAt: { not: null },
    ...(targetSchoolId ? { schoolId: targetSchoolId } : {}),
  };
  if (filters.search) {
    where.OR = [
      { name: { contains: filters.search } },
      { employeeId: { contains: filters.search } },
      { phone: { contains: filters.search } },
      { email: { contains: filters.search } },
      { subject: { contains: filters.search } },
    ];
  }

  const [teachers, total] = await Promise.all([
    db.teacher.findMany({
      where,
      orderBy: { deletedAt: 'desc' },
      skip,
      take: limit,
    }),
    db.teacher.count({ where }),
  ]);

  return { teachers, total, page, totalPages: Math.ceil(total / limit) };
}

export async function restoreTeacher(id: string, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  if (schoolId) {
    const existing = await db.teacher.findUnique({ where: { id } });
    if (!existing || (existing.schoolId && existing.schoolId !== schoolId)) {
      throw new Error('Teacher not found.');
    }
  }
  try {
    const teacher = await db.teacher.update({
      where: { id },
      data: { deletedAt: null, status: 'ACTIVE' },
    });
    await createAuditLog(userId, 'TEACHER_RESTORED', 'Teacher', id, teacher.name, schoolId);
    scheduleLocalDataSync();
    return teacher;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
}

export async function permanentDeleteTeacher(id: string, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  if (schoolId) {
    const existing = await db.teacher.findUnique({ where: { id } });
    if (!existing || (existing.schoolId && existing.schoolId !== schoolId)) {
      throw new Error('Teacher not found.');
    }
  }
  try {
    const teacher = await db.teacher.findUnique({
      where: { id },
      include: { documents: { select: { filePath: true } } },
    });
    if (!teacher) throw new Error('Teacher not found');

    const filesToDelete = [
      teacher.photoPath,
      ...teacher.documents.map((d) => d.filePath),
    ];

    await db.$transaction(async (tx) => {
      await tx.section.updateMany({ where: { classTeacherId: id }, data: { classTeacherId: null } });
      await tx.subject.updateMany({ where: { teacherId: id }, data: { teacherId: null } });
      await tx.document.deleteMany({ where: { teacherId: id } });
      await tx.teacher.delete({ where: { id } });
    });

    filesToDelete.forEach(deleteManagedUploadFile);
    await createAuditLog(userId, 'TEACHER_PERMANENTLY_DELETED', 'Teacher', id, teacher.name, schoolId);
    scheduleLocalDataSync();
    return true;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
}

export async function emptyTeacherRecycleBin(userId: string, schoolId?: string) {
  const db = getPrismaClient();
  try {
    const deletedTeachers = await db.teacher.findMany({
      where: {
        deletedAt: { not: null },
        ...(schoolId ? { schoolId } : {}),
      },
      select: {
        id: true,
        photoPath: true,
        documents: { select: { filePath: true } },
      },
    });

    const teacherIds = deletedTeachers.map((t) => t.id);
    const filesToDelete = deletedTeachers.flatMap((t) => [
      t.photoPath,
      ...t.documents.map((d) => d.filePath),
    ]);
    if (teacherIds.length > 0) {
      await db.$transaction(async (tx) => {
        await tx.section.updateMany({ where: { classTeacherId: { in: teacherIds } }, data: { classTeacherId: null } });
        await tx.subject.updateMany({ where: { teacherId: { in: teacherIds } }, data: { teacherId: null } });
        await tx.document.deleteMany({ where: { teacherId: { in: teacherIds } } });
        await tx.teacher.deleteMany({ where: { id: { in: teacherIds } } });
      });
      filesToDelete.forEach(deleteManagedUploadFile);
    }

    await createAuditLog(userId, 'TEACHER_RECYCLE_BIN_EMPTIED', 'Teacher', 'all', `${teacherIds.length} teachers permanently deleted`, schoolId);
    scheduleLocalDataSync();
    return { count: teacherIds.length };
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
}

export async function getSubjects(classId?: string, schoolId?: string) {
  const db = getPrismaClient();
  return db.subject.findMany({
    where: {
      deletedAt: null,
      ...(classId ? { classId } : {}),
      ...(schoolId ? { schoolId } : {}),
    },
    include: { class: true, teacher: true },
    orderBy: { name: 'asc' },
  });
}

export async function createSubject(data: Record<string, unknown>, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  try {
    if (schoolId && data.classId) {
      const cls = await db.class.findUnique({ where: { id: data.classId as string } });
      if (!cls || (cls.schoolId && cls.schoolId !== schoolId)) {
        throw new Error('Class not found.');
      }
    }
    const subject = await db.subject.create({
      data: {
        ...data,
        ...(schoolId ? { schoolId } : {}),
      } as Parameters<typeof db.subject.create>[0]['data'],
      include: { class: true, teacher: true },
    });
    await createAuditLog(userId, 'SUBJECT_CREATED', 'Subject', subject.id, subject.name, schoolId);
    scheduleLocalDataSync();
    return subject;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
}

export async function updateSubject(id: string, data: Record<string, unknown>, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  const existing = await db.subject.findUnique({ where: { id } });
  if (!existing) throw new Error('Subject not found.');
  if (schoolId && existing.schoolId && existing.schoolId !== schoolId) {
    throw new Error('Subject not found.');
  }
  const subject = await db.subject.update({
    where: { id },
    data: data as Parameters<typeof db.subject.update>[0]['data'],
    include: { class: true, teacher: true },
  });
  await createAuditLog(userId, 'SUBJECT_UPDATED', 'Subject', id, subject.name, schoolId);
  scheduleLocalDataSync();
  return subject;
}

export async function deleteSubject(id: string, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  if (schoolId) {
    const existing = await db.subject.findUnique({ where: { id } });
    if (!existing || (existing.schoolId && existing.schoolId !== schoolId)) {
      throw new Error('Subject not found.');
    }
  }
  const subject = await db.subject.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
  await createAuditLog(userId, 'SUBJECT_DELETED', 'Subject', id, subject.name, schoolId);
  scheduleLocalDataSync();
  return subject;
}

export async function getExams(academicYearId?: string, classId?: string, schoolId?: string) {
  const db = getPrismaClient();
  return db.exam.findMany({
    where: {
      ...(academicYearId ? { academicYearId } : {}),
      ...(classId ? { classId } : {}),
      ...(schoolId ? { schoolId } : {}),
    },
    include: { class: true, section: true, academicYear: true },
    orderBy: { startDate: 'desc' },
  });
}

export async function createExam(data: Record<string, unknown>, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  if (schoolId && data.classId) {
    const cls = await db.class.findUnique({ where: { id: data.classId as string } });
    if (!cls || (cls.schoolId && cls.schoolId !== schoolId)) {
      throw new Error('Class not found.');
    }
  }
  const exam = await db.exam.create({
    data: {
      ...data,
      ...(schoolId ? { schoolId } : {}),
    } as Parameters<typeof db.exam.create>[0]['data'],
    include: { class: true, academicYear: true },
  });
  await createAuditLog(userId, 'EXAM_CREATED', 'Exam', exam.id, exam.name, schoolId);
  scheduleLocalDataSync();
  return exam;
}

export async function updateExam(
  id: string,
  data: { name?: string; classId?: string; startDate?: Date | string; endDate?: Date | string; isActive?: boolean },
  userId: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  const existing = await db.exam.findUnique({ where: { id } });
  if (!existing) throw new Error('Exam not found.');
  if (schoolId && existing.schoolId && existing.schoolId !== schoolId) {
    throw new Error('Exam not found.');
  }
  const exam = await db.exam.update({
    where: { id },
    data: {
      ...(data.name !== undefined ? { name: data.name.trim() } : {}),
      ...(data.classId !== undefined ? { classId: data.classId } : {}),
      ...(data.startDate !== undefined ? { startDate: new Date(data.startDate) } : {}),
      ...(data.endDate !== undefined ? { endDate: new Date(data.endDate) } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
    },
    include: { class: true, academicYear: true },
  });
  await createAuditLog(userId, 'EXAM_UPDATED', 'Exam', id, exam.name, schoolId);
  scheduleLocalDataSync();
  return exam;
}

export async function deleteExam(id: string, userId: string, schoolId?: string) {
  const db = getPrismaClient();
  const existing = await db.exam.findUnique({ where: { id } });
  if (!existing) throw new Error('Exam not found.');
  if (schoolId && existing.schoolId && existing.schoolId !== schoolId) {
    throw new Error('Exam not found.');
  }
  await db.$transaction(async (tx) => {
    await tx.result.deleteMany({ where: { examId: id } });
    await tx.exam.delete({ where: { id } });
  });
  await createAuditLog(userId, 'EXAM_DELETED', 'Exam', id, existing.name, schoolId);
  scheduleLocalDataSync();
  return true;
}

export async function getResultsForEntry(examId: string, subjectId: string, sectionId?: string, schoolId?: string) {
  const db = getPrismaClient();
  const exam = await db.exam.findUnique({ where: { id: examId }, include: { class: true } });
  if (!exam) throw new Error('Exam not found.');
  if (schoolId && exam.schoolId && exam.schoolId !== schoolId) {
    throw new Error('Exam not found.');
  }

  const subject = await db.subject.findUnique({ where: { id: subjectId } });
  if (!subject) throw new Error('Subject not found.');

  const students = await db.student.findMany({
    where: {
      classId: exam.classId,
      ...(sectionId ? { sectionId } : {}),
      status: 'ACTIVE',
      deletedAt: null,
      OR: [{ academicYearId: exam.academicYearId }, { academicYearId: null }],
      ...(schoolId ? { schoolId } : {}),
    },
    orderBy: [{ rollNumber: 'asc' }, { name: 'asc' }],
  });

  const existingResults = await db.result.findMany({
    where: { examId, subjectId },
  });
  const resultMap = new Map(existingResults.map(r => [r.studentId, r]));

  return {
    exam,
    subject,
    records: students.map(student => ({
      student,
      result: resultMap.get(student.id) || null,
    })),
  };
}

export async function saveResults(
  data: {
    examId: string;
    subjectId: string;
    academicYearId: string;
    records: { studentId: string; marksObtained: number }[];
  },
  userId: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  await assertSessionWritable(data.academicYearId);
  const subject = await db.subject.findUnique({ where: { id: data.subjectId } });
  if (!subject) throw new Error('Subject not found.');

  if (schoolId) {
    if (subject.schoolId && subject.schoolId !== schoolId) {
      throw new Error('Subject not found.');
    }
    const exam = await db.exam.findUnique({ where: { id: data.examId } });
    if (!exam || (exam.schoolId && exam.schoolId !== schoolId)) {
      throw new Error('Exam not found.');
    }
  }

  const gradingRules = await getGradingRules(schoolId);

  for (const record of data.records) {
    if (record.marksObtained > subject.maxMarks) {
      throw new Error(`Marks cannot exceed maximum marks (${subject.maxMarks}).`);
    }
    if (record.marksObtained < 0) {
      throw new Error('Marks cannot be negative.');
    }
  }

  try {
    const results = await db.$transaction(
      data.records.map(record => {
        const percentage = calculatePercentage(record.marksObtained, subject.maxMarks);
        const grade = calculateGrade(percentage, gradingRules);
        return db.result.upsert({
          where: {
            studentId_examId_subjectId: {
              studentId: record.studentId,
              examId: data.examId,
              subjectId: data.subjectId,
            },
          },
          create: {
            studentId: record.studentId,
            examId: data.examId,
            subjectId: data.subjectId,
            academicYearId: data.academicYearId,
            marksObtained: record.marksObtained,
            maxMarks: subject.maxMarks,
            percentage,
            grade,
            ...(schoolId ? { schoolId } : {}),
          },
          update: {
            marksObtained: record.marksObtained,
            maxMarks: subject.maxMarks,
            percentage,
            grade,
          },
        });
      })
    );

    await createAuditLog(userId, 'RESULTS_SAVED', 'Result', data.examId, `Saved ${results.length} results`, schoolId);
    scheduleLocalDataSync();
    return results;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
}

export async function getStudentResults(studentId: string, examId?: string, schoolId?: string) {
  const db = getPrismaClient();
  const results = await db.result.findMany({
    where: {
      studentId,
      ...(examId ? { examId } : {}),
      ...(schoolId ? { schoolId } : {}),
    },
    include: { exam: true, subject: true },
    orderBy: { createdAt: 'desc' },
  });

  if (examId) {
    const totalObtained = results.reduce((s, r) => s + r.marksObtained, 0);
    const totalMax = results.reduce((s, r) => s + r.maxMarks, 0);
    const percentage = calculatePercentage(totalObtained, totalMax);
    const gradingRules = await getGradingRules(schoolId);
    const grade = results.length > 0 ? calculateGrade(percentage, gradingRules) : '-';
    const passed = results.length > 0 && results.every((r) => r.marksObtained >= (r.subject?.passingMarks ?? 33));
    let rank: number | null = null;
    if (results.length > 0) {
      const rankings = await getClassRankings(examId, undefined, schoolId);
      const match = rankings.find((rk) => rk.student.id === studentId);
      if (match) rank = match.rank;
    }

    return {
      results,
      summary: {
        totalObtained,
        totalMax,
        percentage,
        grade,
        rank,
        result: results.length === 0 ? 'PENDING' : passed ? 'PASS' : 'FAIL',
      },
    };
  }

  return { results };
}

export async function getClassRankings(examId: string, sectionId?: string, schoolId?: string) {
  const db = getPrismaClient();
  const settings = await db.schoolSetting.findFirst({
    where: { ...(schoolId ? { schoolId } : {}) },
  });
  if (settings && !settings.enableRanking) return [];

  const exam = await db.exam.findUnique({ where: { id: examId } });
  if (!exam) throw new Error('Exam not found.');
  if (schoolId && exam.schoolId && exam.schoolId !== schoolId) {
    throw new Error('Exam not found.');
  }

  const students = await db.student.findMany({
    where: {
      classId: exam.classId,
      ...(sectionId ? { sectionId } : {}),
      status: 'ACTIVE',
      deletedAt: null,
      OR: [{ academicYearId: exam.academicYearId }, { academicYearId: null }],
      ...(schoolId ? { schoolId } : {}),
    },
    include: { section: true },
  });

  const examResults = await db.result.findMany({
    where: { examId, ...(schoolId ? { schoolId } : {}) },
    include: { subject: true },
  });
  const byStudent = new Map<string, typeof examResults>();
  for (const r of examResults) {
    const arr = byStudent.get(r.studentId) || [];
    arr.push(r);
    byStudent.set(r.studentId, arr);
  }

  const rankings = students.map((student) => {
    const results = byStudent.get(student.id) || [];
    const totalObtained = results.reduce((s, r) => s + r.marksObtained, 0);
    const totalMax = results.reduce((s, r) => s + r.maxMarks, 0);
    const percentage = calculatePercentage(totalObtained, totalMax);
    const passed = results.length > 0 && results.every((r) => r.marksObtained >= (r.subject?.passingMarks ?? 33));
    return { student, totalObtained, totalMax, percentage, passed };
  });

  const sorted = rankings
    .filter((r) => r.totalMax > 0)
    .sort((a, b) => b.percentage - a.percentage || b.totalObtained - a.totalObtained);

  let currentRank = 0;
  let lastKey = '';
  return sorted.map((r, i) => {
    const key = `${r.percentage}:${r.totalObtained}`;
    if (key !== lastKey) {
      currentRank = i + 1;
      lastKey = key;
    }
    return { ...r, rank: currentRank };
  });
}

export async function getExamResultSheet(examId: string, sectionId?: string, schoolId?: string) {
  const db = getPrismaClient();
  const exam = await db.exam.findUnique({
    where: { id: examId },
    include: { class: true, academicYear: true },
  });
  if (!exam) throw new Error('Exam not found.');
  if (schoolId && exam.schoolId && exam.schoolId !== schoolId) {
    throw new Error('Exam not found.');
  }

  const [subjects, students, examResults, gradingRules, settings] = await Promise.all([
    db.subject.findMany({
      where: {
        classId: exam.classId,
        deletedAt: null,
        isActive: true,
        ...(schoolId ? { schoolId } : {}),
      },
      orderBy: [{ name: 'asc' }],
    }),
    db.student.findMany({
      where: {
        classId: exam.classId,
        ...(sectionId ? { sectionId } : {}),
        status: 'ACTIVE',
        deletedAt: null,
        OR: [{ academicYearId: exam.academicYearId }, { academicYearId: null }],
        ...(schoolId ? { schoolId } : {}),
      },
      include: { class: true, section: true },
      orderBy: [{ rollNumber: 'asc' }, { name: 'asc' }],
    }),
    db.result.findMany({
      where: { examId, ...(schoolId ? { schoolId } : {}) },
      include: { subject: true },
    }),
    getGradingRules(schoolId),
    db.schoolSetting.findFirst({ where: { ...(schoolId ? { schoolId } : {}) } }),
  ]);

  const studentIds = students.map((s) => s.id);
  const attendanceGroups = studentIds.length > 0
    ? await db.attendance.groupBy({
        by: ['studentId', 'status'],
        where: {
          academicYearId: exam.academicYearId,
          studentId: { in: studentIds },
          ...(schoolId ? { schoolId } : {}),
        },
        _count: { _all: true },
      })
    : [];

  const attendanceMap = new Map<string, { present: number; workingDays: number; percentage: number }>();
  for (const row of attendanceGroups) {
    const cur = attendanceMap.get(row.studentId) || { present: 0, workingDays: 0, percentage: 0 };
    cur.workingDays += row._count._all;
    if (row.status === 'PRESENT') cur.present += row._count._all;
    cur.percentage = cur.workingDays > 0 ? Math.round((cur.present / cur.workingDays) * 10000) / 100 : 0;
    attendanceMap.set(row.studentId, cur);
  }

  const resultLookup = new Map<string, (typeof examResults)[number]>();
  for (const r of examResults) {
    resultLookup.set(`${r.studentId}:${r.subjectId}`, r);
  }

  const enableRanking = settings ? settings.enableRanking : true;

  const rows = students.map((student) => {
    const subjectMarks: Record<
      string,
      {
        subjectId: string;
        subjectName: string;
        maxMarks: number;
        passingMarks: number;
        marksObtained: number | null;
        percentage: number | null;
        grade: string;
        passed: boolean | null;
        entered: boolean;
      }
    > = {};

    let totalObtained = 0;
    let totalMax = 0;
    let enteredCount = 0;
    let allPassed = true;
    const rawResults: Array<Record<string, unknown>> = [];

    for (const subj of subjects) {
      const rec = resultLookup.get(`${student.id}:${subj.id}`);
      const passing = subj.passingMarks ?? 33;
      if (rec) {
        const pct = calculatePercentage(rec.marksObtained, rec.maxMarks || subj.maxMarks);
        const passed = rec.marksObtained >= passing;
        if (!passed) allPassed = false;
        totalObtained += rec.marksObtained;
        totalMax += rec.maxMarks || subj.maxMarks;
        enteredCount++;
        subjectMarks[subj.id] = {
          subjectId: subj.id,
          subjectName: subj.name,
          maxMarks: rec.maxMarks || subj.maxMarks,
          passingMarks: passing,
          marksObtained: rec.marksObtained,
          percentage: pct,
          grade: rec.grade || calculateGrade(pct, gradingRules),
          passed,
          entered: true,
        };
        rawResults.push({
          ...rec,
          subject: subj,
        });
      } else {
        subjectMarks[subj.id] = {
          subjectId: subj.id,
          subjectName: subj.name,
          maxMarks: subj.maxMarks,
          passingMarks: passing,
          marksObtained: null,
          percentage: null,
          grade: '-',
          passed: null,
          entered: false,
        };
      }
    }

    const percentage = totalMax > 0 ? calculatePercentage(totalObtained, totalMax) : 0;
    const grade = enteredCount > 0 ? calculateGrade(percentage, gradingRules) : '-';
    const status: 'PASS' | 'FAIL' | 'PENDING' =
      enteredCount === 0 ? 'PENDING' : allPassed ? 'PASS' : 'FAIL';

    return {
      student,
      subjectMarks,
      rawResults,
      totalObtained,
      totalMax,
      enteredCount,
      percentage,
      grade,
      status,
      rank: null as number | null,
      attendance: attendanceMap.get(student.id) || { present: 0, workingDays: 0, percentage: 0 },
    };
  });

  if (enableRanking) {
    const rankable = rows
      .filter((r) => r.enteredCount > 0 && r.totalMax > 0)
      .sort((a, b) => b.percentage - a.percentage || b.totalObtained - a.totalObtained);
    let currentRank = 0;
    let lastKey = '';
    rankable.forEach((row, idx) => {
      const key = `${row.percentage}:${row.totalObtained}`;
      if (key !== lastKey) {
        currentRank = idx + 1;
        lastKey = key;
      }
      row.rank = currentRank;
    });
  }

  const evaluated = rows.filter((r) => r.enteredCount > 0);
  const passCount = evaluated.filter((r) => r.status === 'PASS').length;
  const failCount = evaluated.filter((r) => r.status === 'FAIL').length;
  const pendingCount = rows.length - evaluated.length;
  const avgPercentage =
    evaluated.length > 0
      ? Math.round((evaluated.reduce((s, r) => s + r.percentage, 0) / evaluated.length) * 100) / 100
      : 0;

  return {
    exam,
    subjects,
    rows,
    enableRanking,
    summary: {
      totalStudents: rows.length,
      evaluatedCount: evaluated.length,
      passCount,
      failCount,
      pendingCount,
      passPercentage: evaluated.length > 0 ? Math.round((passCount / evaluated.length) * 10000) / 100 : 0,
      averagePercentage: avgPercentage,
    },
  };
}

export async function getGradingRules(schoolId?: string) {
  const db = getPrismaClient();
  if (schoolId) {
    const scoped = await db.gradingRule.findMany({
      where: { schoolId },
      orderBy: { sortOrder: 'asc' },
    });
    if (scoped.length > 0) return scoped;
  }
  return db.gradingRule.findMany({
    orderBy: { sortOrder: 'asc' },
  });
}

export async function updateGradingRules(
  rules: { id?: string; grade: string; minPercent: number; maxPercent: number; sortOrder: number }[],
  userId: string,
  schoolId?: string
) {
  const db = getPrismaClient();
  await db.gradingRule.deleteMany({
    where: { ...(schoolId ? { schoolId } : {}) },
  });
  const created = await db.gradingRule.createMany({
    data: rules.map((r) => ({ ...r, ...(schoolId ? { schoolId } : {}) })),
  });
  await createAuditLog(userId, 'GRADING_UPDATED', 'GradingRule', undefined, 'Grading rules updated', schoolId);
  scheduleLocalDataSync();
  return created;
}
