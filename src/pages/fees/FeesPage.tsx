import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner, StatCard } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Modal, ConfirmDialog } from '../../components/ui/Modal';
import { formatCurrency, apiCall } from '../../utils/helpers';
import { generateUnpaidStudentsPDF, printUnpaidStudentsReport, UnpaidClassGroupPDF } from '../../utils/pdf';
import { CreditCard, TrendingUp, AlertTriangle, BarChart3, Plus, Edit, Trash2, Wallet, Search, Printer, FileDown } from 'lucide-react';

interface CategoryItem {
  id: string;
  name: string;
}

interface ClassItem {
  id: string;
  name: string;
  numericOrder?: number;
  sections?: { id: string; name: string }[];
}

export default function FeesPage() {
  const { academicYear, schoolSettings } = useApp();
  const { success, error: showError } = useToast();
  const navigate = useNavigate();

  const [structures, setStructures] = useState<Record<string, unknown>[]>([]);
  const [pendingReport, setPendingReport] = useState<Record<string, unknown>[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Fee Structure Modal
  const [showStructModal, setShowStructModal] = useState(false);
  const [editStructId, setEditStructId] = useState<string | null>(null);
  const [savingStruct, setSavingStruct] = useState(false);
  const [structForm, setStructForm] = useState<{
    name: string;
    classId: string;
    items: { feeCategoryId: string; amount: string }[];
  }>({ name: '', classId: '', items: [] });
  const [deleteStructId, setDeleteStructId] = useState<string | null>(null);

  // Add Category Modal
  const [showCatModal, setShowCatModal] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [savingCat, setSavingCat] = useState(false);

  // Adjust Student Fee Modal
  const [adjustTarget, setAdjustTarget] = useState<{
    studentId: string;
    studentName: string;
    academicYearId: string;
    total: string;
    discount: string;
    previousDue: string;
  } | null>(null);
  const [savingAdjust, setSavingAdjust] = useState(false);

  // Pending Fees filters
  const [pendingSearch, setPendingSearch] = useState('');
  const [pendingClassId, setPendingClassId] = useState('');
  const [pendingSectionId, setPendingSectionId] = useState('');
  const [pendingDueMode, setPendingDueMode] = useState<'all' | 'unpaid' | 'partial'>('all');

  useEffect(() => { loadData(); }, [academicYear?.id]);

  const loadData = async () => {
    setLoading(true);
    try {
      const [structs, pending, cls, cats] = await Promise.all([
        apiCall(() => window.api.fees.getStructures(academicYear?.id)),
        apiCall(() => window.api.fees.getReports('pending', academicYear?.id)),
        apiCall(() => window.api.classes.list()),
        apiCall(() => window.api.fees.getCategories()),
      ]);
      setStructures((structs as Record<string, unknown>[]) || []);
      setPendingReport((pending as Record<string, unknown>[]) || []);
      setClasses((cls as ClassItem[]) || []);
      setCategories((cats as CategoryItem[]) || []);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load fees');
    } finally {
      setLoading(false);
    }
  };

  const openAddStructModal = () => {
    setEditStructId(null);
    setStructForm({
      name: '',
      classId: classes[0]?.id || '',
      items: categories.length > 0 ? [{ feeCategoryId: categories[0].id, amount: '' }] : [],
    });
    setShowStructModal(true);
  };

  const openEditStructModal = (s: Record<string, unknown>) => {
    const items = (s.items as { feeCategoryId: string; amountPaise: number }[]) || [];
    setEditStructId(s.id as string);
    setStructForm({
      name: (s.name as string) || '',
      classId: (s.classId as string) || '',
      items: items.map((it) => ({
        feeCategoryId: it.feeCategoryId,
        amount: String(it.amountPaise / 100),
      })),
    });
    setShowStructModal(true);
  };

  const handleSaveStructure = async () => {
    if (!academicYear?.id) {
      showError('Please select or configure an active academic year first.');
      return;
    }
    if (!structForm.name.trim()) {
      showError('Fee structure name is required.');
      return;
    }
    const validItems = structForm.items
      .filter((i) => i.feeCategoryId && Number(i.amount) > 0)
      .map((i) => ({
        feeCategoryId: i.feeCategoryId,
        amountPaise: Math.round(Number(i.amount) * 100),
      }));

    if (validItems.length === 0) {
      showError('Please add at least one fee category with an amount greater than 0.');
      return;
    }

    setSavingStruct(true);
    try {
      const payload = {
        name: structForm.name.trim(),
        academicYearId: academicYear.id,
        classId: structForm.classId || undefined,
        items: validItems,
      };
      if (editStructId) {
        await apiCall(() => window.api.fees.updateStructure(editStructId, payload));
        success('Fee structure updated and synced to students');
      } else {
        await apiCall(() => window.api.fees.createStructure(payload));
        success('Fee structure created and applied to class students');
      }
      setShowStructModal(false);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to save fee structure');
    } finally {
      setSavingStruct(false);
    }
  };

  const handleDeleteStructure = async () => {
    if (!deleteStructId) return;
    try {
      await apiCall(() => window.api.fees.deleteStructure(deleteStructId));
      success('Fee structure deleted');
      setDeleteStructId(null);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to delete fee structure');
    }
  };

  const handleAddCategory = async () => {
    if (!newCatName.trim()) return;
    setSavingCat(true);
    try {
      await apiCall(() => window.api.fees.createCategory({ name: newCatName.trim() }));
      success('Fee category added');
      setNewCatName('');
      setShowCatModal(false);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to create category');
    } finally {
      setSavingCat(false);
    }
  };

  const handleSaveAdjustment = async () => {
    if (!adjustTarget) return;
    setSavingAdjust(true);
    try {
      await apiCall(() =>
        window.api.fees.updateStudentFee(adjustTarget.studentId, adjustTarget.academicYearId, {
          totalPaise: Math.round((Number(adjustTarget.total) || 0) * 100),
          discountPaise: Math.round((Number(adjustTarget.discount) || 0) * 100),
          previousDuePaise: Math.round((Number(adjustTarget.previousDue) || 0) * 100),
        })
      );
      success('Student fee ledger updated');
      setAdjustTarget(null);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to update fee ledger');
    } finally {
      setSavingAdjust(false);
    }
  };

  const totalPending = pendingReport.reduce((s, p) => s + ((p.pendingPaise as number) || 0), 0);

  const selectedPendingClass = classes.find((c) => c.id === pendingClassId);

  const filteredPending = useMemo(() => {
    const q = pendingSearch.trim().toLowerCase();
    return pendingReport.filter((p) => {
      const stu = p.student as {
        id?: string;
        name?: string;
        admissionNumber?: string;
        rollNumber?: string;
        phone?: string;
        fatherName?: string;
        classId?: string;
        sectionId?: string;
        class?: { id?: string; name?: string };
        section?: { id?: string; name?: string };
      } | undefined;
      if (!stu) return false;

      const stuClassId = stu.class?.id || stu.classId || '';
      const stuSectionId = stu.section?.id || stu.sectionId || '';
      const paid = (p.paidPaise as number) || 0;

      if (pendingClassId && stuClassId !== pendingClassId) return false;
      if (pendingSectionId && stuSectionId !== pendingSectionId) return false;
      if (pendingDueMode === 'unpaid' && paid > 0) return false;
      if (pendingDueMode === 'partial' && paid <= 0) return false;

      if (q) {
        const matches =
          (stu.name || '').toLowerCase().includes(q) ||
          (stu.admissionNumber || '').toLowerCase().includes(q) ||
          (stu.rollNumber || '').toLowerCase().includes(q) ||
          (stu.fatherName || '').toLowerCase().includes(q) ||
          (stu.phone || '').toLowerCase().includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [pendingReport, pendingSearch, pendingClassId, pendingSectionId, pendingDueMode]);

  const filteredPendingTotal = useMemo(
    () => filteredPending.reduce((s, p) => s + ((p.pendingPaise as number) || 0), 0),
    [filteredPending]
  );

  const hasPendingFilters = Boolean(pendingSearch || pendingClassId || pendingSectionId || pendingDueMode !== 'all');

  const handleExportPending = async (mode: 'print' | 'pdf') => {
    if (filteredPending.length === 0) return;
    const classOrderMap = new Map<string, number>();
    classes.forEach((c, idx) => classOrderMap.set(c.id, c.numericOrder ?? idx + 1));

    const grouped = new Map<string, { sortOrder: number; label: string; rows: Record<string, unknown>[] }>();
    for (const p of filteredPending) {
      const stu = p.student as {
        class?: { id?: string; name?: string; numericOrder?: number };
        classId?: string;
      };
      const clsId = stu?.class?.id || stu?.classId || 'UNASSIGNED';
      const rawName = stu?.class?.name?.trim();
      const label = rawName ? `Class ${rawName.replace(/^(class\s+)+/i, '') || rawName}` : 'Unassigned Class';
      const sortOrder = stu?.class?.numericOrder ?? classOrderMap.get(clsId) ?? 9999;
      if (!grouped.has(clsId)) grouped.set(clsId, { sortOrder, label, rows: [] });
      grouped.get(clsId)!.rows.push(p);
    }

    const groups: UnpaidClassGroupPDF[] = Array.from(grouped.values())
      .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label))
      .map((grp) => ({
        className: grp.label,
        students: grp.rows.map((p) => {
          const stu = p.student as {
            rollNumber?: string;
            admissionNumber?: string;
            name?: string;
            fatherName?: string;
            phone?: string;
            section?: { name?: string };
          };
          const netPayable = (p.effectiveTotalPaise as number) ?? (p.totalPaise as number) ?? 0;
          const paid = (p.paidPaise as number) || 0;
          const pending = (p.pendingPaise as number) || 0;
          return {
            rollNumber: stu?.rollNumber,
            admissionNumber: stu?.admissionNumber || '-',
            name: stu?.name || '-',
            fatherName: stu?.fatherName,
            sectionName: stu?.section?.name,
            phone: stu?.phone,
            totalFeePaise: netPayable,
            paidFeePaise: paid,
            pendingFeePaise: pending,
            hasFeeRecord: true,
          };
        }),
      }));

    const clsLabel = selectedPendingClass
      ? `Class ${selectedPendingClass.name.replace(/^(class\s+)+/i, '') || selectedPendingClass.name}`
      : 'All Classes (Class-wise)';
    const dueLabel =
      pendingDueMode === 'unpaid'
        ? 'Unpaid Only (Rs. 0 Paid)'
        : pendingDueMode === 'partial'
          ? 'Partial Due'
          : 'All Pending Dues';
    const subtitle = `Session: ${academicYear?.name || 'All'} | ${clsLabel} | ${dueLabel}`;

    if (mode === 'pdf') {
      await generateUnpaidStudentsPDF(groups, schoolSettings, subtitle, 'Class-wise Pending Fees Report');
    } else {
      printUnpaidStudentsReport(groups, schoolSettings, subtitle, 'Class-wise Pending Fees Report');
    }
  };

  if (loading) return <LoadingSpinner />;

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title="Fee Management"
        subtitle="Manage fee structures, concessions, and pending dues"
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => setShowCatModal(true)}>
              <Plus className="w-4 h-4 mr-1" /> Category
            </Button>
            <Button onClick={openAddStructModal}>
              <Plus className="w-4 h-4 mr-1" /> Create Fee Structure
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <StatCard title="Fee Structures" value={structures.length} icon={<CreditCard className="w-6 h-6" />} />
        <StatCard title="Students with Pending" value={pendingReport.length} icon={<AlertTriangle className="w-6 h-6" />} color="pastel-peach text-[var(--pastel-peach-fg)]" />
        <StatCard title="Total Pending" value={formatCurrency(totalPending)} icon={<TrendingUp className="w-6 h-6" />} color="bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]" />
      </div>

      <div className="card p-5">
        <h3 className="font-semibold mb-4 flex items-center gap-2"><BarChart3 className="w-5 h-5" /> Fee Structures</h3>
        {structures.length === 0 ? (
          <p className="text-sm text-ink-muted">No fee structures defined for this academic year. Click &ldquo;Create Fee Structure&rdquo; to add one.</p>
        ) : (
          <div className="space-y-3">
            {structures.map(s => {
              const cls = s.class as { name: string } | undefined;
              const items = s.items as { feeCategory: { name: string }; amountPaise: number }[];
              return (
                <div key={s.id as string} className="p-4 bg-surface-muted rounded-lg border border-subtle">
                  <div className="flex justify-between items-center mb-2 gap-2">
                    <div>
                      <h4 className="font-medium">{s.name as string}</h4>
                      {cls && <p className="text-xs text-ink-muted">Class {cls.name}</p>}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-bold">{formatCurrency(s.totalPaise as number)}</span>
                      <button
                        type="button"
                        onClick={() => openEditStructModal(s)}
                        className="p-1.5 rounded-lg text-ink-muted hover:text-primary hover:bg-surface-hover"
                        title="Edit Fee Structure"
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteStructId(s.id as string)}
                        className="p-1.5 rounded-lg text-ink-muted hover:text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)]"
                        title="Delete Fee Structure"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                    {items?.map((item, i) => (
                      <div key={i} className="text-xs">
                        <span className="text-ink-muted">{item.feeCategory?.name}: </span>
                        <span className="font-medium">{formatCurrency(item.amountPaise)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="card overflow-hidden">
        <div className="p-5 border-b border-subtle space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold">Pending Fees</h3>
              {pendingReport.length > 0 && (
                <p className="text-xs text-ink-muted mt-0.5">
                  Showing {filteredPending.length} of {pendingReport.length} students &bull; Pending:{' '}
                  <span className="font-semibold text-[var(--pastel-peach-fg)]">{formatCurrency(filteredPendingTotal)}</span>
                </p>
              )}
            </div>
            {filteredPending.length > 0 && (
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => handleExportPending('print')}>
                  <Printer className="w-3.5 h-3.5 text-primary" /> Print
                </Button>
                <Button size="sm" variant="secondary" onClick={() => handleExportPending('pdf')}>
                  <FileDown className="w-3.5 h-3.5 text-primary" /> PDF
                </Button>
              </div>
            )}
          </div>

          {pendingReport.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="sm:col-span-2 relative">
                <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={pendingSearch}
                  onChange={(e) => setPendingSearch(e.target.value)}
                  placeholder="Search student, adm no, roll no..."
                  className="input pl-9"
                />
              </div>
              <Select
                placeholder="All Classes"
                options={classes.map((c) => ({ value: c.id, label: `Class ${c.name.replace(/^(class\s+)+/i, '') || c.name}` }))}
                value={pendingClassId}
                onChange={(e) => {
                  setPendingClassId(e.target.value);
                  setPendingSectionId('');
                }}
              />
              <Select
                placeholder="All Sections"
                options={(selectedPendingClass?.sections || []).map((s) => ({ value: s.id, label: `Section ${s.name}` }))}
                value={pendingSectionId}
                onChange={(e) => setPendingSectionId(e.target.value)}
              />
              <div className="flex items-center gap-2">
                <Select
                  options={[
                    { value: 'all', label: 'All Pending Dues' },
                    { value: 'unpaid', label: 'Not Paid (₹0 Paid)' },
                    { value: 'partial', label: 'Partial Paid' },
                  ]}
                  value={pendingDueMode}
                  onChange={(e) => setPendingDueMode(e.target.value as 'all' | 'unpaid' | 'partial')}
                />
                {hasPendingFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setPendingSearch('');
                      setPendingClassId('');
                      setPendingSectionId('');
                      setPendingDueMode('all');
                    }}
                    className="text-xs font-medium text-primary hover:underline whitespace-nowrap px-1"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {pendingReport.length === 0 ? (
          <p className="p-5 text-sm text-ink-muted">All fees are paid!</p>
        ) : filteredPending.length === 0 ? (
          <p className="p-5 text-sm text-ink-muted">No pending fee records match the selected filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="table-head">
                <tr>
                  <th className="text-left p-4">Student</th>
                  <th className="text-left p-4">Class</th>
                  <th className="text-left p-4">Section</th>
                  <th className="text-right p-4">Net Payable</th>
                  <th className="text-right p-4">Paid</th>
                  <th className="text-right p-4">Pending</th>
                  <th className="text-right p-4">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredPending.map((p, i) => {
                  const student = p.student as {
                    id: string;
                    name: string;
                    admissionNumber?: string;
                    rollNumber?: string;
                    class?: { name: string };
                    section?: { name: string };
                  };
                  const netPayable = (p.effectiveTotalPaise as number) ?? (p.totalPaise as number);
                  return (
                    <tr key={student?.id || i} className="table-row">
                      <td className="p-4">
                        <button
                          type="button"
                          onClick={() => student?.id && navigate(`/students/${student.id}?tab=fees`)}
                          className="font-medium hover:text-primary hover:underline text-left block"
                        >
                          {student?.name}
                        </button>
                        {(student?.admissionNumber || student?.rollNumber) && (
                          <span className="text-xs text-ink-muted font-mono">
                            {student.admissionNumber || ''}
                            {student.admissionNumber && student.rollNumber ? ' • ' : ''}
                            {student.rollNumber ? `Roll: ${student.rollNumber}` : ''}
                          </span>
                        )}
                      </td>
                      <td className="p-4">{student?.class?.name || '-'}</td>
                      <td className="p-4">{student?.section?.name || '-'}</td>
                      <td className="p-4 text-right">{formatCurrency(netPayable)}</td>
                      <td className="p-4 text-right text-[var(--status-success-fg)]">{formatCurrency(p.paidPaise as number)}</td>
                      <td className="p-4 text-right text-[var(--pastel-peach-fg)] font-semibold">{formatCurrency(p.pendingPaise as number)}</td>
                      <td className="p-4 text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              setAdjustTarget({
                                studentId: (p.studentId as string) || student.id,
                                studentName: student?.name || 'Student',
                                academicYearId: (p.academicYearId as string) || academicYear?.id || '',
                                total: String(((p.totalPaise as number) || 0) / 100),
                                discount: String(((p.discountPaise as number) || 0) / 100),
                                previousDue: String(((p.previousDuePaise as number) || 0) / 100),
                              })
                            }
                          >
                            Adjust
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => navigate(`/payments/new?studentId=${student?.id}`)}
                          >
                            <Wallet className="w-3.5 h-3.5 mr-1" /> Collect
                          </Button>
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

      {/* Create / Edit Fee Structure Modal */}
      <Modal
        isOpen={showStructModal}
        onClose={() => setShowStructModal(false)}
        title={editStructId ? 'Edit Fee Structure' : 'Create Fee Structure'}
        size="lg"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Structure Name *"
              placeholder="e.g. Class 10 Annual Fee"
              value={structForm.name}
              onChange={(e) => setStructForm((prev) => ({ ...prev, name: e.target.value }))}
            />
            <Select
              label="Class"
              options={classes.map((c) => ({ value: c.id, label: `Class ${c.name}` }))}
              placeholder="Select class (optional)"
              value={structForm.classId}
              onChange={(e) => setStructForm((prev) => ({ ...prev, classId: e.target.value }))}
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-ink-secondary uppercase tracking-wider">Fee Components (₹)</label>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() =>
                  setStructForm((prev) => ({
                    ...prev,
                    items: [...prev.items, { feeCategoryId: categories[0]?.id || '', amount: '' }],
                  }))
                }
              >
                <Plus className="w-3.5 h-3.5 mr-1" /> Add Row
              </Button>
            </div>
            {structForm.items.map((item, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <div className="col-span-7">
                  <Select
                    options={categories.map((c) => ({ value: c.id, label: c.name }))}
                    value={item.feeCategoryId}
                    onChange={(e) => {
                      const items = [...structForm.items];
                      items[idx] = { ...items[idx], feeCategoryId: e.target.value };
                      setStructForm((prev) => ({ ...prev, items }));
                    }}
                  />
                </div>
                <div className="col-span-4">
                  <Input
                    type="number"
                    min="0"
                    placeholder="Amount ₹"
                    value={item.amount}
                    onChange={(e) => {
                      const items = [...structForm.items];
                      items[idx] = { ...items[idx], amount: e.target.value };
                      setStructForm((prev) => ({ ...prev, items }));
                    }}
                  />
                </div>
                <div className="col-span-1 text-right">
                  <button
                    type="button"
                    onClick={() =>
                      setStructForm((prev) => ({
                        ...prev,
                        items: prev.items.filter((_, i) => i !== idx),
                      }))
                    }
                    className="p-1.5 text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] rounded"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-between items-center pt-3 border-t border-subtle">
            <span className="text-sm font-semibold">
              Total: {formatCurrency(structForm.items.reduce((sum, i) => sum + Math.round((Number(i.amount) || 0) * 100), 0))}
            </span>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setShowStructModal(false)}>Cancel</Button>
              <Button onClick={handleSaveStructure} loading={savingStruct}>
                {editStructId ? 'Update Structure' : 'Save & Apply'}
              </Button>
            </div>
          </div>
        </div>
      </Modal>

      {/* Add Fee Category Modal */}
      <Modal isOpen={showCatModal} onClose={() => setShowCatModal(false)} title="Add Fee Category" size="sm">
        <div className="space-y-4">
          <Input
            label="Category Name *"
            placeholder="e.g. Lab Fee"
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setShowCatModal(false)}>Cancel</Button>
            <Button onClick={handleAddCategory} loading={savingCat}>Add Category</Button>
          </div>
        </div>
      </Modal>

      {/* Adjust Student Fee Modal */}
      <Modal
        isOpen={!!adjustTarget}
        onClose={() => setAdjustTarget(null)}
        title={`Adjust Fee: ${adjustTarget?.studentName || ''}`}
        size="sm"
      >
        {adjustTarget && (
          <div className="space-y-4">
            <Input
              label="Total Base Fee (₹)"
              type="number"
              min="0"
              value={adjustTarget.total}
              onChange={(e) => setAdjustTarget({ ...adjustTarget, total: e.target.value })}
            />
            <Input
              label="Previous Due (₹)"
              type="number"
              min="0"
              value={adjustTarget.previousDue}
              onChange={(e) => setAdjustTarget({ ...adjustTarget, previousDue: e.target.value })}
            />
            <Input
              label="Discount / Concession (₹)"
              type="number"
              min="0"
              value={adjustTarget.discount}
              onChange={(e) => setAdjustTarget({ ...adjustTarget, discount: e.target.value })}
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setAdjustTarget(null)}>Cancel</Button>
              <Button onClick={handleSaveAdjustment} loading={savingAdjust}>Save Changes</Button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        isOpen={!!deleteStructId}
        onClose={() => setDeleteStructId(null)}
        onConfirm={handleDeleteStructure}
        title="Delete Fee Structure"
        message="Are you sure you want to delete this fee structure? Existing student fee balances will remain preserved."
      />
    </div>
  );
}
