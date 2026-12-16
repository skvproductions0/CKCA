import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Search, MoreVertical, Eye, Trash2, Users, Archive, Printer, FileDown } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner, EmptyState, Badge, Pagination, NameAvatar, TableCheckbox } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Select';
import { Modal, TypeConfirmDialog } from '../../components/ui/Modal';
import { formatCurrency, apiCall } from '../../utils/helpers';
import { generateUnpaidStudentsPDF, printUnpaidStudentsReport, UnpaidClassGroupPDF } from '../../utils/pdf';
import { Student } from '../../types';

/* ── 3-dot action menu per row ─────────────────────────────────────────── */
function RowMenu({ onView, onDelete }: {
  onView: () => void;
  onDelete: () => void;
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
          <div className="h-px bg-surface-muted mx-2 my-0.5" />
          <button
            onClick={() => { setOpen(false); onDelete(); }}
            className="flex items-center gap-2.5 w-full px-3.5 py-2 text-sm text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete
          </button>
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
  const { academicYear, academicYears, schoolSettings } = useApp();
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

  // Class-wise Unpaid Fees Report modal state
  const [showUnpaidModal, setShowUnpaidModal] = useState(false);
  const [unpaidClassId, setUnpaidClassId] = useState('');
  const [unpaidSectionId, setUnpaidSectionId] = useState('');
  const [unpaidYearId, setUnpaidYearId] = useState('');
  const [unpaidMode, setUnpaidMode] = useState<'all_due' | 'zero_paid' | 'include_unassigned'>('all_due');
  const [unpaidLoading, setUnpaidLoading] = useState(false);
  const [unpaidStudentsRaw, setUnpaidStudentsRaw] = useState<Student[]>([]);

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

  const loadUnpaidStudents = useCallback(async () => {
    setUnpaidLoading(true);
    try {
      const res = await apiCall(() => window.api.students.list({
        classId: unpaidClassId || undefined,
        sectionId: unpaidSectionId || undefined,
        academicYearId: unpaidYearId || undefined,
        status: 'ACTIVE',
        feeStatus: 'pending',
        page: 1,
        limit: 5000,
      })) as { students: Student[] };
      setUnpaidStudentsRaw(res.students || []);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load unpaid fee list');
    } finally {
      setUnpaidLoading(false);
    }
  }, [unpaidClassId, unpaidSectionId, unpaidYearId, showError]);

  useEffect(() => {
    if (showUnpaidModal) {
      loadUnpaidStudents();
    }
  }, [showUnpaidModal, loadUnpaidStudents]);

  const unpaidSelectedClass = classes.find(c => c.id === unpaidClassId);

  const unpaidClassGroups: UnpaidClassGroupPDF[] = useMemo(() => {
    const filtered = unpaidStudentsRaw.filter((s) => {
      const pending = s.pendingFeePaise || 0;
      const paid = s.paidFeePaise || 0;
      const hasFee = s.hasFeeRecord ?? (pending > 0);
      if (unpaidMode === 'zero_paid') {
        return hasFee && pending > 0 && paid === 0;
      }
      if (unpaidMode === 'include_unassigned') {
        return !hasFee || pending > 0;
      }
      return hasFee && pending > 0;
    });

    const classOrderMap = new Map<string, number>();
    classes.forEach((c, idx) => classOrderMap.set(c.id, c.numericOrder ?? idx + 1));

    const grouped = new Map<string, { sortOrder: number; label: string; items: Student[] }>();
    for (const st of filtered) {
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
  }, [unpaidStudentsRaw, unpaidMode, classes]);

  const unpaidSummary = useMemo(() => {
    const count = unpaidClassGroups.reduce((acc, g) => acc + g.students.length, 0);
    const duePaise = unpaidClassGroups.reduce(
      (acc, g) => acc + g.students.reduce((s, st) => s + st.pendingFeePaise, 0),
      0
    );
    return { count, classesCount: unpaidClassGroups.length, duePaise };
  }, [unpaidClassGroups]);

  const unpaidSubtitle = useMemo(() => {
    const yr = academicYears.find(y => y.id === unpaidYearId)?.name || 'All Sessions';
    const cls = unpaidSelectedClass
      ? `Class ${unpaidSelectedClass.name.replace(/^(class\s+)+/i, '') || unpaidSelectedClass.name}`
      : 'All Classes (Class-wise)';
    const modeLabel =
      unpaidMode === 'zero_paid'
        ? 'Unpaid Only (Rs. 0 Paid)'
        : unpaidMode === 'include_unassigned'
          ? 'Pending Dues + Fee Not Assigned'
          : 'All Pending Dues';
    return `Session: ${yr} | ${cls} | ${modeLabel}`;
  }, [academicYears, unpaidYearId, unpaidSelectedClass, unpaidMode]);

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
              onClick={() => {
                setUnpaidClassId(classFilter || '');
                setUnpaidSectionId('');
                setShowUnpaidModal(true);
              }}
            >
              <Printer className="w-4 h-4 text-primary" />
              Unpaid Fees List
            </Button>
            <Button variant="secondary" onClick={() => navigate('/students/deleted')}>
              <Archive className="w-4 h-4 text-[var(--status-warning-fg)]" />
              Recycle Bin
            </Button>
            <Button onClick={() => navigate('/students/add')}>
              <Plus className="w-4 h-4" /> Add Student
            </Button>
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
          <Select placeholder="Fee Status" options={[{ value: 'paid', label: 'Paid' }, { value: 'partial', label: 'Partial' }, { value: 'pending', label: 'Pending' }]} value={feeFilter} onChange={e => { setFeeFilter(e.target.value); setPage(1); }} />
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
          <EmptyState title="No students found" description="Add your first student or clear filters" icon={<Users className="w-12 h-12" />} action={<Button onClick={() => navigate('/students/add')}><Plus className="w-4 h-4" /> Add Student</Button>} />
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
                          {(student.pendingFeePaise || 0) > 0 ? (
                            <Badge variant="warning">{formatCurrency(student.pendingFeePaise || 0)} due</Badge>
                          ) : (
                            <Badge variant="success">Paid</Badge>
                          )}
                        </td>
                        <td className="p-4">{renderStatusBadge(student.status)}</td>
                        <td className="p-4">
                          <div className="flex items-center justify-end">
                            <RowMenu
                              onView={() => navigate(`/students/${student.id}`)}
                              onDelete={() => setDeleteStudent(student)}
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

      {/* Class-wise Unpaid Fees Print / Export Modal */}
      <Modal
        isOpen={showUnpaidModal}
        onClose={() => setShowUnpaidModal(false)}
        title="Class-wise Unpaid Fees List"
        size="xl"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-3.5 rounded-xl bg-surface-muted border border-subtle">
            <Select
              label="Class"
              placeholder="All Classes (Class-wise)"
              options={classes.map(c => ({ value: c.id, label: `Class ${c.name.replace(/^(class\s+)+/i, '') || c.name}` }))}
              value={unpaidClassId}
              onChange={(e) => {
                setUnpaidClassId(e.target.value);
                setUnpaidSectionId('');
              }}
            />
            <Select
              label="Section"
              placeholder="All Sections"
              options={(unpaidSelectedClass?.sections || []).map(s => ({ value: s.id, label: `Section ${s.name}` }))}
              value={unpaidSectionId}
              onChange={(e) => setUnpaidSectionId(e.target.value)}
            />
            <Select
              label="Academic Session"
              placeholder="All Sessions"
              options={academicYears.map(y => ({ value: y.id, label: `${y.name}${y.isCurrent ? ' (Active)' : ''}` }))}
              value={unpaidYearId}
              onChange={(e) => setUnpaidYearId(e.target.value)}
            />
            <Select
              label="Fee Status"
              options={[
                { value: 'all_due', label: 'All Pending Dues (> ₹0)' },
                { value: 'zero_paid', label: 'Not Paid at All (₹0 Paid)' },
                { value: 'include_unassigned', label: 'Include Fee Not Assigned' },
              ]}
              value={unpaidMode}
              onChange={(e) => setUnpaidMode(e.target.value as 'all_due' | 'zero_paid' | 'include_unassigned')}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-primary-soft border border-subtle text-xs sm:text-sm">
            <div className="flex flex-wrap items-center gap-4">
              <span className="font-semibold text-ink">
                Unpaid Students: <span className="text-primary">{unpaidSummary.count}</span>
              </span>
              <span className="font-semibold text-ink">
                Classes: <span className="text-primary">{unpaidSummary.classesCount}</span>
              </span>
              <span className="font-semibold text-ink">
                Total Pending Due: <span className="text-[var(--status-warning-fg)]">{formatCurrency(unpaidSummary.duePaise)}</span>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={unpaidLoading || unpaidClassGroups.length === 0}
                onClick={() => generateUnpaidStudentsPDF(unpaidClassGroups, schoolSettings, unpaidSubtitle)}
              >
                <FileDown className="w-4 h-4" /> Download PDF
              </Button>
              <Button
                size="sm"
                disabled={unpaidLoading || unpaidClassGroups.length === 0}
                onClick={() => printUnpaidStudentsReport(unpaidClassGroups, schoolSettings, unpaidSubtitle)}
              >
                <Printer className="w-4 h-4" /> Print List
              </Button>
            </div>
          </div>

          {unpaidLoading ? (
            <LoadingSpinner message="Loading class-wise unpaid students..." />
          ) : unpaidClassGroups.length === 0 ? (
            <div className="text-center py-10 text-sm text-ink-muted bg-surface-muted rounded-xl border border-subtle">
              No students with pending fees found for the selected filters.
            </div>
          ) : (
            <div className="space-y-4 max-h-[55vh] overflow-y-auto scrollbar-subtle pr-1">
              {unpaidClassGroups.map((grp) => {
                const classDue = grp.students.reduce((sum, st) => sum + st.pendingFeePaise, 0);
                return (
                  <div key={grp.className} className="border border-subtle rounded-xl overflow-hidden bg-surface">
                    <div className="flex items-center justify-between px-4 py-2.5 bg-primary-soft border-b border-subtle">
                      <h4 className="font-semibold text-sm text-primary">
                        {grp.className} ({grp.students.length} {grp.students.length === 1 ? 'student' : 'students'})
                      </h4>
                      <span className="text-xs font-semibold text-[var(--status-warning-fg)]">
                        Class Due: {formatCurrency(classDue)}
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="table-head">
                          <tr>
                            <th className="text-left p-2.5">#</th>
                            <th className="text-left p-2.5">Roll No</th>
                            <th className="text-left p-2.5">Adm No</th>
                            <th className="text-left p-2.5">Student Name</th>
                            <th className="text-left p-2.5">Sec</th>
                            <th className="text-left p-2.5">Phone</th>
                            <th className="text-right p-2.5">Total Fee</th>
                            <th className="text-right p-2.5">Paid</th>
                            <th className="text-right p-2.5">Pending Due</th>
                            <th className="text-center p-2.5">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {grp.students.map((st, idx) => (
                            <tr key={`${grp.className}-${st.admissionNumber}-${idx}`} className="table-row">
                              <td className="p-2.5 text-ink-muted">{idx + 1}</td>
                              <td className="p-2.5 font-mono font-semibold text-ink">{st.rollNumber || '-'}</td>
                              <td className="p-2.5 font-mono text-ink-secondary">{st.admissionNumber}</td>
                              <td className="p-2.5">
                                <div className="font-semibold text-ink">{st.name}</div>
                                {st.fatherName && <div className="text-[11px] text-ink-muted">S/O {st.fatherName}</div>}
                              </td>
                              <td className="p-2.5 text-ink-secondary">{st.sectionName || '-'}</td>
                              <td className="p-2.5 text-ink-secondary">{st.phone || '-'}</td>
                              <td className="p-2.5 text-right font-mono">{st.hasFeeRecord ? formatCurrency(st.totalFeePaise) : '-'}</td>
                              <td className="p-2.5 text-right font-mono text-[var(--status-success-fg)]">{st.hasFeeRecord ? formatCurrency(st.paidFeePaise) : '-'}</td>
                              <td className="p-2.5 text-right font-mono font-semibold text-[var(--status-warning-fg)]">{st.hasFeeRecord ? formatCurrency(st.pendingFeePaise) : '-'}</td>
                              <td className="p-2.5 text-center">
                                {!st.hasFeeRecord ? (
                                  <Badge variant="gray">No Fee Set</Badge>
                                ) : st.paidFeePaise > 0 ? (
                                  <Badge variant="warning">Partial</Badge>
                                ) : (
                                  <Badge variant="danger">Unpaid</Badge>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Modal>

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
