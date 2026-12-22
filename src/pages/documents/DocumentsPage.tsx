import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FolderOpen,
  FolderPlus,
  FileText,
  FileSpreadsheet,
  FileImage,
  File,
  Upload,
  Download,
  Printer,
  Eye,
  Pencil,
  Trash2,
  Search,
  LayoutGrid,
  List,
  AlertTriangle,
  CheckCircle2,
  CalendarDays,
  Bell,
  BookOpen,
  ShieldCheck,
  UserPlus,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner, EmptyState, Badge, StatCard } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Modal, ConfirmDialog } from '../../components/ui/Modal';
import {
  DocumentPreviewModal,
  PreviewableDocument,
} from '../../components/ui/DocumentPreviewModal';
import { apiCall, cn, formatDate } from '../../utils/helpers';
import {
  buildAdmissionFormHTML,
  buildExamTimetableHTML,
  buildNoticeSheetHTML,
  printAdmissionFormHTML,
  printExamTimetableHTML,
  printNoticeSheetHTML,
} from '../../utils/pdf';
import {
  ALLOWED_DOCUMENT_EXTENSIONS,
  MAX_SCHOOL_DOCUMENT_BYTES,
  DocumentCategoryTone,
  SchoolDocumentCategory,
  SchoolDocumentRecord,
  formatFileSize,
  getExtensionFormatGroup,
} from '../../../shared/documents';

interface ExamTimetableRef {
  id: string;
  name: string;
  className: string;
  academicYearName: string;
  startDate: string;
  endDate: string;
  hasSchedule: boolean;
  schedule: Array<{
    subjectName: string;
    examDate: string;
    startTime: string;
    endTime: string;
    roomNo?: string;
  }>;
}

interface NoticeRef {
  id: string;
  title: string;
  message: string;
  type: string;
  createdAt: string;
}

const TONE_OPTIONS: { value: DocumentCategoryTone; label: string }[] = [
  { value: 'rose', label: 'Rose' },
  { value: 'sky', label: 'Sky Blue' },
  { value: 'peach', label: 'Peach / Amber' },
  { value: 'mint', label: 'Mint Green' },
  { value: 'purple', label: 'Purple' },
];

const TONE_BG: Record<DocumentCategoryTone, string> = {
  rose: 'pastel-rose',
  sky: 'pastel-sky',
  peach: 'pastel-peach',
  mint: 'pastel-mint',
  purple: 'pastel-purple',
};

function getCategoryIcon(categoryId: string) {
  switch (categoryId) {
    case 'ADMISSION_FORMS':
      return UserPlus;
    case 'EXAM_TIMETABLES':
      return CalendarDays;
    case 'NOTICES':
      return Bell;
    case 'ACADEMIC_CALENDAR':
      return BookOpen;
    case 'POLICIES_RULES':
      return ShieldCheck;
    default:
      return FolderOpen;
  }
}

function getFileIcon(ext: string) {
  const group = getExtensionFormatGroup(ext);
  if (group === 'PDF') return FileText;
  if (group === 'EXCEL') return FileSpreadsheet;
  if (group === 'IMAGE') return FileImage;
  return File;
}

