import path from 'path';
import fs from 'fs';
import os from 'os';
import { v4 as uuidv4 } from 'uuid';
import { BrowserWindow, dialog, shell } from 'electron';
import { getPrismaClient } from '../database/client';
import { createAuditLog } from './auth.service';
import { getUploadsPath, deleteManagedUploadFile } from './file.service';
import { scheduleLocalDataSync } from './localDataSync.service';
import {
  ALLOWED_DOCUMENT_EXTENSIONS,
  DEFAULT_DOCUMENT_CATEGORIES,
  MAX_SCHOOL_DOCUMENT_BYTES,
  SCHOOL_DOC_TYPE_PREFIX,
  DocumentCategoryTone,
  SchoolDocumentCategory,
  SchoolDocumentRecord,
  sanitizeCategorySlug,
  sanitizeDownloadFilename,
} from '../../shared/documents';

interface DocumentMetadataEntry {
  title?: string;
  originalFileName?: string;
  description?: string;
  documentCode?: string;
  academicYearName?: string;
  version?: string;
  isApproved?: boolean;
  uploadedByName?: string;
}

const VALID_TONES: DocumentCategoryTone[] = ['purple', 'sky', 'mint', 'peach', 'rose'];

const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.rtf': 'application/rtf',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function getCategoriesKey(schoolId?: string): string {
  return `school_doc_categories:${schoolId || 'default'}`;
}

function getMetadataKey(schoolId?: string): string {
  return `school_doc_meta:${schoolId || 'default'}`;
}

function isPathInsideDir(targetPath: string, rootDir: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  const rootPrefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
  if (process.platform === 'win32') {
    return (
      resolvedTarget.toLowerCase() === resolvedRoot.toLowerCase() ||
      resolvedTarget.toLowerCase().startsWith(rootPrefix.toLowerCase())
    );
  }
  return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(rootPrefix);
}

/**
 * Ensures a file path stays strictly within the managed uploads root (including symlink resolution).
 */
export function resolveSafeManagedDocumentPath(filePath: string): {
  resolvedPath: string;
  exists: boolean;
} {
  const uploadsRoot = path.resolve(getUploadsPath());
  if (!filePath || filePath.includes('\0')) {
    throw new Error('Invalid document file path.');
  }
  const resolvedTarget = path.resolve(filePath);
  if (!isPathInsideDir(resolvedTarget, uploadsRoot)) {
    throw new Error('Access denied: document path is outside managed storage.');
  }
  if (!fs.existsSync(resolvedTarget)) {
    return { resolvedPath: resolvedTarget, exists: false };
  }
  const stat = fs.lstatSync(resolvedTarget);
  if (!stat.isFile() && !stat.isSymbolicLink()) {
    return { resolvedPath: resolvedTarget, exists: false };
  }
  const realRoot = fs.realpathSync(uploadsRoot);
  const realTarget = fs.realpathSync(resolvedTarget);
  if (!isPathInsideDir(realTarget, realRoot)) {
    throw new Error('Access denied: document symlink escapes managed storage.');
  }
  const realStat = fs.statSync(realTarget);
  return { resolvedPath: realTarget, exists: realStat.isFile() };
}

