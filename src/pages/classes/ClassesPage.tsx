import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Trash2, Users, Edit, Eye, Search, ExternalLink, UserPlus } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner, Badge } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { Modal, ConfirmDialog } from '../../components/ui/Modal';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { apiCall, formatCurrency, getLocalFileUrl } from '../../utils/helpers';
import { Student } from '../../types';

function formatClassTitle(name: string): string {
  const trimmed = name.trim();
  return /^class\s+/i.test(trimmed) ? trimmed : `Class ${trimmed}`;
}

function StudentAvatar({ name, photoPath }: { name: string; photoPath?: string | null }) {
  const [imgFailed, setImgFailed] = useState(false);
  const url = photoPath ? getLocalFileUrl(photoPath) : '';

  if (url && !imgFailed) {
    return (
      <img
        src={url}
        alt={name}
        className="w-full h-full object-cover"
        onError={() => setImgFailed(true)}
      />
    );
  }

  return (
    <span className="text-xs font-bold text-primary-700 dark:text-primary-300">
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

interface ClassData {
  id: string;
  name: string;
  numericOrder: number;
  isActive: boolean;
  sections: { id: string; name: string; classTeacherId?: string | null; classTeacher?: { id: string; name: string }; _count?: { students: number } }[];
  _count?: { students: number };
}

export default function ClassesPage() {
  const navigate = useNavigate();
  const { success, error: showError } = useToast();
  const [classes, setClasses] = useState<ClassData[]>([]);
  const [teachers, setTeachers] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddClass, setShowAddClass] = useState(false);
  const [editClass, setEditClass] = useState<{ id: string; name: string; numericOrder: number } | null>(null);
  const [showAddSection, setShowAddSection] = useState<string | null>(null);
  const [editSection, setEditSection] = useState<{ id: string; name: string; classTeacherId: string } | null>(null);
  const [newClassName, setNewClassName] = useState('');
  const [newSectionName, setNewSectionName] = useState('');
  const [newSectionTeacherId, setNewSectionTeacherId] = useState('');
  const [deleteId, setDeleteId] = useState<{ type: 'class' | 'section'; id: string } | null>(null);

  // Class/Section students viewer modal state
  const [viewClass, setViewClass] = useState<ClassData | null>(null);
  const [selectedSectionFilter, setSelectedSectionFilter] = useState<string>('ALL');
  const [classStudents, setClassStudents] = useState<Student[]>([]);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [studentSearch, setStudentSearch] = useState('');

  useEffect(() => { loadData(); }, []);

  const loadData = async () => {
    setLoading(true);
    try {
      const [cls, tch] = await Promise.all([
        apiCall(() => window.api.classes.list()),
        apiCall(() => window.api.teachers.list({ limit: 100 })),
      ]);
      setClasses(cls as ClassData[]);
      setTeachers((tch as { teachers: typeof teachers }).teachers);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  };

  const handleAddClass = async () => {
    if (!newClassName) return;
    try {
      await apiCall(() => window.api.classes.create(newClassName, parseInt(newClassName) || 0));
      success('Class added');
      setShowAddClass(false);
      setNewClassName('');
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to add class');
    }
  };

  const handleAddSection = async (classId: string) => {
    if (!newSectionName) return;
    try {
      await apiCall(() => window.api.sections.create(classId, newSectionName, newSectionTeacherId || undefined));
      success('Section added');
      setShowAddSection(null);
      setNewSectionName('');
      setNewSectionTeacherId('');
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to add section');
    }
  };

  const handleUpdateClass = async () => {
    if (!editClass || !editClass.name.trim()) return;
    try {
      await apiCall(() =>
        window.api.classes.update(editClass.id, {
          name: editClass.name.trim(),
          numericOrder: Number(editClass.numericOrder) || 0,
        })
      );
      success('Class updated');
      setEditClass(null);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to update class');
    }
  };

  const handleUpdateSection = async () => {
    if (!editSection || !editSection.name.trim()) return;
    try {
      await apiCall(() =>
        window.api.sections.update(editSection.id, {
          name: editSection.name.trim(),
          classTeacherId: editSection.classTeacherId || null,
        })
      );
      success('Section updated');
      setEditSection(null);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to update section');
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    try {
      if (deleteId.type === 'class') {
        await apiCall(() => window.api.classes.delete(deleteId.id));
      } else {
        await apiCall(() => window.api.sections.delete(deleteId.id));
      }
      success('Deleted successfully');
      setDeleteId(null);
      loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to delete');
    }
  };

  const openClassStudentsModal = async (cls: ClassData, sectionId: string = 'ALL') => {
    setViewClass(cls);
    setSelectedSectionFilter(sectionId);
    setStudentSearch('');
    setStudentsLoading(true);
    try {
      const result = await apiCall(() =>
        window.api.students.list({ classId: cls.id, limit: 500 })
      ) as { students: Student[] };
      setClassStudents(result.students || []);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load class students');
      setClassStudents([]);
    } finally {
      setStudentsLoading(false);
    }
  };

  if (loading) return <LoadingSpinner />;

  const filteredModalStudents = classStudents.filter((s) => {
    if (selectedSectionFilter === 'UNASSIGNED') {
      if (s.sectionId) return false;
    } else if (selectedSectionFilter !== 'ALL') {
      if (s.sectionId !== selectedSectionFilter) return false;
    }
    if (!studentSearch.trim()) return true;
    const q = studentSearch.toLowerCase();
    return (
      s.name.toLowerCase().includes(q) ||
      (s.admissionNumber || '').toLowerCase().includes(q) ||
      (s.rollNumber || '').toLowerCase().includes(q) ||
      (s.fatherName || '').toLowerCase().includes(q) ||
      (s.phone || '').toLowerCase().includes(q)
    );
  });
  const unassignedCount = classStudents.filter((s) => !s.sectionId).length;

  return (
    <div>
      <PageHeader title="Classes & Sections" subtitle="Manage classes, sections, and view enrolled students" actions={<Button onClick={() => setShowAddClass(true)}><Plus className="w-4 h-4" /> Add Class</Button>} />

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {classes.map(cls => {
          const sectionSum = cls.sections.reduce((acc, s) => acc + (s._count?.students || 0), 0);
          const totalInClass = cls._count?.students || 0;
          const noSectionCount = Math.max(0, totalInClass - sectionSum);

          return (
            <div key={cls.id} className="card p-5 flex flex-col">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-lg font-bold">{formatClassTitle(cls.name)}</h3>
                  <button
                    type="button"
                    onClick={() => openClassStudentsModal(cls, 'ALL')}
                    className="text-sm text-primary-600 dark:text-primary-400 hover:underline flex items-center gap-1.5 mt-0.5 font-medium"
                    title="Click to view students in this class"
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>{totalInClass} students</span>
                    <span className="text-xs opacity-75">• View list</span>
                  </button>
                  {noSectionCount > 0 && (
                    <button
                      type="button"
                      onClick={() => openClassStudentsModal(cls, 'UNASSIGNED')}
                      className="text-xs text-amber-600 dark:text-amber-400 hover:underline mt-0.5 block"
                    >
                      {noSectionCount} without section
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge variant={cls.isActive ? 'success' : 'gray'}>{cls.isActive ? 'Active' : 'Inactive'}</Badge>
                  <button
                    onClick={() => openClassStudentsModal(cls, 'ALL')}
                    className="p-1 text-gray-400 hover:text-primary-600 rounded"
                    title="View Students"
                  >
                    <Eye className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setEditClass({ id: cls.id, name: cls.name, numericOrder: cls.numericOrder })}
                    className="p-1 text-gray-400 hover:text-primary-600 rounded"
                    title="Edit Class"
                  >
                    <Edit className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setDeleteId({ type: 'class', id: cls.id })}
                    className="p-1 text-gray-400 hover:text-red-500 rounded"
                    title="Delete Class"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-2 flex-1">
                {cls.sections.map(sec => (
                  <div
                    key={sec.id}
                    onClick={() => openClassStudentsModal(cls, sec.id)}
                    className="flex items-center justify-between p-2.5 bg-gray-50 dark:bg-gray-800 hover:bg-primary-50/60 dark:hover:bg-gray-700/70 rounded-lg cursor-pointer transition-colors"
                    title={`Click to view students in Section ${sec.name}`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium">Section {sec.name}</span>
                        <span className="text-xs text-primary-600 dark:text-primary-400 font-medium">
                          ({sec._count?.students || 0} students)
                        </span>
                      </div>
                      {sec.classTeacher && <p className="text-xs text-gray-400">Teacher: {sec.classTeacher.name}</p>}
                    </div>
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => openClassStudentsModal(cls, sec.id)}
                        className="p-1 text-gray-400 hover:text-primary-600 rounded"
                        title="View Section Students"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => setEditSection({ id: sec.id, name: sec.name, classTeacherId: sec.classTeacherId || '' })}
                        className="p-1 text-gray-400 hover:text-primary-600 rounded"
                        title="Edit Section"
                      >
                        <Edit className="w-3 h-3" />
                      </button>
                      <button onClick={() => setDeleteId({ type: 'section', id: sec.id })} className="p-1 text-red-500 hover:bg-red-50 rounded"><Trash2 className="w-3 h-3" /></button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2 mt-3">
                <Button variant="secondary" size="sm" onClick={() => openClassStudentsModal(cls, 'ALL')}>
                  <Users className="w-3.5 h-3.5" /> Students ({totalInClass})
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setShowAddSection(cls.id)}>
                  <Plus className="w-3.5 h-3.5" /> Add Section
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      <Modal isOpen={showAddClass} onClose={() => setShowAddClass(false)} title="Add Class">
        <Input label="Class Name/Number" placeholder="e.g. 10" value={newClassName} onChange={e => setNewClassName(e.target.value)} />
        <div className="flex justify-end gap-2 mt-4"><Button variant="secondary" onClick={() => setShowAddClass(false)}>Cancel</Button><Button onClick={handleAddClass}>Add</Button></div>
      </Modal>

      <Modal isOpen={!!showAddSection} onClose={() => setShowAddSection(null)} title="Add Section">
        <div className="space-y-4">
          <Input label="Section Name" placeholder="e.g. A" value={newSectionName} onChange={e => setNewSectionName(e.target.value)} />
          <Select
            label="Class Teacher (Optional)"
            options={teachers.map((t) => ({ value: t.id, label: t.name }))}
            placeholder="Select teacher"
            value={newSectionTeacherId}
            onChange={(e) => setNewSectionTeacherId(e.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2 mt-4"><Button variant="secondary" onClick={() => setShowAddSection(null)}>Cancel</Button><Button onClick={() => showAddSection && handleAddSection(showAddSection)}>Add</Button></div>
      </Modal>

      <Modal isOpen={!!editClass} onClose={() => setEditClass(null)} title="Edit Class">
        {editClass && (
          <div className="space-y-4">
            <Input
              label="Class Name"
              value={editClass.name}
              onChange={(e) => setEditClass({ ...editClass, name: e.target.value })}
            />
            <Input
              label="Numeric Order"
              type="number"
              value={String(editClass.numericOrder)}
              onChange={(e) => setEditClass({ ...editClass, numericOrder: Number(e.target.value) || 0 })}
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setEditClass(null)}>Cancel</Button>
              <Button onClick={handleUpdateClass}>Save</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal isOpen={!!editSection} onClose={() => setEditSection(null)} title="Edit Section">
        {editSection && (
          <div className="space-y-4">
            <Input
              label="Section Name"
              value={editSection.name}
              onChange={(e) => setEditSection({ ...editSection, name: e.target.value })}
            />
            <Select
              label="Class Teacher"
              options={teachers.map((t) => ({ value: t.id, label: t.name }))}
              placeholder="No class teacher"
              value={editSection.classTeacherId}
              onChange={(e) => setEditSection({ ...editSection, classTeacherId: e.target.value })}
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setEditSection(null)}>Cancel</Button>
              <Button onClick={handleUpdateSection}>Save</Button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog isOpen={!!deleteId} onClose={() => setDeleteId(null)} onConfirm={handleDelete} title="Confirm Delete" message="Are you sure you want to delete this? Students will not be affected." />

      {/* Class / Section Students Viewer Modal */}
      <Modal
        isOpen={!!viewClass}
        onClose={() => setViewClass(null)}
        title={viewClass ? `${formatClassTitle(viewClass.name)} — Students (${classStudents.length})` : 'Class Students'}
        size="xl"
      >
        {viewClass && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input
                  className="input pl-9 w-full"
                  placeholder="Search student by name, admission no, roll no, phone..."
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                />
              </div>
              <Button
                size="sm"
                onClick={() => {
                  const params = new URLSearchParams({ classId: viewClass.id });
                  if (selectedSectionFilter !== 'ALL' && selectedSectionFilter !== 'UNASSIGNED') {
                    params.set('sectionId', selectedSectionFilter);
                  }
                  setViewClass(null);
                  navigate(`/students/add?${params.toString()}`);
                }}
              >
                <UserPlus className="w-3.5 h-3.5" /> Add Student
              </Button>
            </div>

            {/* Section filter pills */}
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedSectionFilter('ALL')}
                className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                  selectedSectionFilter === 'ALL'
                    ? 'bg-primary-600 text-white'
                    : 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                }`}
              >
                All Sections ({classStudents.length})
              </button>
              {viewClass.sections.map((sec) => {
                const count = classStudents.filter((s) => s.sectionId === sec.id).length;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => setSelectedSectionFilter(sec.id)}
                    className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                      selectedSectionFilter === sec.id
                        ? 'bg-primary-600 text-white'
                        : 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                    }`}
                  >
                    Section {sec.name} ({count})
                  </button>
                );
              })}
              {unassignedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedSectionFilter('UNASSIGNED')}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                    selectedSectionFilter === 'UNASSIGNED'
                      ? 'bg-amber-600 text-white'
                      : 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 hover:bg-amber-100'
                  }`}
                >
                  No Section ({unassignedCount})
                </button>
              )}
            </div>

            {studentsLoading ? (
              <LoadingSpinner message="Loading students..." />
            ) : filteredModalStudents.length === 0 ? (
              <div className="text-center py-10 text-sm text-gray-500 bg-gray-50 dark:bg-gray-800/40 rounded-xl">
                No students found in this filter.
              </div>
            ) : (
              <div className="max-h-[55vh] overflow-y-auto border border-gray-200 dark:border-gray-700 rounded-xl">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 dark:bg-gray-800 sticky top-0 z-10">
                    <tr>
                      <th className="text-left p-3 font-medium">Student</th>
                      <th className="text-left p-3 font-medium">Adm No / Roll</th>
                      <th className="text-left p-3 font-medium">Section</th>
                      <th className="text-left p-3 font-medium">Fees</th>
                      <th className="text-left p-3 font-medium">Status</th>
                      <th className="text-right p-3 font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredModalStudents.map((s) => (
                      <tr
                        key={s.id}
                        className="border-t border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/50"
                      >
                        <td className="p-3">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-full overflow-hidden bg-primary-100 dark:bg-primary-900/50 flex-shrink-0 flex items-center justify-center border border-primary-200 dark:border-primary-800">
                              <StudentAvatar name={s.name} photoPath={s.photoPath} />
                            </div>
                            <div>
                              <p className="font-medium text-gray-900 dark:text-white">{s.name}</p>
                              <p className="text-xs text-gray-500">
                                {s.fatherName ? `S/D/o ${s.fatherName}` : s.phone || '-'}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="p-3">
                          <p className="font-mono text-xs">{s.admissionNumber}</p>
                          <p className="text-xs text-gray-500">
                            {s.rollNumber ? `Roll ${s.rollNumber}` : '-'}
                          </p>
                        </td>
                        <td className="p-3">
                          {s.section?.name ? (
                            <Badge variant="info">Sec {s.section.name}</Badge>
                          ) : (
                            <Badge variant="gray">No Section</Badge>
                          )}
                        </td>
                        <td className="p-3">
                          {(s.pendingFeePaise || 0) > 0 ? (
                            <Badge variant="warning">{formatCurrency(s.pendingFeePaise || 0)} due</Badge>
                          ) : (
                            <Badge variant="success">Paid</Badge>
                          )}
                        </td>
                        <td className="p-3">
                          <Badge variant={s.status === 'ACTIVE' ? 'success' : 'gray'}>{s.status}</Badge>
                        </td>
                        <td className="p-3 text-right">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setViewClass(null);
                              navigate(`/students/${s.id}`);
                            }}
                          >
                            <Eye className="w-3.5 h-3.5" /> View
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex justify-between items-center pt-2 border-t border-gray-200 dark:border-gray-700">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const classId = viewClass.id;
                  setViewClass(null);
                  navigate(`/students?classId=${classId}`);
                }}
              >
                <ExternalLink className="w-3.5 h-3.5" /> Open in Students Page
              </Button>
              <Button variant="secondary" onClick={() => setViewClass(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
