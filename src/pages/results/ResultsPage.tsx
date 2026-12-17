import { useState, useEffect, useMemo, useRef, KeyboardEvent } from 'react';
import {
  Save,
  Award,
  Eye,
  FileDown,
  Printer,
  ClipboardCheck,
  TableProperties,
  Users,
  CheckCircle2,
  AlertTriangle,
  TrendingUp,
  Search,
  ArrowUpDown,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner, Badge, StatCard, NameAvatar, EmptyState } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Select';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { ReportCardModal } from '../../components/results/ReportCardModal';
import { apiCall } from '../../utils/helpers';
import {
  ReportCardEntry,
  ClassResultSheetPDFData,
  generateClassResultSheetPDF,
  printClassResultSheetHTML,
} from '../../utils/pdf';

interface ClassItem {
  id: string;
  name: string;
  sections: { id: string; name: string }[];
}

interface ExamItem {
  id: string;
  name: string;
  classId: string;
  class?: { id: string; name: string };
}

interface SubjectItem {
  id: string;
  name: string;
  maxMarks: number;
  passingMarks?: number;
}

interface GradingRule {
  grade: string;
  minPercent: number;
  maxPercent: number;
}

interface EntryRecord {
  student: {
    id: string;
    name: string;
    rollNumber?: string | null;
    admissionNumber?: string;
    photoPath?: string | null;
  };
  marks: string;
  savedMarks: string;
  maxMarks: number;
  passingMarks: number;
}

interface SheetRow {
  student: Record<string, unknown> & {
    id: string;
    name: string;
    rollNumber?: string | null;
    admissionNumber?: string;
    photoPath?: string | null;
    section?: { name?: string };
  };
  subjectMarks: Record<
    string,
    {
      subjectId: string;
      subjectName: string;
      maxMarks: number;
      passingMarks: number;
      marksObtained: number | null;
      percentage: number | null;
      grade: string;
      passed: boolean | null;
      entered: boolean;
    }
  >;
  rawResults: Record<string, unknown>[];
  totalObtained: number;
  totalMax: number;
  enteredCount: number;
  percentage: number;
  grade: string;
  status: 'PASS' | 'FAIL' | 'PENDING';
  rank: number | null;
  attendance: { present: number; workingDays: number; percentage: number };
}

interface ExamSheetResponse {
  exam: ExamItem & { academicYear?: { name?: string } };
  subjects: SubjectItem[];
  rows: SheetRow[];
  enableRanking: boolean;
  summary: {
    totalStudents: number;
    evaluatedCount: number;
    passCount: number;
    failCount: number;
    pendingCount: number;
    passPercentage: number;
    averagePercentage: number;
  };
}

function computeLocalGrade(percentage: number, rules: GradingRule[]): string {
  const sorted = [...rules].sort((a, b) => b.minPercent - a.minPercent);
  for (const r of sorted) {
    if (percentage >= r.minPercent && percentage <= r.maxPercent) return r.grade;
  }
  return 'F';
}

