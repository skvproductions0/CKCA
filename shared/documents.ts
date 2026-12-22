export type DocumentCategoryTone = 'purple' | 'sky' | 'mint' | 'peach' | 'rose';

export interface SchoolDocumentCategory {
  id: string;
  label: string;
  description: string;
  tone: DocumentCategoryTone;
  sortOrder: number;
  isBuiltIn: boolean;
}

export interface SchoolDocumentRecord {
  id: string;
  schoolId: string | null;
  categoryId: string;
  title: string;
  originalFileName: string;
  description: string;
  documentCode: string;
  academicYearName: string;
  version: string;
  isApproved: boolean;
  filePath: string;
  fileSize: number;
  mimeType: string;
  extension: string;
  uploadedAt: string;
  uploadedByName: string;
  fileExists: boolean;
}

export const SCHOOL_DOC_TYPE_PREFIX = 'SCHOOL_DOC:';

export const ALLOWED_DOCUMENT_EXTENSIONS = [
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.odt',
  '.ods',
  '.rtf',
  '.txt',
  '.csv',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
] as const;

export const MAX_SCHOOL_DOCUMENT_BYTES = 20 * 1024 * 1024; // 20 MB

export const DEFAULT_DOCUMENT_CATEGORIES: SchoolDocumentCategory[] = [
  {
    id: 'ADMISSION_FORMS',
    label: 'Admission Forms',
    description: 'Printable blank forms for manual filling and official admission documents.',
    tone: 'rose',
    sortOrder: 1,
    isBuiltIn: true,
  },
  {
    id: 'EXAM_TIMETABLES',
    label: 'Examination Timetables',
    description: 'Official exam date sheets, schedules, and seating instructions.',
    tone: 'sky',
    sortOrder: 2,
    isBuiltIn: true,
  },
  {
    id: 'NOTICES',
    label: 'Notices & Circulars',
    description: 'School announcements, holiday circulars, and official notices.',
    tone: 'peach',
    sortOrder: 3,
    isBuiltIn: true,
  },
  {
    id: 'ACADEMIC_CALENDAR',
    label: 'Academic Calendar & Syllabus',
    description: 'Session calendars, syllabus outlines, and curriculum guides.',
    tone: 'mint',
    sortOrder: 4,
    isBuiltIn: true,
  },
  {
    id: 'POLICIES_RULES',
    label: 'Policies & Guidelines',
    description: 'School rules, fee policies, transport guidelines, and handbooks.',
    tone: 'purple',
    sortOrder: 5,
    isBuiltIn: true,
  },
  {
    id: 'OTHER',
    label: 'Other School Documents',
    description: 'General templates, consent forms, letters, and miscellaneous documents.',
    tone: 'sky',
    sortOrder: 6,
    isBuiltIn: true,
  },
];

export function sanitizeCategorySlug(input: string): string {
  const cleaned = input
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return cleaned || 'CUSTOM_CATEGORY';
}

export function getExtensionFormatGroup(ext: string): 'PDF' | 'WORD' | 'EXCEL' | 'IMAGE' | 'OTHER' {
  const lower = ext.toLowerCase();
  if (lower === '.pdf') return 'PDF';
  if (['.doc', '.docx', '.odt', '.rtf'].includes(lower)) return 'WORD';
  if (['.xls', '.xlsx', '.ods', '.csv'].includes(lower)) return 'EXCEL';
  if (['.png', '.jpg', '.jpeg', '.webp'].includes(lower)) return 'IMAGE';
  return 'OTHER';
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function sanitizeDownloadFilename(name: string): string {
  const base = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\.{2,}/g, '.').trim();
  return base.slice(0, 140) || 'document';
}
