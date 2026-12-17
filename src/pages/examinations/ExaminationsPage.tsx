import { useState, useEffect } from 'react';
import { Plus, Edit, Trash2, Ticket } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { Modal, ConfirmDialog } from '../../components/ui/Modal';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { AdmitCardModal } from '../../components/exams/AdmitCardModal';
import { formatDate, apiCall } from '../../utils/helpers';

export default function ExaminationsPage() {
  const { academicYear, schoolSettings } = useApp();
  const { can } = useAuth();
  const { success, error: showError } = useToast();
  const [exams, setExams] = useState<Record<string, unknown>[]>([]);
  const [classes, setClasses] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [admitExamId, setAdmitExamId] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', classId: '', startDate: '', endDate: '' });

  useEffect(() => { loadData(); }, [academicYear?.id]);

  const loadData = async () => {
    setLoading(true);
    try {
      const [ex, cls] = await Promise.all([
        apiCall(() => window.api.exams.list(academicYear?.id)),
        apiCall(() => window.api.classes.list()),
      ]);
      setExams(ex as Record<string, unknown>[]);
      setClasses(cls as typeof classes);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  };

  const openAddModal = () => {
    setEditId(null);
    setForm({ name: '', classId: '', startDate: '', endDate: '' });
    setShowAdd(true);
  };

  const openEditModal = (ex: Record<string, unknown>) => {
    setEditId(ex.id as string);
    setForm({
      name: (ex.name as string) || '',
      classId: (ex.classId as string) || '',
      startDate: ex.startDate ? new Date(ex.startDate as string).toISOString().split('T')[0] : '',
      endDate: ex.endDate ? new Date(ex.endDate as string).toISOString().split('T')[0] : '',
    });
    setShowAdd(true);
  };

  const handleAdd = async () => {
    if (!form.name.trim() || !form.classId || !form.startDate || !form.endDate) {
      showError('Please enter exam name, class, start date, and end date.');
      return;
    }
    if (!academicYear?.id) {
      showError('No active academic year selected.');
      return;
    }
    if (new Date(form.startDate) > new Date(form.endDate)) {
      showError('Start date cannot be after end date.');
      return;
    }
    try {
      if (editId) {
        await apiCall(() => window.api.exams.update(editId, {
          name: form.name.trim(),
          classId: form.classId,
          startDate: new Date(form.startDate),
          endDate: new Date(form.endDate),
        }));
        success('Exam updated');
      } else {
        await apiCall(() => window.api.exams.create({
          name: form.name.trim(),
          classId: form.classId,
          academicYearId: academicYear.id,
          startDate: new Date(form.startDate),
          endDate: new Date(form.endDate),
        }));
        success('Exam created');
      }
      setShowAdd(false);
      setEditId(null);
      setForm({ name: '', classId: '', startDate: '', endDate: '' });
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to save exam');
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    try {
      await apiCall(() => window.api.exams.delete(deleteId));
      success('Exam and its results deleted');
      setDeleteId(null);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to delete exam');
    }
  };

  if (loading) return <LoadingSpinner />;

  return (
    <div>
      <PageHeader title="Examinations" subtitle="Manage exams and schedules" actions={can('exams', 'create') ? <Button onClick={openAddModal}><Plus className="w-4 h-4" /> Create Exam</Button> : undefined} />

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {exams.map(ex => {
          const cls = ex.class as { name: string };
          return (
            <div key={ex.id as string} className="card p-5 flex flex-col justify-between gap-4">
              <div className="flex justify-between items-start gap-2">
                <div>
                  <h3 className="font-semibold text-lg">{ex.name as string}</h3>
                  <p className="text-sm text-ink-muted mt-1">Class {cls?.name}</p>
                  <p className="text-sm mt-3">{formatDate(ex.startDate as string)} — {formatDate(ex.endDate as string)}</p>
                </div>
                <div className="flex items-center gap-1">
                  {can('exams', 'update') && (
                    <button
                      type="button"
                      onClick={() => openEditModal(ex)}
                      className="p-1.5 rounded-lg text-ink-muted hover:text-primary hover:bg-surface-hover"
                      title="Edit Exam"
                    >
                      <Edit className="w-4 h-4" />
                    </button>
                  )}
                  {can('exams', 'delete') && (
                    <button
                      type="button"
                      onClick={() => setDeleteId(ex.id as string)}
                      className="p-1.5 rounded-lg text-ink-muted hover:text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)]"
                      title="Delete Exam"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
              <div className="pt-3 border-t border-subtle flex justify-end">
                <Button size="sm" variant="secondary" onClick={() => setAdmitExamId(ex.id as string)}>
                  <Ticket className="w-3.5 h-3.5" /> Admit Cards &amp; Date Sheet
                </Button>
              </div>
            </div>
          );
        })}
        {exams.length === 0 && <p className="text-ink-muted col-span-full text-center py-8">No examinations created yet</p>}
      </div>

      <Modal isOpen={showAdd} onClose={() => setShowAdd(false)} title={editId ? 'Edit Examination' : 'Create Examination'}>
        <div className="space-y-4">
          <Input label="Exam Name" placeholder="e.g. Half Yearly" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
          <Select label="Class" options={classes.map(c => ({ value: c.id, label: `Class ${c.name}` }))} placeholder="Select class" value={form.classId} onChange={e => setForm({ ...form, classId: e.target.value })} />
          <Input label="Start Date" type="date" value={form.startDate} onChange={e => setForm({ ...form, startDate: e.target.value })} />
          <Input label="End Date" type="date" value={form.endDate} onChange={e => setForm({ ...form, endDate: e.target.value })} />
        </div>
        <div className="flex justify-end gap-2 mt-4"><Button variant="secondary" onClick={() => setShowAdd(false)}>Cancel</Button><Button onClick={handleAdd}>{editId ? 'Update' : 'Create'}</Button></div>
      </Modal>

      <ConfirmDialog
        isOpen={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title="Delete Examination"
        message="Are you sure you want to delete this examination? All marks/results recorded for this exam will also be deleted."
      />

      <AdmitCardModal
        isOpen={Boolean(admitExamId)}
        onClose={() => setAdmitExamId(null)}
        examId={admitExamId}
        schoolSettings={schoolSettings}
      />
    </div>
  );
}
