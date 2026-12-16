import { useState } from 'react';
import { FileDown, Printer, User } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { formatDate, getLocalFileUrl } from '../../utils/helpers';
import {
  StudentIDCardData,
  generateStudentIDCardsPDF,
  printStudentIDCardsHTML,
  getReceiptBranding,
} from '../../utils/pdf';

interface StudentIdCardModalProps {
  isOpen: boolean;
  onClose: () => void;
  students: StudentIDCardData[];
  schoolSettings: Record<string, unknown> | null;
  sessionName?: string;
}

export function StudentIdCardModal({
  isOpen,
  onClose,
  students,
  schoolSettings,
  sessionName,
}: StudentIdCardModalProps) {
  const [busy, setBusy] = useState<'pdf' | 'print' | null>(null);
  const branding = getReceiptBranding(
    schoolSettings as Record<string, string | boolean | null> | null
  );
  const logoUrl = getLocalFileUrl(schoolSettings?.logoPath as string | undefined);
  const sigUrl = getLocalFileUrl(schoolSettings?.signaturePath as string | undefined);

  const handleDownloadPdf = async () => {
    setBusy('pdf');
    try {
      await generateStudentIDCardsPDF(
        students,
        schoolSettings as Record<string, string | boolean | null> | null,
        sessionName
      );
    } finally {
      setBusy(null);
    }
  };

  const handlePrint = async () => {
    setBusy('print');
    try {
      await printStudentIDCardsHTML(
        students,
        schoolSettings as Record<string, string | boolean | null> | null,
        sessionName
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Student ID Card${students.length > 1 ? `s (${students.length})` : ''}`}
      size="xl"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-surface-muted border border-subtle">
          <p className="text-xs sm:text-sm text-ink-secondary">
            Previewing <span className="font-semibold text-ink">{students.length}</span>{' '}
            {students.length === 1 ? 'ID card' : 'ID cards (6 cards per A4 page for print/cut)'}
          </p>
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
              <Printer className="w-4 h-4" /> Print ID Card{students.length > 1 ? 's' : ''}
            </Button>
          </div>
        </div>

        <div className="max-h-[62vh] overflow-y-auto scrollbar-subtle p-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 justify-items-center">
            {students.map((st) => {
              const photoUrl = getLocalFileUrl(st.photoPath);
              const rawCls = String(st.className || '').trim();
              const cleanCls = rawCls ? `Class ${rawCls.replace(/^(class\s+)+/i, '') || rawCls}` : 'Student';
              const clsLabel = st.sectionName ? `${cleanCls} - Sec ${st.sectionName}` : cleanCls;
              const dobText = st.dateOfBirth ? formatDate(st.dateOfBirth) : '-';
              const bloodText = st.bloodGroup ? ` | Blood: ${st.bloodGroup}` : '';
              const activeSess = st.sessionName || sessionName || '2026-27';

              return (
                <div
                  key={st.id}
                  className="w-[235px] min-h-[360px] rounded-xl border-2 border-[#b91c1c] bg-white text-[#181824] shadow-md overflow-hidden flex flex-col"
                >
                  <div className="bg-[#b91c1c] text-white px-2.5 py-2 flex items-center gap-2">
                    {logoUrl && (
                      <img
                        src={logoUrl}
                        alt="Logo"
                        className="w-8 h-8 rounded bg-white object-contain p-0.5 flex-shrink-0"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = 'none';
                        }}
                      />
                    )}
                    <div className="flex-1 text-center min-w-0">
                      <p className="text-[11px] font-bold leading-tight truncate">{branding.schoolName}</p>
                      <p className="text-[8.5px] opacity-95 truncate">{branding.locationLine}</p>
                    </div>
                  </div>

                  <div className="bg-[#fce7e7] text-[#b91c1c] text-center text-[9.5px] font-bold py-1 tracking-wide">
                    STUDENT IDENTITY CARD
                  </div>

                  <div className="w-[78px] h-[90px] mx-auto mt-3 mb-2 rounded-md border border-[#b91c1c] bg-[#f8f9fc] overflow-hidden flex items-center justify-center">
                    {photoUrl ? (
                      <img
                        src={photoUrl}
                        alt={st.name}
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = 'none';
                        }}
                      />
                    ) : (
                      <User className="w-9 h-9 text-[#9ca3af]" />
                    )}
                  </div>

                  <div className="px-2.5 text-center">
                    <p className="text-xs font-bold uppercase leading-tight truncate">{st.name}</p>
                    <p className="text-[10.5px] font-semibold text-[#15803d] mt-0.5">{clsLabel}</p>
                  </div>

                  <div className="px-3 py-2.5 text-[10px] space-y-1 flex-1">
                    <div className="flex gap-1.5">
                      <span className="text-[#55597a] font-semibold w-12 flex-shrink-0">Adm No:</span>
                      <span className="font-medium truncate">{st.admissionNumber || '-'}</span>
                    </div>
                    <div className="flex gap-1.5">
                      <span className="text-[#55597a] font-semibold w-12 flex-shrink-0">Roll No:</span>
                      <span className="font-medium">{st.rollNumber || '-'}</span>
                    </div>
                    <div className="flex gap-1.5">
                      <span className="text-[#55597a] font-semibold w-12 flex-shrink-0">Father:</span>
                      <span className="font-medium truncate">{st.fatherName || '-'}</span>
                    </div>
                    <div className="flex gap-1.5">
                      <span className="text-[#55597a] font-semibold w-12 flex-shrink-0">D.O.B.:</span>
                      <span className="font-medium">{dobText}{bloodText}</span>
                    </div>
                    <div className="flex gap-1.5">
                      <span className="text-[#55597a] font-semibold w-12 flex-shrink-0">Mobile:</span>
                      <span className="font-medium">{st.phone || st.fatherMobile || '-'}</span>
                    </div>
                    {st.address && (
                      <div className="flex gap-1.5">
                        <span className="text-[#55597a] font-semibold w-12 flex-shrink-0">Address:</span>
                        <span className="font-medium line-clamp-2">{st.address}</span>
                      </div>
                    )}
                  </div>

                  <div className="mt-auto px-3 py-1.5 bg-[#f8f9fc] border-t border-[#e1e4ec] flex items-end justify-between text-[9px]">
                    <span className="text-[#b91c1c] font-bold">Session: {activeSess}</span>
                    <div className="flex flex-col items-end">
                      {sigUrl && (
                        <img
                          src={sigUrl}
                          alt="Sign"
                          className="h-3.5 object-contain mb-0.5"
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).style.display = 'none';
                          }}
                        />
                      )}
                      <span className="text-[#55597a]">Principal Sign</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </Modal>
  );
}
