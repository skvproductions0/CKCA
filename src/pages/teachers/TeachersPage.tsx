import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Search, Edit, Trash2, Phone, Mail, GraduationCap, FileSpreadsheet } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner, EmptyState, Badge, Pagination, NameAvatar, TableCheckbox } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Modal';
import { ExcelImportModal } from '../../components/import/ExcelImportModal';
import { apiCall } from '../../utils/helpers';

interface TeacherItem {
  id: string;
  employeeId: string;
  name: string;
  gender?: string | null;
  subject?: string | null;
  qualification?: string | null;
  phone?: string | null;
  email?: string | null;
  status: string;
  photoPath?: string | null;
}

export default function TeachersPage() {
  const { can } = useAuth();
  const { success, error: showError } = useToast();
  const navigate = useNavigate();

  const [teachers, setTeachers] = useState<TeacherItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [deletedCount, setDeletedCount] = useState(0);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showImportModal, setShowImportModal] = useState(false);

  const toggleSelect = (rowId: string) =>
    setSelectedIds((prev) => (prev.includes(rowId) ? prev.filter((x) => x !== rowId) : [...prev, rowId]));
  const toggleSelectAll = () =>
    setSelectedIds(selectedIds.length === teachers.length && teachers.length > 0 ? [] : teachers.map((t) => t.id));

  useEffect(() => {
    loadTeachers();
    loadDeletedCount();
  }, [search, page]);

  const loadTeachers = async () => {
    setLoading(true);
    try {
      const result = (await apiCall(() =>
        window.api.teachers.list({ search, page, limit: 20 })
      )) as { teachers: TeacherItem[]; totalPages: number };
      setTeachers(result.teachers || []);
      setTotalPages(result.totalPages || 1);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load teachers');
    } finally {
      setLoading(false);
    }
  };

  const loadDeletedCount = async () => {
    try {
      const result = (await apiCall(() =>
        window.api.teachers.listDeleted({ limit: 1 })
      )) as { total: number };
      setDeletedCount(result.total || 0);
    } catch {
      // ignore
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    setDeleting(true);
    try {
      await apiCall(() => window.api.teachers.archive(deleteId));
      success('Teacher moved to Recycle Bin');
      setDeleteId(null);
      loadTeachers();
      loadDeletedCount();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to delete teacher');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title="Teachers"
        subtitle="Manage faculty & teacher records"
        actions={
          <div className="flex items-center gap-2">
            {(can('teachers', 'update') || can('teachers', 'delete')) && (
              <Button
                variant="secondary"
                onClick={() => navigate('/teachers/deleted')}
                className="flex items-center gap-1.5"
              >
                <Trash2 className="w-4 h-4 text-ink-muted" />
                Recycle Bin
                {deletedCount > 0 && (
                  <span className="ml-1 px-1.5 py-0.5 text-xs font-semibold rounded-full bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]">
                    {deletedCount}
                  </span>
                )}
              </Button>
            )}
            {can('teachers', 'create') && (
              <>
                <Button variant="secondary" onClick={() => setShowImportModal(true)}>
                  <FileSpreadsheet className="w-4 h-4 text-emerald-500" />
                  Import Excel
                </Button>
                <Button onClick={() => navigate('/teachers/add')}>
                  <Plus className="w-4 h-4 mr-1.5" /> Add Teacher
                </Button>
              </>
            )}
          </div>
        }
      />

      {/* Search Filter */}
      <div className="card p-4">
        <div className="relative max-w-md">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-muted" />
          <input
            className="input pl-10 w-full"
            placeholder="Search teachers by name, employee ID, phone, or subject..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          {search && (
            <button
              onClick={() => setSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-ink-muted hover:text-ink-secondary"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Responsive Teachers Table */}
      <div className="card overflow-hidden">
        {loading ? (
          <div className="p-12">
            <LoadingSpinner message="Loading teachers..." />
          </div>
        ) : teachers.length === 0 ? (
          <EmptyState
            title="No teachers found"
            description={search ? 'No teachers match your search query.' : 'Add your first teacher to get started.'}
            action={
              can('teachers', 'create') ? (
                <Button onClick={() => navigate('/teachers/add')}>
                  <Plus className="w-4 h-4 mr-1.5" /> Add Teacher
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[760px]">
                <thead className="table-head">
                  <tr>
                    <th className="w-11 p-4">
                      <TableCheckbox
                        checked={teachers.length > 0 && selectedIds.length === teachers.length}
                        onChange={toggleSelectAll}
                        ariaLabel="Select all teachers"
                      />
                    </th>
                    <th className="text-left p-4">
                      Teacher & Emp ID
                    </th>
                    <th className="text-left p-4">
                      Subject / Department
                    </th>
                    <th className="text-left p-4">
                      Qualification
                    </th>
                    <th className="text-left p-4">
                      Contact
                    </th>
                    <th className="text-left p-4">
                      Status
                    </th>
                    <th className="text-right p-4">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {teachers.map((t) => {
                    const isSelected = selectedIds.includes(t.id);
                    return (
                      <tr
                        key={t.id}
                        className={`table-row ${isSelected ? 'table-row-selected' : ''}`}
                      >
                        <td className="p-4">
                          <TableCheckbox
                            checked={isSelected}
                            onChange={() => toggleSelect(t.id)}
                            ariaLabel={`Select ${t.name}`}
                          />
                        </td>
                        <td className="p-4">
                          <div className="flex items-center gap-3">
                            <NameAvatar name={t.name} photoPath={t.photoPath} tone="sky" />
                            <div>
                              <p className="font-semibold text-ink">{t.name}</p>
                              <span className="font-mono text-xs text-ink-muted">{t.employeeId}</span>
                            </div>
                          </div>
                        </td>
                        <td className="p-4">
                          <span className="font-medium text-ink">
                            {t.subject || '-'}
                          </span>
                        </td>
                        <td className="p-4 text-ink-secondary">
                          {t.qualification ? (
                            <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full pastel-sky text-primary font-medium">
                              <GraduationCap className="w-3 h-3" /> {t.qualification}
                            </span>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="p-4 text-ink-secondary">
                          <div className="space-y-0.5 text-xs">
                            {t.phone && (
                              <p className="flex items-center gap-1 text-ink-secondary">
                                <Phone className="w-3 h-3 text-ink-muted" /> {t.phone}
                              </p>
                            )}
                            {t.email && (
                              <p className="flex items-center gap-1 text-ink-muted">
                                <Mail className="w-3 h-3 text-ink-muted" /> {t.email}
                              </p>
                            )}
                            {!t.phone && !t.email && <span className="text-ink-muted">-</span>}
                          </div>
                        </td>
                        <td className="p-4">
                          <Badge
                            variant={
                              t.status === 'ACTIVE'
                                ? 'success'
                                : t.status === 'ON_LEAVE'
                                  ? 'warning'
                                  : 'gray'
                            }
                          >
                            {t.status}
                          </Badge>
                        </td>
                        <td className="p-4 text-right">
                          <div className="flex justify-end items-center gap-1">
                            {can('teachers', 'update') && (
                              <button
                                type="button"
                                onClick={() => navigate(`/teachers/${t.id}/edit`)}
                                className="p-1.5 rounded-lg text-ink-muted hover:text-primary-600 hover:bg-surface-muted hover:bg-surface-hover transition-colors"
                                title="Edit Teacher"
                              >
                                <Edit className="w-4 h-4" />
                              </button>
                            )}
                            {can('teachers', 'delete') && (
                              <button
                                type="button"
                                onClick={() => setDeleteId(t.id)}
                                className="p-1.5 rounded-lg text-ink-muted hover:text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] transition-colors"
                                title="Delete Teacher"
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

            {totalPages > 1 && (
              <div className="p-4 border-t border-subtle">
                <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
              </div>
            )}
          </>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      <ConfirmDialog
        isOpen={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title="Move Teacher to Recycle Bin?"
        message="Are you sure you want to remove this teacher? The teacher's record will be moved to the Recycle Bin. You can restore or permanently delete them later."
        confirmText="Move to Recycle Bin"
        variant="danger"
        loading={deleting}
      />

      <ExcelImportModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        kind="teachers"
        onImported={() => loadTeachers()}
      />
    </div>
  );
}