function getSchoolDocsDir(categoryId: string, schoolId?: string): string {
  const uploadsRoot = path.resolve(getUploadsPath());
  const safeSchool = (schoolId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  const safeCat = sanitizeCategorySlug(categoryId).toLowerCase();
  const dir = path.resolve(uploadsRoot, 'school-documents', safeSchool, safeCat);
  if (!isPathInsideDir(dir, uploadsRoot)) {
    throw new Error('Invalid document storage folder.');
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function validateUploadFile(filename: string, sizeBytes: number): {
  cleanOriginalName: string;
  ext: string;
  mimeType: string;
} {
  if (!filename || typeof filename !== 'string') {
    throw new Error('A valid filename is required.');
  }
  const cleanOriginalName = sanitizeDownloadFilename(path.basename(filename));
  const ext = path.extname(cleanOriginalName).toLowerCase();
  if (!(ALLOWED_DOCUMENT_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new Error(
      `Unsupported file format "${ext || 'unknown'}". Allowed formats: ${ALLOWED_DOCUMENT_EXTENSIONS.join(', ')}`
    );
  }
  if (!sizeBytes || sizeBytes <= 0) {
    throw new Error('Selected file is empty.');
  }
  if (sizeBytes > MAX_SCHOOL_DOCUMENT_BYTES) {
    throw new Error(
      `File exceeds the maximum allowed size of ${Math.round(MAX_SCHOOL_DOCUMENT_BYTES / (1024 * 1024))} MB.`
    );
  }
  return {
    cleanOriginalName,
    ext,
    mimeType: MIME_BY_EXT[ext] || 'application/octet-stream',
  };
}

function writeBufferSafely(buffer: Buffer, cleanOriginalName: string, ext: string, categoryId: string, schoolId?: string): string {
  const dir = getSchoolDocsDir(categoryId, schoolId);
  const baseName = path
    .basename(cleanOriginalName, ext)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 80) || 'document';
  const uniqueName = `${baseName}-${Date.now()}-${uuidv4().slice(0, 8)}${ext}`;
  const destPath = path.resolve(dir, uniqueName);
  const uploadsRoot = path.resolve(getUploadsPath());
  if (!isPathInsideDir(destPath, uploadsRoot)) {
    throw new Error('Invalid destination path.');
  }
  fs.writeFileSync(destPath, buffer);
  return destPath;
}

async function getCustomCategories(schoolId?: string): Promise<SchoolDocumentCategory[]> {
  const db = getPrismaClient();
  const row = await db.systemConfig.findUnique({ where: { key: getCategoriesKey(schoolId) } });
  if (!row?.value) return [];
  try {
    const parsed = JSON.parse(row.value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((c) => c && typeof c.id === 'string' && typeof c.label === 'string')
      .map((c, idx) => ({
        id: sanitizeCategorySlug(c.id),
        label: String(c.label).trim().slice(0, 80),
        description: String(c.description || '').trim().slice(0, 240),
        tone: VALID_TONES.includes(c.tone) ? c.tone : 'sky',
        sortOrder: Number.isFinite(Number(c.sortOrder)) ? Number(c.sortOrder) : 100 + idx,
        isBuiltIn: false,
      }));
  } catch {
    return [];
  }
}

async function saveCustomCategories(categories: SchoolDocumentCategory[], schoolId?: string): Promise<void> {
  const db = getPrismaClient();
  const key = getCategoriesKey(schoolId);
  const customOnly = categories.filter((c) => !c.isBuiltIn);
  await db.systemConfig.upsert({
    where: { key },
    update: { value: JSON.stringify(customOnly), updatedAt: new Date() },
    create: { key, value: JSON.stringify(customOnly) },
  });
}

async function getMetadataMap(schoolId?: string): Promise<Record<string, DocumentMetadataEntry>> {
  const db = getPrismaClient();
  const row = await db.systemConfig.findUnique({ where: { key: getMetadataKey(schoolId) } });
  if (!row?.value) return {};
  try {
    const parsed = JSON.parse(row.value);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, DocumentMetadataEntry>) : {};
  } catch {
    return {};
  }
}

async function saveMetadataMap(map: Record<string, DocumentMetadataEntry>, schoolId?: string): Promise<void> {
  const db = getPrismaClient();
  const key = getMetadataKey(schoolId);
  await db.systemConfig.upsert({
    where: { key },
    update: { value: JSON.stringify(map), updatedAt: new Date() },
    create: { key, value: JSON.stringify(map) },
  });
}

function parseCategoryFromType(type: string): string {
  if (type.startsWith(SCHOOL_DOC_TYPE_PREFIX)) {
    return type.slice(SCHOOL_DOC_TYPE_PREFIX.length) || 'OTHER';
  }
  return 'OTHER';
}

export async function getCategories(schoolId?: string): Promise<SchoolDocumentCategory[]> {
  const custom = await getCustomCategories(schoolId);
  const builtInIds = new Set(DEFAULT_DOCUMENT_CATEGORIES.map((c) => c.id));
  const filteredCustom = custom.filter((c) => !builtInIds.has(c.id));
  return [...DEFAULT_DOCUMENT_CATEGORIES, ...filteredCustom].sort((a, b) => a.sortOrder - b.sortOrder);
}

export async function createCategory(
  data: { label: string; description?: string; tone?: DocumentCategoryTone },
  userId: string,
  schoolId?: string
): Promise<SchoolDocumentCategory> {
  const label = (data.label || '').trim();
  if (!label || label.length < 2) {
    throw new Error('Category name must be at least 2 characters.');
  }
  if (label.length > 80) {
    throw new Error('Category name must be 80 characters or fewer.');
  }

  const all = await getCategories(schoolId);
  const slug = sanitizeCategorySlug(label);
  if (all.some((c) => c.id === slug || c.label.toLowerCase() === label.toLowerCase())) {
    throw new Error(`A category named "${label}" already exists.`);
  }

  const custom = await getCustomCategories(schoolId);
  const nextSort = all.reduce((max, c) => Math.max(max, c.sortOrder), 0) + 1;
  const created: SchoolDocumentCategory = {
    id: slug,
    label,
    description: (data.description || '').trim().slice(0, 240),
    tone: data.tone && VALID_TONES.includes(data.tone) ? data.tone : 'sky',
    sortOrder: nextSort,
    isBuiltIn: false,
  };

  await saveCustomCategories([...custom, created], schoolId);
  await createAuditLog(userId, 'DOC_CATEGORY_CREATED', 'SystemConfig', created.id, `Created document category: ${label}`, schoolId);
  scheduleLocalDataSync();
  return created;
}

export async function updateCategory(
  categoryId: string,
  data: { label?: string; description?: string; tone?: DocumentCategoryTone },
  userId: string,
  schoolId?: string
): Promise<SchoolDocumentCategory> {
  const builtIn = DEFAULT_DOCUMENT_CATEGORIES.find((c) => c.id === categoryId);
  if (builtIn) {
    throw new Error('Built-in categories cannot be renamed or modified.');
  }
  const custom = await getCustomCategories(schoolId);
  const idx = custom.findIndex((c) => c.id === categoryId);
  if (idx === -1) {
    throw new Error('Category not found.');
  }
  const nextLabel = data.label !== undefined ? data.label.trim() : custom[idx].label;
  if (nextLabel.length < 2 || nextLabel.length > 80) {
    throw new Error('Category name must be between 2 and 80 characters.');
  }
  const duplicate = (await getCategories(schoolId)).find(
    (c) => c.id !== categoryId && c.label.toLowerCase() === nextLabel.toLowerCase()
  );
  if (duplicate) {
    throw new Error(`Another category named "${nextLabel}" already exists.`);
  }

  custom[idx] = {
    ...custom[idx],
    label: nextLabel,
    description: data.description !== undefined ? data.description.trim().slice(0, 240) : custom[idx].description,
    tone: data.tone && VALID_TONES.includes(data.tone) ? data.tone : custom[idx].tone,
  };
  await saveCustomCategories(custom, schoolId);
  await createAuditLog(userId, 'DOC_CATEGORY_UPDATED', 'SystemConfig', categoryId, `Updated category: ${nextLabel}`, schoolId);
  scheduleLocalDataSync();
  return custom[idx];
}

export async function deleteCategory(
  categoryId: string,
  userId: string,
  schoolId?: string,
  moveToCategoryId?: string
): Promise<{ deletedId: string; movedCount: number }> {
  const builtIn = DEFAULT_DOCUMENT_CATEGORIES.find((c) => c.id === categoryId);
  if (builtIn) {
    throw new Error('Built-in categories cannot be deleted.');
  }
  const custom = await getCustomCategories(schoolId);
  const target = custom.find((c) => c.id === categoryId);
  if (!target) {
    throw new Error('Category not found.');
  }

  const db = getPrismaClient();
  const docsInCat = await db.document.findMany({
    where: {
      studentId: null,
      teacherId: null,
      type: `${SCHOOL_DOC_TYPE_PREFIX}${categoryId}`,
      ...(schoolId ? { schoolId } : {}),
    },
    select: { id: true },
  });

  let movedCount = 0;
  if (docsInCat.length > 0) {
    if (!moveToCategoryId || moveToCategoryId === categoryId) {
      throw new Error(
        `This category still contains ${docsInCat.length} document(s). Move them to another category or delete them first.`
      );
    }
    const allCats = await getCategories(schoolId);
    if (!allCats.some((c) => c.id === moveToCategoryId)) {
      throw new Error('Target category for moving documents does not exist.');
    }
    await db.document.updateMany({
      where: { id: { in: docsInCat.map((d) => d.id) } },
      data: { type: `${SCHOOL_DOC_TYPE_PREFIX}${moveToCategoryId}` },
    });
    movedCount = docsInCat.length;
  }

  await saveCustomCategories(custom.filter((c) => c.id !== categoryId), schoolId);
  await createAuditLog(
    userId,
    'DOC_CATEGORY_DELETED',
    'SystemConfig',
    categoryId,
    `Deleted category: ${target.label}${movedCount ? ` (moved ${movedCount} doc(s) to ${moveToCategoryId})` : ''}`,
    schoolId
  );
  scheduleLocalDataSync();
  return { deletedId: categoryId, movedCount };
}

function mapRowToRecord(
  row: {
    id: string;
    schoolId: string | null;
    name: string;
    type: string;
    filePath: string;
    fileSize: number;
    mimeType: string | null;
    uploadedAt: Date;
  },
  meta: DocumentMetadataEntry | undefined
): SchoolDocumentRecord {
  const categoryId = parseCategoryFromType(row.type);
  const originalFileName = meta?.originalFileName || row.name;
  const extension = path.extname(originalFileName || row.filePath).toLowerCase();
  let fileExists = false;
  try {
    fileExists = resolveSafeManagedDocumentPath(row.filePath).exists;
  } catch {
    fileExists = false;
  }
  return {
    id: row.id,
    schoolId: row.schoolId,
    categoryId,
    title: meta?.title || row.name,
    originalFileName,
    description: meta?.description || '',
    documentCode: meta?.documentCode || '',
    academicYearName: meta?.academicYearName || '',
    version: meta?.version || '',
    isApproved: Boolean(meta?.isApproved),
    filePath: row.filePath,
    fileSize: row.fileSize || 0,
    mimeType: row.mimeType || MIME_BY_EXT[extension] || 'application/octet-stream',
    extension,
    uploadedAt: row.uploadedAt.toISOString(),
    uploadedByName: meta?.uploadedByName || '',
    fileExists,
  };
}

export async function listDocuments(
  filters: { categoryId?: string; search?: string } | undefined,
  schoolId?: string
): Promise<SchoolDocumentRecord[]> {
  const db = getPrismaClient();
  const [rows, metaMap] = await Promise.all([
    db.document.findMany({
      where: {
        studentId: null,
        teacherId: null,
        type: filters?.categoryId && filters.categoryId !== 'ALL'
          ? `${SCHOOL_DOC_TYPE_PREFIX}${filters.categoryId}`
          : { startsWith: SCHOOL_DOC_TYPE_PREFIX },
        ...(schoolId ? { schoolId } : {}),
      },
      orderBy: { uploadedAt: 'desc' },
    }),
    getMetadataMap(schoolId),
  ]);

  let records = rows.map((row) => mapRowToRecord(row, metaMap[row.id]));
  const q = filters?.search?.trim().toLowerCase();
  if (q) {
    records = records.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.originalFileName.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.documentCode.toLowerCase().includes(q) ||
        r.academicYearName.toLowerCase().includes(q)
    );
  }
  return records;
}

async function getOwnedDocument(id: string, schoolId?: string) {
  const db = getPrismaClient();
  const row = await db.document.findUnique({ where: { id } });
  if (
    !row ||
    row.studentId !== null ||
    row.teacherId !== null ||
    !row.type.startsWith(SCHOOL_DOC_TYPE_PREFIX)
  ) {
    throw new Error('School document not found.');
  }
  if (schoolId && row.schoolId && row.schoolId !== schoolId) {
    throw new Error('Access denied: document belongs to a different school.');
  }
  return row;
}

export async function uploadDocument(
  data: {
    buffer: Buffer;
    filename: string;
    categoryId: string;
    title: string;
    description?: string;
    documentCode?: string;
    academicYearName?: string;
    version?: string;
    isApproved?: boolean;
  },
  userId: string,
  schoolId?: string
): Promise<SchoolDocumentRecord> {
  const { cleanOriginalName, ext, mimeType } = validateUploadFile(data.filename, data.buffer.length);
  const categories = await getCategories(schoolId);
  const category = categories.find((c) => c.id === data.categoryId);
  if (!category) {
    throw new Error('Selected document category does not exist.');
  }

  const title = (data.title || '').trim() || path.basename(cleanOriginalName, ext);
  const savedPath = writeBufferSafely(data.buffer, cleanOriginalName, ext, category.id, schoolId);

  const db = getPrismaClient();
  const uploader = userId ? await db.user.findUnique({ where: { id: userId }, select: { fullName: true } }) : null;

  let created;
  try {
    created = await db.document.create({
      data: {
        schoolId: schoolId || null,
        studentId: null,
        teacherId: null,
        name: cleanOriginalName,
        type: `${SCHOOL_DOC_TYPE_PREFIX}${category.id}`,
        filePath: savedPath,
        fileSize: data.buffer.length,
        mimeType,
      },
    });
  } catch (err) {
    deleteManagedUploadFile(savedPath);
    throw err;
  }

  const metaEntry: DocumentMetadataEntry = {
    title: title.slice(0, 140),
    originalFileName: cleanOriginalName,
    description: (data.description || '').trim().slice(0, 500),
    documentCode: (data.documentCode || '').trim().slice(0, 60),
    academicYearName: (data.academicYearName || '').trim().slice(0, 40),
    version: (data.version || '').trim().slice(0, 30),
    isApproved: Boolean(data.isApproved),
    uploadedByName: uploader?.fullName || '',
  };
  const metaMap = await getMetadataMap(schoolId);
  metaMap[created.id] = metaEntry;
  await saveMetadataMap(metaMap, schoolId);

  await createAuditLog(
    userId,
    'SCHOOL_DOCUMENT_UPLOADED',
    'Document',
    created.id,
    `Uploaded "${metaEntry.title}" (${cleanOriginalName}) in ${category.label}`,
    schoolId
  );
  scheduleLocalDataSync();
  return mapRowToRecord(created, metaEntry);
}

export async function updateDocument(
  id: string,
  data: {
    categoryId?: string;
    title?: string;
    description?: string;
    documentCode?: string;
    academicYearName?: string;
    version?: string;
    isApproved?: boolean;
    replacementFile?: { buffer: Buffer; filename: string };
  },
  userId: string,
  schoolId?: string
): Promise<SchoolDocumentRecord> {
  const existing = await getOwnedDocument(id, schoolId);
  const currentCategoryId = parseCategoryFromType(existing.type);
  const nextCategoryId = data.categoryId || currentCategoryId;

  const categories = await getCategories(schoolId);
  if (!categories.some((c) => c.id === nextCategoryId)) {
    throw new Error('Selected document category does not exist.');
  }

  const metaMap = await getMetadataMap(schoolId);
  const prevMeta = metaMap[id] || {};

  let nextFilePath = existing.filePath;
  let nextFileName = existing.name;
  let nextFileSize = existing.fileSize;
  let nextMimeType = existing.mimeType;
  let oldPathToDelete: string | null = null;

  if (data.replacementFile) {
    const validated = validateUploadFile(data.replacementFile.filename, data.replacementFile.buffer.length);
    nextFilePath = writeBufferSafely(data.replacementFile.buffer, validated.cleanOriginalName, validated.ext, nextCategoryId, schoolId);
    nextFileName = validated.cleanOriginalName;
    nextFileSize = data.replacementFile.buffer.length;
    nextMimeType = validated.mimeType;
    if (existing.filePath !== nextFilePath) {
      oldPathToDelete = existing.filePath;
    }
  }

  const db = getPrismaClient();
  const updated = await db.document.update({
    where: { id },
    data: {
      name: nextFileName,
      type: `${SCHOOL_DOC_TYPE_PREFIX}${nextCategoryId}`,
      filePath: nextFilePath,
      fileSize: nextFileSize,
      mimeType: nextMimeType,
    },
  });

  if (oldPathToDelete) {
    deleteManagedUploadFile(oldPathToDelete);
  }

  const nextMeta: DocumentMetadataEntry = {
    ...prevMeta,
    title: data.title !== undefined ? data.title.trim().slice(0, 140) || nextFileName : prevMeta.title || nextFileName,
    originalFileName: data.replacementFile ? nextFileName : prevMeta.originalFileName || nextFileName,
    description: data.description !== undefined ? data.description.trim().slice(0, 500) : prevMeta.description || '',
    documentCode: data.documentCode !== undefined ? data.documentCode.trim().slice(0, 60) : prevMeta.documentCode || '',
    academicYearName: data.academicYearName !== undefined ? data.academicYearName.trim().slice(0, 40) : prevMeta.academicYearName || '',
    version: data.version !== undefined ? data.version.trim().slice(0, 30) : prevMeta.version || '',
    isApproved: data.isApproved !== undefined ? Boolean(data.isApproved) : Boolean(prevMeta.isApproved),
  };
  metaMap[id] = nextMeta;
  await saveMetadataMap(metaMap, schoolId);

  await createAuditLog(userId, 'SCHOOL_DOCUMENT_UPDATED', 'Document', id, `Updated "${nextMeta.title}"`, schoolId);
  scheduleLocalDataSync();
  return mapRowToRecord(updated, nextMeta);
}

export async function deleteDocument(id: string, userId: string, schoolId?: string): Promise<boolean> {
  const existing = await getOwnedDocument(id, schoolId);
  const db = getPrismaClient();
  const metaMap = await getMetadataMap(schoolId);
  const label = metaMap[id]?.title || existing.name;

  await db.document.delete({ where: { id } });
  deleteManagedUploadFile(existing.filePath);

  if (metaMap[id]) {
    delete metaMap[id];
    await saveMetadataMap(metaMap, schoolId);
  }

  await createAuditLog(userId, 'SCHOOL_DOCUMENT_DELETED', 'Document', id, `Deleted "${label}"`, schoolId);
  scheduleLocalDataSync();
  return true;
}

export async function readDocumentDataUrl(id: string, schoolId?: string): Promise<string> {
  const existing = await getOwnedDocument(id, schoolId);
  const { resolvedPath, exists } = resolveSafeManagedDocumentPath(existing.filePath);
  if (!exists) {
    throw new Error('Document file is missing from local storage. Please re-upload it.');
  }
  const buffer = fs.readFileSync(resolvedPath);
  const ext = path.extname(resolvedPath).toLowerCase();
  const mime = existing.mimeType || MIME_BY_EXT[ext] || 'application/octet-stream';
  return `data:${mime};base64,${buffer.toString('base64')}`;
}

export async function openDocumentExternal(id: string, schoolId?: string): Promise<string> {
  const existing = await getOwnedDocument(id, schoolId);
  const { resolvedPath, exists } = resolveSafeManagedDocumentPath(existing.filePath);
  if (!exists) {
    throw new Error('Document file is missing from local storage. Please re-upload it.');
  }
  const err = await shell.openPath(resolvedPath);
  if (err) throw new Error(err);
  return 'OK';
}

export async function downloadDocument(
  id: string,
  userId: string,
  schoolId?: string,
  targetPathOverride?: string
): Promise<{ savedPath: string | null; fileName: string; sizeBytes: number; canceled?: boolean }> {
  const existing = await getOwnedDocument(id, schoolId);
  const { resolvedPath, exists } = resolveSafeManagedDocumentPath(existing.filePath);
  if (!exists) {
    throw new Error('Document file is missing from local storage and cannot be downloaded.');
  }
  const metaMap = await getMetadataMap(schoolId);
  const fileName = sanitizeDownloadFilename(metaMap[id]?.originalFileName || existing.name);
  const ext = path.extname(fileName).replace('.', '').toLowerCase();

  let destPath: string | undefined = targetPathOverride;
  if (!destPath) {
    const result = await dialog.showSaveDialog({
      title: 'Download School Document',
      defaultPath: fileName,
      filters: ext
        ? [{ name: `${ext.toUpperCase()} Document`, extensions: [ext] }, { name: 'All Files', extensions: ['*'] }]
        : [{ name: 'All Files', extensions: ['*'] }],
    });
    if (result.canceled || !result.filePath) {
      return { savedPath: null, fileName, sizeBytes: 0, canceled: true };
    }
    destPath = result.filePath;
  }

  fs.copyFileSync(resolvedPath, destPath);
  const stat = fs.statSync(destPath);
  await createAuditLog(
    userId,
    'SCHOOL_DOCUMENT_DOWNLOADED',
    'Document',
    id,
    `Downloaded "${fileName}"`,
    schoolId
  );
  return { savedPath: destPath, fileName, sizeBytes: stat.size };
}

/**
 * Renders a self-contained HTML template (such as the blank A4 Admission Form)
 * into a pixel-perfect A4 PDF via a sandboxed, JavaScript-disabled Electron BrowserWindow.
 */
export async function exportHtmlToPdf(
  html: string,
  suggestedFilename: string,
  userId: string,
  schoolId?: string,
  targetPathOverride?: string
): Promise<{ savedPath: string | null; fileName: string; sizeBytes: number; canceled?: boolean }> {
  if (!html || typeof html !== 'string') {
    throw new Error('No printable content provided.');
  }
  const rawName = sanitizeDownloadFilename(suggestedFilename || 'document.pdf');
  const fileName = rawName.toLowerCase().endsWith('.pdf') ? rawName : `${rawName}.pdf`;

  let destPath: string | undefined = targetPathOverride;
  if (!destPath) {
    const result = await dialog.showSaveDialog({
      title: 'Save PDF Document',
      defaultPath: fileName,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (result.canceled || !result.filePath) {
      return { savedPath: null, fileName, sizeBytes: 0, canceled: true };
    }
    destPath = result.filePath.toLowerCase().endsWith('.pdf') ? result.filePath : `${result.filePath}.pdf`;
  }

  const tempHtmlPath = path.join(os.tmpdir(), `ckca-pdf-${uuidv4()}.html`);
  let win: BrowserWindow | null = null;
  try {
    fs.writeFileSync(tempHtmlPath, html, 'utf8');
    win = new BrowserWindow({
      show: false,
      width: 794,
      height: 1123,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        javascript: false,
        webSecurity: true,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => {
      event.preventDefault();
    });

    await win.loadFile(tempHtmlPath);
    const pdfBuffer = await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
    });

    fs.writeFileSync(destPath, pdfBuffer);
    await createAuditLog(
      userId,
      'SCHOOL_TEMPLATE_PDF_EXPORTED',
      'Document',
      undefined,
      `Exported template PDF "${fileName}" (${pdfBuffer.length} bytes)`,
      schoolId
    );
    return { savedPath: destPath, fileName, sizeBytes: pdfBuffer.length };
  } finally {
    if (win && !win.isDestroyed()) {
      win.destroy();
    }
    try {
      if (fs.existsSync(tempHtmlPath)) fs.unlinkSync(tempHtmlPath);
    } catch {
      // non-fatal temp cleanup
    }
  }
}

/**
 * Returns live exams (with parsed schedule if saved) and live notifications for the school
 * so the Forms & Documents center only displays real database records — never invented ones.
 */
export async function getSystemReferenceItems(academicYearId?: string, schoolId?: string) {
  const db = getPrismaClient();
  const [exams, notifications] = await Promise.all([
    db.exam.findMany({
      where: {
        ...(schoolId ? { schoolId } : {}),
        ...(academicYearId ? { academicYearId } : {}),
      },
      include: {
        class: { select: { id: true, name: true } },
        academicYear: { select: { id: true, name: true } },
      },
      orderBy: { startDate: 'desc' },
    }),
    db.notification.findMany({
      where: {
        ...(schoolId ? { schoolId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
  ]);

  const examTimetables = exams.map((exam) => {
    let schedule: Array<{
      subjectName: string;
      examDate: string;
      startTime: string;
      endTime: string;
      roomNo?: string;
    }> = [];
    if (exam.scheduleJson) {
      try {
        const parsed = JSON.parse(exam.scheduleJson);
        if (Array.isArray(parsed)) schedule = parsed;
      } catch {
        schedule = [];
      }
    }
    return {
      id: exam.id,
      name: exam.name,
      className: exam.class?.name || '',
      academicYearName: exam.academicYear?.name || '',
      startDate: exam.startDate.toISOString(),
      endDate: exam.endDate.toISOString(),
      hasSchedule: schedule.length > 0,
      schedule,
    };
  });

  const notices = notifications.map((n) => ({
    id: n.id,
    title: n.title,
    message: n.message,
    type: n.type,
    createdAt: n.createdAt.toISOString(),
  }));

  return { examTimetables, notices };
}
