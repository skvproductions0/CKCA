import ExcelJS from 'exceljs';
import fs from 'fs';
import { dialog } from 'electron';
import { getPrismaClient } from '../database/client';
import { createAuditLog } from './auth.service';
import { checkSchoolLimits } from './feature.service';
import { scheduleLocalDataSync } from './localDataSync.service';

const MAX_IMPORT_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_IMPORT_ROWS = 2000;

export type ImportKind = 'students' | 'teachers';

export interface ImportRowPreview {
  rowNumber: number;
  status: 'VALID' | 'DUPLICATE' | 'ERROR';
  data: Record<string, string>;
  issues: string[];
}

export interface ImportPreviewResult {
  kind: ImportKind;
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  errorCount: number;
  rows: ImportRowPreview[];
}

export interface ImportCommitResult {
  importedCount: number;
  skippedCount: number;
  createdClasses: string[];
  createdSections: string[];
}

function normHeader(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function cellText(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${val.getFullYear()}-${pad(val.getMonth() + 1)}-${pad(val.getDate())}`;
  }
  if (typeof val === 'object' && 'text' in (val as Record<string, unknown>)) {
    return String((val as { text?: unknown }).text ?? '').trim();
  }
  if (typeof val === 'object' && 'result' in (val as Record<string, unknown>)) {
    return cellText((val as { result?: unknown }).result);
  }
  return String(val).trim();
}

function parseDateValue(raw: string): Date | null {
  if (!raw) return null;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
  if (iso) {
    const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    return isNaN(d.getTime()) ? null : d;
  }
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(raw);
  if (dmy) {
    const d = new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
    return isNaN(d.getTime()) ? null : d;
  }
  const fallback = new Date(raw);
  return isNaN(fallback.getTime()) ? null : fallback;
}

function mapStudentHeader(key: string): string | null {
  const map: Record<string, string> = {
    name: 'name',
    fullname: 'name',
    studentname: 'name',
    admissionnumber: 'admissionNumber',
    admissionno: 'admissionNumber',
    admno: 'admissionNumber',
    studentid: 'studentId',
    class: 'className',
    classname: 'className',
    section: 'sectionName',
    sectionname: 'sectionName',
    rollnumber: 'rollNumber',
    rollno: 'rollNumber',
    gender: 'gender',
    dateofbirth: 'dateOfBirth',
    dateofbirthyyyymmdd: 'dateOfBirth',
    dob: 'dateOfBirth',
    fathername: 'fatherName',
    fathersname: 'fatherName',
    fathermobile: 'fatherMobile',
    fathersmobile: 'fatherMobile',
    mothername: 'motherName',
    mothersname: 'motherName',
    phone: 'phone',
    mobile: 'phone',
    email: 'email',
    aadhaar: 'aadhaarNumber',
    aadhaarnumber: 'aadhaarNumber',
    address: 'address',
    city: 'city',
    state: 'state',
    pincode: 'pincode',
    bloodgroup: 'bloodGroup',
  };
  return map[key] || null;
}

function mapTeacherHeader(key: string): string | null {
  const map: Record<string, string> = {
    name: 'name',
    fullname: 'name',
    teachername: 'name',
    employeeid: 'employeeId',
    empid: 'employeeId',
    subject: 'subject',
    qualification: 'qualification',
    gender: 'gender',
    dateofbirth: 'dateOfBirth',
    dateofbirthyyyymmdd: 'dateOfBirth',
    dob: 'dateOfBirth',
    phone: 'phone',
    mobile: 'phone',
    email: 'email',
    salary: 'salary',
    monthlysalary: 'salary',
    joiningdate: 'joiningDate',
    joiningdateyyyymmdd: 'joiningDate',
    address: 'address',
  };
  return map[key] || null;
}

async function readWorkbookRows(
  buffer: Buffer,
  headerMapper: (normalized: string) => string | null
): Promise<Array<{ rowNumber: number; data: Record<string, string> }>> {
  if (!buffer || buffer.length === 0) throw new Error('Excel file is empty.');
  if (buffer.length > MAX_IMPORT_BYTES) throw new Error('Excel file exceeds the 10 MB limit.');

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as Parameters<typeof wb.xlsx.load>[0]);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('Workbook contains no worksheets.');

  const colMap = new Map<number, string>();
  const headerRow = ws.getRow(1);
  headerRow.eachCell((cell, colNumber) => {
    const mapped = headerMapper(normHeader(cellText(cell.value)));
    if (mapped) colMap.set(colNumber, mapped);
  });

  if (colMap.size === 0) {
    throw new Error('Could not find recognized column headers in Row 1. Download the sample template first.');
  }

  const rows: Array<{ rowNumber: number; data: Record<string, string> }> = [];
  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    if (rows.length >= MAX_IMPORT_ROWS) return;
    const data: Record<string, string> = {};
    let hasValue = false;
    colMap.forEach((field, colNumber) => {
      const text = cellText(row.getCell(colNumber).value);
      if (text) hasValue = true;
      data[field] = text;
    });
    if (hasValue) rows.push({ rowNumber, data });
  });
  return rows;
}

export async function generateImportTemplateBuffer(kind: ImportKind): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(kind === 'students' ? 'Students' : 'Teachers');

  if (kind === 'students') {
    ws.columns = [
      { header: 'Full Name', key: 'name', width: 24 },
      { header: 'Admission No', key: 'admissionNumber', width: 18 },
      { header: 'Class', key: 'className', width: 12 },
      { header: 'Section', key: 'sectionName', width: 10 },
      { header: 'Roll No', key: 'rollNumber', width: 10 },
      { header: 'Gender', key: 'gender', width: 12 },
      { header: 'Date of Birth (YYYY-MM-DD)', key: 'dateOfBirth', width: 24 },
      { header: 'Father Name', key: 'fatherName', width: 22 },
      { header: 'Father Mobile', key: 'fatherMobile', width: 16 },
      { header: 'Mother Name', key: 'motherName', width: 22 },
      { header: 'Phone', key: 'phone', width: 15 },
      { header: 'Email', key: 'email', width: 24 },
      { header: 'Aadhaar Number', key: 'aadhaarNumber', width: 18 },
      { header: 'Blood Group', key: 'bloodGroup', width: 12 },
      { header: 'Address', key: 'address', width: 30 },
    ];
    ws.addRow({
      name: 'Example Student (Replace)',
      admissionNumber: 'ADM-2026-0001',
      className: '8',
      sectionName: 'A',
      rollNumber: '1',
      gender: 'MALE',
      dateOfBirth: '2012-05-14',
      fatherName: 'Example Father',
      fatherMobile: '9876543210',
      motherName: 'Example Mother',
      phone: '9876543210',
      email: 'student@example.com',
      aadhaarNumber: '',
      bloodGroup: 'O+',
      address: 'Main Road',
    });
  } else {
    ws.columns = [
      { header: 'Full Name', key: 'name', width: 24 },
      { header: 'Employee ID', key: 'employeeId', width: 16 },
      { header: 'Subject', key: 'subject', width: 18 },
      { header: 'Qualification', key: 'qualification', width: 18 },
      { header: 'Gender', key: 'gender', width: 12 },
      { header: 'Phone', key: 'phone', width: 15 },
      { header: 'Email', key: 'email', width: 24 },
      { header: 'Monthly Salary', key: 'salary', width: 16 },
      { header: 'Joining Date (YYYY-MM-DD)', key: 'joiningDate', width: 24 },
      { header: 'Address', key: 'address', width: 30 },
    ];
    ws.addRow({
      name: 'Example Teacher (Replace)',
      employeeId: 'EMP-1001',
      subject: 'Mathematics',
      qualification: 'M.Sc, B.Ed',
      gender: 'FEMALE',
      phone: '9876543210',
      email: 'teacher@example.com',
      salary: '25000',
      joiningDate: '2026-04-01',
      address: 'School Colony',
    });
  }

  const hdr = ws.getRow(1);
  hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } };

  const arrayBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuf);
}

export async function saveImportTemplateWithDialog(kind: ImportKind): Promise<string | null> {
  const defaultName = kind === 'students' ? 'CKCA-Students-Import-Template.xlsx' : 'CKCA-Teachers-Import-Template.xlsx';
  const result = await dialog.showSaveDialog({
    title: 'Save Excel Import Template',
    defaultPath: defaultName,
    filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }],
  });
  if (result.canceled || !result.filePath) return null;
  const buf = await generateImportTemplateBuffer(kind);
  fs.writeFileSync(result.filePath, buf);
  return result.filePath;
}

export async function previewExcelImport(
  kind: ImportKind,
  buffer: Buffer,
  schoolId?: string
): Promise<ImportPreviewResult> {
  const rawRows = await readWorkbookRows(buffer, kind === 'students' ? mapStudentHeader : mapTeacherHeader);
  const db = getPrismaClient();

  const existingIds = new Set<string>();
  if (kind === 'students') {
    const existing = await db.student.findMany({
      where: { ...(schoolId ? { schoolId } : {}) },
      select: { admissionNumber: true },
    });
    for (const s of existing) existingIds.add(s.admissionNumber.trim().toLowerCase());
  } else {
    const existing = await db.teacher.findMany({
      where: { ...(schoolId ? { schoolId } : {}) },
      select: { employeeId: true },
    });
    for (const t of existing) existingIds.add(t.employeeId.trim().toLowerCase());
  }

  const seenInFile = new Set<string>();
  const rows: ImportRowPreview[] = [];

  for (const r of rawRows) {
    const issues: string[] = [];
    const d = r.data;
    if (!d.name || d.name.length < 2) issues.push('Full Name is required.');

    let status: ImportRowPreview['status'] = 'VALID';

    if (kind === 'students') {
      const adm = (d.admissionNumber || '').trim();
      if (adm) {
        const key = adm.toLowerCase();
        if (existingIds.has(key)) {
          status = 'DUPLICATE';
          issues.push(`Admission No "${adm}" already exists in database.`);
        } else if (seenInFile.has(key)) {
          status = 'DUPLICATE';
          issues.push(`Duplicate Admission No "${adm}" inside Excel file.`);
        } else {
          seenInFile.add(key);
        }
      }
      if (d.gender && !['MALE', 'FEMALE', 'OTHER', 'M', 'F'].includes(d.gender.toUpperCase())) {
        issues.push(`Invalid gender "${d.gender}" (use MALE, FEMALE, or OTHER).`);
      }
      if (d.dateOfBirth && !parseDateValue(d.dateOfBirth)) {
        issues.push(`Invalid Date of Birth "${d.dateOfBirth}".`);
      }
      const aadhaarDigits = (d.aadhaarNumber || '').replace(/\D/g, '');
      if (aadhaarDigits && aadhaarDigits.length !== 12) {
        issues.push('Aadhaar Number must be 12 digits.');
      }
      if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) {
        issues.push(`Invalid email "${d.email}".`);
      }
    } else {
      const empId = (d.employeeId || '').trim();
      if (!empId) {
        issues.push('Employee ID is required.');
      } else {
        const key = empId.toLowerCase();
        if (existingIds.has(key)) {
          status = 'DUPLICATE';
          issues.push(`Employee ID "${empId}" already exists in database.`);
        } else if (seenInFile.has(key)) {
          status = 'DUPLICATE';
          issues.push(`Duplicate Employee ID "${empId}" inside Excel file.`);
        } else {
          seenInFile.add(key);
        }
      }
      if (d.salary && (isNaN(Number(d.salary)) || Number(d.salary) < 0)) {
        issues.push(`Invalid salary "${d.salary}".`);
      }
      if (d.joiningDate && !parseDateValue(d.joiningDate)) {
        issues.push(`Invalid joining date "${d.joiningDate}".`);
      }
      if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) {
        issues.push(`Invalid email "${d.email}".`);
      }
    }

    if (status !== 'DUPLICATE' && issues.length > 0) status = 'ERROR';
    rows.push({ rowNumber: r.rowNumber, status, data: d, issues });
  }

  return {
    kind,
    totalRows: rows.length,
    validCount: rows.filter((r) => r.status === 'VALID').length,
    duplicateCount: rows.filter((r) => r.status === 'DUPLICATE').length,
    errorCount: rows.filter((r) => r.status === 'ERROR').length,
    rows,
  };
}

export async function commitExcelImport(
  kind: ImportKind,
  buffer: Buffer,
  options: {
    userId: string;
    schoolId?: string;
    academicYearId?: string;
    createMissingClasses?: boolean;
  }
): Promise<ImportCommitResult> {
  const preview = await previewExcelImport(kind, buffer, options.schoolId);
  const validRows = preview.rows.filter((r) => r.status === 'VALID');
  if (validRows.length === 0) {
    throw new Error('No valid rows found to import.');
  }

  const db = getPrismaClient();
  if (options.schoolId) {
    await checkSchoolLimits(options.schoolId, kind === 'students' ? 'STUDENT' : 'STAFF');
  }

  const createdClasses: string[] = [];
  const createdSections: string[] = [];
  let importedCount = 0;

  if (kind === 'students') {
    const activeYear = options.academicYearId
      ? await db.academicYear.findUnique({ where: { id: options.academicYearId } })
      : await db.academicYear.findFirst({
          where: { isCurrent: true, ...(options.schoolId ? { schoolId: options.schoolId } : {}) },
        });
    const yearNum = new Date().getFullYear();

    await db.$transaction(async (tx) => {
      const existingClasses = await tx.class.findMany({
        where: { deletedAt: null, ...(options.schoolId ? { schoolId: options.schoolId } : {}) },
        include: { sections: { where: { deletedAt: null } } },
      });
      const classByName = new Map(existingClasses.map((c) => [c.name.trim().toLowerCase(), c]));
      let seq = await tx.student.count({ where: { ...(options.schoolId ? { schoolId: options.schoolId } : {}) } });

      for (const row of validRows) {
        const d = row.data;
        let classId: string | null = null;
        let sectionId: string | null = null;

        if (d.className) {
          const cleanName = d.className.replace(/^class\s+/i, '').trim() || d.className.trim();
          let cls = classByName.get(cleanName.toLowerCase()) || classByName.get(d.className.trim().toLowerCase());
          if (!cls && options.createMissingClasses !== false) {
            const numOrder = parseInt(cleanName, 10);
            cls = await tx.class.create({
              data: {
                schoolId: options.schoolId || null,
                name: cleanName,
                numericOrder: Number.isFinite(numOrder) ? numOrder : 0,
              },
              include: { sections: true },
            });
            classByName.set(cleanName.toLowerCase(), cls);
            createdClasses.push(cleanName);
          }
          if (cls) {
            classId = cls.id;
            if (d.sectionName) {
              const secName = d.sectionName.trim().toUpperCase();
              let sec = cls.sections.find((s) => s.name.trim().toUpperCase() === secName);
              if (!sec && options.createMissingClasses !== false) {
                sec = await tx.section.create({
                  data: { schoolId: options.schoolId || null, classId: cls.id, name: secName },
                });
                cls.sections.push(sec);
                createdSections.push(`${cls.name}-${secName}`);
              }
              if (sec) sectionId = sec.id;
            }
          }
        }

        seq += 1;
        const admissionNumber = (d.admissionNumber || '').trim() || `ADM-${yearNum}-IMP${String(seq).padStart(4, '0')}`;
        const studentId = (d.studentId || '').trim() || `STU-${yearNum}-IMP${String(seq).padStart(4, '0')}`;
        const gRaw = (d.gender || '').toUpperCase();
        const gender = gRaw === 'M' || gRaw === 'MALE' ? 'MALE' : gRaw === 'F' || gRaw === 'FEMALE' ? 'FEMALE' : gRaw === 'OTHER' ? 'OTHER' : null;
        const aadhaarDigits = (d.aadhaarNumber || '').replace(/\D/g, '') || null;

        await tx.student.create({
          data: {
            schoolId: options.schoolId || null,
            studentId,
            admissionNumber,
            name: d.name.trim(),
            fatherName: d.fatherName || null,
            fatherMobile: d.fatherMobile || null,
            motherName: d.motherName || null,
            phone: d.phone || d.fatherMobile || null,
            email: d.email || null,
            aadhaarNumber: aadhaarDigits,
            bloodGroup: d.bloodGroup || null,
            address: d.address || null,
            city: d.city || null,
            state: d.state || null,
            pincode: d.pincode || null,
            gender,
            dateOfBirth: d.dateOfBirth ? parseDateValue(d.dateOfBirth) : null,
            rollNumber: d.rollNumber || null,
            classId,
            sectionId,
            academicYearId: activeYear?.id || null,
            admissionDate: new Date(),
            status: 'ACTIVE',
          },
        });
        importedCount++;
      }
    }, { timeout: 60000 });
  } else {
    await db.$transaction(async (tx) => {
      for (const row of validRows) {
        const d = row.data;
        const salaryRupees = d.salary ? Number(d.salary) : 0;
        const gRaw = (d.gender || '').toUpperCase();
        const gender = gRaw === 'M' || gRaw === 'MALE' ? 'MALE' : gRaw === 'F' || gRaw === 'FEMALE' ? 'FEMALE' : gRaw === 'OTHER' ? 'OTHER' : null;
        await tx.teacher.create({
          data: {
            schoolId: options.schoolId || null,
            employeeId: d.employeeId.trim(),
            name: d.name.trim(),
            subject: d.subject || null,
            qualification: d.qualification || null,
            gender,
            phone: d.phone || null,
            email: d.email || null,
            address: d.address || null,
            salaryPaise: salaryRupees > 0 ? Math.round(salaryRupees * 100) : 0,
            joiningDate: d.joiningDate ? parseDateValue(d.joiningDate) : null,
            status: 'ACTIVE',
          },
        });
        importedCount++;
      }
    }, { timeout: 60000 });
  }

  await createAuditLog(
    options.userId,
    kind === 'students' ? 'EXCEL_IMPORT_STUDENTS' : 'EXCEL_IMPORT_TEACHERS',
    kind === 'students' ? 'Student' : 'Teacher',
    undefined,
    `Imported ${importedCount} ${kind} from Excel (skipped ${preview.totalRows - importedCount})`,
    options.schoolId
  );
  scheduleLocalDataSync();

  return {
    importedCount,
    skippedCount: preview.totalRows - importedCount,
    createdClasses,
    createdSections,
  };
}
