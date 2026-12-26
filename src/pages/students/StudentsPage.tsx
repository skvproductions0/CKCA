import { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Search, MoreVertical, Eye, Trash2, Users, Archive, Printer, IdCard, FileSpreadsheet } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner, EmptyState, Badge, Pagination, NameAvatar, TableCheckbox } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Select';
import { TypeConfirmDialog } from '../../components/ui/Modal';
import { StudentIdCardModal } from '../../components/students/StudentIdCardModal';
import { ExcelImportModal } from '../../components/import/ExcelImportModal';
import { formatCurrency, apiCall } from '../../utils/helpers';
import { printUnpaidStudentsReport, UnpaidClassGroupPDF, StudentIDCardData } from '../../utils/pdf';
import { Student } from '../../types';

/* ── 3-dot action menu per row ─────────────────────────────────────────── */
function RowMenu({ onView, onDelete }: {
  onView: () => void;
  onDelete?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    if (open) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={e => { e.stopPropagation(); setOpen(v => !v); }}
        className="p-1.5 rounded-lg hover:bg-surface-hover transition-colors"
        title="Actions"
      >
        <MoreVertical className="w-4 h-4 text-ink-muted" />
      </button>

      {open && (
        <div className="absolute right-0 top-8 z-30 w-40 bg-surface border border-subtle rounded-xl shadow-xl py-1 animate-in fade-in slide-in-from-top-2 duration-150">
          <button
            onClick={() => { setOpen(false); onView(); }}
            className="flex items-center gap-2.5 w-full px-3.5 py-2 text-sm text-ink-secondary hover:bg-surface-hover transition-colors"
          >
            <Eye className="w-3.5 h-3.5 text-primary" />
            View Details
          </button>
          {onDelete && (
            <>
              <div className="h-px bg-surface-muted mx-2 my-0.5" />
              <button
                onClick={() => { setOpen(false); onDelete(); }}
                className="flex items-center gap-2.5 w-full px-3.5 py-2 text-sm text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

interface ClassOption {
  id: string;
  name: string;
  numericOrder?: number;
  sections?: { id: string; name: string }[];
}

/* ── Main page ─────────────────────────────────────────────────────────── */
export default function StudentsPage() {
  const { academicYear, schoolSettings } = useApp();
  const { can } = useAuth();
  const { success, error: showError } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState(() => searchParams.get('classId') || '');
  const [feeFilter, setFeeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [deleteStudent, setDeleteStudent] = useState<Student | null>(null);
  const [permanentDeleteMode, setPermanentDeleteMode] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);
  const [idCardStudents, setIdCardStudents] = useState<StudentIDCardData[] | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);

  const toggleSelect = (rowId: string) =>
    setSelectedIds((prev) => (prev.includes(rowId) ? prev.filter((x) => x !== rowId) : [...prev, rowId]));
  const toggleSelectAll = () =>
    setSelectedIds(selectedIds.length === students.length && students.length > 0 ? [] : students.map((s) => s.id));

  useEffect(() => { loadClasses(); }, []);
  useEffect(() => { loadStudents(); }, [search, classFilter, feeFilter, statusFilter, page, academicYear?.id]);

  const loadClasses = async () => {
    try {
      const data = await apiCall(() => window.api.classes.list());
      setClasses((data as ClassOption[]));
    } catch { /* ignore */ }
  };

  const buildClassGroupsFromStudents = (list: Student[]): UnpaidClassGroupPDF[] => {
    const classOrderMap = new Map<string, number>();
    classes.forEach((c, idx) => classOrderMap.set(c.id, c.numericOrder ?? idx + 1));

    const grouped = new Map<string, { sortOrder: number; label: string; items: Student[] }>();
    for (const st of list) {
      const clsId = st.class?.id || st.classId || 'UNASSIGNED';
      const rawName = st.class?.name?.trim();
      const label = rawName
        ? `Class ${rawName.replace(/^(class\s+)+/i, '') || rawName}`
        : 'Unassigned Class';
      const sortOrder = st.class?.numericOrder ?? classOrderMap.get(clsId) ?? 9999;

      if (!grouped.has(clsId)) {
        grouped.set(clsId, { sortOrder, label, items: [] });
      }
      grouped.get(clsId)!.items.push(st);
    }

    return Array.from(grouped.values())
      .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label))
      .map((grp) => ({
        className: grp.label,
        students: grp.items
          .sort((a, b) => {
            const secCmp = (a.section?.name || '').localeCompare(b.section?.name || '');
            if (secCmp !== 0) return secCmp;
            const rA = Number(a.rollNumber);
            const rB = Number(b.rollNumber);
            if (!Number.isNaN(rA) && !Number.isNaN(rB) && rA !== rB) return rA - rB;
            const rollCmp = (a.rollNumber || '').localeCompare(b.rollNumber || '');
            if (rollCmp !== 0) return rollCmp;
            return a.name.localeCompare(b.name);
          })
          .map((s) => ({
            rollNumber: s.rollNumber,
            admissionNumber: s.admissionNumber,
            name: s.name,
            fatherName: s.fatherName,
            sectionName: s.section?.name,
            phone: s.phone || s.fatherMobile,
            totalFeePaise: s.totalFeePaise ?? (s.pendingFeePaise || 0),
            paidFeePaise: s.paidFeePaise ?? 0,
            pendingFeePaise: s.pendingFeePaise || 0,
            hasFeeRecord: s.hasFeeRecord ?? ((s.pendingFeePaise || 0) > 0),
          })),
      }));
  };

  const handlePrintList = async () => {
    setExporting(true);
    try {
      let targetStudents: Student[];
      if (selectedIds.length > 0) {
        targetStudents = students.filter(s => selectedIds.includes(s.id));
      } else {
        const res = await apiCall(() => window.api.students.list({
          search,
          classId: classFilter || undefined,
          feeStatus: feeFilter || undefined,
          status: statusFilter || undefined,
          academicYearId: academicYear?.id,
          page: 1,
          limit: 5000,
        })) as { students: Student[] };
        targetStudents = res.students || [];
      }

      if (targetStudents.length === 0) {
        showError('No matching students to export for the current filters.');
        return;
      }

      const groups = buildClassGroupsFromStudents(targetStudents);
      const selectedClass = classes.find(c => c.id === classFilter);
      const clsLabel = selectedClass
        ? `Class ${selectedClass.name.replace(/^(class\s+)+/i, '') || selectedClass.name}`
        : 'All Classes (Class-wise)';
      const feeLabel =
        feeFilter === 'pending'
          ? 'Pending / Unpaid Fees'
          : feeFilter === 'unpaid'
            ? 'Unpaid Only (Rs. 0 Paid)'
            : feeFilter === 'partial'
              ? 'Partial Fee Due'
              : feeFilter === 'paid'
                ? 'Paid Fees'
                : 'All Fee Statuses';
      const subtitle = `Session: ${academicYear?.name || 'All'} | ${clsLabel} | ${feeLabel}${selectedIds.length > 0 ? ` | Selected (${selectedIds.length})` : ''}`;
      const reportTitle =
        feeFilter === 'pending' || feeFilter === 'unpaid' || feeFilter === 'partial'
          ? 'Class-wise Unpaid / Pending Fees Report'
          : 'Class-wise Students Fee Report';

      printUnpaidStudentsReport(groups, schoolSettings, subtitle, reportTitle);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to prepare report');
    } finally {
      setExporting(false);
    }
  };

  const handleOpenIdCards = async () => {
    setExporting(true);
    try {
      let targetStudents: Student[];
      if (selectedIds.length > 0) {
        targetStudents = students.filter(s => selectedIds.includes(s.id));
      } else {
        const res = await apiCall(() => window.api.students.list({
          search,
          classId: classFilter || undefined,
          feeStatus: feeFilter || undefined,
          status: statusFilter || undefined,
          academicYearId: academicYear?.id,
          page: 1,
          limit: 5000,
        })) as { students: Student[] };
        targetStudents = res.students || [];
      }

      if (targetStudents.length === 0) {
        showError('No matching students found for ID cards.');
        return;
      }

      setIdCardStudents(
        targetStudents.map((s) => ({
          id: s.id,
          name: s.name,
          admissionNumber: s.admissionNumber,
          studentId: s.studentId,
          rollNumber: s.rollNumber || null,
          fatherName: s.fatherName || null,
          dateOfBirth: s.dateOfBirth || null,
          bloodGroup: s.bloodGroup || null,
          phone: s.phone || null,
          fatherMobile: s.fatherMobile || null,
          address: s.address || null,
          photoPath: s.photoPath || null,
          className: s.class?.name || null,
          sectionName: s.section?.name || null,
          sessionName: s.academicYear?.name || academicYear?.name || null,
        }))
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to prepare student ID cards');
    } finally {
      setExporting(false);
    }
  };

  const loadStudents = async () => {
    setLoading(true);
    try {
      const result = await apiCall(() => window.api.students.list({
        search,
        classId: classFilter || undefined,
        feeStatus: feeFilter || undefined,
        status: statusFilter || undefined,
        academicYearId: academicYear?.id,
        page,
        limit: 20,
      })) as { students: Student[]; totalPages: number };
      setStudents(result.students);
      setTotalPages(result.totalPages);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load students');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteStudent) return;
    setDeleting(true);
    try {
      if (permanentDeleteMode) {
        await apiCall(() => window.api.students.permanentDelete(deleteStudent.id));
        success(`${deleteStudent.name} and all linked records deleted permanently`);
      } else {
        await apiCall(() => window.api.students.archive(deleteStudent.id));
        success('Student moved to Recycle Bin successfully');
      }
      setDeleteStudent(null);
      loadStudents();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to delete');
    } finally {
      setDeleting(false);
    }
  };

  const renderStatusBadge = (status?: string) => {
    switch (status) {
      case 'ACTIVE':
        return <Badge variant="success">Active</Badge>;
      case 'INACTIVE':
        return <Badge variant="danger">Inactive</Badge>;
      case 'TRANSFERRED':
        return <Badge variant="warning">Transferred</Badge>;
      case 'GRADUATED':
        return <Badge variant="info">Graduated</Badge>;
      default:
        return <Badge variant="gray">{status || 'Active'}</Badge>;
    }
  };

  return (
    <div>
      <PageHeader
        title="Students"
        subtitle="Manage student records"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              disabled={loading || exporting}
              onClick={handleOpenIdCards}
              title="Preview, download or print ID cards for selected/filtered students"
            >
              <IdCard className="w-4 h-4 text-primary" />
              ID Cards{selectedIds.length > 0 ? ` (${selectedIds.length})` : ''}
            </Button>
            <Button
              variant="secondary"
              disabled={loading || exporting}
              onClick={handlePrintList}
              title="Print class-wise list matching current filters"
            >
              <Printer className="w-4 h-4 text-primary" />
              Print List
            </Button>
            {(can('students', 'update') || can('students', 'delete')) && (
              <Button variant="secondary" onClick={() => navigate('/students/deleted')}>
                <Archive className="w-4 h-4 text-[var(--status-warning-fg)]" />
                Recycle Bin
              </Button>
            )}
            {can('students', 'create') && (
              <>
                <Button variant="secondary" onClick={() => setShowImportModal(true)}>
                  <FileSpreadsheet className="w-4 h-4 text-emerald-500" />
                  Import Excel
                </Button>
                <Button onClick={() => navigate('/students/add')}>
                  <Plus className="w-4 h-4" /> Add Student
                </Button>
              </>
            )}
          </div>
        }
      />

      <div className="card p-4 mb-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
          <div className="sm:col-span-2 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-muted" />
            <input
              className="input pl-10"
              placeholder="Search by name, admission no, phone..."
              value={search}
              onChange={e => { setSearch(e.target.value); setPage(1); }}
            />
          </div>
          <Select placeholder="All Classes" options={classes.map(c => ({ value: c.id, label: `Class ${c.name}` }))} value={classFilter} onChange={e => { setClassFilter(e.target.value); setPage(1); }} />
          <Select
            placeholder="Fee Status"
            options={[
              { value: 'paid', label: 'Paid' },
              { value: 'partial', label: 'Partial' },
              { value: 'pending', label: 'Pending / Unpaid' },
              { value: 'unpaid', label: 'Not Paid (₹0 Paid)' },
            ]}
            value={feeFilter}
            onChange={e => { setFeeFilter(e.target.value); setPage(1); }}
          />
          <Select
            placeholder="All Statuses"
            options={[
              { value: 'ACTIVE', label: 'Active' },
              { value: 'INACTIVE', label: 'Inactive' },
              { value: 'TRANSFERRED', label: 'Transferred' },
              { value: 'GRADUATED', label: 'Graduated' },
            ]}
            value={statusFilter}
            onChange={e => { setStatusFilter(e.target.value); setPage(1); }}
          />
        </div>
      </div>

      <div className="card overflow-hidden">
        {loading ? <LoadingSpinner /> : students.length === 0 ? (
          <EmptyState title="No students found" description="Add your first student or clear filters" icon={<Users className="w-12 h-12" />} action={can('students', 'create') ? <Button onClick={() => navigate('/students/add')}><Plus className="w-4 h-4" /> Add Student</Button> : undefined} />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="table-head">
                  <tr>
                    <th className="w-11 p-4">
                      <TableCheckbox
                        checked={students.length > 0 && selectedIds.length === students.length}
                        onChange={toggleSelectAll}
                        ariaLabel="Select all students"
                      />
                    </th>
                    <th className="text-left p-4 font-semibold">Admission No</th>
                    <th className="text-left p-4 font-semibold">Student</th>
                    <th className="text-left p-4 font-semibold">Class</th>
                    <th className="text-left p-4 font-semibold">Section</th>
                    <th className="text-left p-4 font-semibold">Phone</th>
                    <th className="text-left p-4 font-semibold">Fees</th>
                    <th className="text-left p-4 font-semibold">Status</th>
                    <th className="text-right p-4 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((student) => {
                    const isSelected = selectedIds.includes(student.id);
                    return (
                      <tr key={student.id} className={`table-row ${isSelected ? 'table-row-selected' : ''}`}>
                        <td className="p-4">
                          <TableCheckbox
                            checked={isSelected}
                            onChange={() => toggleSelect(student.id)}
                            ariaLabel={`Select ${student.name}`}
                          />
                        </td>
                        <td className="p-4 font-mono text-xs text-ink-secondary">
                          <div>{student.admissionNumber}</div>
                          {student.rollNumber && (
                            <div className="text-[11px] text-ink-muted">Roll: {student.rollNumber}</div>
                          )}
                        </td>
                        <td className="p-4">
                          <div className="flex items-center gap-3">
                            <NameAvatar name={student.name} photoPath={student.photoPath} tone="purple" />
                            <div>
                              <p className="font-semibold text-ink">{student.name}</p>
                              <p className="text-xs text-ink-muted">{student.fatherName}</p>
                            </div>
                          </div>
                        </td>
                        <td className="p-4">{student.class?.name ? `Class ${student.class.name}` : '-'}</td>
                        <td className="p-4">{student.section?.name || '-'}</td>
                        <td className="p-4">{student.phone || '-'}</td>
                        <td className="p-4">
                          {student.hasFeeRecord === false ? (
                            <Badge variant="gray">No Fee Set</Badge>
                          ) : (student.pendingFeePaise || 0) > 0 ? (
                            <Badge variant={student.paidFeePaise === 0 ? 'danger' : 'warning'}>
                              {formatCurrency(student.pendingFeePaise || 0)} due
                            </Badge>
                          ) : (
                            <Badge variant="success">Paid</Badge>
                          )}
                        </td>
                        <td className="p-4">{renderStatusBadge(student.status)}</td>
                        <td className="p-4">
                          <div className="flex items-center justify-end">
                            <RowMenu
                              onView={() => navigate(`/students/${student.id}`)}
                              onDelete={can('students', 'delete') ? () => setDeleteStudent(student) : undefined}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="p-4"><Pagination page={page} totalPages={totalPages} onPageChange={setPage} /></div>
          </>
        )}
      </div>

      <StudentIdCardModal
        isOpen={Boolean(idCardStudents)}
        onClose={() => setIdCardStudents(null)}
        students={idCardStudents || []}
        schoolSettings={schoolSettings}
        sessionName={academicYear?.name}
      />

      <ExcelImportModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        kind="students"
        onImported={() => {
          loadClasses();
          loadStudents();
        }}
      />

      {/* Type-to-confirm delete dialog */}
      <TypeConfirmDialog
        isOpen={!!deleteStudent}
        onClose={() => setDeleteStudent(null)}
        onConfirm={handleDelete}
        title={permanentDeleteMode ? 'Delete Student & All Data' : 'Move Student to Recycle Bin'}
        message={
          permanentDeleteMode
            ? `This will permanently delete ${deleteStudent?.name}'s complete record — fees, payments, attendance, results, admissions, and documents. This action cannot be undone.`
            : `This will remove ${deleteStudent?.name} from the active student list and move them to the Recycle Bin.`
        }
        requiredText={deleteStudent?.name ?? ''}
        confirmText={permanentDeleteMode ? 'Delete All Data Permanently' : 'Move to Recycle Bin'}
        loading={deleting}
      >
        <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[var(--status-danger-bg)] border border-subtle text-xs cursor-pointer">
          <input
            type="checkbox"
            checked={permanentDeleteMode}
            onChange={(e) => setPermanentDeleteMode(e.target.checked)}
            className="mt-0.5 rounded border-subtle text-[var(--status-danger-fg)] focus:ring-[var(--status-danger-fg)]"
          />
          <span className="text-[var(--status-danger-fg)]">
            <strong>Permanently delete all linked data</strong> (fees, payments, attendance, results, admissions, documents). Uncheck to move to Recycle Bin instead.
          </span>
        </label>
      </TypeConfirmDialog>
    </div>
  );
}
