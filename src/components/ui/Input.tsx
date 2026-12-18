import { InputHTMLAttributes, forwardRef } from 'react';
import { cn } from '../../utils/helpers';
import { DatePicker } from './DatePicker';

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, error, id, type, ...props }, ref) => {
    if (type === 'date') {
      return (
        <DatePicker
          ref={ref}
          id={id}
          label={label}
          error={error}
          className={className}
          {...props}
        />
      );
    }

    return (
      <div className="w-full">
        {label && <label htmlFor={id} className="label">{label}</label>}
        <input ref={ref} id={id} type={type} className={cn('input', error && 'border-[var(--status-danger-fg)]', className)} {...props} />
        {error && <p className="mt-1 text-xs text-[var(--status-danger-fg)]">{error}</p>}
      </div>
    );
  }
);
Input.displayName = 'Input';