export default function DocumentsPage() {
  const { schoolSettings, academicYear, academicYears } = useApp();
  const { can } = useAuth();
  const { success, error: showError, toast } = useToast();
  const showErrorRef = useRef(showError);
  showErrorRef.current = showError;
  const navigate = useNavigate();

  const canCreate = can('documents', 'create');
  const canUpdate = can('documents', 'update');
  const canDelete = can('documents', 'delete');

  const [loading, setLoading] = useState(true);
  const [categories, setCategories] = useState<SchoolDocumentCategory[]>([]);
  const [documents, setDocuments] = useState<SchoolDocumentRecord[]>([]);
  const [examRefs, setExamRefs] = useState<ExamTimetableRef[]>([]);
  const [noticeRefs, setNoticeRefs] = useState<NoticeRef[]>([]);

  // Navigation & filters
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState<'ALL' | 'PDF' | 'WORD' | 'EXCEL' | 'IMAGE' | 'OTHER'>('ALL');
  const [sessionFilter, setSessionFilter] = useState<string>('ALL');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // Upload / Edit Document modal
  const [showDocModal, setShowDocModal] = useState(false);
  const [editingDoc, setEditingDoc] = useState<SchoolDocumentRecord | null>(null);
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docForm, setDocForm] = useState({
    categoryId: 'ADMISSION_FORMS',
    title: '',
    description: '',
    documentCode: '',
    academicYearName: '',
    version: '',
    isApproved: false,
  });
  const [savingDoc, setSavingDoc] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Category modal
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [editingCategory, setEditingCategory] = useState<SchoolDocumentCategory | null>(null);
  const [catForm, setCatForm] = useState<{ label: string; description: string; tone: DocumentCategoryTone }>({
    label: '',
    description: '',
    tone: 'sky',
  });
  const [savingCategory, setSavingCategory] = useState(false);

  // Delete dialogs
  const [deleteDocTarget, setDeleteDocTarget] = useState<SchoolDocumentRecord | null>(null);
  const [deleteCatTarget, setDeleteCatTarget] = useState<SchoolDocumentCategory | null>(null);
  const [moveTargetCatId, setMoveTargetCatId] = useState<string>('OTHER');

  // Preview modal
  const [previewDoc, setPreviewDoc] = useState<(PreviewableDocument & { docId: string; fileExists: boolean }) | null>(null);

  // Busy actions
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cats, docs, refs] = await Promise.all([
        apiCall(() => window.api.documents.listCategories()),
        apiCall(() => window.api.documents.list()),
        apiCall(() => window.api.documents.getSystemRefs(academicYear?.id)),
      ]);
      setCategories(cats || []);
      setDocuments(docs || []);
      setExamRefs(refs?.examTimetables || []);
      setNoticeRefs(refs?.notices || []);
    } catch (err) {
      showErrorRef.current(err instanceof Error ? err.message : 'Failed to load forms and documents');
    } finally {
      setLoading(false);
    }
  }, [academicYear?.id]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const categoryMap = useMemo(() => {
    const map = new Map<string, SchoolDocumentCategory>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const countByCategory = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const c of categories) counts[c.id] = 0;
    for (const d of documents) {
      counts[d.categoryId] = (counts[d.categoryId] || 0) + 1;
    }
    return counts;
  }, [categories, documents]);

  const missingFilesCount = useMemo(
    () => documents.filter((d) => !d.fileExists).length,
    [documents]
  );

  const savedTimetablesCount = useMemo(
    () => examRefs.filter((e) => e.hasSchedule).length,
    [examRefs]
  );

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return documents.filter((d) => {
      if (selectedCategoryId !== 'ALL' && d.categoryId !== selectedCategoryId) return false;
      if (formatFilter !== 'ALL' && getExtensionFormatGroup(d.extension) !== formatFilter) return false;
      if (sessionFilter !== 'ALL' && d.academicYearName !== sessionFilter) return false;
      if (q) {
        const catLabel = categoryMap.get(d.categoryId)?.label || '';
        const haystack = `${d.title} ${d.originalFileName} ${d.description} ${d.documentCode} ${d.academicYearName} ${catLabel}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [documents, selectedCategoryId, formatFilter, sessionFilter, searchQuery, categoryMap]);

  const activeCategory = selectedCategoryId !== 'ALL' ? categoryMap.get(selectedCategoryId) || null : null;

  const availableSessionOptions = useMemo(() => {
    const names = new Set<string>();
    for (const y of academicYears) names.add(y.name);
    for (const d of documents) if (d.academicYearName) names.add(d.academicYearName);
    return Array.from(names).map((name) => ({ value: name, label: name }));
  }, [academicYears, documents]);

  // ========== Document Upload / Update / Delete ==========

  const openUploadModal = (presetCategoryId?: string) => {
    setEditingDoc(null);
    setDocFile(null);
    setDocForm({
      categoryId:
        presetCategoryId ||
        (selectedCategoryId !== 'ALL' ? selectedCategoryId : 'ADMISSION_FORMS'),
      title: '',
      description: '',
      documentCode: '',
      academicYearName: academicYear?.name || '',
      version: '1.0',
      isApproved: false,
    });
    setShowDocModal(true);
  };

  const openEditModal = (doc: SchoolDocumentRecord) => {
    setEditingDoc(doc);
    setDocFile(null);
    setDocForm({
      categoryId: doc.categoryId,
      title: doc.title,
      description: doc.description,
      documentCode: doc.documentCode,
      academicYearName: doc.academicYearName,
      version: doc.version,
      isApproved: doc.isApproved,
    });
    setShowDocModal(true);
  };

  const validateAndAttachFile = (file: File) => {
    const ext = file.name.includes('.') ? `.${file.name.split('.').pop()!.toLowerCase()}` : '';
    if (!(ALLOWED_DOCUMENT_EXTENSIONS as readonly string[]).includes(ext)) {
      showError(
        `Unsupported format "${ext || 'unknown'}". Allowed: ${ALLOWED_DOCUMENT_EXTENSIONS.join(', ')}`
      );
      return;
    }
    if (file.size <= 0) {
      showError('Selected file is empty.');
      return;
    }
    if (file.size > MAX_SCHOOL_DOCUMENT_BYTES) {
      showError(`File exceeds ${Math.round(MAX_SCHOOL_DOCUMENT_BYTES / (1024 * 1024))} MB limit.`);
      return;
    }
    setDocFile(file);
    if (!docForm.title.trim()) {
      const autoTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      setDocForm((prev) => ({ ...prev, title: autoTitle }));
    }
  };

  const handleSaveDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDoc && !docFile) {
      showError('Please select a document file to upload.');
      return;
    }
    if (!docForm.title.trim()) {
      showError('Please enter a document title.');
      return;
    }
    setSavingDoc(true);
    try {
      if (editingDoc) {
        const replacementFile = docFile
          ? { buffer: await docFile.arrayBuffer(), filename: docFile.name }
          : undefined;
        await apiCall(() =>
          window.api.documents.update(editingDoc.id, {
            categoryId: docForm.categoryId,
            title: docForm.title.trim(),
            description: docForm.description.trim(),
            documentCode: docForm.documentCode.trim(),
            academicYearName: docForm.academicYearName.trim(),
            version: docForm.version.trim(),
            isApproved: docForm.isApproved,
            replacementFile,
          })
        );
        success('Document updated');
      } else if (docFile) {
        const buffer = await docFile.arrayBuffer();
        await apiCall(() =>
          window.api.documents.upload({
            buffer,
            filename: docFile.name,
            categoryId: docForm.categoryId,
            title: docForm.title.trim(),
            description: docForm.description.trim(),
            documentCode: docForm.documentCode.trim(),
            academicYearName: docForm.academicYearName.trim(),
            version: docForm.version.trim(),
            isApproved: docForm.isApproved,
          })
        );
        success('Document uploaded securely');
      }
      setShowDocModal(false);
      await loadAll();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to save document');
    } finally {
      setSavingDoc(false);
    }
  };

  const handleDeleteDocument = async () => {
    if (!deleteDocTarget) return;
    try {
      await apiCall(() => window.api.documents.delete(deleteDocTarget.id));
      success('Document removed');
      setDeleteDocTarget(null);
      await loadAll();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to delete document');
    }
  };

  const handleDownloadDocument = async (doc: SchoolDocumentRecord) => {
    if (!doc.fileExists) {
      showError('File is missing from local storage. Re-upload it before downloading.');
      return;
    }
    setBusyKey(`dl-${doc.id}`);
    try {
      const res = await apiCall(() => window.api.documents.download(doc.id));
      if (!res.canceled && res.savedPath) {
        success(`Downloaded "${res.fileName}" (${formatFileSize(res.sizeBytes)})`);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to download document');
    } finally {
      setBusyKey(null);
    }
  };

  const handleOpenExternal = async (docId: string) => {
    try {
      await apiCall(() => window.api.documents.open(docId));
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not open file in default app');
    }
  };

  const openPreview = (doc: SchoolDocumentRecord) => {
    if (!doc.fileExists) {
      showError('File is missing from local storage and cannot be previewed.');
      return;
    }
    setPreviewDoc({
      docId: doc.id,
      fileExists: doc.fileExists,
      name: doc.originalFileName,
      type: doc.extension.replace('.', '').toUpperCase() || 'DOC',
      docLabel: categoryMap.get(doc.categoryId)?.label || 'School Document',
      filePath: doc.filePath,
    });
  };

  const loadPreviewDataUrl = useCallback(async (doc: PreviewableDocument) => {
    const id = (doc as { docId?: string }).docId;
    if (!id) throw new Error('Missing document ID');
    return apiCall(() => window.api.documents.readDataUrl(id));
  }, []);

  // ========== Built-in Printable / Downloadable Templates ==========

  const handlePrintBlankAdmissionForm = async () => {
    setBusyKey('blank-adm-print');
    try {
      await printAdmissionFormHTML(
        {
          isBlank: true,
          sessionName: academicYear?.name || null,
        },
        schoolSettings as Record<string, string | boolean | null> | null
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to open print dialog');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadBlankAdmissionPdf = async () => {
    setBusyKey('blank-adm-pdf');
    try {
      const html = await buildAdmissionFormHTML(
        {
          isBlank: true,
          sessionName: academicYear?.name || null,
        },
        schoolSettings as Record<string, string | boolean | null> | null
      );
      const sessionSuffix = academicYear?.name ? `-${academicYear.name.replace(/[^a-zA-Z0-9-]+/g, '_')}` : '';
      const res = await apiCall(() =>
        window.api.documents.exportPdf(html, `CKCA-Admission-Form-Blank${sessionSuffix}.pdf`)
      );
      if (!res.canceled && res.savedPath) {
        success(`Saved "${res.fileName}" (${formatFileSize(res.sizeBytes)})`);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to export blank admission form PDF');
    } finally {
      setBusyKey(null);
    }
  };

  const handlePrintExamTimetable = async (exam: ExamTimetableRef) => {
    if (!exam.hasSchedule) {
      toast('No exam date sheet has been saved yet for this examination.', 'info');
      return;
    }
    setBusyKey(`exam-print-${exam.id}`);
    try {
      await printExamTimetableHTML(
        exam,
        schoolSettings as Record<string, string | boolean | null> | null
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to print timetable');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadExamTimetablePdf = async (exam: ExamTimetableRef) => {
    if (!exam.hasSchedule) {
      toast('No exam date sheet has been saved yet for this examination.', 'info');
      return;
    }
    setBusyKey(`exam-pdf-${exam.id}`);
    try {
      const html = await buildExamTimetableHTML(
        exam,
        schoolSettings as Record<string, string | boolean | null> | null
      );
      const safeSlug = exam.name.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '');
      const res = await apiCall(() =>
        window.api.documents.exportPdf(html, `Exam-Timetable-${safeSlug || 'Schedule'}.pdf`)
      );
      if (!res.canceled && res.savedPath) {
        success(`Saved "${res.fileName}" (${formatFileSize(res.sizeBytes)})`);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to export exam timetable PDF');
    } finally {
      setBusyKey(null);
    }
  };

  const handlePrintNotice = async (notice: NoticeRef) => {
    setBusyKey(`notice-print-${notice.id}`);
    try {
      await printNoticeSheetHTML(
        notice,
        schoolSettings as Record<string, string | boolean | null> | null
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to print notice');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadNoticePdf = async (notice: NoticeRef) => {
    setBusyKey(`notice-pdf-${notice.id}`);
    try {
      const html = await buildNoticeSheetHTML(
        notice,
        schoolSettings as Record<string, string | boolean | null> | null
      );
      const safeSlug = notice.title.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
      const res = await apiCall(() =>
        window.api.documents.exportPdf(html, `Notice-${safeSlug || 'Alert'}.pdf`)
      );
      if (!res.canceled && res.savedPath) {
        success(`Saved "${res.fileName}" (${formatFileSize(res.sizeBytes)})`);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to export notice PDF');
    } finally {
      setBusyKey(null);
    }
  };

  // ========== Custom Categories ==========

  const openAddCategoryModal = () => {
    setEditingCategory(null);
    setCatForm({ label: '', description: '', tone: 'sky' });
    setShowCategoryModal(true);
  };

  const openEditCategoryModal = (cat: SchoolDocumentCategory) => {
    setEditingCategory(cat);
    setCatForm({ label: cat.label, description: cat.description, tone: cat.tone });
    setShowCategoryModal(true);
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (catForm.label.trim().length < 2) {
      showError('Category name must be at least 2 characters.');
      return;
    }
    setSavingCategory(true);
    try {
      if (editingCategory) {
        await apiCall(() =>
          window.api.documents.updateCategory(editingCategory.id, {
            label: catForm.label.trim(),
            description: catForm.description.trim(),
            tone: catForm.tone,
          })
        );
        success('Category updated');
      } else {
        const created = await apiCall(() =>
          window.api.documents.createCategory({
            label: catForm.label.trim(),
            description: catForm.description.trim(),
            tone: catForm.tone,
          })
        );
        success(`Category "${created.label}" created`);
      }
      setShowCategoryModal(false);
      await loadAll();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to save category');
    } finally {
      setSavingCategory(false);
    }
  };

  const handleDeleteCategory = async () => {
    if (!deleteCatTarget) return;
    const docsCount = countByCategory[deleteCatTarget.id] || 0;
    try {
      await apiCall(() =>
        window.api.documents.deleteCategory(
          deleteCatTarget.id,
          docsCount > 0 ? moveTargetCatId : undefined
        )
      );
      success(
        docsCount > 0
          ? `Category removed and ${docsCount} document(s) moved safely`
          : 'Category removed'
      );
      if (selectedCategoryId === deleteCatTarget.id) {
        setSelectedCategoryId('ALL');
      }
      setDeleteCatTarget(null);
      await loadAll();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to delete category');
    }
  };

  if (loading && categories.length === 0) return <LoadingSpinner message="Loading Forms & Documents..." />;

  const showBlankAdmissionSection =
    selectedCategoryId === 'ALL' || selectedCategoryId === 'ADMISSION_FORMS';
  const showExamSchedulesSection = selectedCategoryId === 'EXAM_TIMETABLES';
  const showNoticeRefsSection = selectedCategoryId === 'NOTICES';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Forms & Documents"
        subtitle="Central hub for downloadable admission forms, exam timetables, notices, and school documents"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={loadAll} title="Refresh">
              <RefreshCw className="w-4 h-4" />
            </Button>
            {canCreate && (
              <Button variant="secondary" onClick={openAddCategoryModal}>
                <FolderPlus className="w-4 h-4" /> Add Category
              </Button>
            )}
            {canCreate && (
              <Button onClick={() => openUploadModal()}>
                <Upload className="w-4 h-4" /> Upload Document
              </Button>
            )}
          </div>
        }
      />

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard
          title="Uploaded Documents"
          value={documents.length}
          tone="purple"
          icon={<FileText className="w-6 h-6" />}
          trend={missingFilesCount > 0 ? `${missingFilesCount} missing file(s)` : 'All files verified'}
        />
        <StatCard
          title="Categories"
          value={categories.length}
          tone="sky"
          icon={<FolderOpen className="w-6 h-6" />}
          trend={`${categories.filter((c) => !c.isBuiltIn).length} custom`}
        />
        <StatCard
          title="Saved Exam Timetables"
          value={savedTimetablesCount}
          tone="mint"
          icon={<CalendarDays className="w-6 h-6" />}
          trend={`${examRefs.length} exam(s) in session`}
        />
        <StatCard
          title="System Notices / Alerts"
          value={noticeRefs.length}
          tone="peach"
          icon={<Bell className="w-6 h-6" />}
          trend="From Notifications module"
        />
      </div>

      {/* Missing files banner (honest alerting) */}
      {missingFilesCount > 0 && (
        <div className="flex items-start gap-3 p-4 rounded-2xl bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)] border border-subtle">
          <AlertTriangle className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <div className="text-sm">
            <p className="font-semibold">
              {missingFilesCount} document record(s) have missing files on local disk
            </p>
            <p className="opacity-90 mt-0.5">
              Downloads and previews are disabled for missing files. Use Edit to re-upload the file or delete the orphaned record.
            </p>
          </div>
        </div>
      )}

      {/* Extensible Category Navigation */}
      <div className="card p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink">Browse by Category</h2>
          {activeCategory && !activeCategory.isBuiltIn && (canUpdate || canDelete) && (
            <div className="flex items-center gap-1.5">
              {canUpdate && (
                <Button size="sm" variant="secondary" onClick={() => openEditCategoryModal(activeCategory)}>
                  <Pencil className="w-3.5 h-3.5" /> Edit Category
                </Button>
              )}
              {canDelete && (
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    setMoveTargetCatId('OTHER');
                    setDeleteCatTarget(activeCategory);
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete
                </Button>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSelectedCategoryId('ALL')}
            className={cn(
              'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors',
              selectedCategoryId === 'ALL'
                ? 'bg-primary text-white border-transparent shadow-sm'
                : 'bg-surface-muted text-ink-secondary border-subtle hover:bg-surface-hover hover:text-ink'
            )}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>All Documents</span>
            <span
              className={cn(
                'px-1.5 py-0.5 rounded-full text-[10px]',
                selectedCategoryId === 'ALL' ? 'bg-white/20 text-white' : 'bg-surface text-ink-muted'
              )}
            >
              {documents.length}
            </span>
          </button>

          {categories.map((cat) => {
            const Icon = getCategoryIcon(cat.id);
            const active = selectedCategoryId === cat.id;
            const count = countByCategory[cat.id] || 0;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategoryId(cat.id)}
                className={cn(
                  'inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors',
                  active
                    ? 'bg-primary text-white border-transparent shadow-sm'
                    : 'bg-surface-muted text-ink-secondary border-subtle hover:bg-surface-hover hover:text-ink'
                )}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{cat.label}</span>
                <span
                  className={cn(
                    'px-1.5 py-0.5 rounded-full text-[10px]',
                    active ? 'bg-white/20 text-white' : 'bg-surface text-ink-muted'
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {activeCategory && (
          <p className="text-xs text-ink-muted pt-1">
            {activeCategory.description || 'Custom document category.'}
            {!activeCategory.isBuiltIn && (
              <span className="ml-2 inline-block px-1.5 py-0.5 rounded bg-primary-soft text-primary text-[10px] font-semibold uppercase">
                Custom
              </span>
            )}
          </p>
        )}
      </div>

      {/* System Template: Blank A4 Admission Form (always grounded in existing app layout) */}
      {showBlankAdmissionSection && (
        <div className="card p-5 border-l-4 border-l-[var(--color-primary)]">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl pastel-rose flex items-center justify-center flex-shrink-0">
                <UserPlus className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-semibold text-ink">
                    Blank Student Admission Form (Manual Fill — A4)
                  </h3>
                  <Badge variant="info">System Template</Badge>
                </div>
                <p className="text-sm text-ink-muted mt-1 max-w-2xl">
                  Generated from the school&apos;s existing A4 print layout with school branding, Aadhaar &amp; mobile digit boxes, ruled address lines, document checklist, passport photo frame, and declaration signatures. Preserves A4 formatting for pen-and-paper completion.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
              <Button
                variant="secondary"
                loading={busyKey === 'blank-adm-print'}
                onClick={handlePrintBlankAdmissionForm}
              >
                <Printer className="w-4 h-4" /> Print Form (A4)
              </Button>
              <Button
                loading={busyKey === 'blank-adm-pdf'}
                onClick={handleDownloadBlankAdmissionPdf}
              >
                <Download className="w-4 h-4" /> Download PDF (A4)
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Search & Filter Toolbar for Uploaded Library */}
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-ink-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by title, filename, code, description..."
            className="input w-full pl-10"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={formatFilter}
            onChange={(e) => setFormatFilter(e.target.value as typeof formatFilter)}
            className="input h-10 text-sm w-36"
            aria-label="Filter by format"
          >
            <option value="ALL">All Formats</option>
            <option value="PDF">PDF</option>
            <option value="WORD">Word / Docs</option>
            <option value="EXCEL">Excel / CSV</option>
            <option value="IMAGE">Images</option>
            <option value="OTHER">Other</option>
          </select>

          <select
            value={sessionFilter}
            onChange={(e) => setSessionFilter(e.target.value)}
            className="input h-10 text-sm w-40"
            aria-label="Filter by session"
          >
            <option value="ALL">All Sessions</option>
            {availableSessionOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-xl border border-subtle bg-surface p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={cn(
                'p-2 rounded-lg transition-colors',
                viewMode === 'grid' ? 'bg-primary text-white' : 'text-ink-muted hover:text-ink'
              )}
              title="Grid view"
              aria-label="Grid view"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={cn(
                'p-2 rounded-lg transition-colors',
                viewMode === 'list' ? 'bg-primary text-white' : 'text-ink-muted hover:text-ink'
              )}
              title="List view"
              aria-label="List view"
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Uploaded Official Documents Section */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink">
            {activeCategory ? `${activeCategory.label} — Uploaded Files` : 'Uploaded School Documents'} ({filteredDocuments.length})
          </h2>
          {searchQuery || formatFilter !== 'ALL' || sessionFilter !== 'ALL' ? (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setFormatFilter('ALL');
                setSessionFilter('ALL');
              }}
              className="text-xs font-medium text-primary hover:underline"
            >
              Clear filters
            </button>
          ) : null}
        </div>

        {filteredDocuments.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<FolderOpen className="w-12 h-12 opacity-60" />}
              title={
                documents.length === 0
                  ? 'No uploaded school documents yet'
                  : activeCategory
                    ? `No files in "${activeCategory.label}"`
                    : 'No matching documents found'
              }
              description={
                selectedCategoryId === 'ADMISSION_FORMS'
                  ? 'No approved admission form files have been uploaded yet. Upload an approved PDF/DOCX file, or use the Blank A4 Admission Form template above.'
                  : documents.length === 0
                    ? 'Only approved school documents should be uploaded here (no sample or fabricated official documents are pre-loaded). Upload a PDF, Word, Excel, or image file to get started.'
                    : 'Try adjusting your search or filters, or upload a new document to this category.'
              }
              action={
                canCreate ? (
                  <Button onClick={() => openUploadModal()}>
                    <Upload className="w-4 h-4" /> Upload Document
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredDocuments.map((doc) => {
              const FileIcon = getFileIcon(doc.extension);
              const cat = categoryMap.get(doc.categoryId);
              const toneClass = TONE_BG[cat?.tone || 'sky'];
              return (
                <div
                  key={doc.id}
                  className={cn(
                    'card p-4 flex flex-col justify-between gap-4 transition-shadow hover:shadow-md',
                    !doc.fileExists && 'border border-[var(--status-warning-fg)]/40'
                  )}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className={cn('w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0', toneClass)}>
                        <FileIcon className="w-5 h-5" />
                      </div>
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {!doc.fileExists ? (
                          <Badge variant="danger">File Missing</Badge>
                        ) : doc.isApproved ? (
                          <Badge variant="success">Approved</Badge>
                        ) : (
                          <Badge variant="gray">Unverified</Badge>
                        )}
                        <span className="px-2 py-0.5 rounded-md bg-surface-muted text-ink-muted text-[10px] font-bold uppercase">
                          {doc.extension.replace('.', '') || 'FILE'}
                        </span>
                      </div>
                    </div>

                    <div>
                      <h3 className="font-semibold text-sm text-ink leading-snug line-clamp-2" title={doc.title}>
                        {doc.title}
                      </h3>
                      <p className="text-xs text-ink-muted truncate mt-0.5" title={doc.originalFileName}>
                        {doc.originalFileName}
                      </p>
                      {doc.description && (
                        <p className="text-xs text-ink-secondary mt-1.5 line-clamp-2">
                          {doc.description}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-muted">
                      <span>{cat?.label || doc.categoryId}</span>
                      <span>• {formatFileSize(doc.fileSize)}</span>
                      {doc.documentCode && <span className="font-mono">• {doc.documentCode}</span>}
                      {doc.version && <span>• v{doc.version}</span>}
                      {doc.academicYearName && <span>• {doc.academicYearName}</span>}
                      <span>• {formatDate(doc.uploadedAt)}</span>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-subtle flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        disabled={!doc.fileExists}
                        loading={busyKey === `dl-${doc.id}`}
                        onClick={() => handleDownloadDocument(doc)}
                        title={doc.fileExists ? 'Download preserving original format' : 'File missing on disk'}
                      >
                        <Download className="w-3.5 h-3.5" /> Download
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!doc.fileExists}
                        onClick={() => openPreview(doc)}
                        title="Preview"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!doc.fileExists}
                        onClick={() => handleOpenExternal(doc.id)}
                        title="Open in default app"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                    <div className="flex items-center gap-1">
                      {canUpdate && (
                        <button
                          type="button"
                          onClick={() => openEditModal(doc)}
                          className="p-1.5 rounded-lg text-ink-muted hover:text-primary hover:bg-surface-hover"
                          title="Edit metadata or replace file"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => setDeleteDocTarget(doc)}
                          className="p-1.5 rounded-lg text-ink-muted hover:text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)]"
                          title="Delete document"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="table-shell overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="table-head">
                <tr>
                  <th className="text-left p-3.5">Document</th>
                  <th className="text-left p-3.5">Category</th>
                  <th className="text-left p-3.5">Format / Size</th>
                  <th className="text-left p-3.5">Session</th>
                  <th className="text-left p-3.5">Status</th>
                  <th className="text-left p-3.5">Uploaded</th>
                  <th className="text-right p-3.5">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredDocuments.map((doc) => {
                  const FileIcon = getFileIcon(doc.extension);
                  const cat = categoryMap.get(doc.categoryId);
                  return (
                    <tr key={doc.id} className="table-row">
                      <td className="p-3.5">
                        <div className="flex items-center gap-3">
                          <div className={cn('w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0', TONE_BG[cat?.tone || 'sky'])}>
                            <FileIcon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-ink truncate max-w-xs">{doc.title}</p>
                            <p className="text-xs text-ink-muted truncate max-w-xs">{doc.originalFileName}</p>
                          </div>
                        </div>
                      </td>
                      <td className="p-3.5 text-ink-secondary">{cat?.label || doc.categoryId}</td>
                      <td className="p-3.5 text-ink-secondary whitespace-nowrap">
                        <span className="font-mono text-xs uppercase">{doc.extension.replace('.', '') || 'FILE'}</span>
                        <span className="text-ink-muted"> • {formatFileSize(doc.fileSize)}</span>
                      </td>
                      <td className="p-3.5 text-ink-secondary">{doc.academicYearName || '-'}</td>
                      <td className="p-3.5">
                        {!doc.fileExists ? (
                          <Badge variant="danger">File Missing</Badge>
                        ) : doc.isApproved ? (
                          <Badge variant="success">Approved</Badge>
                        ) : (
                          <Badge variant="gray">Unverified</Badge>
                        )}
                      </td>
                      <td className="p-3.5 text-ink-muted whitespace-nowrap">{formatDate(doc.uploadedAt)}</td>
                      <td className="p-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="sm"
                            disabled={!doc.fileExists}
                            loading={busyKey === `dl-${doc.id}`}
                            onClick={() => handleDownloadDocument(doc)}
                          >
                            <Download className="w-3.5 h-3.5" /> Download
                          </Button>
                          <button
                            type="button"
                            disabled={!doc.fileExists}
                            onClick={() => openPreview(doc)}
                            className="p-1.5 rounded-lg text-ink-muted hover:text-primary hover:bg-surface-hover disabled:opacity-40"
                            title="Preview"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {canUpdate && (
                            <button
                              type="button"
                              onClick={() => openEditModal(doc)}
                              className="p-1.5 rounded-lg text-ink-muted hover:text-primary hover:bg-surface-hover"
                              title="Edit"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setDeleteDocTarget(doc)}
                              className="p-1.5 rounded-lg text-ink-muted hover:text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)]"
                              title="Delete"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Live Exam Timetables Reference Section (from real Exam records) */}
      {showExamSchedulesSection && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-ink">
                Live Examination Schedules ({examRefs.length})
              </h2>
              <p className="text-xs text-ink-muted">
                Pulled directly from Examinations module for {academicYear?.name || 'current session'}. Only exams with saved date sheets can be exported.
              </p>
            </div>
            {can('exams', 'read') && (
              <Button variant="secondary" size="sm" onClick={() => navigate('/examinations')}>
                Open Examinations
              </Button>
            )}
          </div>

          {examRefs.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={<CalendarDays className="w-10 h-10 opacity-60" />}
                title="No examinations scheduled for this session"
                description="Once exams and date sheets are created in Examinations, they will appear here for printing and PDF download."
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {examRefs.map((exam) => (
                <div key={exam.id} className="card p-4 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-semibold text-ink">{exam.name}</h3>
                      {exam.hasSchedule ? (
                        <Badge variant="success">Date Sheet Ready</Badge>
                      ) : (
                        <Badge variant="warning">Schedule Not Set</Badge>
                      )}
                    </div>
                    <p className="text-xs text-ink-muted mt-1">
                      Class {exam.className || '-'} • {exam.academicYearName || '-'}
                    </p>
                    <p className="text-xs text-ink-secondary mt-1">
                      {formatDate(exam.startDate)} — {formatDate(exam.endDate)}
                      {exam.hasSchedule && ` • ${exam.schedule.length} subject(s)`}
                    </p>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-3 border-t border-subtle">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!exam.hasSchedule}
                      loading={busyKey === `exam-print-${exam.id}`}
                      onClick={() => handlePrintExamTimetable(exam)}
                    >
                      <Printer className="w-3.5 h-3.5" /> Print
                    </Button>
                    <Button
                      size="sm"
                      disabled={!exam.hasSchedule}
                      loading={busyKey === `exam-pdf-${exam.id}`}
                      onClick={() => handleDownloadExamTimetablePdf(exam)}
                    >
                      <Download className="w-3.5 h-3.5" /> Download PDF
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Live System Notices Reference Section (from real Notification records) */}
      {showNoticeRefsSection && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-ink">
                System Notices &amp; Alerts ({noticeRefs.length})
              </h2>
              <p className="text-xs text-ink-muted">
                Read-only feed from the Notifications module. Upload approved circular PDFs/DOCX above to distribute official signed notices.
              </p>
            </div>
            {can('notifications', 'read') && (
              <Button variant="secondary" size="sm" onClick={() => navigate('/notifications')}>
                Open Notifications
              </Button>
            )}
          </div>

          {noticeRefs.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={<Bell className="w-10 h-10 opacity-60" />}
                title="No system notices or alerts recorded"
                description="Official notice files can be uploaded above. System alerts created in the app will also appear here automatically."
              />
            </div>
          ) : (
            <div className="space-y-2.5">
              {noticeRefs.map((notice) => (
                <div key={notice.id} className="card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold text-sm text-ink truncate">{notice.title}</h3>
                      <Badge variant={notice.type === 'WARNING' ? 'warning' : notice.type === 'ERROR' ? 'danger' : 'info'}>
                        {notice.type}
                      </Badge>
                    </div>
                    <p className="text-xs text-ink-secondary mt-1 line-clamp-2">{notice.message}</p>
                    <p className="text-[11px] text-ink-muted mt-1">{formatDate(notice.createdAt)}</p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={busyKey === `notice-print-${notice.id}`}
                      onClick={() => handlePrintNotice(notice)}
                    >
                      <Printer className="w-3.5 h-3.5" /> Print
                    </Button>
                    <Button
                      size="sm"
                      loading={busyKey === `notice-pdf-${notice.id}`}
                      onClick={() => handleDownloadNoticePdf(notice)}
                    >
                      <Download className="w-3.5 h-3.5" /> PDF
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Upload / Edit Document Modal */}
      <Modal
        isOpen={showDocModal}
        onClose={() => setShowDocModal(false)}
        title={editingDoc ? 'Edit Document' : 'Upload School Document'}
        size="lg"
      >
        <form onSubmit={handleSaveDocument} className="space-y-4">
          {/* Drag-and-drop / File picker */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) validateAndAttachFile(file);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={cn(
              'border-2 border-dashed rounded-2xl p-5 text-center cursor-pointer transition-colors',
              dragging
                ? 'border-primary bg-primary-soft'
                : 'border-subtle bg-surface-muted hover:border-primary'
            )}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={ALLOWED_DOCUMENT_EXTENSIONS.join(',')}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) validateAndAttachFile(file);
                e.target.value = '';
              }}
            />
            {docFile ? (
              <div className="flex items-center justify-center gap-2 text-ink">
                <CheckCircle2 className="w-5 h-5 text-[var(--status-success-fg)]" />
                <span className="font-semibold text-sm">{docFile.name}</span>
                <span className="text-xs text-ink-muted">({formatFileSize(docFile.size)})</span>
              </div>
            ) : (
              <div className="space-y-1">
                <Upload className="w-6 h-6 text-primary mx-auto" />
                <p className="text-sm font-medium text-ink">
                  {editingDoc
                    ? 'Click or drop a file to replace the existing file (optional)'
                    : 'Click to browse or drag & drop a file here'}
                </p>
                <p className="text-xs text-ink-muted">
                  Original formatting is preserved byte-for-byte. Allowed: PDF, Word, Excel, PowerPoint, ODT, CSV, TXT, PNG, JPG, WEBP (max 20 MB).
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Document Title *"
              required
              placeholder="e.g. Admission Form 2026-27"
              value={docForm.title}
              onChange={(e) => setDocForm((p) => ({ ...p, title: e.target.value }))}
            />
            <Select
              label="Category *"
              options={categories.map((c) => ({ value: c.id, label: c.label }))}
              value={docForm.categoryId}
              onChange={(e) => setDocForm((p) => ({ ...p, categoryId: e.target.value }))}
            />
            <Input
              label="Document Code"
              placeholder="e.g. ADM-FORM-01"
              value={docForm.documentCode}
              onChange={(e) => setDocForm((p) => ({ ...p, documentCode: e.target.value }))}
            />
            <Input
              label="Version"
              placeholder="e.g. 1.0"
              value={docForm.version}
              onChange={(e) => setDocForm((p) => ({ ...p, version: e.target.value }))}
            />
            <Select
              label="Academic Session"
              placeholder="All / General"
              options={academicYears.map((y) => ({ value: y.name, label: y.name }))}
              value={docForm.academicYearName}
              onChange={(e) => setDocForm((p) => ({ ...p, academicYearName: e.target.value }))}
            />
            <div className="flex items-end pb-2">
              <label className="inline-flex items-center gap-2 text-sm text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={docForm.isApproved}
                  onChange={(e) => setDocForm((p) => ({ ...p, isApproved: e.target.checked }))}
                  className="table-checkbox"
                />
                <span>Mark as officially approved document</span>
              </label>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-ink-secondary mb-1">Description / Notes</label>
            <textarea
              rows={3}
              value={docForm.description}
              onChange={(e) => setDocForm((p) => ({ ...p, description: e.target.value }))}
              placeholder="Optional instructions for filling or distributing this document..."
              className="input w-full"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-subtle">
            <Button type="button" variant="secondary" onClick={() => setShowDocModal(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={savingDoc}>
              {editingDoc ? 'Save Changes' : 'Upload Document'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add / Edit Category Modal */}
      <Modal
        isOpen={showCategoryModal}
        onClose={() => setShowCategoryModal(false)}
        title={editingCategory ? 'Edit Category' : 'Add Document Category'}
        size="md"
      >
        <form onSubmit={handleSaveCategory} className="space-y-4">
          <Input
            label="Category Name *"
            required
            placeholder="e.g. Transport Forms, Consent Letters"
            value={catForm.label}
            onChange={(e) => setCatForm((p) => ({ ...p, label: e.target.value }))}
          />
          <div>
            <label className="block text-sm font-medium text-ink-secondary mb-1">Description</label>
            <textarea
              rows={2}
              value={catForm.description}
              onChange={(e) => setCatForm((p) => ({ ...p, description: e.target.value }))}
              placeholder="Short description of documents stored here..."
              className="input w-full"
            />
          </div>
          <Select
            label="Color Accent"
            options={TONE_OPTIONS}
            value={catForm.tone}
            onChange={(e) => setCatForm((p) => ({ ...p, tone: e.target.value as DocumentCategoryTone }))}
          />
          <div className="flex justify-end gap-2 pt-3 border-t border-subtle">
            <Button type="button" variant="secondary" onClick={() => setShowCategoryModal(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={savingCategory}>
              {editingCategory ? 'Save Category' : 'Create Category'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Preview Modal using scoped documents IPC */}
      <DocumentPreviewModal
        doc={previewDoc}
        onClose={() => setPreviewDoc(null)}
        loadDataUrl={loadPreviewDataUrl}
        onDownload={(d) => {
          const found = documents.find((item) => item.id === (d as { docId?: string }).docId);
          if (found) handleDownloadDocument(found);
        }}
        onOpenExternal={(d) => {
          const id = (d as { docId?: string }).docId;
          if (id) handleOpenExternal(id);
        }}
      />

      {/* Delete Document Confirmation */}
      <ConfirmDialog
        isOpen={Boolean(deleteDocTarget)}
        onClose={() => setDeleteDocTarget(null)}
        onConfirm={handleDeleteDocument}
        title="Delete School Document"
        message={
          deleteDocTarget
            ? `Are you sure you want to permanently remove "${deleteDocTarget.title}" (${deleteDocTarget.originalFileName})?`
            : ''
        }
      />

      {/* Delete Custom Category Confirmation (safe move if non-empty) */}
      <Modal
        isOpen={Boolean(deleteCatTarget)}
        onClose={() => setDeleteCatTarget(null)}
        title="Delete Custom Category"
        size="md"
      >
        {deleteCatTarget && (
          <div className="space-y-4">
            <p className="text-sm text-ink-secondary">
              Delete custom category <strong>{deleteCatTarget.label}</strong>?
            </p>
            {(countByCategory[deleteCatTarget.id] || 0) > 0 && (
              <div className="space-y-2 p-3 rounded-xl bg-surface-muted border border-subtle">
                <p className="text-xs text-[var(--status-warning-fg)] font-semibold">
                  This category contains {countByCategory[deleteCatTarget.id]} document(s). Choose where to move them safely:
                </p>
                <Select
                  label="Move documents to"
                  options={categories
                    .filter((c) => c.id !== deleteCatTarget.id)
                    .map((c) => ({ value: c.id, label: c.label }))}
                  value={moveTargetCatId}
                  onChange={(e) => setMoveTargetCatId(e.target.value)}
                />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setDeleteCatTarget(null)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={handleDeleteCategory}>
                Delete Category
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
