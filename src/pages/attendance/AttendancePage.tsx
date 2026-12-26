import { useState, useEffect, useMemo, useRef } from 'react';
import {
  Save,
  CheckCircle,
  XCircle,
  Clock,
  User,
  Users,
  Search,
} from 'lucide-react';
import { format } from 'date-fns';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner, EmptyState } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Select';
import { DatePicker } from '../../components/ui/DatePicker';
import { apiCall, getLocalFileUrl, formatDate } from '../../utils/helpers';

type AttendanceStatus = 'PRESENT' | 'ABSENT' | 'LEAVE';

interface StudentInfo {
  id: string;
  name: string;
  admissionNumber?: string | null;
  rollNumber?: string | null;
  photoPath?: string | null;
}

interface AttendanceRecord {
  student: StudentInfo;
  status: AttendanceStatus | null;
  remarks?: string;
}

export default function AttendancePage() {
  const { academicYear } = useApp();
  const { success, error: showError } = useToast();

  const [classes, setClasses] = useState<
    { id: string; name: string; sections: { id: string; name: string }[] }[]
  >([]);
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedSection, setSelectedSection] = useState('');
  const [date, setDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    loadClasses();
  }, []);

  const loadClasses = async () => {
    try {
      const data = await apiCall(() => window.api.classes.list());
      const classList = (data as typeof classes) || [];
      setClasses(classList);
      if (classList.length > 0 && !selectedClass) {
        setSelectedClass(classList[0].id);
        if (classList[0].sections?.length > 0) {
          setSelectedSection(classList[0].sections[0].id);
        }
      }
    } catch {
      // ignore
    }
  };

  const loadId = useRef(0);
  const loadAttendance = async () => {
    const request = ++loadId.current;
    setRecords([]);
    if (!selectedSection || !academicYear?.id || !date) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = (await apiCall(() =>
        window.api.attendance.get(selectedSection, date, academicYear.id)
      )) as {
        records: {
          student: StudentInfo;
          attendance: { status: AttendanceStatus; remarks?: string } | null;
        }[];
      };

      if (request !== loadId.current) return;
      setRecords(
        (data.records || []).map((r) => ({
          student: r.student,
          status: r.attendance?.status ?? null,
          remarks: r.attendance?.remarks || '',
        }))
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load attendance');
    } finally {
      if (request === loadId.current) setLoading(false);
    }
  };

  useEffect(() => {
    loadAttendance();
  }, [selectedSection, date, academicYear?.id]);

  const updateStatus = (studentId: string, status: AttendanceStatus) => {
    setRecords((prev) =>
      prev.map((r) => (r.student.id === studentId ? { ...r, status } : r))
    );
  };

  const updateRemarks = (studentId: string, remarks: string) => {
    setRecords((prev) =>
      prev.map((r) => (r.student.id === studentId ? { ...r, remarks } : r))
    );
  };

  const markAll = (status: AttendanceStatus) => {
    setRecords((prev) => prev.map((r) => ({ ...r, status })));
  };

  const handleSave = async () => {
    if (!selectedSection || !academicYear?.id) return;
    if (!records.length || records.some(r => !r.status)) {
      showError('Mark all students before saving attendance.');
      return;
    }
    setSaving(true);
    try {
      await apiCall(() =>
        window.api.attendance.save({
          sectionId: selectedSection,
          academicYearId: academicYear.id,
          date: new Date(date + 'T00:00:00'),
          records: records.map((r) => ({
            studentId: r.student.id,
            status: r.status,
            remarks: r.remarks,
          })),
        })
      );
      success('Daily attendance saved successfully!');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to save attendance');
    } finally {
      setSaving(false);
    }
  };

  const selectedClassData = classes.find((c) => c.id === selectedClass);

  // Filter records by search query
  const filteredRecords = useMemo(() => {
    if (!searchQuery.trim()) return records;
    const q = searchQuery.toLowerCase();
    return records.filter(
      (r) =>
        r.student.name.toLowerCase().includes(q) ||
        r.student.rollNumber?.toLowerCase().includes(q) ||
        r.student.admissionNumber?.toLowerCase().includes(q)
    );
  }, [records, searchQuery]);

  // Attendance stats
  const totalCount = records.length;
  const presentCount = records.filter((r) => r.status === 'PRESENT').length;
  const absentCount = records.filter((r) => r.status === 'ABSENT').length;
  const leaveCount = records.filter((r) => r.status === 'LEAVE').length;
  const unmarked = totalCount - presentCount - absentCount - leaveCount;
  const presentPercentage =
    totalCount > 0 ? Math.round((presentCount / totalCount) * 100) : 0;

  return (
    <div className="space-y-6 pb-16">
      <PageHeader
        title="Student Attendance"
        subtitle="Mark daily attendance, track absent/leaves, and generate class records"
      />

      {/* ── 1. Filter & Date Card ────────────────────────────────────────── */}
      <div className="card p-5 border border-subtle">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
          {/* Class Select */}
          <Select
            label="Class"
            options={classes.map((c) => ({
              value: c.id,
              label: c.name.startsWith('Class ') ? c.name : `Class ${c.name}`,
            }))}
            placeholder="Select class"
            value={selectedClass}
            onChange={(e) => {
              setSelectedClass(e.target.value);
              const cls = classes.find((c) => c.id === e.target.value);
              setSelectedSection(cls?.sections?.[0]?.id || '');
            }}
          />

          {/* Section Select */}
          <Select
            label="Section"
            options={(selectedClassData?.sections || []).map((s) => ({
              value: s.id,
              label: `Section ${s.name}`,
            }))}
            placeholder={
              !selectedClass
                ? '← Select class first'
                : (selectedClassData?.sections || []).length === 0
                  ? 'No sections'
                  : 'Select section'
            }
            value={selectedSection}
            onChange={(e) => setSelectedSection(e.target.value)}
          />

          {/* Date Picker */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-semibold text-ink-secondary uppercase tracking-wider">
                Date
              </label>
              <button
                type="button"
                onClick={() => setDate(format(new Date(), 'yyyy-MM-dd'))}
                className="text-[11px] text-primary hover:underline font-medium"
              >
                Today
              </button>
            </div>
            <DatePicker
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>

          {/* Bulk Action Buttons */}
          <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
            <button
              type="button"
              onClick={() => markAll('PRESENT')}
              disabled={records.length === 0}
              className="flex-1 px-3 py-2.5 rounded-xl text-xs font-semibold bg-[var(--status-success-bg)] hover:pastel-mint text-[var(--status-success-fg)] border border-subtle transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <CheckCircle className="w-3.5 h-3.5" /> All Present
            </button>
            <button
              type="button"
              onClick={() => markAll('ABSENT')}
              disabled={records.length === 0}
              className="flex-1 px-3 py-2.5 rounded-xl text-xs font-semibold bg-[var(--status-danger-bg)] hover:opacity-90 text-[var(--status-danger-fg)] border border-subtle transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <XCircle className="w-3.5 h-3.5" /> All Absent
            </button>
          </div>
        </div>
      </div>

      {/* ── 2. Real-Time Stats Overview Card ─────────────────────────────── */}
      {records.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="card p-4 pastel-sky border-subtle">
            <div className="flex items-center justify-between">
              <span className="text-xs text-ink-secondary font-medium">Total Students</span>
              <Users className="w-4 h-4 text-primary" />
            </div>
            <p className="text-2xl font-bold text-ink mt-1">
              {totalCount}
            </p>
            <span className="text-[11px] text-ink-muted">{unmarked ? `${unmarked} unmarked` : "All marked"}</span>
          </div>

          <div className="card p-4 bg-surface border-subtle">
            <div className="flex items-center justify-between">
              <span className="text-xs text-ink-muted font-medium">Present</span>
              <CheckCircle className="w-4 h-4 text-[var(--status-success-fg)]" />
            </div>
            <div className="flex items-baseline gap-2 mt-1">
              <p className="text-2xl font-bold text-[var(--status-success-fg)]">
                {presentCount}
              </p>
              <span className="text-xs font-semibold text-[var(--status-success-fg)]">
                ({presentPercentage}%)
              </span>
            </div>
            <div className="w-full pastel-mint rounded-full h-1.5 mt-2 overflow-hidden">
              <div
                className="bg-[var(--color-accent-mint)] h-1.5 rounded-full transition-all duration-500"
                style={{ width: `${presentPercentage}%` }}
              />
            </div>
          </div>

          <div className="card p-4 bg-surface border-subtle">
            <div className="flex items-center justify-between">
              <span className="text-xs text-ink-muted font-medium">Absent</span>
              <XCircle className="w-4 h-4 text-[var(--status-danger-fg)]" />
            </div>
            <p className="text-2xl font-bold text-[var(--status-danger-fg)] mt-1">
              {absentCount}
            </p>
            <span className="text-[11px] text-ink-muted">
              {totalCount > 0 ? Math.round((absentCount / totalCount) * 100) : 0}% of class
            </span>
          </div>

          <div className="card p-4 bg-surface border-subtle">
            <div className="flex items-center justify-between">
              <span className="text-xs text-ink-muted font-medium">On Leave</span>
              <Clock className="w-4 h-4 text-[var(--status-warning-fg)]" />
            </div>
            <p className="text-2xl font-bold text-[var(--status-warning-fg)] mt-1">
              {leaveCount}
            </p>
            <span className="text-[11px] text-ink-muted">
              {totalCount > 0 ? Math.round((leaveCount / totalCount) * 100) : 0}% of class
            </span>
          </div>
        </div>
      )}

      {/* ── 3. Attendance Marking Card ────────────────────────────────────── */}
      {loading ? (
        <div className="card p-12">
          <LoadingSpinner message="Loading section students..." />
        </div>
      ) : records.length > 0 ? (
        <div className="card overflow-hidden border border-subtle">
          {/* Header & Quick Search */}
          <div className="p-4 border-b border-subtle bg-surface-muted flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h3 className="font-semibold text-ink text-sm">
                Student Attendance List ({filteredRecords.length}/{totalCount})
              </h3>
              <span className="text-xs text-ink-muted hidden sm:inline">
                • {formatDate(date)}
              </span>
            </div>

            <div className="relative max-w-xs w-full">
              <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search student or roll no..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="input pl-9 text-xs py-1.5 w-full"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-ink-muted hover:text-ink-secondary"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {/* Desktop Table View */}
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[700px]">
              <thead className="bg-surface-muted border-b border-subtle">
                <tr>
                  <th className="text-left p-3.5 font-semibold text-xs text-ink-muted uppercase tracking-wider w-20">
                    Roll No
                  </th>
                  <th className="text-left p-3.5 font-semibold text-xs text-ink-muted uppercase tracking-wider">
                    Student Details
                  </th>
                  <th className="text-center p-3.5 font-semibold text-xs text-ink-muted uppercase tracking-wider w-72">
                    Attendance Status
                  </th>
                  <th className="text-left p-3.5 font-semibold text-xs text-ink-muted uppercase tracking-wider">
                    Remarks / Reason
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filteredRecords.map((r, index) => {
                  const s = r.student;
                  const isPresent = r.status === 'PRESENT';
                  const isAbsent = r.status === 'ABSENT';
                  const isLeave = r.status === 'LEAVE';

                  return (
                    <tr
                      key={s.id}
                      className={`transition-colors ${isAbsent
                        ? 'bg-[var(--status-danger-bg)]'
                        : isLeave
                          ? 'bg-[var(--status-warning-bg)]'
                          : 'hover:bg-surface-hover'
                        }`}
                    >
                      {/* Roll Number */}
                      <td className="p-3.5 font-mono font-semibold text-xs text-ink-secondary">
                        {s.rollNumber ? (
                          <span className="px-2 py-1 rounded-md bg-surface-muted text-ink-secondary">
                            #{s.rollNumber}
                          </span>
                        ) : (
                          <span className="text-ink-muted">#{index + 1}</span>
                        )}
                      </td>

                      {/* Student Info */}
                      <td className="p-3.5">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full overflow-hidden pastel-purple flex items-center justify-center flex-shrink-0 border border-subtle">
                            {s.photoPath ? (
                              <img
                                src={getLocalFileUrl(s.photoPath)}
                                alt={s.name}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <User className="w-4 h-4 text-primary" />
                            )}
                          </div>
                          <div>
                            <p className="font-semibold text-ink text-sm">
                              {s.name}
                            </p>
                            {!r.status && <span className="text-xs font-semibold text-amber-600">Unmarked</span>}
                            {s.admissionNumber && (
                              <span className="font-mono text-[11px] text-ink-muted block">
                                {s.admissionNumber}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* 3-Way Segmented Toggle Status */}
                      <td className="p-3.5 text-center">
                        <div className="inline-flex p-1 rounded-xl bg-surface-muted border border-subtle">
                          {/* Present button */}
                          <button
                            type="button"
                            onClick={() => updateStatus(s.id, 'PRESENT')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${isPresent
                              ? 'bg-[var(--status-success-bg)] text-[var(--status-success-fg)] ring-1 ring-[var(--status-success-fg)] shadow-sm'
                              : 'text-ink-secondary hover:text-[var(--status-success-fg)] hover:bg-surface-hover'
                              }`}
                          >
                            <CheckCircle className="w-3.5 h-3.5" /> Present
                          </button>

                          {/* Absent button */}
                          <button
                            type="button"
                            onClick={() => updateStatus(s.id, 'ABSENT')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${isAbsent
                              ? 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] ring-1 ring-[var(--status-danger-fg)] shadow-sm'
                              : 'text-ink-secondary hover:text-[var(--status-danger-fg)] hover:bg-surface-hover'
                              }`}
                          >
                            <XCircle className="w-3.5 h-3.5" /> Absent
                          </button>

                          {/* Leave button */}
                          <button
                            type="button"
                            onClick={() => updateStatus(s.id, 'LEAVE')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${isLeave
                              ? 'bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)] ring-1 ring-[var(--status-warning-fg)] shadow-sm'
                              : 'text-ink-secondary hover:text-[var(--status-warning-fg)] hover:bg-surface-hover'
                              }`}
                          >
                            <Clock className="w-3.5 h-3.5" /> Leave
                          </button>
                        </div>
                      </td>

                      {/* Remarks */}
                      <td className="p-3.5">
                        <input
                          type="text"
                          placeholder={isAbsent || isLeave ? 'Reason for absence...' : 'Optional remark...'}
                          value={r.remarks || ''}
                          onChange={(e) => updateRemarks(s.id, e.target.value)}
                          className="input text-xs py-1 px-2.5 w-full max-w-xs placeholder:text-ink-muted"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Bottom Sticky Action Bar */}
          <div className="p-4 border-t border-subtle bg-surface-muted flex flex-col sm:flex-row items-center justify-between gap-3">
            <p className="text-xs text-ink-muted">
              Marked <strong className="text-[var(--status-success-fg)]">{presentCount} Present</strong>,{' '}
              <strong className="text-[var(--status-danger-fg)]">{absentCount} Absent</strong>,{' '}
              <strong className="text-[var(--status-warning-fg)]">{leaveCount} Leave</strong> out of{' '}
              <strong>{totalCount}</strong> students.
              {unmarked > 0 && <strong className="ml-2 text-amber-600">{unmarked} still unmarked</strong>}
            </p>

            <Button
              onClick={handleSave}
              loading={saving}
              disabled={loading || unmarked > 0}
              className="w-full sm:w-auto px-6 flex items-center justify-center gap-2"
            >
              <Save className="w-4 h-4" /> Save Attendance
            </Button>
          </div>
        </div>
      ) : selectedSection ? (
        <div className="card p-12 text-center">
          <EmptyState
            title="No active students found"
            description="No active students are currently enrolled in this class and section."
          />
        </div>
      ) : (
        <div className="card p-12 text-center text-ink-muted text-sm">
          Please select a Class and Section to take daily attendance.
        </div>
      )}
    </div>
  );
}
