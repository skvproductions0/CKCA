import { useState, useEffect } from 'react';
import { Printer, FileCheck2 } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import {
  CertificateType,
  StudentCertificateData,
  printStudentCertificateHTML,
} from '../../utils/pdf';

interface StudentCertificateModalProps {
  isOpen: boolean;
  onClose: () => void;
  student: {
    name: string;
    admissionNumber: string;
    fatherName?: string | null;
    motherName?: string | null;
    dateOfBirth?: string | null;
    admissionDate?: string | null;
    photoPath?: string | null;
    className?: string | null;
    sectionName?: string | null;
    sessionName?: string | null;
  };
  schoolSettings: Record<string, unknown> | null;
}

export function StudentCertificateModal({
  isOpen,
  onClose,
  student,
  schoolSettings,
}: StudentCertificateModalProps) {
  const [certType, setCertType] = useState<CertificateType>('BONAFIDE');
  const [certificateNo, setCertificateNo] = useState('');
  const [issueDate, setIssueDate] = useState(new Date().toISOString().split('T')[0]);
  const [leavingDate, setLeavingDate] = useState(new Date().toISOString().split('T')[0]);
  const [leavingReason, setLeavingReason] = useState('Parent Request / Higher Studies');
  const [conduct, setConduct] = useState('Good');
  const [remarks, setRemarks] = useState('All school dues cleared.');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const code = student.admissionNumber?.replace(/[^A-Z0-9]/gi, '').slice(-4) || '0001';
      setCertificateNo(`${certType}-${new Date().getFullYear()}-${code}`);
    }
  }, [isOpen, certType, student.admissionNumber]);

  const buildPayload = (): StudentCertificateData => ({
    type: certType,
    certificateNo: certificateNo || `${certType}-${Date.now()}`,
    issueDate,
    studentName: student.name,
    fatherName: student.fatherName || undefined,
    motherName: student.motherName || undefined,
    admissionNumber: student.admissionNumber,
    dateOfBirth: student.dateOfBirth || null,
    admissionDate: student.admissionDate || null,
    className: student.className || undefined,
    sectionName: student.sectionName || undefined,
    sessionName: student.sessionName || undefined,
    leavingDate: certType === 'TC' ? leavingDate : undefined,
    leavingReason: certType === 'TC' ? leavingReason : undefined,
    conduct,
    remarks,
    photoPath: student.photoPath || null,
  });

  const handlePrint = async () => {
    setBusy(true);
    try {
      await printStudentCertificateHTML(
        buildPayload(),
        schoolSettings as Record<string, string | boolean | null> | null
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Issue Student Certificate" size="lg">
      <div className="space-y-4">
        <div className="p-3.5 rounded-xl bg-surface-muted border border-subtle flex items-center gap-3">
          <FileCheck2 className="w-5 h-5 text-primary flex-shrink-0" />
          <div className="text-sm">
            <p className="font-semibold text-ink">{student.name}</p>
            <p className="text-xs text-ink-muted">
              Adm No: {student.admissionNumber}
              {student.className ? ` • Class ${student.className}` : ''}
              {student.sectionName ? `-${student.sectionName}` : ''}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Select
            label="Certificate Type"
            options={[
              { value: 'BONAFIDE', label: 'Bonafide Student Certificate' },
              { value: 'TC', label: 'Transfer Certificate (T.C.)' },
              { value: 'CHARACTER', label: 'Character Certificate' },
            ]}
            value={certType}
            onChange={(e) => setCertType(e.target.value as CertificateType)}
          />
          <Input
            label="Certificate No."
            value={certificateNo}
            onChange={(e) => setCertificateNo(e.target.value)}
          />
          <Input
            label="Date of Issue"
            type="date"
            value={issueDate}
            onChange={(e) => setIssueDate(e.target.value)}
          />
          <Input
            label="General Conduct"
            value={conduct}
            onChange={(e) => setConduct(e.target.value)}
            placeholder="e.g. Good / Very Good"
          />
          {certType === 'TC' && (
            <>
              <Input
                label="Date of Leaving"
                type="date"
                value={leavingDate}
                onChange={(e) => setLeavingDate(e.target.value)}
              />
              <Input
                label="Reason for Leaving"
                value={leavingReason}
                onChange={(e) => setLeavingReason(e.target.value)}
              />
            </>
          )}
          <div className="sm:col-span-2">
            <Input
              label="Remarks"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="e.g. All school dues cleared."
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-subtle">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={busy} disabled={busy} onClick={handlePrint}>
            <Printer className="w-4 h-4" /> Print Certificate
          </Button>
        </div>
      </div>
    </Modal>
  );
}
