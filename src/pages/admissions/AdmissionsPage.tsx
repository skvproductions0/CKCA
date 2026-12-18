import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Trash2, Printer } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner, Badge, NameAvatar, TableCheckbox } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Modal';
import { formatDate, apiCall } from '../../utils/helpers';
import { printAdmissionFormHTML } from '../../utils/pdf';

export default function AdmissionsPage() {
  const { academicYear, schoolSettings } = useApp();
  const { can } = useAuth();
  const { success, error: showError } = useToast();
  const navigate = useNavigate();
  const [admissions, setAdmissions] = useState<Record<string, unknown>[]>([]);
  const [classes, setClasses] = useState<{ id: string; name: string; sections: { id: string; name: string }[] }[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const toggleSelect = (rowId: string) =>
    setSelectedIds((prev) => (prev.includes(rowId) ? prev.filter((x) => x !== rowId) : [...prev, rowId]));
  const toggleSelectAll = () =>
    setSelectedIds(selectedIds.length === admissions.length && admissions.length > 0 ? [] : admissions.map((a) => a.id as string));

  useEffect(() => { loadData(); }, [academicYear?.id]);

  const loadData = async () => {
    setLoading(true);
    try {
      const [adm, clsList] = await Promise.all([
        apiCall(() => window.api.admissions.list({ academicYearId: academicYear?.id })),
        apiCall(() => window.api.classes.list()).catch(() => []),
      ]);
      setAdmissions((adm as { admissions: Record<string, unknown>[] }).admissions);
      setClasses((clsList as { id: string; name: string; sections: { id: string; name: string }[] }[]) || []);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  };

  const handleApprove = async (id: string) => {
    try {
      await apiCall(() => window.api.admissions.approve(id));
      success('Admission approved and student enrolled');
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to approve');
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    try {
      await apiCall(() => window.api.admissions.delete(deleteId));
      success('Admission deleted');
      setDeleteId(null);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to delete admission');
    }
  };

  const handlePrintAdmission = async (a: Record<string, unknown>) => {
    try {
      let docs: Array<{ name?: string; type?: string; docLabel?: string }> = [];
      let feeSummary: { totalAmount?: number; paidAmount?: number; dueAmount?: number; paymentMethod?: string | null } | null = null;
      if (typeof a.metadata === 'string' && a.metadata.trim()) {
        try {
          const parsed = JSON.parse(a.metadata) as {
            documents?: Array<{ name?: string; type?: string; docLabel?: string }>;
            fee?: { totalAmount?: number; paidAmount?: number; dueAmount?: number; paymentMethod?: string | null };
          };
          if (Array.isArray(parsed.documents)) docs = parsed.documents;
          if (parsed.fee) feeSummary = parsed.fee;
        } catch {
          // ignore invalid metadata JSON
        }
      }
      const cls = classes.find((c) => c.id === a.classId);
      const sec = cls?.sections.find((s) => s.id === a.sectionId);
      const ay = a.academicYear as { name?: string } | undefined;

      await printAdmissionFormHTML(
        {
          admissionNumber: a.admissionNumber as string | undefined,
          status: a.status as string | undefined,
          sessionName: ay?.name || academicYear?.name || null,
          admissionDate: a.admissionDate as string | undefined,
          name: a.name as string | undefined,
          dateOfBirth: a.dateOfBirth as string | undefined,
          gender: a.gender as string | undefined,
          bloodGroup: a.bloodGroup as string | undefined,
          aadhaarNumber: a.aadhaarNumber as string | undefined,
          phone: a.phone as string | undefined,
          email: a.email as string | undefined,
          photoPath: a.photoPath as string | undefined,
          className: cls?.name || null,
          sectionName: sec?.name || null,
          rollNumber: a.rollNumber as string | undefined,
          previousSchool: a.previousSchool as string | undefined,
          previousClass: a.previousClass as string | undefined,
          tcNumber: a.tcNumber as string | undefined,
          fatherName: a.fatherName as string | undefined,
          fatherMobile: a.fatherMobile as string | undefined,
          fatherOccupation: a.fatherOccupation as string | undefined,
          fatherEmail: a.fatherEmail as string | undefined,
          motherName: a.motherName as string | undefined,
          motherMobile: a.motherMobile as string | undefined,
          motherOccupation: a.motherOccupation as string | undefined,
          motherEmail: a.motherEmail as string | undefined,
          guardianName: a.guardianName as string | undefined,
          guardianMobile: a.guardianMobile as string | undefined,
          guardianEmail: a.guardianEmail as string | undefined,
          guardianRelation: a.guardianRelation as string | undefined,
          address: a.address as string | undefined,
          city: a.city as string | undefined,
          state: a.state as string | undefined,
          pincode: a.pincode as string | undefined,
          remarks: a.remarks as string | undefined,
          documents: docs,
          feeSummary,
        },
        schoolSettings as Record<string, string | boolean | null> | null
      );
    } catch {
      showError('Failed to print admission form');
    }
  };

  if (loading) return <LoadingSpinner />;

  return (
    <div>
      <PageHeader
        title="Admissions"
        subtitle="Manage admission applications"
        actions={
          can('admissions', 'create') ? (
            <Button onClick={() => navigate('/admissions/new')}>
              <Plus className="w-4 h-4 mr-1.5" /> New Admission
            </Button>
          ) : undefined
        }
      />

      <div className="table-shell">
        <table className="w-full text-sm">
          <thead className="table-head">
            <tr>
              <th className="w-11 p-4">
                <TableCheckbox
                  checked={admissions.length > 0 && selectedIds.length === admissions.length}
                  onChange={toggleSelectAll}
                  ariaLabel="Select all admissions"
                />
              </th>
              <th className="text-left p-4">Admission No</th>
              <th className="text-left p-4">Applicant</th>
              <th className="text-left p-4">Phone</th>
              <th className="text-left p-4">Date</th>
              <th className="text-left p-4">Status</th>
              <th className="text-right p-4">Actions</th>
            </tr>
          </thead>
          <tbody>
            {admissions.map((a) => {
              const rowId = a.id as string;
              const isSelected = selectedIds.includes(rowId);
              return (
                <tr key={rowId} className={`table-row ${isSelected ? 'table-row-selected' : ''}`}>
                  <td className="p-4">
                    <TableCheckbox
                      checked={isSelected}
                      onChange={() => toggleSelect(rowId)}
                      ariaLabel={`Select ${a.name as string}`}
                    />
                  </td>
                  <td className="p-4 font-mono text-xs text-ink-secondary">{a.admissionNumber as string}</td>
                  <td className="p-4">
                    <div className="flex items-center gap-3">
                      <NameAvatar name={a.name as string} photoPath={a.photoPath as string | undefined} tone="sky" />
                      <span className="font-semibold text-ink">{a.name as string}</span>
                    </div>
                  </td>
                  <td className="p-4 text-ink-secondary">{a.phone as string || '-'}</td>
                  <td className="p-4 text-ink-secondary">{formatDate(a.admissionDate as string)}</td>
                  <td className="p-4"><Badge variant={a.status === 'ENROLLED' ? 'success' : a.status === 'PENDING' ? 'warning' : 'info'}>{a.status as string}</Badge></td>
                  <td className="p-4 text-right">
                    <div className="flex justify-end items-center gap-2">
                      {a.status === 'PENDING' && can('admissions', 'update') && <Button size="sm" onClick={() => handleApprove(rowId)}>Approve</Button>}
                      <button
                        type="button"
                        onClick={() => handlePrintAdmission(a)}
                        className="p-1.5 rounded-lg text-ink-muted hover:text-primary hover:bg-surface-hover"
                        title="Print Admission Form"
                      >
                        <Printer className="w-4 h-4" />
                      </button>
                      {can('admissions', 'delete') && (
                        <button
                          type="button"
                          onClick={() => setDeleteId(rowId)}
                          className="p-1.5 rounded-lg text-ink-muted hover:text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)]"
                          title="Delete Admission"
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
        {admissions.length === 0 && <p className="p-8 text-center text-ink-muted">No admissions yet</p>}
      </div>

      <ConfirmDialog
        isOpen={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title="Delete Admission"
        message="Are you sure you want to delete this admission record?"
      />
    </div>
  );
}
