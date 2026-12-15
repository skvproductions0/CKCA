import { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner, StatCard } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { formatCurrency, apiCall } from '../../utils/helpers';
import { Download, Printer, FileSpreadsheet } from 'lucide-react';
import { exportToCSV } from '../../utils/export';

export default function ReportsPage() {
  const { academicYear } = useApp();
  const { error: showError } = useToast();
  const [activeReport, setActiveReport] = useState('daily');
  const [reportData, setReportData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const reportTypes = [
    { id: 'daily', label: 'Daily Collection', category: 'fees' },
    { id: 'monthly', label: 'Monthly Collection', category: 'fees' },
    { id: 'pending', label: 'Pending Fees', category: 'fees' },
    { id: 'classwise', label: 'Class-wise Fees', category: 'fees' },
    { id: 'student', label: 'Student Attendance', category: 'attendance' },
    { id: 'low', label: 'Low Attendance', category: 'attendance' },
  ];

  useEffect(() => { loadReport(activeReport); }, [activeReport, academicYear?.id]);

  const loadReport = async (type: string) => {
    setLoading(true);
    try {
      const rt = reportTypes.find(r => r.id === type);
      if (rt?.category === 'fees') {
        const data = await apiCall(() => window.api.fees.getReports(type, academicYear?.id));
        setReportData(data);
      } else if (rt?.category === 'attendance') {
        const data = await apiCall(() => window.api.attendance.getReport(type, { academicYearId: academicYear?.id, threshold: 75 }));
        setReportData(data);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load report');
    } finally {
      setLoading(false);
    }
  };

  const handleExportCSV = () => {
    if (!reportData) return;

    if (activeReport === 'daily' && reportData.payments) {
      const rows = (reportData.payments as any[]).map((p) => ({
        receiptNumber: p.receiptNumber,
        student: p.student?.name || '',
        class: p.student?.class?.name || '',
        amount: (p.amountPaise || 0) / 100,
        method: p.paymentMethod || '',
      }));
      exportToCSV(
        rows,
        [
          { header: 'Receipt No', key: 'receiptNumber' },
          { header: 'Student', key: 'student' },
          { header: 'Class', key: 'class' },
          { header: 'Amount', key: 'amount' },
          { header: 'Method', key: 'method' },
        ],
        `report-${activeReport}`
      );
      return;
    }

    if (activeReport === 'monthly') {
      exportToCSV(
        [{ month: reportData.month, count: reportData.count || 0, total: (reportData.totalPaise || 0) / 100 }],
        [
          { header: 'Month', key: 'month' },
          { header: 'Payments', key: 'count' },
          { header: 'Total Amount', key: 'total' },
        ],
        `report-${activeReport}`
      );
      return;
    }

    if (!Array.isArray(reportData) || reportData.length === 0) return;

    if (activeReport === 'pending') {
      const rows = reportData.map((r: any) => ({
        student: r.student?.name || '',
        admissionNumber: r.student?.admissionNumber || '',
        class: r.student?.class?.name || '',
        total: (r.totalPaise || 0) / 100,
        paid: (r.paidPaise || 0) / 100,
        pending: (r.pendingPaise || 0) / 100,
      }));
      exportToCSV(
        rows,
        [
          { header: 'Student', key: 'student' },
          { header: 'Admission No', key: 'admissionNumber' },
          { header: 'Class', key: 'class' },
          { header: 'Total', key: 'total' },
          { header: 'Paid', key: 'paid' },
          { header: 'Pending', key: 'pending' },
        ],
        `report-${activeReport}`
      );
    } else if (activeReport === 'classwise') {
      const rows = reportData.map((r: any) => ({
        class: r.class || '',
        total: (r.totalPaise || 0) / 100,
        collected: (r.collectedPaise || 0) / 100,
        pending: (r.pendingPaise || 0) / 100,
      }));
      exportToCSV(
        rows,
        [
          { header: 'Class', key: 'class' },
          { header: 'Total', key: 'total' },
          { header: 'Collected', key: 'collected' },
          { header: 'Pending', key: 'pending' },
        ],
        `report-${activeReport}`
      );
    } else {
      const rows = reportData.map((r: any) => ({
        student: r.student?.name || '',
        class: r.student?.class?.name || '',
        section: r.student?.section?.name || '',
        workingDays: r.workingDays || 0,
        present: r.present || 0,
        percentage: r.percentage || 0,
      }));
      exportToCSV(
        rows,
        [
          { header: 'Student', key: 'student' },
          { header: 'Class', key: 'class' },
          { header: 'Section', key: 'section' },
          { header: 'Working Days', key: 'workingDays' },
          { header: 'Present', key: 'present' },
          { header: 'Percentage', key: 'percentage' },
        ],
        `report-${activeReport}`
      );
    }
  };

  return (
    <div>
      <PageHeader title="Reports" subtitle="Generate and export school reports" />

      <div className="flex flex-wrap gap-2 mb-6">
        {reportTypes.map(rt => (
          <Button key={rt.id} variant={activeReport === rt.id ? 'primary' : 'secondary'} size="sm" onClick={() => setActiveReport(rt.id)}>
            {rt.label}
          </Button>
        ))}
      </div>

      <div className="flex gap-2 mb-4">
        <Button variant="secondary" size="sm" onClick={handleExportCSV}><FileSpreadsheet className="w-4 h-4" /> Export CSV</Button>
        <Button variant="secondary" size="sm" onClick={() => window.print()}><Printer className="w-4 h-4" /> Print</Button>
      </div>

      {loading ? <LoadingSpinner /> : (
        <div className="card p-5" id="report-content">
          {activeReport === 'daily' && reportData && (
            <div>
              <h3 className="font-semibold mb-4">Daily Collection — Total: {formatCurrency((reportData as { totalPaise: number }).totalPaise)}</h3>
              <table className="w-full text-sm">
                <thead><tr className="border-b"><th className="text-left p-2">Receipt</th><th className="text-left p-2">Student</th><th className="text-right p-2">Amount</th></tr></thead>
                <tbody>
                  {((reportData as { payments: Record<string, unknown>[] }).payments || []).map((p, i) => (
                    <tr key={i} className="border-b border-subtle">
                      <td className="p-2">{p.receiptNumber as string}</td>
                      <td className="p-2">{(p.student as { name: string })?.name}</td>
                      <td className="p-2 text-right">{formatCurrency(p.amountPaise as number)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeReport === 'monthly' && reportData && (
            <StatCard title="Monthly Collection" value={formatCurrency((reportData as { totalPaise: number }).totalPaise)} icon={<Download className="w-6 h-6" />} />
          )}

          {activeReport === 'pending' && Array.isArray(reportData) && (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="text-left p-2">Student</th>
                  <th className="text-left p-2">Class</th>
                  <th className="text-right p-2">Total</th>
                  <th className="text-right p-2">Paid</th>
                  <th className="text-right p-2">Pending</th>
                </tr>
              </thead>
              <tbody>
                {reportData.length === 0 ? (
                  <tr><td colSpan={5} className="p-4 text-center text-ink-muted">No pending fees</td></tr>
                ) : reportData.map((row: any, i: number) => (
                  <tr key={i} className="border-b border-subtle">
                    <td className="p-2 font-medium">{row.student?.name || '-'}</td>
                    <td className="p-2">{row.student?.class?.name || '-'}</td>
                    <td className="p-2 text-right">{formatCurrency(row.totalPaise || 0)}</td>
                    <td className="p-2 text-right text-[var(--status-success-fg)]">{formatCurrency(row.paidPaise || 0)}</td>
                    <td className="p-2 text-right text-[var(--pastel-peach-fg)] font-semibold">{formatCurrency(row.pendingPaise || 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {activeReport === 'classwise' && Array.isArray(reportData) && (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="text-left p-2">Class</th>
                  <th className="text-right p-2">Total</th>
                  <th className="text-right p-2">Collected</th>
                  <th className="text-right p-2">Pending</th>
                </tr>
              </thead>
              <tbody>
                {reportData.length === 0 ? (
                  <tr><td colSpan={4} className="p-4 text-center text-ink-muted">No class fee data</td></tr>
                ) : reportData.map((row: any, i: number) => (
                  <tr key={i} className="border-b border-subtle">
                    <td className="p-2 font-medium">Class {row.class}</td>
                    <td className="p-2 text-right">{formatCurrency(row.totalPaise || 0)}</td>
                    <td className="p-2 text-right text-[var(--status-success-fg)]">{formatCurrency(row.collectedPaise || 0)}</td>
                    <td className="p-2 text-right text-[var(--pastel-peach-fg)] font-semibold">{formatCurrency(row.pendingPaise || 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {(activeReport === 'student' || activeReport === 'low') && Array.isArray(reportData) && (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="text-left p-2">Student</th>
                  <th className="text-left p-2">Class</th>
                  <th className="text-right p-2">Working Days</th>
                  <th className="text-right p-2">Present</th>
                  <th className="text-right p-2">Attendance %</th>
                </tr>
              </thead>
              <tbody>
                {reportData.length === 0 ? (
                  <tr><td colSpan={5} className="p-4 text-center text-ink-muted">No attendance records found</td></tr>
                ) : reportData.map((row: any, i: number) => (
                  <tr key={i} className="border-b border-subtle">
                    <td className="p-2 font-medium">{row.student?.name || '-'}</td>
                    <td className="p-2">
                      {row.student?.class?.name ? `Class ${row.student.class.name}` : '-'}
                      {row.student?.section?.name ? ` (${row.student.section.name})` : ''}
                    </td>
                    <td className="p-2 text-right">{row.workingDays ?? 0}</td>
                    <td className="p-2 text-right text-[var(--status-success-fg)]">{row.present ?? 0}</td>
                    <td className="p-2 text-right font-semibold">{row.percentage ?? 0}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
