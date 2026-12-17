import { Plus, Trash2, Wallet } from 'lucide-react';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { PAYMENT_METHODS } from '../../utils/helpers';

export const CUSTOM_OTHER_FEE_VALUE = '__OTHER__';

export interface AdmissionFeeItem {
  id: string;
  feeCategoryId: string;
  customName: string;
  totalAmount: string;
  paidAmount: string;
}

export interface AdmissionFeePaymentMeta {
  paymentMethod: string;
  paymentDate: string;
  remarks: string;
}

export function createEmptyAdmissionFeeItem(isOther = false): AdmissionFeeItem {
  return {
    id: `fee-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    feeCategoryId: isOther ? CUSTOM_OTHER_FEE_VALUE : '',
    customName: '',
    totalAmount: '',
    paidAmount: '',
  };
}

export function computeAdmissionFeeTotals(items: AdmissionFeeItem[]) {
  const totalAmount = items.reduce(
    (sum, item) => sum + Math.max(0, Number(item.totalAmount || item.paidAmount || 0)),
    0
  );
  const explicitTotal = items.reduce(
    (sum, item) => sum + Math.max(0, Number(item.totalAmount || 0)),
    0
  );
  const paidAmount = items.reduce(
    (sum, item) => sum + Math.max(0, Number(item.paidAmount || 0)),
    0
  );
  const remainingAmount = Math.max(0, explicitTotal - paidAmount);
  return { totalAmount, explicitTotal, paidAmount, remainingAmount };
}

interface AdmissionFeeSectionProps {
  feeCategories: { id: string; name: string }[];
  feeItems: AdmissionFeeItem[];
  onFeeItemsChange: React.Dispatch<React.SetStateAction<AdmissionFeeItem[]>>;
  paymentMeta: AdmissionFeePaymentMeta;
  onPaymentMetaChange: React.Dispatch<React.SetStateAction<AdmissionFeePaymentMeta>>;
}

export function AdmissionFeeSection({
  feeCategories,
  feeItems,
  onFeeItemsChange,
  paymentMeta,
  onPaymentMetaChange,
}: AdmissionFeeSectionProps) {
  const totals = computeAdmissionFeeTotals(feeItems);

  const updateItem = (id: string, patch: Partial<AdmissionFeeItem>) => {
    onFeeItemsChange((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  };

  const addMoreFee = () => {
    onFeeItemsChange((prev) => [...prev, createEmptyAdmissionFeeItem(false)]);
  };

  const addOtherFee = () => {
    onFeeItemsChange((prev) => [...prev, createEmptyAdmissionFeeItem(true)]);
  };

  const removeFeeItem = (id: string) => {
    onFeeItemsChange((prev) => (prev.length > 1 ? prev.filter((item) => item.id !== id) : prev));
  };

  return (
    <div className="card p-6 border-2 border-subtle bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl pastel-mint">
            <Wallet className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-ink">
              Admission Fee & Payment
            </h3>
            <p className="text-xs text-ink-muted">
              Collect fee or record initial payment during admission (leave blank if no payment received now)
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-4 pt-3 border-t border-subtle">
        {/* Fee Line Items */}
        <div className="space-y-3">
          {feeItems.map((item, idx) => {
            // Remove fee categories already selected in other rows
            const selectedInOtherRows = new Set(
              feeItems
                .filter(
                  (other) =>
                    other.id !== item.id &&
                    other.feeCategoryId &&
                    other.feeCategoryId !== CUSTOM_OTHER_FEE_VALUE
                )
                .map((other) => other.feeCategoryId)
            );

            const availableCategories = feeCategories.filter(
              (c) => c.id === item.feeCategoryId || !selectedInOtherRows.has(c.id)
            );

            const selectedDbCat = feeCategories.find((c) => c.id === item.feeCategoryId);
            const isCustomOther =
              item.feeCategoryId === CUSTOM_OTHER_FEE_VALUE ||
              Boolean(selectedDbCat && /^other/i.test(selectedDbCat.name.trim()));

            const categoryOptions = [
              ...availableCategories.map((c) => ({ value: c.id, label: c.name })),
              { value: CUSTOM_OTHER_FEE_VALUE, label: 'Other (Custom Fee)' },
            ];

            return (
              <div
                key={item.id}
                className="rounded-xl border border-subtle bg-surface-muted/40 p-3.5"
              >
                <div className="flex items-center justify-between mb-2.5">
                  <span className="text-xs font-semibold text-ink-secondary uppercase tracking-wide">
                    Fee Item #{idx + 1}
                  </span>
                  {feeItems.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeFeeItem(item.id)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[var(--status-danger-fg)] hover:opacity-80 transition-opacity"
                      title="Remove this fee item"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  )}
                </div>

                <div
                  className={`grid grid-cols-1 sm:grid-cols-2 ${
                    isCustomOther ? 'md:grid-cols-4' : 'md:grid-cols-3'
                  } gap-4`}
                >
                  <Select
                    label="Fee Category"
                    options={categoryOptions}
                    placeholder="Select category (e.g. Admission Fee)"
                    value={item.feeCategoryId}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateItem(item.id, {
                        feeCategoryId: val,
                        customName: val === CUSTOM_OTHER_FEE_VALUE ? item.customName : '',
                      });
                    }}
                  />
                  {isCustomOther && (
                    <Input
                      label="Custom Fee Name"
                      placeholder="e.g. Uniform / ID Card"
                      value={item.customName}
                      onChange={(e) => updateItem(item.id, { customName: e.target.value })}
                    />
                  )}
                  <Input
                    label="Total Applicable Fee (₹)"
                    type="number"
                    min="0"
                    placeholder="e.g. 5000"
                    value={item.totalAmount}
                    onChange={(e) => updateItem(item.id, { totalAmount: e.target.value })}
                  />
                  <Input
                    label="Amount Paid Now (₹)"
                    type="number"
                    min="0"
                    placeholder="e.g. 5000"
                    value={item.paidAmount}
                    onChange={(e) => updateItem(item.id, { paidAmount: e.target.value })}
                  />
                </div>
              </div>
            );
          })}

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={addMoreFee}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add More Fee
            </button>
            <button
              type="button"
              onClick={addOtherFee}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-subtle bg-surface hover:bg-surface-hover text-ink-secondary transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Other Fee
            </button>
          </div>
        </div>

        {/* Common Payment Method, Date & Remarks (kept as-is) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 pt-2 border-t border-subtle">
          <Select
            label="Payment Method"
            options={PAYMENT_METHODS}
            value={paymentMeta.paymentMethod}
            onChange={(e) =>
              onPaymentMetaChange((prev) => ({ ...prev, paymentMethod: e.target.value }))
            }
          />
          <Input
            label="Payment Date"
            type="date"
            value={paymentMeta.paymentDate}
            onChange={(e) =>
              onPaymentMetaChange((prev) => ({ ...prev, paymentDate: e.target.value }))
            }
          />
          <Input
            label="Payment Note / Receipt Remarks"
            placeholder="e.g. Admission fee receipt"
            value={paymentMeta.remarks}
            onChange={(e) =>
              onPaymentMetaChange((prev) => ({ ...prev, remarks: e.target.value }))
            }
          />
        </div>

        {/* Live fee summary badge */}
        {(totals.paidAmount > 0 || totals.totalAmount > 0) && (
          <div className="rounded-xl bg-surface p-4 border border-subtle flex flex-wrap items-center justify-between gap-4 text-sm shadow-sm">
            <div>
              <span className="text-xs text-ink-muted block">Total Fee:</span>
              <strong className="text-base text-ink">
                ₹{totals.totalAmount.toLocaleString()}
              </strong>
            </div>
            <div>
              <span className="text-xs text-ink-muted block">Paid Now:</span>
              <strong className="text-base text-[var(--status-success-fg)]">
                ₹{totals.paidAmount.toLocaleString()}
              </strong>
            </div>
            <div>
              <span className="text-xs text-ink-muted block">Remaining Due:</span>
              <strong
                className={`text-base ${
                  totals.remainingAmount > 0
                    ? 'text-[var(--status-warning-fg)]'
                    : 'text-ink'
                }`}
              >
                ₹{totals.remainingAmount.toLocaleString()}
              </strong>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
