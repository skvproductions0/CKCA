import { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, User, CreditCard, ClipboardCheck, FileText, FolderOpen, Activity, MoreVertical, Edit, Trash2, Eye, Download, ExternalLink, Printer, Plus, IdCard, FileCheck2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner, Badge } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal, TypeConfirmDialog } from '../../components/ui/Modal';
import { StudentIdCardModal } from '../../components/students/StudentIdCardModal';
import { StudentCertificateModal } from '../../components/students/StudentCertificateModal';
import { formatCurrency, formatDate, formatDateTime, apiCall, getLocalFileUrl } from '../../utils/helpers';
import { generateReportCardPDF, printReceiptHTML, printAdmissionFormHTML, StudentIDCardData } from '../../utils/pdf';

const tabs = [
  { id: 'overview', label: 'Overview', icon: User },
  { id: 'fees', label: 'Fees', icon: CreditCard },
  { id: 'attendance', label: 'Attendance', icon: ClipboardCheck },
  { id: 'results', label: 'Results', icon: FileText },
  { id: 'documents', label: 'Documents', icon: FolderOpen },
  { id: 'activity', label: 'Activity', icon: Activity },
];

/* ── Profile 3-dot dropdown ───────────────────────────────────────────── */
function ProfileMenu({ onEdit, onDelete }: { onEdit: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    if (open) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(v => !v)}
        className="p-2 rounded-xl hover:bg-surface-hover transition-colors border border-subtle"
        title="More options"
      >
        <MoreVertical className="w-4 h-4 text-ink-muted" />
      </button>

      {open && (
        <div className="absolute right-0 top-11 z-30 w-44 bg-surface border border-subtle rounded-xl shadow-xl py-1">
          <button
            onClick={() => { setOpen(false); onEdit(); }}
            className="flex items-center gap-2.5 w-full px-3.5 py-2 text-sm text-ink-secondary hover:bg-surface-hover transition-colors"
          >
            <Edit className="w-3.5 h-3.5 text-primary" />
            Edit Student
          </button>
          <div className="h-px bg-surface-muted mx-2 my-0.5" />
          <button
            onClick={() => { setOpen(false); onDelete(); }}
            className="flex items-center gap-2.5 w-full px-3.5 py-2 text-sm text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete Student
          </button>
        </div>
      )}
    </div>
  );
}

