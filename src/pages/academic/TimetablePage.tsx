import { useState, useEffect, useMemo } from 'react';
import { CalendarDays, Plus, Trash2, FileDown, Clock, Users } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner, EmptyState, Badge } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Select';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { apiCall } from '../../utils/helpers';
import { generateTimetablePDF } from '../../utils/pdf';

const DAYS = [
  { day: 1, label: 'Monday' },
  { day: 2, label: 'Tuesday' },
  { day: 3, label: 'Wednesday' },
  { day: 4, label: 'Thursday' },
  { day: 5, label: 'Friday' },
  { day: 6, label: 'Saturday' },
];

const DEFAULT_PERIODS = [
  { periodNo: 1, startTime: '08:30', endTime: '09:15' },
  { periodNo: 2, startTime: '09:15', endTime: '10:00' },
  { periodNo: 3, startTime: '10:00', endTime: '10:45' },
  { periodNo: 4, startTime: '11:05', endTime: '11:50' },
  { periodNo: 5, startTime: '11:50', endTime: '12:35' },
  { periodNo: 6, startTime: '12:35', endTime: '13:20' },
  { periodNo: 7, label: '7', startTime: '13:20', endTime: '14:05' },
];

interface TimetableSlot {
  id: string;
  classId: string;
  sectionId: string;
  dayOfWeek: number;
  periodNo: number;
  startTime: string;
  endTime: string;
  subjectId?: string | null;
  teacherId?: string | null;
  roomNo?: string | null;
  class?: { id: string; name: string };
  section?: { id: string; name: string };
  subject?: { id: string; name: string };
  teacher?: { id: string; name: string };
}

