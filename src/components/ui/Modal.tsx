import { ReactNode, useState, useEffect } from 'react';
import { X, AlertTriangle } from 'lucide-react';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

export function Modal({ isOpen, onClose, title, children, size = 'md' }: ModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const sizes = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/50 backdrop-blur-[1px]" onClick={onClose} />
      <div className={`relative w-full ${sizes[size]} bg-surface text-ink rounded-2xl shadow-modal border border-subtle max-h-[90vh] flex flex-col`}>
        <div className="flex items-center justify-between p-4 border-b border-subtle">
          <h2 className="text-lg font-semibold text-ink">{title}</h2>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="p-1.5 rounded-xl text-ink-muted hover:bg-surface-hover hover:text-ink transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
}

interface ConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmText?: string;
  variant?: 'danger' | 'primary';
  loading?: boolean;
}

export function ConfirmDialog({
  isOpen, onClose, onConfirm, title, message,
  confirmText = 'Confirm', variant = 'danger', loading,
}: ConfirmDialogProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/50 backdrop-blur-[1px]" onClick={onClose} />
      <div className="relative w-full max-w-md bg-surface text-ink rounded-2xl shadow-modal border border-subtle p-5">
        <h3 className="text-lg font-semibold text-ink mb-2">{title}</h3>
        <p className="text-sm text-ink-secondary mb-6">{message}</p>
        <div className="flex justify-end gap-3">
          <button onClick={onClose} className="btn-secondary">Cancel</button>
          <button
            onClick={onConfirm}
            disabled={loading}
            className={variant === 'danger' ? 'btn-danger' : 'btn-primary'}
          >
            {loading ? 'Processing...' : confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}

interface TypeConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  /** The exact word/phrase the user must type to enable the confirm button */
  requiredText: string;
  confirmText?: string;
  loading?: boolean;
  children?: ReactNode;
}

export function TypeConfirmDialog({
  isOpen, onClose, onConfirm, title, message,
  requiredText, confirmText = 'Delete', loading, children,
}: TypeConfirmDialogProps) {
  const [typed, setTyped] = useState('');

  if (!isOpen) return null;

  const handleClose = () => { setTyped(''); onClose(); };
  const handleConfirm = () => { if (typed === requiredText) { onConfirm(); setTyped(''); } };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-[1px]" onClick={handleClose} />
      <div className="relative w-full max-w-md bg-surface text-ink rounded-2xl shadow-modal border border-subtle overflow-hidden">
        <div className="h-1.5 w-full bg-[var(--status-danger-fg)]" />
        <div className="p-5">
          <div className="flex items-start gap-4 mb-5">
            <div className="flex-shrink-0 w-11 h-11 rounded-full bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] flex items-center justify-center">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-ink">{title}</h3>
              <p className="text-sm text-ink-muted mt-1">{message}</p>
            </div>
          </div>

          <div className="mb-5">
            {children && <div className="mb-4">{children}</div>}
            <p className="text-sm text-ink-secondary mb-2">
              Confirm by typing{' '}
              <span className="font-semibold text-[var(--status-danger-fg)] bg-[var(--status-danger-bg)] px-1.5 py-0.5 rounded-md">
                {requiredText}
              </span>{' '}
              below:
            </p>
            <input
              type="text"
              value={typed}
              onChange={e => setTyped(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') handleConfirm(); if (e.key === 'Escape') handleClose(); }}
              placeholder={`Type "${requiredText}" to confirm`}
              className="input"
              autoFocus
            />
            {typed.length > 0 && typed !== requiredText && (
              <p className="text-xs text-[var(--status-danger-fg)] mt-1.5">Text does not match. Please type exactly: <strong>{requiredText}</strong></p>
            )}
          </div>

          <div className="flex justify-end gap-3">
            <button onClick={handleClose} className="btn-secondary">Cancel</button>
            <button
              onClick={handleConfirm}
              disabled={typed !== requiredText || loading}
              className={`px-4 py-2.5 text-sm font-semibold rounded-xl transition-all ${typed === requiredText && !loading
                  ? 'btn-danger'
                  : 'bg-surface-muted text-ink-muted border border-subtle cursor-not-allowed'
                }`}
            >
              {loading ? 'Deleting...' : confirmText}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