/* ── Main page ─────────────────────────────────────────────────────────── */
export default function StudentProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { academicYear, schoolSettings } = useApp();
  const { error: showError, success } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [student, setStudent] = useState<Record<string, any> | null>(null);
  const [attendance, setAttendance] = useState<Record<string, number> | null>(null);
  const [activeTab, setActiveTab] = useState(searchParams.get('tab') || 'overview');
  const [loading, setLoading] = useState(true);
  const [showDelete, setShowDelete] = useState(false);
  const [permanentDeleteMode, setPermanentDeleteMode] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<{ name: string; type: string; filePath?: string } | null>(null);
  const [docDataUrl, setDocDataUrl] = useState<string | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [showFeeEdit, setShowFeeEdit] = useState(false);
  const [savingFeeEdit, setSavingFeeEdit] = useState(false);
  const [feeEditForm, setFeeEditForm] = useState({ total: '0', discount: '0', previousDue: '0' });
  const [showIdCardModal, setShowIdCardModal] = useState(false);
  const [showCertModal, setShowCertModal] = useState(false);

  useEffect(() => {
    const tab = searchParams.get('tab');
    if (tab) setActiveTab(tab);
  }, [searchParams]);

  useEffect(() => { if (id) loadStudent(); }, [id]);

  const handlePrintReceipt = async (payment: Record<string, unknown>) => {
    try {
      const paymentData = {
        ...payment,
        student: {
          name: s.name,
          fatherName: s.fatherName,
          admissionNumber: s.admissionNumber,
          rollNumber: s.rollNumber,
          class: cls,
          section: sec,
        },
      };
      await printReceiptHTML(paymentData, schoolSettings as Record<string, string>);
    } catch (err) {
      showError('Failed to print receipt');
    }
  };

  useEffect(() => {
    if (!previewDoc?.filePath) {
      setDocDataUrl(null);
      return;
    }
    const path = previewDoc.filePath;
    if (path.startsWith('data:')) {
      setDocDataUrl(path);
      return;
    }
    setLoadingDoc(true);
    (async () => {
      try {
        if (window.api.files && typeof window.api.files.readDataUrl === 'function') {
          const res = await apiCall<string>(() => window.api.files.readDataUrl(path));
          setDocDataUrl(res);
        } else if (window.api.invoke) {
          const res = await window.api.invoke('files:readDataUrl', path);
          if (res && typeof res === 'object' && 'data' in res && (res as { data?: string }).data) {
            setDocDataUrl((res as { data: string }).data);
          } else {
            setDocDataUrl(path);
          }
        } else {
          setDocDataUrl(path);
        }
      } catch (e) {
        console.error('Failed to read file as data url:', e);
        setDocDataUrl(path);
      } finally {
        setLoadingDoc(false);
      }
    })();
  }, [previewDoc]);

  const handleOpenInSystem = async (filePath?: string) => {
    if (!filePath) return;
    try {
      if (window.api.files && typeof window.api.files.open === 'function') {
        await apiCall(() => window.api.files.open(filePath));
      } else if (window.api.invoke) {
        await window.api.invoke('files:open', filePath);
      }
      success('Opening document in default app...');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Could not open file in system app');
    }
  };

  const loadStudent = async () => {
    setLoading(true);
    try {
      const [data, att] = await Promise.all([
        apiCall(() => window.api.students.get(id!)),
        apiCall(() => window.api.students.getAttendance(id!, academicYear?.id)),
      ]);
      setStudent(data as Record<string, unknown>);
      setAttendance(att as Record<string, number>);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load student');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!id) return;
    setDeleting(true);
    try {
      if (permanentDeleteMode) {
        await apiCall(() => window.api.students.permanentDelete(id));
        success('Student and all linked data deleted permanently');
      } else {
        await apiCall(() => window.api.students.archive(id));
        success('Student moved to Recycle Bin');
      }
      navigate('/students');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to delete student');
    } finally {
      setDeleting(false);
    }
  };

  const openFeeEditModal = () => {
    setFeeEditForm({
      total: String(((fee?.totalPaise as number) || 0) / 100),
      discount: String(((fee?.discountPaise as number) || 0) / 100),
      previousDue: String(((fee?.previousDuePaise as number) || 0) / 100),
    });
    setShowFeeEdit(true);
  };

  const handleSaveFeeEdit = async () => {
    const targetYearId = (fee?.academicYearId as string) || academicYear?.id || (s.academicYearId as string);
    if (!id || !targetYearId) {
      showError('No active academic year found to update fee ledger.');
      return;
    }
    setSavingFeeEdit(true);
    try {
      await apiCall(() =>
        window.api.fees.updateStudentFee(id, targetYearId, {
          totalPaise: Math.round((Number(feeEditForm.total) || 0) * 100),
          discountPaise: Math.round((Number(feeEditForm.discount) || 0) * 100),
          previousDuePaise: Math.round((Number(feeEditForm.previousDue) || 0) * 100),
        })
      );
      success('Student fee ledger updated');
      setShowFeeEdit(false);
      loadStudent();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to update fee ledger');
    } finally {
      setSavingFeeEdit(false);
    }
  };

  const handleDownloadReportCard = async (examId: string) => {
    if (!id) return;
    try {
      const res = (await apiCall(() => window.api.results.getStudent(id, examId))) as {
        results: Record<string, unknown>[];
        summary?: Record<string, unknown>;
      };
      await generateReportCardPDF(
        s,
        res.results || [],
        res.summary || {},
        attendance || {},
        schoolSettings as Record<string, string>
      );
      success('Report card PDF generated');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to generate report card PDF');
    }
  };

  if (loading) return <LoadingSpinner />;
  if (!student) return null;

  const s = student as Record<string, unknown>;
  const cls = s.class as { name: string } | undefined;
  const sec = s.section as { name: string } | undefined;
  const fees = (s.studentFees as Record<string, unknown>[]) || [];
  const fee = fees.find((f) => f.academicYearId === academicYear?.id) || fees[0];
  const totalPaise = (fee?.totalPaise as number) || 0;
  const previousDuePaise = (fee?.previousDuePaise as number) || 0;
  const discountPaise = (fee?.discountPaise as number) || 0;
  const paidPaise = (fee?.paidPaise as number) || 0;
  const netPayablePaise = Math.max(0, totalPaise + previousDuePaise - discountPaise);
  const pendingDuePaise = Math.max(0, netPayablePaise - paidPaise);
  const payments = (s.feePayments as Record<string, unknown>[]) || [];
  const results = (s.results as Record<string, unknown>[]) || [];
  const documents = (s.documents as Record<string, unknown>[]) || [];
  const activityLogs = (s.activityLogs as Record<string, unknown>[]) || [];
  const studentName = s.name as string;
  const photoUrl = s.photoPath as string | undefined;

  const handlePrintAdmissionForm = async () => {
    try {
      const ay = s.academicYear as { name?: string } | undefined;
      await printAdmissionFormHTML(
        {
          admissionNumber: s.admissionNumber as string | undefined,
          studentId: s.studentId as string | undefined,
          status: s.status as string | undefined,
          sessionName: ay?.name || academicYear?.name || null,
          admissionDate: s.admissionDate as string | undefined,
          name: s.name as string | undefined,
          dateOfBirth: s.dateOfBirth as string | undefined,
          gender: s.gender as string | undefined,
          bloodGroup: s.bloodGroup as string | undefined,
          aadhaarNumber: s.aadhaarNumber as string | undefined,
          phone: s.phone as string | undefined,
          email: s.email as string | undefined,
          emergencyContact: s.emergencyContact as string | undefined,
          photoPath: s.photoPath as string | undefined,
          className: cls?.name || null,
          sectionName: sec?.name || null,
          rollNumber: s.rollNumber as string | undefined,
          previousSchool: s.previousSchool as string | undefined,
          previousClass: s.previousClass as string | undefined,
          tcNumber: s.tcNumber as string | undefined,
          fatherName: s.fatherName as string | undefined,
          fatherMobile: s.fatherMobile as string | undefined,
          fatherOccupation: s.fatherOccupation as string | undefined,
          fatherEmail: s.fatherEmail as string | undefined,
          motherName: s.motherName as string | undefined,
          motherMobile: s.motherMobile as string | undefined,
          motherOccupation: s.motherOccupation as string | undefined,
          motherEmail: s.motherEmail as string | undefined,
          guardianName: s.guardianName as string | undefined,
          guardianMobile: s.guardianMobile as string | undefined,
          guardianEmail: s.guardianEmail as string | undefined,
          guardianRelation: s.guardianRelation as string | undefined,
          address: s.address as string | undefined,
          city: s.city as string | undefined,
          state: s.state as string | undefined,
          pincode: s.pincode as string | undefined,
          remarks: s.remarks as string | undefined,
          documents: documents.map((d) => ({
            name: d.name as string | undefined,
            type: d.type as string | undefined,
          })),
        },
        schoolSettings as Record<string, string | boolean | null> | null
      );
    } catch {
      showError('Failed to print admission form');
    }
  };

  const classLabel = cls?.name
    ? `Class ${cls.name.replace(/^(class\s+)+/i, '') || cls.name}${sec?.name ? `-${sec.name}` : ''}`
    : 'Unassigned Class';
  const rollLabel = typeof s.rollNumber === 'string' && s.rollNumber.trim() ? `Roll ${s.rollNumber.trim()}` : null;

  return (
    <div>
      <div className="flex items-center gap-3 mb-6">
        <Button variant="ghost" onClick={() => navigate('/students')}><ArrowLeft className="w-4 h-4" /></Button>
        <div className="flex-1">
          <PageHeader title={studentName} subtitle={`${s.admissionNumber} • ${classLabel}`} />
        </div>
        {/* 3-dot menu in the top right of the header */}
        <ProfileMenu
          onEdit={() => navigate(`/students/${id}/edit`)}
          onDelete={() => setShowDelete(true)}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* ── Left sidebar: photo card ── */}
        <div className="card p-5 text-center">
          <div className="w-28 h-28 mx-auto rounded-full overflow-hidden pastel-purple flex items-center justify-center mb-4 ring-4 ring-[var(--color-primary-ring)]">
            {photoUrl ? (
              <img
                src={getLocalFileUrl(photoUrl)}
                alt={studentName}
                className="w-full h-full object-cover"
                onError={(e) => {
                  (e.currentTarget as HTMLElement).style.display = 'none';
                }}
              />
            ) : (
              <User className="w-14 h-14 text-primary" />
            )}
          </div>
          <h2 className="font-semibold text-lg">{studentName}</h2>
          <p className="text-sm text-ink-muted">{s.admissionNumber as string}</p>
          <div className="mt-3 flex justify-center gap-2 flex-wrap">
            <Badge variant="info">{classLabel}</Badge>
            {rollLabel && <Badge variant="gray">{rollLabel}</Badge>}
          </div>
          {(s.isDemo as boolean) && <div className="mt-2"><Badge variant="warning">Demo Data</Badge></div>}
          <div className="mt-4 space-y-2">
            <Button variant="secondary" className="w-full" onClick={() => navigate(`/payments/new?studentId=${id}`)}>Record Payment</Button>
            <Button variant="secondary" className="w-full" onClick={() => setShowIdCardModal(true)}>
              <IdCard className="w-4 h-4 mr-1.5" />
              ID Card
            </Button>
            <Button variant="secondary" className="w-full" onClick={() => setShowCertModal(true)}>
              <FileCheck2 className="w-4 h-4 mr-1.5" />
              TC / Certificates
            </Button>
            <Button variant="secondary" className="w-full" onClick={handlePrintAdmissionForm}>
              <Printer className="w-4 h-4 mr-1.5" />
              Print Admission Form
            </Button>
          </div>
        </div>

        <div className="lg:col-span-3">
          <div className="flex gap-1 mb-4 overflow-x-auto border-b border-subtle">
            {tabs.map(tab => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${activeTab === tab.id ? 'border-[var(--color-primary)] text-primary' : 'border-transparent text-ink-muted hover:text-ink-secondary'}`}
              >
                <tab.icon className="w-4 h-4" />{tab.label}
              </button>
            ))}
          </div>

          <div className="card p-5">
            {activeTab === 'overview' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {([
                  ['Father\'s Name', s.fatherName], ['Mother\'s Name', s.motherName],
                  ['Date of Birth', s.dateOfBirth ? formatDate(s.dateOfBirth as string) : '-'],
                  ['Gender', s.gender], ['Blood Group', s.bloodGroup], ['Phone', s.phone],
                  ['Email', s.email],
                  ['Aadhaar Number', s.aadhaarNumber
                    ? String(s.aadhaarNumber).replace(/\D/g, '').replace(/(\d{4})(\d{4})(\d{4})/, '$1 $2 $3')
                    : undefined],
                  ['Address', s.address], ['City', s.city],
                  ['Admission Date', s.admissionDate ? formatDate(s.admissionDate as string) : '-'],
                  ['Previous School', s.previousSchool], ['Emergency Contact', s.emergencyContact],
                ] as [string, string | undefined][]).map(([label, value]) => (
                  <div key={label}>
                    <p className="text-xs text-ink-muted">{label}</p>
                    <p className={`text-sm font-medium ${label === 'Aadhaar Number' && value ? 'font-mono tracking-widest' : ''}`}>{value || '-'}</p>
                  </div>
                ))}
              </div>
            )}

            {activeTab === 'fees' && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <h4 className="font-semibold text-ink">Fee Status & Receipts</h4>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={openFeeEditModal}
                      className="flex items-center gap-1.5"
                    >
                      <Edit className="w-3.5 h-3.5" /> Adjust Fee / Discount
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => navigate(`/payments/new?studentId=${id}`)}
                      className="flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" /> Record Payment
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-6">
                  <div className="card p-4 pastel-sky border border-subtle">
                    <p className="text-xs text-ink-muted font-medium">Base Fee</p>
                    <p className="text-lg font-bold text-ink mt-1">
                      {formatCurrency(totalPaise)}
                    </p>
                  </div>
                  <div className="card p-4 pastel-peach border border-subtle">
                    <p className="text-xs text-ink-muted font-medium">Previous Due</p>
                    <p className="text-lg font-bold text-[var(--status-warning-fg)] mt-1">
                      {formatCurrency(previousDuePaise)}
                    </p>
                  </div>
                  <div className="card p-4 pastel-purple border border-subtle">
                    <p className="text-xs text-ink-muted font-medium">Discount</p>
                    <p className="text-lg font-bold text-primary mt-1">
                      -{formatCurrency(discountPaise)}
                    </p>
                  </div>
                  <div className="card p-4 pastel-mint border border-subtle">
                    <p className="text-xs text-ink-muted font-medium">Total Paid</p>
                    <p className="text-lg font-bold text-[var(--status-success-fg)] mt-1">
                      {formatCurrency(paidPaise)}
                    </p>
                  </div>
                  <div className="card p-4 pastel-peach border border-subtle">
                    <p className="text-xs text-ink-muted font-medium">Pending Due</p>
                    <p className="text-lg font-bold text-[var(--pastel-peach-fg)] mt-1">
                      {formatCurrency(pendingDuePaise)}
                    </p>
                  </div>
                </div>

                <div className="w-full bg-surface-muted rounded-full h-3 mb-6 overflow-hidden">
                  <div
                    className="bg-[var(--color-accent-mint)] h-3 rounded-full transition-all duration-500"
                    style={{
                      width: `${netPayablePaise > 0 ? Math.min(100, (paidPaise / netPayablePaise) * 100) : 0}%`,
                    }}
                  />
                </div>

                <h4 className="font-semibold text-ink mb-3">
                  Payment History & Receipts ({payments.length})
                </h4>

                {payments.length === 0 ? (
                  <div className="p-8 text-center bg-surface-muted rounded-xl border border-dashed border-subtle">
                    <CreditCard className="w-8 h-8 text-ink-muted mx-auto mb-2" />
                    <p className="text-sm font-medium text-ink-secondary">No payment receipts recorded yet</p>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => navigate(`/payments/new?studentId=${id}`)}
                      className="mt-3"
                    >
                      Collect First Payment
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {payments.map((p, i) => {
                      const catName = (p.feeCategory as { name?: string })?.name;
                      return (
                        <div
                          key={i}
                          className="flex flex-col sm:flex-row sm:items-center justify-between p-4 rounded-xl border border-subtle bg-surface-muted gap-3"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-sm text-ink">
                                {p.receiptNumber as string}
                              </span>
                              <Badge variant={p.status === 'COMPLETED' ? 'success' : 'danger'}>
                                {(p.status as string) || 'COMPLETED'}
                              </Badge>
                              {catName && (
                                <span className="text-[10px] px-2 py-0.5 rounded-full pastel-purple font-medium">
                                  {catName}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-ink-muted mt-1">
                              {formatDate(p.paymentDate as string)} • Method: {p.paymentMethod as string}
                              {p.remarks ? ` • Note: ${p.remarks}` : ''}
                            </p>
                          </div>

                          <div className="flex items-center gap-3 self-end sm:self-center">
                            <span className="font-bold text-[var(--status-success-fg)] text-base">
                              {formatCurrency(p.amountPaise as number)}
                            </span>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => handlePrintReceipt(p)}
                              className="flex items-center gap-1 text-xs"
                            >
                              <Printer className="w-3.5 h-3.5" /> Receipt
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'attendance' && attendance && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="text-center p-4 card"><p className="text-2xl font-bold">{attendance.workingDays}</p><p className="text-xs text-ink-muted">Working Days</p></div>
                <div className="text-center p-4 card"><p className="text-2xl font-bold text-[var(--status-success-fg)]">{attendance.present}</p><p className="text-xs text-ink-muted">Present</p></div>
                <div className="text-center p-4 card"><p className="text-2xl font-bold text-[var(--status-danger-fg)]">{attendance.absent}</p><p className="text-xs text-ink-muted">Absent</p></div>
                <div className="text-center p-4 card"><p className="text-2xl font-bold text-primary">{attendance.percentage}%</p><p className="text-xs text-ink-muted">Attendance</p></div>
              </div>
            )}

            {activeTab === 'results' && (
              results.length === 0 ? <p className="text-sm text-ink-muted">No results recorded</p> : (
                <div className="space-y-4">
                  <div className="flex flex-wrap gap-2">
                    {Array.from(
                      new Map(
                        results
                          .filter((r) => (r.exam as { id?: string })?.id)
                          .map((r) => [(r.exam as { id: string }).id, r.exam as { id: string; name: string }])
                      ).values()
                    ).map((ex) => (
                      <Button
                        key={ex.id}
                        size="sm"
                        variant="secondary"
                        onClick={() => handleDownloadReportCard(ex.id)}
                      >
                        <Download className="w-3.5 h-3.5 mr-1" /> Report Card: {ex.name}
                      </Button>
                    ))}
                  </div>
                  <table className="w-full text-sm">
                    <thead><tr className="border-b"><th className="text-left p-2">Exam</th><th className="text-left p-2">Subject</th><th className="text-right p-2">Marks</th><th className="text-right p-2">Grade</th></tr></thead>
                    <tbody>
                      {results.map((r, i) => {
                        const exam = r.exam as { name: string };
                        const subject = r.subject as { name: string };
                        return (
                          <tr key={i} className="border-b border-subtle">
                            <td className="p-2">{exam?.name}</td>
                            <td className="p-2">{subject?.name}</td>
                            <td className="p-2 text-right">{r.marksObtained as number}/{r.maxMarks as number}</td>
                            <td className="p-2 text-right"><Badge variant="info">{r.grade as string}</Badge></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {activeTab === 'documents' && (
              documents.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <FolderOpen className="w-12 h-12 text-ink-muted mb-3" />
                  <p className="text-sm font-medium text-ink-muted">No documents uploaded</p>
                  <p className="text-xs text-ink-muted mt-1">Documents will appear here once uploaded from the edit page.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {documents.map((d, i) => {
                    const docPath = d.filePath as string | undefined;
                    const docType = d.type as string;
                    // Map type to readable label
                    const DOC_LABELS: Record<string, string> = {
                      STUDENT_AADHAAR: "Student's Aadhaar Card", BIRTH_CERTIFICATE: 'Birth Certificate',
                      TRANSFER_CERTIFICATE: 'Transfer Certificate (TC)', MARK_SHEET: 'Previous Class Mark Sheet',
                      PASSPORT_PHOTO: 'Passport Size Photo', CASTE_CERTIFICATE: 'Caste Certificate',
                      INCOME_CERTIFICATE: 'Income Certificate', FATHER_AADHAAR: "Father's Aadhaar Card",
                      MOTHER_AADHAAR: "Mother's Aadhaar Card", GUARDIAN_AADHAAR: "Guardian's Aadhaar Card",
                      PARENT_PAN: "Parent's PAN Card", PARENT_PHOTO: "Parent's Photo",
                      ADDRESS_PROOF: 'Address Proof', INCOME_PROOF: 'Income Proof', OTHER: 'Other Document',
                    };
                    const docLabel = DOC_LABELS[docType] || docType;
                    return (
                      <div key={i} className="flex items-center justify-between p-3 rounded-lg border border-subtle bg-surface-muted">
                        <div className="flex items-center gap-3">
                          <FileText className="w-5 h-5 text-primary flex-shrink-0" />
                          <div>
                            <p className="text-sm font-medium">{d.name as string}</p>
                            <p className="text-xs text-ink-muted">{docLabel}</p>
                          </div>
                        </div>
                        {docPath && (
                          <button
                            type="button"
                            onClick={() => setPreviewDoc({ name: d.name as string, type: docLabel, filePath: docPath })}
                            className="text-xs text-primary hover:text-primary font-medium underline flex items-center gap-1.5 cursor-pointer bg-primary-soft px-3 py-1.5 rounded-lg hover:bg-surface-hover transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5" /> View Document
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )
            )}


            {activeTab === 'activity' && (
              activityLogs.length === 0 ? (
                <p className="text-sm text-ink-muted">No activity recorded for this student yet.</p>
              ) : (
                <div className="space-y-3">
                  {activityLogs.map((log, i) => {
                    const actor = log.user as { fullName?: string; username?: string } | undefined;
                    return (
                      <div key={(log.id as string) || i} className="flex items-start justify-between gap-4 p-3 rounded-lg border border-subtle bg-surface-muted text-sm">
                        <div>
                          <div className="flex items-center gap-2">
                            <Badge variant="info">{log.action as string}</Badge>
                            {actor?.fullName && <span className="text-xs text-ink-muted">by {actor.fullName}</span>}
                          </div>
                          {Boolean(log.details) && <p className="text-ink-secondary mt-1">{String(log.details)}</p>}
                        </div>
                        <span className="text-xs text-ink-muted whitespace-nowrap">
                          {formatDateTime(log.createdAt as string)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )
            )}
          </div>
        </div>
      </div>

      {/* In-app Document Viewer Modal */}
      <Modal
        isOpen={!!previewDoc}
        onClose={() => { setPreviewDoc(null); setDocDataUrl(null); }}
        title={previewDoc?.name || 'Document Preview'}
        size="xl"
      >
        {previewDoc && (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs text-ink-muted pb-2 border-b border-subtle">
              <span>Document Type: <strong className="text-ink-secondary font-semibold">{previewDoc.type}</strong></span>
              <div className="flex items-center gap-3">
                {previewDoc.filePath && !previewDoc.filePath.startsWith('data:') && (
                  <button
                    type="button"
                    onClick={() => handleOpenInSystem(previewDoc.filePath)}
                    className="text-primary hover:underline font-medium flex items-center gap-1 text-xs cursor-pointer bg-primary-soft px-2.5 py-1 rounded-md"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Open in Default App
                  </button>
                )}
                {docDataUrl && (
                  <a
                    href={docDataUrl}
                    download={previewDoc.name}
                    className="text-primary hover:underline font-medium flex items-center gap-1 text-xs"
                  >
                    <Download className="w-3.5 h-3.5" /> Download
                  </a>
                )}
              </div>
            </div>

            <div className="flex items-center justify-center min-h-[350px] max-h-[75vh] bg-surface-muted rounded-xl p-2 overflow-auto border border-subtle">
              {loadingDoc ? (
                <div className="flex flex-col items-center justify-center p-12">
                  <LoadingSpinner message="Loading document..." />
                </div>
              ) : docDataUrl && (docDataUrl.startsWith('data:image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(previewDoc.name)) ? (
                <img
                  src={docDataUrl}
                  alt={previewDoc.name}
                  className="max-h-[70vh] max-w-full object-contain rounded-lg shadow-sm"
                />
              ) : docDataUrl && (docDataUrl.startsWith('data:application/pdf') || docDataUrl.startsWith('data:') || /\.pdf$/i.test(previewDoc.name)) ? (
                <embed
                  src={docDataUrl}
                  type="application/pdf"
                  className="w-full h-[70vh] rounded-lg border border-subtle bg-surface"
                />
              ) : (
                <div className="text-center p-8">
                  <FileText className="w-16 h-16 text-primary mx-auto mb-3" />
                  <p className="font-semibold text-base text-ink">{previewDoc.name}</p>
                  <p className="text-xs text-ink-muted mt-1">This document is ready to download.</p>
                  {docDataUrl && (
                    <a
                      href={docDataUrl}
                      download={previewDoc.name}
                      className="mt-4 inline-flex items-center gap-2 px-4 py-2 bg-primary text-white rounded-lg text-sm font-medium hover:bg-primary-hover transition-colors"
                    >
                      <Download className="w-4 h-4" /> Download Document
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Adjust Student Fee / Discount Modal */}
      <Modal
        isOpen={showFeeEdit}
        onClose={() => setShowFeeEdit(false)}
        title="Adjust Student Fee & Discount"
        size="sm"
      >
        <div className="space-y-4">
          <Input
            label="Total Base Fee (₹)"
            type="number"
            min="0"
            value={feeEditForm.total}
            onChange={(e) => setFeeEditForm((prev) => ({ ...prev, total: e.target.value }))}
          />
          <Input
            label="Previous Balance / Due (₹)"
            type="number"
            min="0"
            value={feeEditForm.previousDue}
            onChange={(e) => setFeeEditForm((prev) => ({ ...prev, previousDue: e.target.value }))}
          />
          <Input
            label="Discount / Concession (₹)"
            type="number"
            min="0"
            value={feeEditForm.discount}
            onChange={(e) => setFeeEditForm((prev) => ({ ...prev, discount: e.target.value }))}
          />
          <div className="flex justify-end gap-2 pt-3 border-t border-subtle">
            <Button variant="secondary" onClick={() => setShowFeeEdit(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveFeeEdit} loading={savingFeeEdit}>
              Save Fee Ledger
            </Button>
          </div>
        </div>
      </Modal>

      {/* Type-to-confirm delete dialog */}
      <TypeConfirmDialog
        isOpen={showDelete}
        onClose={() => setShowDelete(false)}
        onConfirm={handleDelete}
        title={permanentDeleteMode ? 'Delete Student & All Data' : 'Move Student to Recycle Bin'}
        message={
          permanentDeleteMode
            ? `This will permanently delete ${studentName}'s complete record — fees, payments, attendance, results, admissions, and documents. This action cannot be undone.`
            : `This will move ${studentName} to the Recycle Bin so they can be restored later.`
        }
        requiredText={studentName}
        confirmText={permanentDeleteMode ? 'Delete All Data Permanently' : 'Move to Recycle Bin'}
        loading={deleting}
      >
        <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[var(--status-danger-bg)] border border-subtle text-xs cursor-pointer">
          <input
            type="checkbox"
            checked={permanentDeleteMode}
            onChange={(e) => setPermanentDeleteMode(e.target.checked)}
            className="mt-0.5 rounded border-subtle text-[var(--status-danger-fg)] focus:ring-[var(--status-danger-fg)]"
          />
          <span className="text-[var(--status-danger-fg)]">
            <strong>Permanently delete all linked data</strong> (fees, payments, attendance, results, admissions, documents). Uncheck to move to Recycle Bin instead.
          </span>
        </label>
      </TypeConfirmDialog>

      {/* Student ID Card Preview & Print Modal */}
      <StudentIdCardModal
        isOpen={showIdCardModal}
        onClose={() => setShowIdCardModal(false)}
        students={[
          {
            id: String(s.id || id || ''),
            name: studentName,
            admissionNumber: String(s.admissionNumber || ''),
            studentId: s.studentId ? String(s.studentId) : undefined,
            rollNumber: s.rollNumber ? String(s.rollNumber) : null,
            fatherName: s.fatherName ? String(s.fatherName) : null,
            dateOfBirth: s.dateOfBirth ? String(s.dateOfBirth) : null,
            bloodGroup: s.bloodGroup ? String(s.bloodGroup) : null,
            phone: s.phone ? String(s.phone) : null,
            fatherMobile: s.fatherMobile ? String(s.fatherMobile) : null,
            address: s.address ? String(s.address) : null,
            photoPath: photoUrl || null,
            className: cls?.name || null,
            sectionName: sec?.name || null,
            sessionName: academicYear?.name || null,
          } satisfies StudentIDCardData,
        ]}
        schoolSettings={schoolSettings}
        sessionName={academicYear?.name}
      />

      {/* Transfer / Bonafide / Character Certificate Modal */}
      <StudentCertificateModal
        isOpen={showCertModal}
        onClose={() => setShowCertModal(false)}
        student={{
          name: studentName,
          admissionNumber: String(s.admissionNumber || ''),
          fatherName: s.fatherName ? String(s.fatherName) : null,
          motherName: s.motherName ? String(s.motherName) : null,
          dateOfBirth: s.dateOfBirth ? String(s.dateOfBirth) : null,
          admissionDate: s.admissionDate ? String(s.admissionDate) : null,
          photoPath: photoUrl || null,
          className: cls?.name || null,
          sectionName: sec?.name || null,
          sessionName: academicYear?.name || null,
        }}
        schoolSettings={schoolSettings}
      />
    </div>
  );
}