export default function TimetablePage() {
  const { schoolSettings, isFeatureEnabled } = useApp();
  const { success, error: showError } = useToast();

  const [mode, setMode] = useState<'class' | 'teacher'>('class');
  const [classes, setClasses] = useState<{ id: string; name: string; sections: { id: string; name: string }[] }[]>([]);
  const [teachers, setTeachers] = useState<{ id: string; name: string; subject?: string }[]>([]);
  const [subjects, setSubjects] = useState<{ id: string; name: string }[]>([]);

  const [selectedClass, setSelectedClass] = useState('');
  const [selectedSection, setSelectedSection] = useState('');
  const [selectedTeacher, setSelectedTeacher] = useState('');
  const [slots, setSlots] = useState<TimetableSlot[]>([]);
  const [loading, setLoading] = useState(false);

  const [editingCell, setEditingCell] = useState<{ dayOfWeek: number; periodNo: number } | null>(null);
  const [slotForm, setSlotForm] = useState({
    subjectId: '',
    teacherId: '',
    startTime: '08:30',
    endTime: '09:15',
    roomNo: '',
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    loadLookups();
  }, []);

  useEffect(() => {
    if (selectedClass) {
      loadClassSubjects(selectedClass);
    } else {
      setSubjects([]);
    }
  }, [selectedClass]);

  useEffect(() => {
    if (mode === 'class' && selectedClass && selectedSection) {
      loadSlots({ classId: selectedClass, sectionId: selectedSection });
    } else if (mode === 'teacher' && selectedTeacher) {
      loadSlots({ teacherId: selectedTeacher });
    } else {
      setSlots([]);
    }
  }, [mode, selectedClass, selectedSection, selectedTeacher]);

  const loadLookups = async () => {
    try {
      const teachersEnabled = isFeatureEnabled('teachers');
      const [clsRes, teachRes] = await Promise.all([
        apiCall(() => window.api.classes.list()),
        teachersEnabled
          ? apiCall(() => window.api.teachers.list({ limit: 500 })).catch(() => ({ teachers: [] }))
          : Promise.resolve({ teachers: [] }),
      ]);
      const clsList = (clsRes as typeof classes) || [];
      const teachPayload = teachRes as { teachers?: typeof teachers } | typeof teachers;
      const teachList = Array.isArray(teachPayload) ? teachPayload : teachPayload?.teachers || [];
      setClasses(clsList);
      setTeachers(teachList);
      if (clsList.length > 0) {
        setSelectedClass(clsList[0].id);
        setSelectedSection(clsList[0].sections[0]?.id || '');
      }
      if (teachList.length > 0) {
        setSelectedTeacher(teachList[0].id);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load timetable lookups');
    }
  };

  const loadClassSubjects = async (classId: string) => {
    try {
      const res = await apiCall(() => window.api.subjects.list(classId));
      setSubjects((res as typeof subjects) || []);
    } catch {
      setSubjects([]);
    }
  };

  const loadSlots = async (filters: { classId?: string; sectionId?: string; teacherId?: string }) => {
    setLoading(true);
    try {
      const res = await apiCall(() => window.api.timetable.list(filters));
      setSlots((res as TimetableSlot[]) || []);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load timetable');
    } finally {
      setLoading(false);
    }
  };

  const slotMap = useMemo(() => {
    const map = new Map<string, TimetableSlot>();
    for (const s of slots) {
      map.set(`${s.dayOfWeek}:${s.periodNo}`, s);
    }
    return map;
  }, [slots]);

  const selectedClassObj = classes.find((c) => c.id === selectedClass);
  const selectedSectionObj = selectedClassObj?.sections.find((s) => s.id === selectedSection);
  const selectedTeacherObj = teachers.find((t) => t.id === selectedTeacher);

  const openSlotEditor = (dayOfWeek: number, periodNo: number) => {
    if (mode !== 'class' || !selectedClass || !selectedSection) return;
    const existing = slotMap.get(`${dayOfWeek}:${periodNo}`);
    const def = DEFAULT_PERIODS.find((p) => p.periodNo === periodNo);
    setSlotForm({
      subjectId: existing?.subjectId || '',
      teacherId: existing?.teacherId || '',
      startTime: existing?.startTime || def?.startTime || '08:30',
      endTime: existing?.endTime || def?.endTime || '09:15',
      roomNo: existing?.roomNo || '',
    });
    setEditingCell({ dayOfWeek, periodNo });
  };

  const handleSaveSlot = async () => {
    if (!editingCell || !selectedClass || !selectedSection) return;
    setSaving(true);
    try {
      await apiCall(() =>
        window.api.timetable.save({
          classId: selectedClass,
          sectionId: selectedSection,
          dayOfWeek: editingCell.dayOfWeek,
          periodNo: editingCell.periodNo,
          startTime: slotForm.startTime,
          endTime: slotForm.endTime,
          subjectId: slotForm.subjectId || null,
          teacherId: slotForm.teacherId || null,
          roomNo: slotForm.roomNo || null,
        })
      );
      success('Timetable period saved');
      setEditingCell(null);
      await loadSlots({ classId: selectedClass, sectionId: selectedSection });
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to save timetable slot');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSlot = async (id: string) => {
    try {
      await apiCall(() => window.api.timetable.delete(id));
      success('Timetable slot cleared');
      setEditingCell(null);
      await loadSlots({ classId: selectedClass, sectionId: selectedSection });
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to delete slot');
    }
  };

  const handleExportPdf = async () => {
    const title =
      mode === 'class'
        ? `Class ${selectedClassObj?.name || ''}${selectedSectionObj ? ` - Section ${selectedSectionObj.name}` : ''}`
        : `Teacher: ${selectedTeacherObj?.name || ''}`;
    const lookup: Record<string, { primary: string; secondary?: string }> = {};
    slots.forEach((s) => {
      lookup[`${s.dayOfWeek}:${s.periodNo}`] =
        mode === 'class'
          ? {
              primary: s.subject?.name || 'Free',
              secondary: [s.teacher?.name, s.roomNo ? `Rm ${s.roomNo}` : ''].filter(Boolean).join(' • '),
            }
          : {
              primary: s.subject?.name || '-',
              secondary: `Class ${s.class?.name || ''}-${s.section?.name || ''}`,
            };
    });
    await generateTimetablePDF(
      title,
      DAYS,
      DEFAULT_PERIODS,
      lookup,
      schoolSettings as Record<string, string | boolean | null>
    );
    success('Timetable PDF exported');
  };

  const existingEditingSlot = editingCell
    ? slotMap.get(`${editingCell.dayOfWeek}:${editingCell.periodNo}`)
    : undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Class Timetable & Routine"
        subtitle="Manage weekly class schedules and view conflict-free teacher allocations"
        actions={
          slots.length > 0 ? (
            <Button variant="secondary" onClick={handleExportPdf}>
              <FileDown className="w-4 h-4" /> Export Timetable PDF
            </Button>
          ) : undefined
        }
      />

      <div className="card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-subtle pb-3">
          <div className="inline-flex p-1 rounded-xl bg-surface-muted border border-subtle">
            <button
              type="button"
              onClick={() => setMode('class')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                mode === 'class' ? 'bg-primary text-white shadow-sm' : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <CalendarDays className="w-4 h-4" /> Class Timetable
            </button>
            <button
              type="button"
              onClick={() => setMode('teacher')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                mode === 'teacher' ? 'bg-primary text-white shadow-sm' : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Users className="w-4 h-4" /> Teacher Routine
            </button>
          </div>
          {mode === 'class' && (
            <p className="text-xs text-ink-muted">
              Click any cell in the grid below to assign a Subject &amp; Teacher (conflict check automatic).
            </p>
          )}
        </div>

        {mode === 'class' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Select
              label="Class"
              options={classes.map((c) => ({ value: c.id, label: `Class ${c.name}` }))}
              placeholder="Select class"
              value={selectedClass}
              onChange={(e) => {
                const nextCls = e.target.value;
                setSelectedClass(nextCls);
                const found = classes.find((c) => c.id === nextCls);
                setSelectedSection(found?.sections[0]?.id || '');
              }}
            />
            <Select
              label="Section"
              options={(selectedClassObj?.sections || []).map((s) => ({
                value: s.id,
                label: `Section ${s.name}`,
              }))}
              placeholder="Select section"
              value={selectedSection}
              onChange={(e) => setSelectedSection(e.target.value)}
            />
          </div>
        ) : (
          <div className="max-w-md">
            <Select
              label="Teacher"
              options={teachers.map((t) => ({
                value: t.id,
                label: t.subject ? `${t.name} (${t.subject})` : t.name,
              }))}
              placeholder="Select teacher"
              value={selectedTeacher}
              onChange={(e) => setSelectedTeacher(e.target.value)}
            />
          </div>
        )}
      </div>

      {loading ? (
        <LoadingSpinner message="Loading timetable..." />
      ) : (mode === 'class' && (!selectedClass || !selectedSection)) || (mode === 'teacher' && !selectedTeacher) ? (
        <div className="card">
          <EmptyState
            icon={<Clock className="w-10 h-10" />}
            title="Select Class & Section"
            description="Choose a class and section above (or switch to Teacher Routine) to view and edit periods."
          />
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead className="table-head">
                <tr>
                  <th className="p-3 text-left w-28 border-r border-subtle">Day</th>
                  {DEFAULT_PERIODS.map((p) => (
                    <th key={p.periodNo} className="p-3 text-center min-w-[125px] border-r border-subtle last:border-r-0">
                      <div className="font-semibold text-ink">Period {p.periodNo}</div>
                      <div className="text-[10px] font-normal text-ink-muted">
                        {p.startTime} - {p.endTime}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {DAYS.map((d) => (
                  <tr key={d.day} className="border-t border-subtle">
                    <td className="p-3 font-semibold text-ink bg-surface-muted/40 border-r border-subtle">
                      {d.label}
                    </td>
                    {DEFAULT_PERIODS.map((p) => {
                      const slot = slotMap.get(`${d.day}:${p.periodNo}`);
                      return (
                        <td
                          key={p.periodNo}
                          onClick={() => openSlotEditor(d.day, p.periodNo)}
                          className={`p-2 border-r border-subtle last:border-r-0 align-top transition-colors ${
                            mode === 'class' ? 'cursor-pointer hover:bg-primary-soft/30' : ''
                          }`}
                        >
                          {slot ? (
                            <div className="p-2 rounded-lg bg-primary-soft/50 border border-subtle space-y-1">
                              <div className="font-semibold text-primary truncate">
                                {slot.subject?.name || 'Activity / Free'}
                              </div>
                              {mode === 'class' ? (
                                <div className="text-[11px] text-ink-secondary truncate">
                                  {slot.teacher?.name || 'Unassigned'}
                                </div>
                              ) : (
                                <Badge variant="info">
                                  Class {slot.class?.name}-{slot.section?.name}
                                </Badge>
                              )}
                              {slot.roomNo && (
                                <div className="text-[10px] text-ink-muted">Room: {slot.roomNo}</div>
                              )}
                            </div>
                          ) : mode === 'class' ? (
                            <div className="h-14 flex items-center justify-center text-ink-muted/60 hover:text-primary">
                              <Plus className="w-4 h-4" />
                            </div>
                          ) : (
                            <div className="h-14 flex items-center justify-center text-ink-muted/50">-</div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        isOpen={Boolean(editingCell)}
        onClose={() => setEditingCell(null)}
        title={
          editingCell
            ? `${DAYS.find((d) => d.day === editingCell.dayOfWeek)?.label || ''} — Period ${editingCell.periodNo}`
            : 'Assign Period'
        }
      >
        <div className="space-y-4">
          <Select
            label="Subject"
            options={subjects.map((s) => ({ value: s.id, label: s.name }))}
            placeholder="Select subject (optional)"
            value={slotForm.subjectId}
            onChange={(e) => setSlotForm((prev) => ({ ...prev, subjectId: e.target.value }))}
          />
          <Select
            label="Teacher"
            options={teachers.map((t) => ({
              value: t.id,
              label: t.subject ? `${t.name} (${t.subject})` : t.name,
            }))}
            placeholder="Select teacher (conflict-checked)"
            value={slotForm.teacherId}
            onChange={(e) => setSlotForm((prev) => ({ ...prev, teacherId: e.target.value }))}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Start Time"
              value={slotForm.startTime}
              onChange={(e) => setSlotForm((prev) => ({ ...prev, startTime: e.target.value }))}
            />
            <Input
              label="End Time"
              value={slotForm.endTime}
              onChange={(e) => setSlotForm((prev) => ({ ...prev, endTime: e.target.value }))}
            />
          </div>
          <Input
            label="Room No. (Optional)"
            placeholder="e.g. Room 102"
            value={slotForm.roomNo}
            onChange={(e) => setSlotForm((prev) => ({ ...prev, roomNo: e.target.value }))}
          />
          <div className="flex justify-between items-center pt-3 border-t border-subtle">
            {existingEditingSlot ? (
              <Button
                variant="danger"
                size="sm"
                onClick={() => handleDeleteSlot(existingEditingSlot.id)}
              >
                <Trash2 className="w-3.5 h-3.5" /> Clear Slot
              </Button>
            ) : (
              <div />
            )}
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setEditingCell(null)}>
                Cancel
              </Button>
              <Button onClick={handleSaveSlot} loading={saving}>
                Save Period
              </Button>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
