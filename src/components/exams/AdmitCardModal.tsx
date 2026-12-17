import { useState, useEffect } from 'react';
import { FileDown, Printer, Save, CalendarClock, Ticket } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { LoadingSpinner } from '../ui/Common';
import { useToast } from '../../context/ToastContext';
import { apiCall } from '../../utils/helpers';
import {
  AdmitCardScheduleItem,
  AdmitCardStudent,
  generateAdmitCardsPDF,
  printAdmitCardsHTML,
} from '../../utils/pdf';

interface AdmitCardModalProps {
  isOpen: boolean;
  onClose: () => void;
  examId: string | null;
  schoolSettings: Record<string, unknown> | null;
}

export function AdmitCardModal({
  isOpen,
  onClose,
  examId,
  schoolSettings,
}: AdmitCardModalProps) {
  const { success, error: showError } = useToast();
  const [loading, setLoading] = useState(false);
  const [savingSched, setSavingSched] = useState(false);
  const [busy, setBusy] = useState<'pdf' | 'print' | null>(null);
  const [examName, setExamName] = useState('');
  const [sessionName, setSessionName] = useState('');
  const [schedule, setSchedule] = useState<AdmitCardScheduleItem[]>([]);
  const [students, setStudents] = useState<AdmitCardStudent[]>([]);
  const [tab, setTab] = useState<'cards' | 'schedule'>('cards');

  useEffect(() => {
    if (isOpen && examId) {
      loadAdmitData();
    }
  }, [isOpen, examId]);

  const loadAdmitData = async () => {
    if (!examId) return;
    setLoading(true);
    try {
      const res = (await apiCall(() =>
        window.api.exams.getAdmitCards(examId)
      )) as {
        exam: { name: string; academicYear?: { name?: string }; class?: { name?: string } };
        schedule: AdmitCardScheduleItem[];
        students: Array<{
          id: string;
          name: string;
          admissionNumber: string;
          rollNumber?: string | null;
          fatherName?: string | null;
          dateOfBirth?: string | null;
          photoPath?: string | null;
          class?: { name?: string } | null;
          section?: { id?: string; name?: string } | null;
        }>;
      };
      setExamName(res.exam?.name || 'Examination');
      setSessionName(res.exam?.academicYear?.name || '');
      setSchedule(res.schedule || []);
      setStudents(
        (res.students || []).map((s) => ({
          id: s.id,
          name: s.name,
          admissionNumber: s.admissionNumber,
          rollNumber: s.rollNumber,
          fatherName: s.fatherName,
          dateOfBirth: s.dateOfBirth,
          photoPath: s.photoPath,
          className: s.class?.name || res.exam?.class?.name || null,
          sectionName: s.section?.name || null,
        }))
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load admit card data');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveSchedule = async () => {
    if (!examId) return;
    setSavingSched(true);
    try {
      await apiCall(() => window.api.exams.saveSchedule(examId, schedule));
      success('Exam date sheet saved for Admit Cards!');
      setTab('cards');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to save exam schedule');
    } finally {
      setSavingSched(false);
    }
  };

  const handleDownloadPdf = async () => {
    setBusy('pdf');
    try {
      await generateAdmitCardsPDF(
        examName,
        sessionName,
        schedule,
        students,
        schoolSettings as Record<string, string | boolean | null> | null
      );
      success('Admit Cards PDF downloaded');
    } finally {
      setBusy(null);
    }
  };

  const handlePrint = async () => {
    setBusy('print');
    try {
      await printAdmitCardsHTML(
        examName,
        sessionName,
        schedule,
        students,
        schoolSettings as Record<string, string | boolean | null> | null
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Admit Cards — ${examName || 'Examination'}`} size="xl">
      {loading ? (
        <LoadingSpinner message="Loading admit cards and exam date sheet..." />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-surface-muted border border-subtle">
            <div className="inline-flex p-1 rounded-xl bg-surface border border-subtle">
              <button
                type="button"
                onClick={() => setTab('cards')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  tab === 'cards' ? 'bg-primary text-white' : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <Ticket className="w-3.5 h-3.5" /> Admit Cards ({students.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('schedule')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  tab === 'schedule' ? 'bg-primary text-white' : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <CalendarClock className="w-3.5 h-3.5" /> Edit Date Sheet ({schedule.length})
              </button>
            </div>

            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                loading={busy === 'pdf'}
                disabled={students.length === 0 || busy !== null}
                onClick={handleDownloadPdf}
              >
                <FileDown className="w-4 h-4" /> Download PDF
              </Button>
              <Button
                size="sm"
                loading={busy === 'print'}
                disabled={students.length === 0 || busy !== null}
                onClick={handlePrint}
              >
                <Printer className="w-4 h-4" /> Print Admit Cards
              </Button>
            </div>
          </div>

          {tab === 'schedule' ? (
            <div className="space-y-3">
              {schedule.length === 0 ? (
                <p className="text-sm text-ink-muted py-6 text-center">
                  No subjects found for this class. Add subjects in the Subjects module first.
                </p>
              ) : (
                <div className="max-h-[55vh] overflow-y-auto space-y-2 pr-1">
                  {schedule.map((row, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 p-3 rounded-xl bg-surface-muted border border-subtle items-end"
                    >
                      <Input
                        label="Subject"
                        value={row.subjectName}
                        onChange={(e) => {
                          const next = [...schedule];
                          next[idx] = { ...next[idx], subjectName: e.target.value };
                          setSchedule(next);
                        }}
                      />
                      <Input
                        label="Exam Date"
                        type="date"
                        value={row.examDate}
                        onChange={(e) => {
                          const next = [...schedule];
                          next[idx] = { ...next[idx], examDate: e.target.value };
                          setSchedule(next);
                        }}
                      />
                      <Input
                        label="Start Time"
                        value={row.startTime}
                        onChange={(e) => {
                          const next = [...schedule];
                          next[idx] = { ...next[idx], startTime: e.target.value };
                          setSchedule(next);
                        }}
                      />
                      <Input
                        label="End Time"
                        value={row.endTime}
                        onChange={(e) => {
                          const next = [...schedule];
                          next[idx] = { ...next[idx], endTime: e.target.value };
                          setSchedule(next);
                        }}
                      />
                      <Input
                        label="Room No"
                        placeholder="e.g. Hall 1"
                        value={row.roomNo || ''}
                        onChange={(e) => {
                          const next = [...schedule];
                          next[idx] = { ...next[idx], roomNo: e.target.value };
                          setSchedule(next);
                        }}
                      />
                    </div>
                  ))}
                </div>
              )}
              <div className="flex justify-end pt-2">
                <Button onClick={handleSaveSchedule} loading={savingSched}>
                  <Save className="w-4 h-4" /> Save Date Sheet
                </Button>
              </div>
            </div>
          ) : students.length === 0 ? (
            <p className="text-sm text-ink-muted py-10 text-center">
              No active students enrolled in this exam's class.
            </p>
          ) : (
            <div className="max-h-[58vh] overflow-y-auto scrollbar-subtle space-y-3 pr-1">
              {students.map((stu) => (
                <div
                  key={stu.id}
                  className="bg-white text-[#181824] border border-[#b91c1c] rounded-lg p-3.5 shadow-sm"
                >
                  <div className="bg-[#b91c1c] text-white text-center text-xs font-bold py-1 mb-2.5 rounded-sm">
                    EXAMINATION ADMIT CARD — {examName.toUpperCase()}
                    {sessionName ? ` (${sessionName})` : ''}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                    <div><span className="text-[#6b7280]">Student: </span><strong>{stu.name}</strong></div>
                    <div><span className="text-[#6b7280]">Roll No: </span><strong>{stu.rollNumber || '-'}</strong></div>
                    <div><span className="text-[#6b7280]">Adm No: </span><strong>{stu.admissionNumber}</strong></div>
                    <div><span className="text-[#6b7280]">Father: </span><strong>{stu.fatherName || '-'}</strong></div>
                    <div><span className="text-[#6b7280]">Class: </span><strong>Class {stu.className || '-'}{stu.sectionName ? ` - ${stu.sectionName}` : ''}</strong></div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
