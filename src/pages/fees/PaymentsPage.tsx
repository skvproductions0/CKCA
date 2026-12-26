import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Plus,
  Search,
  Eye,
  Printer,
  XCircle,
  CreditCard,
  User,
  ExternalLink,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner, EmptyState, Badge, Pagination, NameAvatar, TableCheckbox } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { Modal, ConfirmDialog } from '../../components/ui/Modal';
import { formatCurrency, formatDate, apiCall } from '../../utils/helpers';
import { printReceiptHTML } from '../../utils/pdf';

interface PaymentItem {
  id: string;
  receiptNumber: string;
  paymentDate: string;
  amountPaise: number;
  paymentMethod: string;
  status: string;
  remarks?: string | null;
  feeCategoryId?: string | null;
  studentId: string;
  student?: {
    id: string;
    name: string;
    admissionNumber: string;
    rollNumber?: string | null;
    photoPath?: string | null;
    class?: { id: string; name: string } | null;
    section?: { id: string; name: string } | null;
  } | null;
  feeCategory?: { id: string; name: string } | null;
  collectedBy?: { fullName: string } | null;
}

export default function PaymentsPage() {
  const { academicYear, schoolSettings } = useApp();
  const { success, error: showError } = useToast();
  const { can } = useAuth();
  const canCancel = can('payments', 'delete');
  const navigate = useNavigate();

  const [payments, setPayments] = useState<PaymentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  // Selected receipt for in-app View Modal
  const [viewPayment, setViewPayment] = useState<PaymentItem | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const toggleSelect = (rowId: string) =>
    setSelectedIds((prev) => (prev.includes(rowId) ? prev.filter((x) => x !== rowId) : [...prev, rowId]));
  const toggleSelectAll = () =>
    setSelectedIds(selectedIds.length === payments.length && payments.length > 0 ? [] : payments.map((p) => p.id));

  useEffect(() => {
    loadPayments();
  }, [search, page, academicYear?.id]);

  const loadPayments = async () => {
    setLoading(true);
    try {
      const result = (await apiCall(() =>
        window.api.fees.getPayments({
          search,
          academicYearId: academicYear?.id,
          page,
          limit: 20,
        })
      )) as { payments: PaymentItem[]; totalPages: number };
      setPayments(result.payments || []);
      setTotalPages(result.totalPages || 1);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load payments');
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = async () => {
    if (!cancelId || cancelling) return;
    setCancelling(true);
    try {
      await apiCall(() => window.api.fees.cancelPayment(cancelId));
      success('Payment cancelled successfully');
      setCancelId(null);
      if (viewPayment?.id === cancelId) setViewPayment(null);
      loadPayments();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to cancel payment');
    } finally {
      setCancelling(false);
    }
  };

  const handlePrintReceipt = async (payment: PaymentItem) => {
    try {
      const paymentData = {
        ...payment,
        student: payment.student,
      };
      await printReceiptHTML(paymentData, schoolSettings as Record<string, string>);
    } catch (err) {
      showError('Failed to print receipt');
    }
  };

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title="Payment History"
        subtitle="View, search, and print fee payment receipts"
        actions={
          <Button onClick={() => navigate('/payments/new')}>
            <Plus className="w-4 h-4 mr-1.5" /> Record Payment
          </Button>
        }
      />

      {/* Search Bar */}
      <div className="card p-4">
        <div className="relative max-w-md">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-muted" />
          <input
            className="input pl-10 w-full"
            placeholder="Search by receipt number, student name..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          {search && (
            <button
              onClick={() => setSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-ink-muted hover:text-ink-secondary"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Payments Table / Responsive Grid */}
      <div className="card overflow-hidden">
        {loading ? (
          <div className="p-12">
            <LoadingSpinner message="Loading payments..." />
          </div>
        ) : payments.length === 0 ? (
          <EmptyState
            title="No payments recorded"
            description={search ? 'No payments matching your search criteria.' : 'Start by recording your first student fee payment.'}
            action={
              <Button onClick={() => navigate('/payments/new')}>
                <Plus className="w-4 h-4 mr-1.5" /> Record Payment
              </Button>
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[760px]">
                <thead className="table-head border-b border-subtle">
                  <tr>
                    <th className="w-11 p-4">
                      <TableCheckbox
                        checked={payments.length > 0 && selectedIds.length === payments.length}
                        onChange={toggleSelectAll}
                        ariaLabel="Select all payments"
                      />
                    </th>
                    <th className="text-left p-4">
                      Receipt No
                    </th>
                    <th className="text-left p-4">
                      Date
                    </th>
                    <th className="text-left p-4">
                      Student
                    </th>
                    <th className="text-left p-4">
                      Class & Sec
                    </th>
                    <th className="text-right p-4">
                      Amount
                    </th>
                    <th className="text-left p-4">
                      Method
                    </th>
                    <th className="text-left p-4">
                      Status
                    </th>
                    <th className="text-right p-4">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => {
                    const student = p.student;
                    const clsName = student?.class?.name ? `Class ${student.class.name}` : '-';
                    const secName = student?.section?.name ? ` (${student.section.name})` : '';
                    const isSelected = selectedIds.includes(p.id);

                    return (
                      <tr
                        key={p.id}
                        className={`table-row cursor-pointer ${isSelected ? 'table-row-selected' : ''}`}
                        onClick={() => setViewPayment(p)}
                      >
                        <td className="p-4">
                          <TableCheckbox
                            checked={isSelected}
                            onChange={() => toggleSelect(p.id)}
                            ariaLabel={`Select ${p.receiptNumber}`}
                          />
                        </td>
                        <td className="p-4 font-mono font-semibold text-xs text-primary">
                          {p.receiptNumber}
                        </td>
                        <td className="p-4 text-ink-secondary">
                          {formatDate(p.paymentDate)}
                        </td>
                        <td className="p-4 font-medium text-ink">
                          <div className="flex items-center gap-3">
                            <NameAvatar name={student?.name || 'Unknown'} photoPath={student?.photoPath} tone="mint" />
                            <div>
                              <span className="font-semibold text-ink">{student?.name || 'Unknown Student'}</span>
                              {student?.admissionNumber && (
                                <span className="block text-[11px] font-mono text-ink-muted">
                                  {student.admissionNumber}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="p-4 text-ink-secondary">
                          {clsName}{secName}
                        </td>
                        <td className="p-4 text-right font-bold text-[var(--status-success-fg)] text-sm">
                          {formatCurrency(p.amountPaise)}
                        </td>
                        <td className="p-4 text-ink-secondary">
                          <span className="px-2 py-0.5 rounded text-xs bg-surface-muted font-medium">
                            {p.paymentMethod}
                          </span>
                        </td>
                        <td className="p-4">
                          <Badge variant={p.status === 'COMPLETED' ? 'success' : 'danger'}>
                            {p.status}
                          </Badge>
                        </td>
                        <td className="p-4 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="flex justify-end items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setViewPayment(p)}
                              className="p-1.5 rounded-lg text-ink-muted hover:text-primary hover:bg-surface-hover transition-colors"
                              title="View Receipt Details"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePrintReceipt(p)}
                              className="p-1.5 rounded-lg text-ink-muted hover:text-[var(--status-success-fg)] hover:bg-[var(--status-success-bg)] transition-colors"
                              title="Print Receipt"
                            >
                              <Printer className="w-4 h-4" />
                            </button>
                            {canCancel && p.status === 'COMPLETED' && (
                              <button
                                type="button"
                                onClick={() => setCancelId(p.id)}
                                className="p-1.5 rounded-lg text-ink-muted hover:text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)] transition-colors"
                                title="Cancel Payment"
                              >
                                <XCircle className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="p-4 border-t border-subtle">
                <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
              </div>
            )}
          </>
        )}
      </div>

      {/* ── View Receipt Details Modal ────────────────────────────────────── */}
      <Modal
        isOpen={!!viewPayment}
        onClose={() => setViewPayment(null)}
        title="Fee Payment Receipt"
        size="lg"
      >
        {viewPayment && (
          <div className="space-y-6">
            {/* Header info */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-primary-soft border border-subtle">
              <div>
                <span className="text-xs text-ink-muted uppercase tracking-wider block">Receipt Number</span>
                <h3 className="font-mono font-semibold text-lg text-primary">
                  {viewPayment.receiptNumber}
                </h3>
              </div>
              <div className="sm:text-right">
                <span className="text-xs text-ink-muted block">Date & Status</span>
                <div className="flex items-center sm:justify-end gap-2 mt-0.5">
                  <span className="text-xs font-medium text-ink-secondary">
                    {formatDate(viewPayment.paymentDate)}
                  </span>
                  <Badge variant={viewPayment.status === 'COMPLETED' ? 'success' : 'danger'}>
                    {viewPayment.status}
                  </Badge>
                </div>
              </div>
            </div>

            {/* Student & Payment Breakdown */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Student Details Card */}
              <div className="card p-4 border border-subtle bg-surface-muted">
                <h4 className="text-xs font-semibold text-ink-muted uppercase tracking-wider mb-3 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-primary" /> Student Information
                </h4>
                <div className="space-y-2 text-sm">
                  <div>
                    <span className="text-xs text-ink-muted block">Student Name:</span>
                    <strong className="text-ink">
                      {viewPayment.student?.name || 'N/A'}
                    </strong>
                  </div>
                  <div>
                    <span className="text-xs text-ink-muted block">Admission Number:</span>
                    <span className="font-mono text-ink-secondary">
                      {viewPayment.student?.admissionNumber || 'N/A'}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-ink-muted block">Class & Section:</span>
                    <span className="text-ink-secondary">
                      {viewPayment.student?.class?.name ? `Class ${viewPayment.student.class.name}` : '-'}
                      {viewPayment.student?.section?.name ? ` (${viewPayment.student.section.name})` : ''}
                    </span>
                  </div>
                  {viewPayment.student?.rollNumber && (
                    <div>
                      <span className="text-xs text-ink-muted block">Roll Number:</span>
                      <span className="text-ink-secondary">
                        {viewPayment.student.rollNumber}
                      </span>
                    </div>
                  )}
                </div>

                {viewPayment.student?.id && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      const stuId = viewPayment.student?.id;
                      setViewPayment(null);
                      navigate(`/students/${stuId}?tab=fees`);
                    }}
                    className="mt-4 text-xs text-primary hover:text-primary p-0 h-auto"
                  >
                    <ExternalLink className="w-3 h-3 mr-1" /> Open Student Profile
                  </Button>
                )}
              </div>

              {/* Payment Details Card */}
              <div className="card p-4 border border-subtle bg-surface-muted">
                <h4 className="text-xs font-semibold text-ink-muted uppercase tracking-wider mb-3 flex items-center gap-1.5">
                  <CreditCard className="w-3.5 h-3.5 text-[var(--status-success-fg)]" /> Payment Information
                </h4>
                <div className="space-y-2 text-sm">
                  <div>
                    <span className="text-xs text-ink-muted block">Amount Paid:</span>
                    <strong className="text-lg text-[var(--status-success-fg)] font-bold">
                      {formatCurrency(viewPayment.amountPaise)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-xs text-ink-muted block">Payment Method:</span>
                    <span className="font-medium text-ink-secondary">
                      {viewPayment.paymentMethod}
                    </span>
                  </div>
                  {viewPayment.feeCategory?.name && (
                    <div>
                      <span className="text-xs text-ink-muted block">Fee Category:</span>
                      <span className="text-ink-secondary">
                        {viewPayment.feeCategory.name}
                      </span>
                    </div>
                  )}
                  {viewPayment.collectedBy?.fullName && (
                    <div>
                      <span className="text-xs text-ink-muted block">Collected By:</span>
                      <span className="text-ink-secondary">
                        {viewPayment.collectedBy.fullName}
                      </span>
                    </div>
                  )}
                  {viewPayment.remarks && (
                    <div>
                      <span className="text-xs text-ink-muted block">Remarks / Notes:</span>
                      <p className="text-xs text-ink-secondary italic">
                        {viewPayment.remarks}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Action Buttons in Modal */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-subtle">
              {canCancel && viewPayment.status === 'COMPLETED' ? (
                <button
                  type="button"
                  onClick={() => {
                    setCancelId(viewPayment.id);
                  }}
                  className="text-xs text-[var(--status-danger-fg)] hover:text-[var(--status-danger-fg)] flex items-center gap-1 font-medium"
                >
                  <XCircle className="w-3.5 h-3.5" /> Cancel This Payment
                </button>
              ) : (
                <div />
              )}

              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  onClick={() => setViewPayment(null)}
                >
                  Close
                </Button>
                <Button
                  onClick={() => handlePrintReceipt(viewPayment)}
                  className="flex items-center gap-1.5"
                >
                  <Printer className="w-4 h-4" /> Print Receipt
                </Button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* ── Cancel Payment Confirmation Dialog ────────────────────────────── */}
      <ConfirmDialog
        isOpen={!!cancelId}
        onClose={() => setCancelId(null)}
        onConfirm={handleCancel}
        title="Cancel Payment"
        message="Are you sure you want to cancel this payment? This will mark the receipt as CANCELLED and update the student's fee balance."
        confirmText="Yes, Cancel Payment"
        loading={cancelling}
      />
    </div>
  );
}
