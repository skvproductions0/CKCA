import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Trash2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner, Badge } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Modal';
import { formatDate, apiCall } from '../../utils/helpers';

export default function AdmissionsPage() {
  const { academicYear } = useApp();
  const { success, error: showError } = useToast();
  const navigate = useNavigate();
  const [admissions, setAdmissions] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  useEffect(() => { loadData(); }, [academicYear?.id]);

  const loadData = async () => {
    setLoading(true);
    try {
      const adm = await apiCall(() => window.api.admissions.list({ academicYearId: academicYear?.id }));
      setAdmissions((adm as { admissions: Record<string, unknown>[] }).admissions);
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

  if (loading) return <LoadingSpinner />;

  return (
    <div>
      <PageHeader
        title="Admissions"
        subtitle="Manage admission applications"
        actions={
          <Button onClick={() => navigate('/admissions/new')}>
            <Plus className="w-4 h-4 mr-1.5" /> New Admission
          </Button>
        }
      />

      <div className="card overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 dark:bg-gray-800">
            <tr>
              <th className="text-left p-4">Admission No</th>
              <th className="text-left p-4">Name</th>
              <th className="text-left p-4">Phone</th>
              <th className="text-left p-4">Date</th>
              <th className="text-left p-4">Status</th>
              <th className="text-right p-4">Actions</th>
            </tr>
          </thead>
          <tbody>
            {admissions.map(a => (
              <tr key={a.id as string} className="border-t border-gray-100 dark:border-gray-800">
                <td className="p-4 font-mono text-xs">{a.admissionNumber as string}</td>
                <td className="p-4 font-medium">{a.name as string}</td>
                <td className="p-4">{a.phone as string || '-'}</td>
                <td className="p-4">{formatDate(a.admissionDate as string)}</td>
                <td className="p-4"><Badge variant={a.status === 'ENROLLED' ? 'success' : a.status === 'PENDING' ? 'warning' : 'info'}>{a.status as string}</Badge></td>
                <td className="p-4 text-right">
                  <div className="flex justify-end items-center gap-2">
                    {a.status === 'PENDING' && <Button size="sm" onClick={() => handleApprove(a.id as string)}>Approve</Button>}
                    <button
                      type="button"
                      onClick={() => setDeleteId(a.id as string)}
                      className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
                      title="Delete Admission"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {admissions.length === 0 && <p className="p-8 text-center text-gray-500">No admissions yet</p>}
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
