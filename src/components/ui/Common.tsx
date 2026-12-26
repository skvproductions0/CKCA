import { ReactNode, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { cn, getLocalFileUrl } from '../../utils/helpers';

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}

export function PageHeader({ title, subtitle, actions }: PageHeaderProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink tracking-tight">{title}</h1>
        {subtitle && <p className="text-sm text-ink-muted mt-1">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}

export function LoadingSpinner({ message = 'Loading...' }: { message?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-20">
      <Loader2 className="w-8 h-8 animate-spin text-primary" />
      <p className="mt-3 text-sm text-ink-muted">{message}</p>
    </div>
  );
}

interface EmptyStateProps {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: ReactNode;
}

export function EmptyState({ title, description, action, icon }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center py-16 px-4">
      {icon && <div className="mb-4 text-ink-muted">{icon}</div>}
      <h3 className="text-lg font-semibold text-ink">{title}</h3>
      {description && <p className="text-sm text-ink-muted mt-1 text-center max-w-sm">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export type PastelTone = 'purple' | 'sky' | 'peach' | 'mint' | 'rose';

const TONE_CLASSES: Record<PastelTone, string> = {
  purple: 'pastel-purple',
  sky: 'pastel-sky',
  peach: 'pastel-peach',
  mint: 'pastel-mint',
  rose: 'pastel-rose',
};

const TONE_ICON_FG: Record<PastelTone, string> = {
  purple: 'text-[var(--pastel-purple-fg)]',
  sky: 'text-[var(--pastel-sky-fg)]',
  peach: 'text-[var(--pastel-peach-fg)]',
  mint: 'text-[var(--pastel-mint-fg)]',
  rose: 'text-[var(--pastel-rose-fg)]',
};

interface StatCardProps {
  title: string;
  value: string | number;
  icon: ReactNode;
  trend?: string;
  color?: string;
  tone?: PastelTone;
}

export function StatCard({ title, value, icon, trend, color, tone }: StatCardProps) {
  const toneClass = tone ? TONE_CLASSES[tone] : '';
  return (
    <div
      className={cn(
        'rounded-2xl px-4 py-3.5 transition-all duration-150',
        tone ? `${toneClass}` : 'card'
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className={cn('text-xs font-medium truncate', tone ? 'text-ink-secondary' : 'text-ink-muted')}>
            {title}
          </p>
          <p className="text-2xl font-semibold text-ink mt-1 tracking-tight">{value}</p>
          {trend && <p className="text-xs text-ink-muted mt-1">{trend}</p>}
        </div>
        <div
          className={cn(
            'flex items-center justify-center flex-shrink-0',
            tone ? TONE_ICON_FG[tone] : `w-11 h-11 rounded-xl ${color || 'pastel-purple'}`
          )}
        >
          {icon}
        </div>
      </div>
    </div>
  );
}

/**
 * Small circular avatar next to student/teacher names in tables.
 */
export function NameAvatar({
  name,
  photoPath,
  tone = 'purple',
}: {
  name: string;
  photoPath?: string | null;
  tone?: PastelTone;
}) {
  const [failed, setFailed] = useState(false);
  const url = photoPath ? getLocalFileUrl(photoPath) : '';

  return (
    <div className={cn('w-8 h-8 rounded-full overflow-hidden flex-shrink-0 flex items-center justify-center font-bold text-xs', TONE_CLASSES[tone])}>
      {url && !failed ? (
        <img
          src={url}
          alt={name}
          className="w-full h-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <span>{(name || '?').charAt(0).toUpperCase()}</span>
      )}
    </div>
  );
}

/**
 * Row-selection checkbox styled with theme primary purple.
 */
export function TableCheckbox({
  checked,
  onChange,
  ariaLabel = 'Select row',
}: {
  checked: boolean;
  onChange: () => void;
  ariaLabel?: string;
}) {
  return (
    <input
      type="checkbox"
      checked={checked}
      onChange={onChange}
      onClick={(e) => e.stopPropagation()}
      aria-label={ariaLabel}
      className="table-checkbox"
    />
  );
}

interface BadgeProps {
  children: ReactNode;
  variant?: 'success' | 'warning' | 'danger' | 'info' | 'gray';
  className?: string;
}

export function Badge({ children, variant = 'gray', className = '' }: BadgeProps) {
  const variants = {
    success: 'badge-success',
    warning: 'badge-warning',
    danger: 'badge-danger',
    info: 'badge-info',
    gray: 'badge-gray',
  };
  return <span className={`${variants[variant]} ${className}`.trim()}>{children}</span>;
}

interface PaginationProps {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}

export function Pagination({ page, totalPages, onPageChange }: PaginationProps) {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-between mt-4 pt-4 border-t border-subtle">
      <p className="text-sm text-ink-muted">Page {page} of {totalPages}</p>
      <div className="flex gap-2">
        <button className="btn-secondary btn-sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>Previous</button>
        <button className="btn-secondary btn-sm" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)}>Next</button>
      </div>
    </div>
  );
}