export default function ResultsPage() {
  const { academicYear, schoolSettings } = useApp();
  const { success, error: showError } = useToast();

  const [activeTab, setActiveTab] = useState<'entry' | 'sheet'>('entry');
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [exams, setExams] = useState<ExamItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [gradingRules, setGradingRules] = useState<GradingRule[]>([]);

  const [selectedExam, setSelectedExam] = useState('');
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedSection, setSelectedSection] = useState('');
  const [selectedSubject, setSelectedSubject] = useState('');

  // Marks entry state
  const [records, setRecords] = useState<EntryRecord[]>([]);
  const [loadingEntry, setLoadingEntry] = useState(false);
  const [saving, setSaving] = useState(false);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  // Broadsheet state
  const [sheetData, setSheetData] = useState<ExamSheetResponse | null>(null);
  const [loadingSheet, setLoadingSheet] = useState(false);
  const [sheetSearch, setSheetSearch] = useState('');
  const [sheetSort, setSheetSort] = useState<'roll' | 'rank'>('roll');

  // Modals
  const [showRankings, setShowRankings] = useState(false);
  const [rankings, setRankings] = useState<
    {
      rank: number;
      student: { id: string; name: string; rollNumber?: string; admissionNumber?: string };
      totalObtained: number;
      totalMax: number;
      percentage: number;
      passed?: boolean;
    }[]
  >([]);
  const [loadingRankings, setLoadingRankings] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportEntries, setReportEntries] = useState<ReportCardEntry[]>([]);

  useEffect(() => {
    loadInitialData();
  }, []);

  useEffect(() => {
    if (academicYear?.id) loadExams();
  }, [academicYear?.id]);

  useEffect(() => {
    if (selectedClass) {
      loadSubjects(selectedClass);
    } else {
      setSubjects([]);
      setSelectedSubject('');
    }
  }, [selectedClass]);

  useEffect(() => {
    if (activeTab === 'entry' && selectedExam && selectedSubject) {
      loadResults();
    } else if (activeTab === 'entry') {
      setRecords([]);
    }
  }, [activeTab, selectedExam, selectedSubject, selectedSection]);

  useEffect(() => {
    if (activeTab === 'sheet' && selectedExam) {
      loadSheet();
    }
  }, [activeTab, selectedExam, selectedSection]);

  const loadInitialData = async () => {
    try {
      const [cls, rules] = await Promise.all([
        apiCall(() => window.api.classes.list()),
        apiCall(() => window.api.grading.list()),
      ]);
      setClasses((cls as ClassItem[]) || []);
      setGradingRules((rules as GradingRule[]) || []);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load classes');
    }
  };

  const loadExams = async () => {
    try {
      const data = (await apiCall(() => window.api.exams.list(academicYear?.id))) as ExamItem[];
      const list = data || [];
      setExams(list);
      if (list.length > 0 && !list.some((e) => e.id === selectedExam)) {
        const first = list[0];
        setSelectedExam(first.id);
        setSelectedClass(first.classId || '');
        setSelectedSection('');
      } else if (list.length === 0) {
        setSelectedExam('');
        setSelectedClass('');
        setSelectedSubject('');
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load exams');
    }
  };

  const loadSubjects = async (classId: string) => {
    try {
      const data = (await apiCall(() => window.api.subjects.list(classId))) as SubjectItem[];
      const list = data || [];
      setSubjects(list);
      setSelectedSubject((prev) => (prev && list.some((s) => s.id === prev) ? prev : list[0]?.id || ''));
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load subjects');
    }
  };

  const loadResults = async () => {
    setLoadingEntry(true);
    try {
      const data = (await apiCall(() =>
        window.api.results.getEntry(selectedExam, selectedSubject, selectedSection || undefined)
      )) as {
        records: {
          student: EntryRecord['student'];
          result: { marksObtained: number } | null;
        }[];
        subject: { maxMarks: number; passingMarks?: number };
      };
      setRecords(
        (data.records || []).map((r) => {
          const val = r.result ? String(r.result.marksObtained) : '';
          return {
            student: r.student,
            marks: val,
            savedMarks: val,
            maxMarks: data.subject.maxMarks,
            passingMarks: data.subject.passingMarks ?? 33,
          };
        })
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load marks entry');
    } finally {
      setLoadingEntry(false);
    }
  };

  const loadSheet = async () => {
    if (!selectedExam) return;
    setLoadingSheet(true);
    try {
      const data = (await apiCall(() =>
        window.api.results.getSheet(selectedExam, selectedSection || undefined)
      )) as ExamSheetResponse;
      setSheetData(data);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load class result sheet');
    } finally {
      setLoadingSheet(false);
    }
  };

  const handleExamChange = (examId: string) => {
    setSelectedExam(examId);
    setSelectedSection('');
    const found = exams.find((e) => e.id === examId);
    if (found?.classId) {
      setSelectedClass(found.classId);
    }
  };

  const handleClassChange = (classId: string) => {
    setSelectedClass(classId);
    setSelectedSection('');
    setSelectedSubject('');
    const matchingExam = exams.find((e) => e.classId === classId);
    setSelectedExam(matchingExam?.id || '');
  };

  const updateMarks = (studentId: string, marks: string) => {
    setRecords((prev) => prev.map((r) => (r.student.id === studentId ? { ...r, marks } : r)));
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>, idx: number) => {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      inputRefs.current[idx + 1]?.focus();
      inputRefs.current[idx + 1]?.select();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      inputRefs.current[idx - 1]?.focus();
      inputRefs.current[idx - 1]?.select();
    }
  };

  const hasUnsavedChanges = useMemo(
    () => records.some((r) => r.marks.trim() !== r.savedMarks.trim()),
    [records]
  );

  const entryStats = useMemo(() => {
    const entered = records.filter((r) => r.marks.trim() !== '' && !Number.isNaN(Number(r.marks)));
    const passed = entered.filter((r) => Number(r.marks) >= r.passingMarks).length;
    const failed = entered.length - passed;
    const maxVal = entered.length > 0 ? Math.max(...entered.map((r) => Number(r.marks))) : 0;
    const avgPct =
      entered.length > 0
        ? Math.round(
            (entered.reduce((s, r) => s + (r.maxMarks > 0 ? (Number(r.marks) / r.maxMarks) * 100 : 0), 0) /
              entered.length) *
              10
          ) / 10
        : 0;
    return { total: records.length, enteredCount: entered.length, passed, failed, maxVal, avgPct };
  }, [records]);

  const handleSave = async () => {
    if (!selectedExam || !selectedSubject || !academicYear?.id) return;

    const toSave: { studentId: string; marksObtained: number }[] = [];
    for (const r of records) {
      const trimmed = r.marks.trim();
      if (!trimmed) continue;
      const num = Number(trimmed);
      if (Number.isNaN(num) || num < 0) {
        showError(`Marks for ${r.student.name} cannot be negative.`);
        return;
      }
      if (num > r.maxMarks) {
        showError(`Marks for ${r.student.name} cannot exceed ${r.maxMarks}.`);
        return;
      }
      toSave.push({ studentId: r.student.id, marksObtained: num });
    }

    if (toSave.length === 0) {
      showError('Please enter marks for at least one student.');
      return;
    }

    setSaving(true);
    try {
      await apiCall(() =>
        window.api.results.save({
          examId: selectedExam,
          subjectId: selectedSubject,
          academicYearId: academicYear.id,
          records: toSave,
        })
      );
      success('Results saved successfully!');
      await loadResults();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to save results');
    } finally {
      setSaving(false);
    }
  };

  const handleViewRankings = async () => {
    if (!selectedExam) {
      showError('Please select an exam first.');
      return;
    }
    setShowRankings(true);
    setLoadingRankings(true);
    try {
      const data = (await apiCall(() =>
        window.api.results.getRankings(selectedExam, selectedSection || undefined)
      )) as typeof rankings;
      setRankings(data || []);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load rankings');
    } finally {
      setLoadingRankings(false);
    }
  };

  const selectedExamObj = exams.find((e) => e.id === selectedExam);
  const selectedClassData = classes.find((c) => c.id === selectedClass);
  const selectedSectionObj = selectedClassData?.sections.find((s) => s.id === selectedSection);

  const handlePreviewStudentReportCard = async (studentId: string) => {
    if (!selectedExam) return;
    try {
      const [stu, res, att] = await Promise.all([
        apiCall(() => window.api.students.get(studentId)),
        apiCall(() => window.api.results.getStudent(studentId, selectedExam)),
        apiCall(() => window.api.students.getAttendance(studentId, academicYear?.id)),
      ]);
      const resData = res as { results: Record<string, unknown>[]; summary?: Record<string, unknown> };
      setReportEntries([
        {
          student: stu as Record<string, unknown>,
          results: resData.results || [],
          summary: resData.summary || {},
          attendance: (att as Record<string, number>) || {},
          examName: selectedExamObj?.name,
          sessionName: academicYear?.name,
        },
      ]);
      setReportModalOpen(true);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load report card');
    }
  };

  const handlePreviewBulkReportCards = () => {
    if (!sheetData) return;
    const evaluated = sheetData.rows.filter((r) => r.enteredCount > 0);
    if (evaluated.length === 0) {
      showError('No evaluated student marks found in this class/section yet.');
      return;
    }
    const entries: ReportCardEntry[] = evaluated.map((row) => ({
      student: row.student,
      results: row.rawResults,
      summary: {
        totalObtained: row.totalObtained,
        totalMax: row.totalMax,
        percentage: row.percentage,
        grade: row.grade,
        rank: row.rank,
        result: row.status,
      },
      attendance: row.attendance,
      examName: sheetData.exam?.name || selectedExamObj?.name,
      sessionName: sheetData.exam?.academicYear?.name || academicYear?.name,
    }));
    setReportEntries(entries);
    setReportModalOpen(true);
  };

  const buildSheetExportPayload = (): ClassResultSheetPDFData | null => {
    if (!sheetData) return null;
    return {
      examName: sheetData.exam?.name || selectedExamObj?.name || 'Examination',
      className: selectedClassData?.name || sheetData.exam?.class?.name || '-',
      sectionName: selectedSectionObj?.name,
      sessionName: sheetData.exam?.academicYear?.name || academicYear?.name,
      subjects: sheetData.subjects.map((s) => ({
        id: s.id,
        name: s.name,
        maxMarks: s.maxMarks,
        passingMarks: s.passingMarks ?? 33,
      })),
      rows: filteredSheetRows.map((r) => ({
        rollNumber: r.student.rollNumber,
        admissionNumber: r.student.admissionNumber,
        studentName: r.student.name,
        totalObtained: r.totalObtained,
        totalMax: r.totalMax,
        percentage: r.percentage,
        grade: r.grade,
        rank: r.rank,
        status: r.status,
        subjectMarks: r.subjectMarks,
      })),
      summary: sheetData.summary,
    };
  };

  const handleExportBroadsheetPDF = async () => {
    const payload = buildSheetExportPayload();
    if (!payload) return;
    await generateClassResultSheetPDF(payload, schoolSettings as Record<string, string | boolean | null>);
    success('Class result sheet PDF exported');
  };

  const handlePrintBroadsheet = async () => {
    const payload = buildSheetExportPayload();
    if (!payload) return;
    await printClassResultSheetHTML(payload, schoolSettings as Record<string, string | boolean | null>);
  };

  const filteredExams = useMemo(() => {
    if (!selectedClass) return exams;
    const forClass = exams.filter((e) => e.classId === selectedClass);
    return forClass.length > 0 ? forClass : exams;
  }, [exams, selectedClass]);

  const filteredSheetRows = useMemo(() => {
    if (!sheetData) return [];
    const q = sheetSearch.trim().toLowerCase();
    const list = sheetData.rows.filter((r) => {
      if (!q) return true;
      return (
        r.student.name.toLowerCase().includes(q) ||
        (r.student.admissionNumber || '').toLowerCase().includes(q) ||
        (r.student.rollNumber || '').toLowerCase().includes(q)
      );
    });
    if (sheetSort === 'rank') {
      return [...list].sort((a, b) => {
        if (a.rank && b.rank) return a.rank - b.rank;
        if (a.rank) return -1;
        if (b.rank) return 1;
        return a.student.name.localeCompare(b.student.name);
      });
    }
    return list;
  }, [sheetData, sheetSearch, sheetSort]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Results & Report Cards"
        subtitle="Enter subject marks, inspect class tabulation sheets, and print official report cards"
        actions={
          selectedExam ? (
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={handleViewRankings}>
                <Award className="w-4 h-4" /> Class Rankings
              </Button>
            </div>
          ) : undefined
        }
      />

      {/* Mode Switcher + Filter Bar */}
      <div className="card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-subtle pb-3">
          <div className="inline-flex p-1 rounded-xl bg-surface-muted border border-subtle">
            <button
              type="button"
              onClick={() => setActiveTab('entry')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                activeTab === 'entry'
                  ? 'bg-primary text-white shadow-sm'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <ClipboardCheck className="w-4 h-4" /> Marks Entry
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('sheet')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                activeTab === 'sheet'
                  ? 'bg-primary text-white shadow-sm'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <TableProperties className="w-4 h-4" /> Class Result Sheet
            </button>
          </div>

          {hasUnsavedChanges && activeTab === 'entry' && (
            <Badge variant="warning">Unsaved marks changes</Badge>
          )}
        </div>

        <div className={`grid grid-cols-1 gap-4 ${activeTab === 'entry' ? 'md:grid-cols-4' : 'md:grid-cols-3'}`}>
          <Select
            label="Exam"
            options={filteredExams.map((e) => ({
              value: e.id,
              label: e.class?.name ? `${e.name} (Class ${e.class.name})` : e.name,
            }))}
            placeholder={exams.length === 0 ? 'No exams in this session' : 'Select exam'}
            value={selectedExam}
            onChange={(e) => handleExamChange(e.target.value)}
          />
          <Select
            label="Class"
            options={classes.map((c) => ({ value: c.id, label: `Class ${c.name}` }))}
            placeholder="Select class"
            value={selectedClass}
            onChange={(e) => handleClassChange(e.target.value)}
          />
          <Select
            label="Section"
            options={(selectedClassData?.sections || []).map((s) => ({
              value: s.id,
              label: `Section ${s.name}`,
            }))}
            placeholder="All sections"
            value={selectedSection}
            onChange={(e) => setSelectedSection(e.target.value)}
          />
          {activeTab === 'entry' && (
            <Select
              label="Subject"
              options={subjects.map((s) => ({
                value: s.id,
                label: `${s.name} (Max ${s.maxMarks})`,
              }))}
              placeholder={subjects.length === 0 ? 'No subjects for class' : 'Select subject'}
              value={selectedSubject}
              onChange={(e) => setSelectedSubject(e.target.value)}
            />
          )}
        </div>
      </div>

      {exams.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Award className="w-12 h-12" />}
            title="No Examinations Found"
            description="Create an examination in the Examinations section first to start entering marks and generating report cards."
          />
        </div>
      ) : activeTab === 'entry' ? (
        loadingEntry ? (
          <LoadingSpinner message="Loading student marks sheet..." />
        ) : !selectedExam || !selectedSubject ? (
          <div className="card">
            <EmptyState
              icon={<ClipboardCheck className="w-10 h-10" />}
              title="Select Exam & Subject"
              description="Choose an examination and subject above to view students and enter marks."
            />
          </div>
        ) : records.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<Users className="w-10 h-10" />}
              title="No Students Found"
              description="There are no active students enrolled in the selected class/section for this session."
            />
          </div>
        ) : (
          <div className="space-y-4">
            {/* Subject Live KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <StatCard
                title="Students Entered"
                value={`${entryStats.enteredCount} / ${entryStats.total}`}
                icon={<Users className="w-5 h-5" />}
                tone="purple"
              />
              <StatCard
                title="Passed"
                value={entryStats.passed}
                icon={<CheckCircle2 className="w-5 h-5" />}
                tone="mint"
              />
              <StatCard
                title="Failed"
                value={entryStats.failed}
                icon={<AlertTriangle className="w-5 h-5" />}
                tone="rose"
              />
              <StatCard
                title="Subject Average / Max"
                value={`${entryStats.avgPct}% (${entryStats.maxVal} top)`}
                icon={<TrendingUp className="w-5 h-5" />}
                tone="sky"
              />
            </div>

            <div className="card overflow-hidden">
              <div className="px-4 py-3 border-b border-subtle flex flex-wrap items-center justify-between gap-2 bg-surface-muted/50">
                <p className="text-xs text-ink-muted">
                  Tip: Press <kbd className="px-1.5 py-0.5 rounded bg-surface border border-subtle text-[11px]">Enter</kbd> or{' '}
                  <kbd className="px-1.5 py-0.5 rounded bg-surface border border-subtle text-[11px]">↓</kbd> to jump quickly to the next student.
                </p>
                <Button onClick={handleSave} loading={saving} size="sm">
                  <Save className="w-4 h-4" /> Save Results
                </Button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="table-head">
                    <tr>
                      <th className="text-left p-3.5 w-16">Roll</th>
                      <th className="text-left p-3.5">Student</th>
                      <th className="text-left p-3.5 w-32">Marks</th>
                      <th className="text-center p-3.5 w-28">Max / Pass</th>
                      <th className="text-center p-3.5 w-20">%</th>
                      <th className="text-center p-3.5 w-20">Grade</th>
                      <th className="text-center p-3.5 w-24">Status</th>
                      <th className="text-right p-3.5 w-32">Report Card</th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((r, idx) => {
                      const trimmed = r.marks.trim();
                      const hasVal = trimmed !== '' && !Number.isNaN(Number(trimmed));
                      const num = hasVal ? Number(trimmed) : 0;
                      const invalid = hasVal && (num < 0 || num > r.maxMarks);
                      const pct = hasVal && r.maxMarks > 0 ? Math.round((num / r.maxMarks) * 10000) / 100 : null;
                      const grade = pct !== null ? computeLocalGrade(pct, gradingRules) : '-';
                      const passed = hasVal && !invalid ? num >= r.passingMarks : null;
                      const dirty = trimmed !== r.savedMarks.trim();

                      return (
                        <tr
                          key={r.student.id}
                          className={`border-t border-subtle transition-colors ${
                            dirty ? 'bg-primary-soft/20' : 'hover:bg-surface-hover/50'
                          }`}
                        >
                          <td className="p-3.5 text-ink-muted font-medium">{r.student.rollNumber || '-'}</td>
                          <td className="p-3.5">
                            <div className="flex items-center gap-2.5">
                              <NameAvatar name={r.student.name} photoPath={r.student.photoPath} />
                              <div>
                                <div className="font-medium text-ink">{r.student.name}</div>
                                {r.student.admissionNumber && (
                                  <div className="text-xs text-ink-muted">{r.student.admissionNumber}</div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="p-3.5">
                            <Input
                              ref={(el) => {
                                inputRefs.current[idx] = el;
                              }}
                              type="number"
                              min="0"
                              max={r.maxMarks}
                              step="0.5"
                              value={r.marks}
                              onChange={(e) => updateMarks(r.student.id, e.target.value)}
                              onKeyDown={(e) => handleInputKeyDown(e, idx)}
                              placeholder="0"
                              error={invalid ? `0 - ${r.maxMarks}` : undefined}
                              className="w-24"
                            />
                          </td>
                          <td className="p-3.5 text-center text-ink-muted">
                            {r.maxMarks} / <span className="text-ink-secondary">{r.passingMarks}</span>
                          </td>
                          <td className="p-3.5 text-center font-medium">
                            {pct !== null && !invalid ? `${pct}%` : '-'}
                          </td>
                          <td className="p-3.5 text-center">
                            {pct !== null && !invalid ? (
                              <Badge variant={passed ? 'info' : 'danger'}>{grade}</Badge>
                            ) : (
                              <span className="text-ink-muted">-</span>
                            )}
                          </td>
                          <td className="p-3.5 text-center">
                            {passed === null ? (
                              <Badge variant="gray">Pending</Badge>
                            ) : passed ? (
                              <Badge variant="success">PASS</Badge>
                            ) : (
                              <Badge variant="danger">FAIL</Badge>
                            )}
                          </td>
                          <td className="p-3.5 text-right">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => handlePreviewStudentReportCard(r.student.id)}
                            >
                              <Eye className="w-3.5 h-3.5" /> View
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="p-4 border-t border-subtle flex justify-end">
                <Button onClick={handleSave} loading={saving}>
                  <Save className="w-4 h-4" /> Save Results
                </Button>
              </div>
            </div>
          </div>
        )
      ) : loadingSheet ? (
        <LoadingSpinner message="Building class tabulation sheet..." />
      ) : !selectedExam || !sheetData ? (
        <div className="card">
          <EmptyState
            icon={<TableProperties className="w-10 h-10" />}
            title="Select an Exam"
            description="Choose an exam above to view the complete subject-wise class result sheet."
          />
        </div>
      ) : (
        <div className="space-y-4">
          {/* Class Result Sheet Summary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard
              title="Class Strength"
              value={`${sheetData.summary.evaluatedCount} / ${sheetData.summary.totalStudents} evaluated`}
              icon={<Users className="w-5 h-5" />}
              tone="purple"
            />
            <StatCard
              title="Pass Count & Rate"
              value={`${sheetData.summary.passCount} (${sheetData.summary.passPercentage}%)`}
              icon={<CheckCircle2 className="w-5 h-5" />}
              tone="mint"
            />
            <StatCard
              title="Needs Improvement / Fail"
              value={sheetData.summary.failCount}
              icon={<AlertTriangle className="w-5 h-5" />}
              tone="rose"
            />
            <StatCard
              title="Class Average"
              value={`${sheetData.summary.averagePercentage}%`}
              icon={<TrendingUp className="w-5 h-5" />}
              tone="sky"
            />
          </div>

          <div className="card overflow-hidden">
            {/* Sheet Actions Bar */}
            <div className="p-4 border-b border-subtle flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
                <div className="relative flex-1 max-w-xs">
                  <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={sheetSearch}
                    onChange={(e) => setSheetSearch(e.target.value)}
                    placeholder="Search student, roll no, adm no..."
                    className="input-base pl-9 w-full"
                  />
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setSheetSort((prev) => (prev === 'roll' ? 'rank' : 'roll'))}
                >
                  <ArrowUpDown className="w-3.5 h-3.5" />
                  Sort: {sheetSort === 'roll' ? 'Roll No' : 'Rank'}
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="secondary" onClick={handlePrintBroadsheet}>
                  <Printer className="w-4 h-4" /> Print Sheet
                </Button>
                <Button size="sm" variant="secondary" onClick={handleExportBroadsheetPDF}>
                  <FileDown className="w-4 h-4" /> Broadsheet PDF
                </Button>
                <Button size="sm" onClick={handlePreviewBulkReportCards}>
                  <Award className="w-4 h-4" /> All Report Cards
                </Button>
              </div>
            </div>

            {filteredSheetRows.length === 0 ? (
              <EmptyState
                icon={<TableProperties className="w-10 h-10" />}
                title="No Students Match"
                description="No student rows match your search or section filter."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="table-head">
                    <tr>
                      <th className="text-left p-3 w-14">Roll</th>
                      <th className="text-left p-3 min-w-[180px]">Student</th>
                      {sheetData.subjects.map((subj) => (
                        <th key={subj.id} className="text-center p-3 min-w-[90px]">
                          <div>{subj.name}</div>
                          <div className="text-[10px] font-normal text-ink-muted">
                            /{subj.maxMarks} (Pass {subj.passingMarks ?? 33})
                          </div>
                        </th>
                      ))}
                      <th className="text-center p-3">Total</th>
                      <th className="text-center p-3">%</th>
                      <th className="text-center p-3">Grade</th>
                      <th className="text-center p-3">Rank</th>
                      <th className="text-center p-3">Result</th>
                      <th className="text-right p-3">Card</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSheetRows.map((row) => (
                      <tr key={row.student.id} className="border-t border-subtle hover:bg-surface-hover/40">
                        <td className="p-3 text-ink-muted font-medium">{row.student.rollNumber || '-'}</td>
                        <td className="p-3">
                          <div className="flex items-center gap-2.5">
                            <NameAvatar name={row.student.name} photoPath={row.student.photoPath} />
                            <div>
                              <div className="font-medium text-ink">{row.student.name}</div>
                              <div className="text-xs text-ink-muted">
                                {row.student.admissionNumber}
                                {row.student.section?.name ? ` • Sec ${row.student.section.name}` : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        {sheetData.subjects.map((subj) => {
                          const cell = row.subjectMarks[subj.id];
                          if (!cell || !cell.entered || cell.marksObtained === null) {
                            return (
                              <td key={subj.id} className="p-3 text-center text-ink-muted">
                                -
                              </td>
                            );
                          }
                          return (
                            <td key={subj.id} className="p-3 text-center">
                              <span
                                className={
                                  cell.passed === false
                                    ? 'inline-block px-2 py-0.5 rounded bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] font-semibold'
                                    : 'font-medium text-ink'
                                }
                              >
                                {cell.marksObtained}
                              </span>
                            </td>
                          );
                        })}
                        <td className="p-3 text-center font-semibold">
                          {row.totalMax > 0 ? `${row.totalObtained}/${row.totalMax}` : '-'}
                        </td>
                        <td className="p-3 text-center font-semibold">
                          {row.totalMax > 0 ? `${row.percentage}%` : '-'}
                        </td>
                        <td className="p-3 text-center">
                          {row.grade !== '-' ? <Badge variant="info">{row.grade}</Badge> : '-'}
                        </td>
                        <td className="p-3 text-center font-bold">
                          {row.rank ? (
                            <Badge variant={row.rank <= 3 ? 'success' : 'gray'}>#{row.rank}</Badge>
                          ) : (
                            '-'
                          )}
                        </td>
                        <td className="p-3 text-center">
                          {row.status === 'PASS' ? (
                            <Badge variant="success">PASS</Badge>
                          ) : row.status === 'FAIL' ? (
                            <Badge variant="danger">FAIL</Badge>
                          ) : (
                            <Badge variant="gray">PENDING</Badge>
                          )}
                        </td>
                        <td className="p-3 text-right">
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={row.enteredCount === 0}
                            onClick={() => {
                              setReportEntries([
                                {
                                  student: row.student,
                                  results: row.rawResults,
                                  summary: {
                                    totalObtained: row.totalObtained,
                                    totalMax: row.totalMax,
                                    percentage: row.percentage,
                                    grade: row.grade,
                                    rank: row.rank,
                                    result: row.status,
                                  },
                                  attendance: row.attendance,
                                  examName: sheetData.exam?.name || selectedExamObj?.name,
                                  sessionName: sheetData.exam?.academicYear?.name || academicYear?.name,
                                },
                              ]);
                              setReportModalOpen(true);
                            }}
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Class Rankings Modal */}
      <Modal isOpen={showRankings} onClose={() => setShowRankings(false)} title="Class Rankings" size="lg">
        {loadingRankings ? (
          <LoadingSpinner />
        ) : rankings.length === 0 ? (
          <p className="text-sm text-ink-muted py-6 text-center">
            No results recorded yet for this exam (or ranking is disabled in Settings).
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="table-head">
                <tr>
                  <th className="text-left p-3">Rank</th>
                  <th className="text-left p-3">Student</th>
                  <th className="text-right p-3">Marks</th>
                  <th className="text-right p-3">%</th>
                  <th className="text-center p-3">Status</th>
                  <th className="text-right p-3">Report Card</th>
                </tr>
              </thead>
              <tbody>
                {rankings.map((row) => (
                  <tr key={row.student.id} className="border-t border-subtle">
                    <td className="p-3 font-bold">
                      <Badge variant={row.rank <= 3 ? 'success' : 'info'}>#{row.rank}</Badge>
                    </td>
                    <td className="p-3 font-medium">{row.student.name}</td>
                    <td className="p-3 text-right">
                      {row.totalObtained}/{row.totalMax}
                    </td>
                    <td className="p-3 text-right font-semibold">{row.percentage}%</td>
                    <td className="p-3 text-center">
                      {row.passed === false ? (
                        <Badge variant="danger">FAIL</Badge>
                      ) : (
                        <Badge variant="success">PASS</Badge>
                      )}
                    </td>
                    <td className="p-3 text-right">
                      <Button size="sm" variant="secondary" onClick={() => handlePreviewStudentReportCard(row.student.id)}>
                        <Eye className="w-3.5 h-3.5 mr-1" /> Card
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      {/* Report Card Live Preview, Download & Print Modal */}
      <ReportCardModal
        isOpen={reportModalOpen}
        onClose={() => setReportModalOpen(false)}
        entries={reportEntries}
        schoolSettings={schoolSettings}
      />
    </div>
  );
}
