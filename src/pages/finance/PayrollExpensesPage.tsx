import { useState, useEffect } from 'react';
import {
  Wallet,
  Receipt,
  Users,
  CheckCircle2,
  Clock,
  FileDown,
  Plus,
  Trash2,
  TrendingUp,
  TrendingDown,
  IndianRupee,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../context/ToastContext';
import { PageHeader, LoadingSpinner, StatCard, Badge, EmptyState, NameAvatar } from '../../components/ui/Common';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Select';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { apiCall, formatCurrency, formatDate } from '../../utils/helpers';
import { generateSalarySlipPDF } from '../../utils/pdf';

const MONTHS = [
  { value: 1, label: 'January' },
  { value: 2, label: 'February' },
  { value: 3, label: 'March' },
  { value: 4, label: 'April' },
  { value: 5, label: 'May' },
  { value: 6, label: 'June' },
  { value: 7, label: 'July' },
  { value: 8, label: 'August' },
  { value: 9, label: 'September' },
  { value: 10, label: 'October' },
  { value: 11, label: 'November' },
  { value: 12, label: 'December' },
];

const EXPENSE_CATEGORIES = [
  'Electricity & Utilities',
  'Maintenance & Repairs',
  'Stationery & Printing',
  'Transport & Fuel',
  'Rent & Infrastructure',
  'Events & Functions',
  'Other',
];

interface PayrollRow {
  teacher: {
    id: string;
    name: string;
    employeeId: string;
    subject?: string | null;
    salaryPaise: number;
    photoPath?: string | null;
  };
  payment: {
    id: string;
    basePaise: number;
    bonusPaise: number;
    deductPaise: number;
    netPaise: number;
    paymentDate: string;
    paymentMethod: string;
    referenceNo?: string | null;
    remarks?: string | null;
    status: string;
  } | null;
  isPaid: boolean;
}

export default function PayrollExpensesPage() {
  const { schoolSettings } = useApp();
  const { success, error: showError } = useToast();
  const now = new Date();

  const [activeTab, setActiveTab] = useState<'payroll' | 'expenses'>('payroll');
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());

  // Payroll state
  const [payrollRows, setPayrollRows] = useState<PayrollRow[]>([]);
  const [payrollSummary, setPayrollSummary] = useState({
    totalTeachers: 0,
    paidCount: 0,
    pendingCount: 0,
    totalBudgetPaise: 0,
    totalPaidPaise: 0,
  });
  const [loadingPayroll, setLoadingPayroll] = useState(true);
  const [payModalTeacher, setPayModalTeacher] = useState<PayrollRow['teacher'] | null>(null);
  const [payForm, setPayForm] = useState({
    baseRupees: '0',
    bonusRupees: '0',
    deductRupees: '0',
    paymentMethod: 'BANK_TRANSFER',
    paymentDate: now.toISOString().split('T')[0],
    referenceNo: '',
    remarks: '',
  });
  const [paying, setPaying] = useState(false);

  // Expenses & Cashbook state
  const [expenses, setExpenses] = useState<Array<{
    id: string;
    title: string;
    category: string;
    amountPaise: number;
    expenseDate: string;
    paymentMethod: string;
    voucherNumber?: string | null;
    paidTo?: string | null;
    remarks?: string | null;
  }>>([]);
  const [cashSummary, setCashSummary] = useState({
    totalExpensePaise: 0,
    totalFeeCollectionPaise: 0,
    totalSalaryPaidPaise: 0,
    netCashflowPaise: 0,
  });
  const [loadingExpenses, setLoadingExpenses] = useState(false);
  const [expCategoryFilter, setExpCategoryFilter] = useState('');
  const [expSearch, setExpSearch] = useState('');
  const [showExpModal, setShowExpModal] = useState(false);
  const [expForm, setExpForm] = useState({
    title: '',
    category: EXPENSE_CATEGORIES[0],
    amountRupees: '',
    expenseDate: now.toISOString().split('T')[0],
    paymentMethod: 'CASH',
    voucherNumber: '',
    paidTo: '',
    remarks: '',
  });
  const [savingExp, setSavingExp] = useState(false);

  useEffect(() => {
    loadPayroll();
  }, [month, year]);

  useEffect(() => {
    if (activeTab === 'expenses') {
      loadExpenses();
    }
  }, [activeTab, expCategoryFilter, expSearch]);

  const loadPayroll = async () => {
    setLoadingPayroll(true);
    try {
      const res = (await apiCall(() => window.api.payroll.summary(month, year))) as {
        rows: PayrollRow[];
        summary: typeof payrollSummary;
      };
      setPayrollRows(res.rows || []);
      setPayrollSummary(res.summary || payrollSummary);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load payroll');
    } finally {
      setLoadingPayroll(false);
    }
  };

  const loadExpenses = async () => {
    setLoadingExpenses(true);
    try {
      const res = (await apiCall(() =>
        window.api.expenses.list({
          category: expCategoryFilter || undefined,
          search: expSearch || undefined,
        })
      )) as {
        expenses: typeof expenses;
        summary: typeof cashSummary;
      };
      setExpenses(res.expenses || []);
      setCashSummary(res.summary || cashSummary);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load expenses');
    } finally {
      setLoadingExpenses(false);
    }
  };

  const openPayModal = (t: PayrollRow['teacher']) => {
    setPayModalTeacher(t);
    setPayForm({
      baseRupees: String(Math.round((t.salaryPaise || 0) / 100)),
      bonusRupees: '0',
      deductRupees: '0',
      paymentMethod: 'BANK_TRANSFER',
      paymentDate: new Date().toISOString().split('T')[0],
      referenceNo: '',
      remarks: '',
    });
  };

  const handlePaySalary = async () => {
    if (!payModalTeacher) return;
    setPaying(true);
    try {
      await apiCall(() =>
        window.api.payroll.pay({
          teacherId: payModalTeacher.id,
          month,
          year,
          basePaise: Math.round((Number(payForm.baseRupees) || 0) * 100),
          bonusPaise: Math.round((Number(payForm.bonusRupees) || 0) * 100),
          deductPaise: Math.round((Number(payForm.deductRupees) || 0) * 100),
          paymentDate: payForm.paymentDate,
          paymentMethod: payForm.paymentMethod,
          referenceNo: payForm.referenceNo,
          remarks: payForm.remarks,
        })
      );
      success(`Salary paid to ${payModalTeacher.name}`);
      setPayModalTeacher(null);
      await loadPayroll();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to pay salary');
    } finally {
      setPaying(false);
    }
  };

  const handleCancelSalary = async (paymentId: string) => {
    try {
      await apiCall(() => window.api.payroll.cancel(paymentId));
      success('Salary payment marked cancelled');
      await loadPayroll();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to cancel salary');
    }
  };

  const handleDownloadSlip = async (row: PayrollRow) => {
    if (!row.payment) return;
    const monthName = MONTHS.find((m) => m.value === month)?.label || String(month);
    await generateSalarySlipPDF(
      {
        teacherName: row.teacher.name,
        employeeId: row.teacher.employeeId,
        subject: row.teacher.subject,
        monthName,
        year,
        basePaise: row.payment.basePaise,
        bonusPaise: row.payment.bonusPaise,
        deductPaise: row.payment.deductPaise,
        netPaise: row.payment.netPaise,
        paymentDate: row.payment.paymentDate,
        paymentMethod: row.payment.paymentMethod,
        referenceNo: row.payment.referenceNo,
        remarks: row.payment.remarks,
      },
      schoolSettings as Record<string, string | boolean | null>
    );
    success('Salary slip PDF downloaded');
  };

  const handleCreateExpense = async () => {
    if (!expForm.title.trim() || Number(expForm.amountRupees) <= 0) {
      showError('Please enter expense title and valid amount.');
      return;
    }
    setSavingExp(true);
    try {
      await apiCall(() =>
        window.api.expenses.create({
          title: expForm.title.trim(),
          category: expForm.category,
          amountPaise: Math.round(Number(expForm.amountRupees) * 100),
          expenseDate: expForm.expenseDate,
          paymentMethod: expForm.paymentMethod,
          voucherNumber: expForm.voucherNumber,
          paidTo: expForm.paidTo,
          remarks: expForm.remarks,
        })
      );
      success('Expense recorded');
      setShowExpModal(false);
      setExpForm({
        title: '',
        category: EXPENSE_CATEGORIES[0],
        amountRupees: '',
        expenseDate: new Date().toISOString().split('T')[0],
        paymentMethod: 'CASH',
        voucherNumber: '',
        paidTo: '',
        remarks: '',
      });
      await loadExpenses();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to save expense');
    } finally {
      setSavingExp(false);
    }
  };

  const handleDeleteExpense = async (id: string) => {
    try {
      await apiCall(() => window.api.expenses.delete(id));
      success('Expense deleted');
      await loadExpenses();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to delete expense');
    }
  };

  const netPayPreview = Math.max(
    0,
    (Number(payForm.baseRupees) || 0) + (Number(payForm.bonusRupees) || 0) - (Number(payForm.deductRupees) || 0)
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payroll & School Expenses"
        subtitle="Manage monthly teacher salary slips, school expenses, and net cashbook"
        actions={
          activeTab === 'expenses' ? (
            <Button onClick={() => setShowExpModal(true)}>
              <Plus className="w-4 h-4" /> Add Expense
            </Button>
          ) : undefined
        }
      />

      <div className="card p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex p-1 rounded-xl bg-surface-muted border border-subtle">
          <button
            type="button"
            onClick={() => setActiveTab('payroll')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'payroll' ? 'bg-primary text-white shadow-sm' : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <Wallet className="w-4 h-4" /> Staff Salary Payroll
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('expenses')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'expenses' ? 'bg-primary text-white shadow-sm' : 'text-ink-secondary hover:text-ink'
            }`}
          >
            <Receipt className="w-4 h-4" /> Expenses &amp; Cashbook
          </button>
        </div>

        {activeTab === 'payroll' && (
          <div className="flex items-center gap-2.5">
            <Select
              options={MONTHS.map((m) => ({ value: String(m.value), label: m.label }))}
              value={String(month)}
              onChange={(e) => setMonth(Number(e.target.value))}
            />
            <Select
              options={[year - 1, year, year + 1].map((y) => ({ value: String(y), label: String(y) }))}
              value={String(year)}
              onChange={(e) => setYear(Number(e.target.value))}
            />
          </div>
        )}
      </div>

      {activeTab === 'payroll' ? (
        loadingPayroll ? (
          <LoadingSpinner message="Loading monthly payroll..." />
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <StatCard
                title="Active Teachers"
                value={payrollSummary.totalTeachers}
                icon={<Users className="w-5 h-5" />}
                tone="purple"
              />
              <StatCard
                title="Paid This Month"
                value={`${payrollSummary.paidCount} (${formatCurrency(payrollSummary.totalPaidPaise)})`}
                icon={<CheckCircle2 className="w-5 h-5" />}
                tone="mint"
              />
              <StatCard
                title="Pending Teachers"
                value={payrollSummary.pendingCount}
                icon={<Clock className="w-5 h-5" />}
                tone="peach"
              />
              <StatCard
                title="Monthly Base Budget"
                value={formatCurrency(payrollSummary.totalBudgetPaise)}
                icon={<IndianRupee className="w-5 h-5" />}
                tone="sky"
              />
            </div>

            <div className="card overflow-hidden">
              {payrollRows.length === 0 ? (
                <EmptyState
                  icon={<Users className="w-10 h-10" />}
                  title="No Active Teachers"
                  description="Add teachers in the Teachers module to generate monthly salary payouts."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="table-head">
                      <tr>
                        <th className="text-left p-4">Employee</th>
                        <th className="text-left p-4">Subject</th>
                        <th className="text-right p-4">Base Salary</th>
                        <th className="text-right p-4">Net Paid</th>
                        <th className="text-center p-4">Status</th>
                        <th className="text-right p-4">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {payrollRows.map((row) => (
                        <tr key={row.teacher.id} className="border-t border-subtle hover:bg-surface-hover/40">
                          <td className="p-4">
                            <div className="flex items-center gap-3">
                              <NameAvatar name={row.teacher.name} photoPath={row.teacher.photoPath} tone="sky" />
                              <div>
                                <div className="font-semibold text-ink">{row.teacher.name}</div>
                                <div className="text-xs text-ink-muted font-mono">{row.teacher.employeeId}</div>
                              </div>
                            </div>
                          </td>
                          <td className="p-4 text-ink-secondary">{row.teacher.subject || '-'}</td>
                          <td className="p-4 text-right font-medium">{formatCurrency(row.teacher.salaryPaise)}</td>
                          <td className="p-4 text-right font-bold">
                            {row.isPaid && row.payment ? formatCurrency(row.payment.netPaise) : '-'}
                          </td>
                          <td className="p-4 text-center">
                            {row.isPaid ? (
                              <Badge variant="success">PAID</Badge>
                            ) : (
                              <Badge variant="warning">PENDING</Badge>
                            )}
                          </td>
                          <td className="p-4 text-right">
                            <div className="inline-flex items-center gap-2">
                              {row.isPaid && row.payment ? (
                                <>
                                  <Button size="sm" variant="secondary" onClick={() => handleDownloadSlip(row)}>
                                    <FileDown className="w-3.5 h-3.5" /> Salary Slip
                                  </Button>
                                  <button
                                    type="button"
                                    title="Cancel Salary Payment"
                                    onClick={() => handleCancelSalary(row.payment!.id)}
                                    className="p-1.5 rounded-lg text-ink-muted hover:text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)]"
                                  >
                                    <XCircle className="w-4 h-4" />
                                  </button>
                                </>
                              ) : (
                                <Button size="sm" onClick={() => openPayModal(row.teacher)}>
                                  <Wallet className="w-3.5 h-3.5" /> Pay Salary
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )
      ) : loadingExpenses ? (
        <LoadingSpinner message="Loading expenses & cashbook..." />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard
              title="Total Fee Income"
              value={formatCurrency(cashSummary.totalFeeCollectionPaise)}
              icon={<TrendingUp className="w-5 h-5" />}
              tone="mint"
            />
            <StatCard
              title="Staff Salaries Paid"
              value={formatCurrency(cashSummary.totalSalaryPaidPaise)}
              icon={<Users className="w-5 h-5" />}
              tone="sky"
            />
            <StatCard
              title="Other School Expenses"
              value={formatCurrency(cashSummary.totalExpensePaise)}
              icon={<TrendingDown className="w-5 h-5" />}
              tone="peach"
            />
            <StatCard
              title="Net Cashbook Balance"
              value={formatCurrency(cashSummary.netCashflowPaise)}
              icon={<IndianRupee className="w-5 h-5" />}
              tone="purple"
            />
          </div>

          <div className="card p-4 flex flex-wrap gap-3 items-center">
            <Input
              placeholder="Search expense title, paid to, voucher..."
              value={expSearch}
              onChange={(e) => setExpSearch(e.target.value)}
              className="max-w-xs"
            />
            <Select
              options={EXPENSE_CATEGORIES.map((c) => ({ value: c, label: c }))}
              placeholder="All Categories"
              value={expCategoryFilter}
              onChange={(e) => setExpCategoryFilter(e.target.value)}
            />
          </div>

          <div className="card overflow-hidden">
            {expenses.length === 0 ? (
              <EmptyState
                icon={<Receipt className="w-10 h-10" />}
                title="No Expenses Recorded"
                description="Track electricity, stationery, maintenance, fuel, and event expenses here."
                action={<Button onClick={() => setShowExpModal(true)}><Plus className="w-4 h-4" /> Add Expense</Button>}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="table-head">
                    <tr>
                      <th className="text-left p-4">Date</th>
                      <th className="text-left p-4">Title</th>
                      <th className="text-left p-4">Category</th>
                      <th className="text-left p-4">Paid To</th>
                      <th className="text-left p-4">Mode</th>
                      <th className="text-right p-4">Amount</th>
                      <th className="text-right p-4">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expenses.map((e) => (
                      <tr key={e.id} className="border-t border-subtle hover:bg-surface-hover/40">
                        <td className="p-4 text-ink-muted">{formatDate(e.expenseDate)}</td>
                        <td className="p-4 font-medium text-ink">
                          <div>{e.title}</div>
                          {e.voucherNumber && <div className="text-xs text-ink-muted">Voucher: {e.voucherNumber}</div>}
                        </td>
                        <td className="p-4"><Badge variant="info">{e.category}</Badge></td>
                        <td className="p-4 text-ink-secondary">{e.paidTo || '-'}</td>
                        <td className="p-4 text-ink-secondary">{e.paymentMethod}</td>
                        <td className="p-4 text-right font-bold text-[var(--status-danger-fg)]">
                          {formatCurrency(e.amountPaise)}
                        </td>
                        <td className="p-4 text-right">
                          <button
                            type="button"
                            onClick={() => handleDeleteExpense(e.id)}
                            className="p-1.5 rounded-lg text-ink-muted hover:text-[var(--status-danger-fg)] hover:bg-[var(--status-danger-bg)]"
                            title="Delete Expense"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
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

      {/* Pay Salary Modal */}
      <Modal
        isOpen={Boolean(payModalTeacher)}
        onClose={() => setPayModalTeacher(null)}
        title={`Pay Salary — ${payModalTeacher?.name || ''}`}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <Input
              label="Basic (₹)"
              type="number"
              min="0"
              value={payForm.baseRupees}
              onChange={(e) => setPayForm((p) => ({ ...p, baseRupees: e.target.value }))}
            />
            <Input
              label="Bonus (₹)"
              type="number"
              min="0"
              value={payForm.bonusRupees}
              onChange={(e) => setPayForm((p) => ({ ...p, bonusRupees: e.target.value }))}
            />
            <Input
              label="Deduction (₹)"
              type="number"
              min="0"
              value={payForm.deductRupees}
              onChange={(e) => setPayForm((p) => ({ ...p, deductRupees: e.target.value }))}
            />
          </div>
          <div className="p-3 rounded-xl bg-surface-muted border border-subtle flex justify-between items-center text-sm">
            <span className="font-medium text-ink-secondary">Net Payable Amount:</span>
            <strong className="text-lg text-primary">₹{netPayPreview.toLocaleString('en-IN')}</strong>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Payment Method"
              options={[
                { value: 'BANK_TRANSFER', label: 'Bank Transfer / NEFT' },
                { value: 'CASH', label: 'Cash' },
                { value: 'UPI', label: 'UPI' },
                { value: 'CHEQUE', label: 'Cheque' },
              ]}
              value={payForm.paymentMethod}
              onChange={(e) => setPayForm((p) => ({ ...p, paymentMethod: e.target.value }))}
            />
            <Input
              label="Payment Date"
              type="date"
              value={payForm.paymentDate}
              onChange={(e) => setPayForm((p) => ({ ...p, paymentDate: e.target.value }))}
            />
          </div>
          <Input
            label="Transaction / Reference No."
            value={payForm.referenceNo}
            onChange={(e) => setPayForm((p) => ({ ...p, referenceNo: e.target.value }))}
          />
          <Input
            label="Remarks"
            value={payForm.remarks}
            onChange={(e) => setPayForm((p) => ({ ...p, remarks: e.target.value }))}
          />
          <div className="flex justify-end gap-2 pt-3 border-t border-subtle">
            <Button variant="secondary" onClick={() => setPayModalTeacher(null)}>Cancel</Button>
            <Button onClick={handlePaySalary} loading={paying}>Confirm Salary Payment</Button>
          </div>
        </div>
      </Modal>

      {/* Add Expense Modal */}
      <Modal isOpen={showExpModal} onClose={() => setShowExpModal(false)} title="Record School Expense">
        <div className="space-y-4">
          <Input
            label="Expense Title *"
            placeholder="e.g. Monthly Electricity Bill"
            value={expForm.title}
            onChange={(e) => setExpForm((p) => ({ ...p, title: e.target.value }))}
          />
          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Category"
              options={EXPENSE_CATEGORIES.map((c) => ({ value: c, label: c }))}
              value={expForm.category}
              onChange={(e) => setExpForm((p) => ({ ...p, category: e.target.value }))}
            />
            <Input
              label="Amount (₹) *"
              type="number"
              min="1"
              placeholder="e.g. 2500"
              value={expForm.amountRupees}
              onChange={(e) => setExpForm((p) => ({ ...p, amountRupees: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Date"
              type="date"
              value={expForm.expenseDate}
              onChange={(e) => setExpForm((p) => ({ ...p, expenseDate: e.target.value }))}
            />
            <Select
              label="Payment Method"
              options={[
                { value: 'CASH', label: 'Cash' },
                { value: 'UPI', label: 'UPI / Online' },
                { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
                { value: 'CHEQUE', label: 'Cheque' },
              ]}
              value={expForm.paymentMethod}
              onChange={(e) => setExpForm((p) => ({ ...p, paymentMethod: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Paid To"
              placeholder="Vendor / Person"
              value={expForm.paidTo}
              onChange={(e) => setExpForm((p) => ({ ...p, paidTo: e.target.value }))}
            />
            <Input
              label="Voucher / Bill No."
              placeholder="e.g. VCH-001"
              value={expForm.voucherNumber}
              onChange={(e) => setExpForm((p) => ({ ...p, voucherNumber: e.target.value }))}
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-subtle">
            <Button variant="secondary" onClick={() => setShowExpModal(false)}>Cancel</Button>
            <Button onClick={handleCreateExpense} loading={savingExp}>Save Expense</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
