import { useState, useEffect } from 'react';
import { FileDown, Printer, ChevronLeft, ChevronRight, User } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { formatDate, getLocalFileUrl } from '../../utils/helpers';
import {
  ReportCardEntry,
  generateReportCardsPDF,
  printReportCardsHTML,
  getReceiptBranding,
} from '../../utils/pdf';

interface ReportCardModalProps {
  isOpen: boolean;
  onClose: () => void;
  entries: ReportCardEntry[];
  schoolSettings: Record<string, unknown> | null;
}

export function ReportCardModal({
  isOpen,
  onClose,
  entries,
  schoolSettings,
}: ReportCardModalProps) {
  const [busy, setBusy] = useState<'pdf' | 'print' | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    setActiveIdx(0);
  }, [entries, isOpen]);

  const branding = getReceiptBranding(
    schoolSettings as Record<string, string | boolean | null> | null
  );
  const logoUrl = getLocalFileUrl(schoolSettings?.logoPath as string | undefined);
  const sigUrl = getLocalFileUrl(schoolSettings?.signaturePath as string | undefined);

  const safeIdx = Math.min(activeIdx, Math.max(0, entries.length - 1));
  const current = entries[safeIdx];

  const handleDownloadPdf = async () => {
    setBusy('pdf');
    try {
      await generateReportCardsPDF(
        entries,
        schoolSettings as Record<string, string | boolean | null> | null
      );
    } finally {
      setBusy(null);
    }
  };

  const handlePrint = async () => {
    setBusy('print');
    try {
      await printReportCardsHTML(
        entries,
        schoolSettings as Record<string, string | boolean | null> | null
      );
    } finally {
      setBusy(null);
    }
  };

  const student = current?.student || {};
  const cls = student.class as { name?: string } | undefined;
  const sec = student.section as { name?: string } | undefined;
  const stuPhoto = getLocalFileUrl(student.photoPath as string | undefined);
  const firstExam = (current?.results?.[0]?.exam as { name?: string } | undefined)?.name;
  const examTitle = current?.examName || firstExam || 'EXAMINATION';
  const sessionLabel =
    current?.sessionName ||
    ((student.academicYear as { name?: string } | undefined)?.name) ||
    '';
  const summary = current?.summary || {};
  const attendance = current?.attendance || {};
  const resultLabel = String(summary.result || 'PENDING').toUpperCase();

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Progress Report Card${entries.length > 1 ? `s (${entries.length})` : ''}`}
      size="xl"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-surface-muted border border-subtle">
          <div className="flex items-center gap-3">
            <p className="text-xs sm:text-sm text-ink-secondary">
              Previewing{' '}
              <span className="font-semibold text-ink">
                {entries.length > 1 ? `${safeIdx + 1} of ${entries.length}` : '1'}
              </span>{' '}
              {entries.length === 1 ? 'report card' : 'report cards (1 per A4 page)'}
            </p>
            {entries.length > 1 && (
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={safeIdx <= 0}
                  onClick={() => setActiveIdx((p) => Math.max(0, p - 1))}
                >
                  <ChevronLeft className="w-4 h-4" />
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={safeIdx >= entries.length - 1}
                  onClick={() => setActiveIdx((p) => Math.min(entries.length - 1, p + 1))}
                >
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              loading={busy === 'pdf'}
              disabled={entries.length === 0 || busy !== null}
              onClick={handleDownloadPdf}
            >
              <FileDown className="w-4 h-4" /> Download PDF
            </Button>
            <Button
              size="sm"
              loading={busy === 'print'}
              disabled={entries.length === 0 || busy !== null}
              onClick={handlePrint}
            >
              <Printer className="w-4 h-4" /> Print Report Card{entries.length > 1 ? 's' : ''}
            </Button>
          </div>
        </div>

        {current && (
          <div className="max-h-[65vh] overflow-y-auto scrollbar-subtle p-1">
            <div className="mx-auto max-w-[760px] bg-white text-[#181824] border-2 border-[#b91c1c] p-1 rounded-md shadow-sm">
              <div className="border border-[#b91c1c] p-4 space-y-3">
                {/* School Header */}
                <div className="flex items-center gap-3">
                  {logoUrl && (
                    <img src={logoUrl} alt="School Logo" className="w-14 h-14 object-contain flex-shrink-0" />
                  )}
                  <div className="flex-1 text-center">
                    <h3 className="text-lg font-extrabold text-[#b91c1c] tracking-wide">
                      {branding.schoolName}
                    </h3>
                    <p className="text-xs font-bold text-[#15803d]">{branding.locationLine}</p>
                    <p className="text-[11px] text-[#4b5563]">{branding.addressLine}</p>
                    <p className="text-[11px] text-[#4b5563]">
                      UDISE Code: {branding.udiseCode} &nbsp;|&nbsp; Mob: {branding.phone || '-'}
                    </p>
                  </div>
                </div>

                {/* Ribbon */}
                <div className="bg-[#b91c1c] text-white text-center text-xs font-bold py-1.5 tracking-wider">
                  PROGRESS REPORT CARD - {examTitle.toUpperCase()}
                  {sessionLabel ? ` (${sessionLabel})` : ''}
                </div>

                {/* Student Metadata */}
                <div className="flex gap-3">
                  <div className="flex-1 grid grid-cols-2 gap-x-4 gap-y-1.5 bg-[#f8f9fc] border border-[#d7dbe6] rounded px-3 py-2.5 text-xs">
                    <div>
                      <span className="text-[#4b5563]">Student Name: </span>
                      <strong>{String(student.name || '-')}</strong>
                    </div>
                    <div>
                      <span className="text-[#4b5563]">Admission No.: </span>
                      <strong>{String(student.admissionNumber || '-')}</strong>
                    </div>
                    <div>
                      <span className="text-[#4b5563]">Father's Name: </span>
                      <strong>{String(student.fatherName || '-')}</strong>
                    </div>
                    <div>
                      <span className="text-[#4b5563]">Roll No.: </span>
                      <strong>{String(student.rollNumber || '-')}</strong>
                    </div>
                    <div>
                      <span className="text-[#4b5563]">Class / Section: </span>
                      <strong>
                        {cls?.name ? `Class ${cls.name.replace(/^(class\s+)+/i, '')}` : '-'}
                        {sec?.name ? ` - Sec ${sec.name}` : ''}
                      </strong>
                    </div>
                    <div>
                      <span className="text-[#4b5563]">Date of Birth: </span>
                      <strong>
                        {student.dateOfBirth ? formatDate(student.dateOfBirth as string) : '-'}
                      </strong>
                    </div>
                  </div>
                  <div className="w-[74px] h-[88px] border border-[#b91c1c] p-0.5 bg-white flex items-center justify-center flex-shrink-0">
                    {stuPhoto ? (
                      <img src={stuPhoto} alt={String(student.name || '')} className="w-full h-full object-cover" />
                    ) : (
                      <User className="w-8 h-8 text-[#9ca3af]" />
                    )}
                  </div>
                </div>

                {/* Marks Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-[#fce7e7] text-[#181824]">
                        <th className="border border-[#cbd5e1] p-1.5 w-8">#</th>
                        <th className="border border-[#cbd5e1] p-1.5 text-left">Subject</th>
                        <th className="border border-[#cbd5e1] p-1.5 w-16">Max</th>
                        <th className="border border-[#cbd5e1] p-1.5 w-16">Pass</th>
                        <th className="border border-[#cbd5e1] p-1.5 w-20">Obtained</th>
                        <th className="border border-[#cbd5e1] p-1.5 w-16">%</th>
                        <th className="border border-[#cbd5e1] p-1.5 w-14">Grade</th>
                        <th className="border border-[#cbd5e1] p-1.5 w-16">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {current.results.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="border border-[#cbd5e1] p-4 text-center text-[#6b7280]">
                            No subject marks recorded for this exam yet.
                          </td>
                        </tr>
                      ) : (
                        current.results.map((r, rIdx) => {
                          const subject = r.subject as { name?: string; passingMarks?: number } | undefined;
                          const maxM = Number(r.maxMarks || 100);
                          const passM = Number(subject?.passingMarks ?? 33);
                          const obtM = Number(r.marksObtained || 0);
                          const pct = maxM > 0 ? Math.round((obtM / maxM) * 10000) / 100 : 0;
                          const passed = obtM >= passM;
                          return (
                            <tr key={rIdx}>
                              <td className="border border-[#cbd5e1] p-1.5 text-center">{rIdx + 1}</td>
                              <td className="border border-[#cbd5e1] p-1.5 font-semibold">{subject?.name || '-'}</td>
                              <td className="border border-[#cbd5e1] p-1.5 text-center">{maxM}</td>
                              <td className="border border-[#cbd5e1] p-1.5 text-center">{passM}</td>
                              <td className="border border-[#cbd5e1] p-1.5 text-center font-bold">{obtM}</td>
                              <td className="border border-[#cbd5e1] p-1.5 text-center">{pct}%</td>
                              <td className="border border-[#cbd5e1] p-1.5 text-center font-bold">
                                {String(r.grade || '-')}
                              </td>
                              <td
                                className={`border border-[#cbd5e1] p-1.5 text-center font-bold ${
                                  passed ? 'text-[#15803d]' : 'text-[#b91c1c]'
                                }`}
                              >
                                {passed ? 'PASS' : 'FAIL'}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* KPI Strip */}
                <div className="grid grid-cols-5 gap-2">
                  {[
                    { label: 'TOTAL MARKS', value: `${summary.totalObtained ?? 0} / ${summary.totalMax ?? 0}` },
                    { label: 'PERCENTAGE', value: `${summary.percentage ?? 0}%` },
                    { label: 'GRADE', value: String(summary.grade || '-') },
                    { label: 'CLASS RANK', value: summary.rank ? `#${summary.rank}` : '-' },
                    { label: 'FINAL RESULT', value: resultLabel, isRes: true },
                  ].map((k) => (
                    <div
                      key={k.label}
                      className="bg-[#f8f9fc] border border-[#d7dbe6] rounded p-2 text-center"
                    >
                      <div className="text-[9px] font-bold text-[#6b7280]">{k.label}</div>
                      <div
                        className={`text-sm font-bold mt-0.5 ${
                          k.isRes
                            ? resultLabel === 'PASS'
                              ? 'text-[#15803d]'
                              : resultLabel === 'FAIL'
                                ? 'text-[#b91c1c]'
                                : ''
                            : ''
                        }`}
                      >
                        {k.value}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Attendance & Remarks */}
                <div className="text-xs space-y-1 pt-1">
                  <div>
                    <strong>Attendance Record:</strong>{' '}
                    {attendance?.workingDays
                      ? `${attendance.present || 0}/${attendance.workingDays} (${attendance.percentage || 0}%)`
                      : '-'}
                  </div>
                  <div>
                    <strong>Remarks:</strong>{' '}
                    {resultLabel === 'PASS'
                      ? 'Congratulations! Passed with satisfactory performance.'
                      : resultLabel === 'FAIL'
                        ? 'Needs improvement in failed subject(s).'
                        : 'Evaluation in progress.'}
                  </div>
                </div>

                {/* Signatures */}
                <div className="flex justify-between items-end pt-8 text-[11px]">
                  <div className="border-t border-[#4b5563] pt-1 min-w-[140px] text-center">
                    Parent / Guardian Sign
                  </div>
                  <div className="border-t border-[#4b5563] pt-1 min-w-[140px] text-center">
                    Class Teacher Sign
                  </div>
                  <div className="border-t border-[#4b5563] pt-1 min-w-[155px] text-center relative">
                    {sigUrl && (
                      <img
                        src={sigUrl}
                        alt="Principal Signature"
                        className="h-7 object-contain mx-auto absolute -top-8 left-1/2 -translate-x-1/2"
                      />
                    )}
                    {String(schoolSettings?.principalName || 'Principal')} &amp; Stamp
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
