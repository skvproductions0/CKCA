import {
  InputHTMLAttributes,
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  isValid,
  parse,
  startOfMonth,
  startOfWeek,
  subMonths,
} from 'date-fns';
import { Calendar as CalendarIcon, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '../../utils/helpers';

export interface DatePickerProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: string;
  error?: string;
  accent?: 'primary' | 'amber';
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const POPOVER_WIDTH = 288;
const POPOVER_HEIGHT_ESTIMATE = 356;

function parseIsoDate(value: string | number | readonly string[] | undefined): Date | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = parse(value.trim(), 'yyyy-MM-dd', new Date());
  return isValid(parsed) ? parsed : null;
}

function toIsoDate(date: Date): string {
  return format(date, 'yyyy-MM-dd');
}

function assignRef<T>(ref: React.ForwardedRef<T>, value: T | null) {
  if (typeof ref === 'function') {
    ref(value);
  } else if (ref) {
    (ref as React.MutableRefObject<T | null>).current = value;
  }
}

type ViewMode = 'days' | 'months' | 'years';

export const DatePicker = forwardRef<HTMLInputElement, DatePickerProps>(
  ({ className, label, error, id, value, min, max, disabled, readOnly, accent = 'primary', onKeyDown, ...props }, ref) => {
    const inputRef = useRef<HTMLInputElement | null>(null);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const popoverRef = useRef<HTMLDivElement | null>(null);

    const [open, setOpen] = useState(false);
    const [viewMode, setViewMode] = useState<ViewMode>('days');
    const [position, setPosition] = useState<{ top: number; left: number; placement: 'bottom' | 'top' }>({
      top: 0,
      left: 0,
      placement: 'bottom',
    });

    const selectedDate = useMemo(() => parseIsoDate(value), [value]);
    const minDate = useMemo(() => parseIsoDate(min), [min]);
    const maxDate = useMemo(() => parseIsoDate(max), [max]);
    const today = useMemo(() => new Date(), []);

    const [viewDate, setViewDate] = useState<Date>(() => selectedDate ?? new Date());
    const [yearPageStart, setYearPageStart] = useState<number>(
      () => Math.floor(((selectedDate ?? new Date()).getFullYear()) / 12) * 12
    );

    const accentVars = useMemo(() => {
      if (accent === 'amber') {
        return {
          solid: '#F59E0B',
          solidText: '#0F172A',
          soft: 'rgba(245, 158, 11, 0.16)',
          text: '#FBBF24',
          ring: '#F59E0B',
        };
      }
      return {
        solid: 'var(--color-primary)',
        solidText: '#FFFFFF',
        soft: 'var(--color-primary-soft)',
        text: 'var(--pastel-purple-fg)',
        ring: 'var(--color-primary)',
      };
    }, [accent]);

    const updatePosition = useCallback(() => {
      const anchor = containerRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      const placement: 'bottom' | 'top' =
        spaceBelow < POPOVER_HEIGHT_ESTIMATE && spaceAbove > spaceBelow ? 'top' : 'bottom';

      const actualHeight = popoverRef.current?.offsetHeight || POPOVER_HEIGHT_ESTIMATE;
      let top = placement === 'bottom' ? rect.bottom + 8 : rect.top - actualHeight - 8;
      top = Math.max(8, Math.min(top, window.innerHeight - actualHeight - 8));

      let left = rect.left;
      if (left + POPOVER_WIDTH > window.innerWidth - 8) {
        left = Math.max(8, rect.right - POPOVER_WIDTH);
      }
      left = Math.max(8, left);

      setPosition({ top, left, placement });
    }, []);

    const openPopover = useCallback(() => {
      if (disabled || readOnly) return;
      const current = parseIsoDate(inputRef.current?.value ?? value) ?? new Date();
      setViewDate(current);
      setYearPageStart(Math.floor(current.getFullYear() / 12) * 12);
      setViewMode('days');
      setOpen(true);
    }, [disabled, readOnly, value]);

    const togglePopover = useCallback(() => {
      if (open) {
        setOpen(false);
      } else {
        openPopover();
      }
    }, [open, openPopover]);

    useEffect(() => {
      if (!open) return;
      updatePosition();
      const rafId = requestAnimationFrame(updatePosition);

      const handlePointerDown = (e: MouseEvent) => {
        const target = e.target as Node;
        if (
          containerRef.current?.contains(target) ||
          popoverRef.current?.contains(target)
        ) {
          return;
        }
        setOpen(false);
      };

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          setOpen(false);
          inputRef.current?.focus();
        }
      };

      const handleScrollOrResize = () => updatePosition();

      document.addEventListener('mousedown', handlePointerDown);
      document.addEventListener('keydown', handleKeyDown);
      window.addEventListener('resize', handleScrollOrResize);
      window.addEventListener('scroll', handleScrollOrResize, true);

      return () => {
        cancelAnimationFrame(rafId);
        document.removeEventListener('mousedown', handlePointerDown);
        document.removeEventListener('keydown', handleKeyDown);
        window.removeEventListener('resize', handleScrollOrResize);
        window.removeEventListener('scroll', handleScrollOrResize, true);
      };
    }, [open, updatePosition]);

    const emitValue = useCallback((nextIso: string) => {
      const el = inputRef.current;
      if (!el) return;
      if (el.value !== nextIso) {
        const nativeSetter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value'
        )?.set;
        if (nativeSetter) {
          nativeSetter.call(el, nextIso);
        } else {
          el.value = nextIso;
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, []);

    const isDateDisabled = useCallback(
      (date: Date) => {
        const dayIso = toIsoDate(date);
        if (minDate && dayIso < toIsoDate(minDate)) return true;
        if (maxDate && dayIso > toIsoDate(maxDate)) return true;
        return false;
      },
      [minDate, maxDate]
    );

    const handleSelectDay = (day: Date) => {
      if (isDateDisabled(day)) return;
      emitValue(toIsoDate(day));
      setOpen(false);
    };

    const handleToday = () => {
      if (isDateDisabled(today)) {
        setViewDate(today);
        setViewMode('days');
        return;
      }
      emitValue(toIsoDate(today));
      setOpen(false);
    };

    const handleClear = () => {
      emitValue('');
      setOpen(false);
    };

    const calendarDays = useMemo(() => {
      const start = startOfWeek(startOfMonth(viewDate), { weekStartsOn: 0 });
      const end = endOfWeek(endOfMonth(viewDate), { weekStartsOn: 0 });
      const days = eachDayOfInterval({ start, end });
      // Keep a consistent 6-row grid so popover height doesn't jump between months
      if (days.length < 42) {
        const last = days[days.length - 1];
        const remaining = 42 - days.length;
        for (let i = 1; i <= remaining; i++) {
          const next = new Date(last);
          next.setDate(last.getDate() + i);
          days.push(next);
        }
      }
      return days;
    }, [viewDate]);

    const years = useMemo(
      () => Array.from({ length: 12 }, (_, idx) => yearPageStart + idx),
      [yearPageStart]
    );

    const handleHeaderTitleClick = () => {
      if (viewMode === 'days') {
        setYearPageStart(Math.floor(viewDate.getFullYear() / 12) * 12);
        setViewMode('months');
      } else if (viewMode === 'months') {
        setYearPageStart(Math.floor(viewDate.getFullYear() / 12) * 12);
        setViewMode('years');
      } else {
        setViewMode('days');
      }
    };

    const handlePrev = () => {
      if (viewMode === 'days') setViewDate((d) => subMonths(d, 1));
      else if (viewMode === 'months') setViewDate((d) => new Date(d.getFullYear() - 1, d.getMonth(), 1));
      else setYearPageStart((y) => y - 12);
    };

    const handleNext = () => {
      if (viewMode === 'days') setViewDate((d) => addMonths(d, 1));
      else if (viewMode === 'months') setViewDate((d) => new Date(d.getFullYear() + 1, d.getMonth(), 1));
      else setYearPageStart((y) => y + 12);
    };

    const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if ((e.altKey && e.key === 'ArrowDown') || e.key === 'F4') {
        e.preventDefault();
        togglePopover();
        return;
      }
      onKeyDown?.(e);
    };

    const headerLabel =
      viewMode === 'days'
        ? format(viewDate, 'MMMM yyyy')
        : viewMode === 'months'
          ? String(viewDate.getFullYear())
          : `${yearPageStart} – ${yearPageStart + 11}`;

    const popoverContent = open
      ? createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="Choose date"
            style={{
              position: 'fixed',
              top: position.top,
              left: position.left,
              width: POPOVER_WIDTH,
              zIndex: 9999,
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              boxShadow: 'var(--shadow-modal)',
            }}
            className="rounded-2xl border p-3.5 select-none animate-datepicker-in"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 mb-3">
              <button
                type="button"
                onClick={handleHeaderTitleClick}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
                title={viewMode === 'days' ? 'Switch to month/year picker' : 'Switch view'}
              >
                <span>{headerLabel}</span>
                <ChevronDown
                  className={cn(
                    'w-3.5 h-3.5 text-[var(--text-muted)] transition-transform duration-150',
                    viewMode !== 'days' && 'rotate-180'
                  )}
                />
              </button>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handlePrev}
                  aria-label="Previous"
                  className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleNext}
                  aria-label="Next"
                  className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Days View */}
            {viewMode === 'days' && (
              <>
                <div className="grid grid-cols-7 mb-1.5">
                  {WEEKDAYS.map((day) => (
                    <div
                      key={day}
                      className="h-7 flex items-center justify-center text-[11px] font-semibold text-[var(--text-muted)]"
                    >
                      {day}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-y-0.5">
                  {calendarDays.map((day) => {
                    const outside = !isSameMonth(day, viewDate);
                    const isSelected = selectedDate ? isSameDay(day, selectedDate) : false;
                    const isToday = isSameDay(day, today);
                    const dayDisabled = isDateDisabled(day);

                    return (
                      <button
                        key={day.toISOString()}
                        type="button"
                        disabled={dayDisabled}
                        onClick={() => handleSelectDay(day)}
                        style={
                          isSelected
                            ? { backgroundColor: accentVars.solid, color: accentVars.solidText }
                            : isToday
                              ? { backgroundColor: accentVars.soft, color: accentVars.text, boxShadow: `inset 0 0 0 1px ${accentVars.ring}` }
                              : undefined
                        }
                        className={cn(
                          'h-8 w-8 mx-auto rounded-lg text-xs font-medium flex items-center justify-center transition-colors',
                          isSelected && 'font-semibold shadow-sm',
                          !isSelected && !dayDisabled && 'hover:bg-[var(--bg-surface-hover)]',
                          !isSelected && !isToday && !outside && 'text-[var(--text-primary)]',
                          !isSelected && !isToday && outside && 'text-[var(--text-muted)] opacity-45',
                          dayDisabled && 'opacity-25 cursor-not-allowed hover:bg-transparent'
                        )}
                      >
                        {day.getDate()}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {/* Months View */}
            {viewMode === 'months' && (
              <div className="grid grid-cols-3 gap-2 py-2">
                {MONTHS.map((m, idx) => {
                  const isCurrentMonth =
                    selectedDate &&
                    selectedDate.getFullYear() === viewDate.getFullYear() &&
                    selectedDate.getMonth() === idx;
                  const isThisMonth =
                    today.getFullYear() === viewDate.getFullYear() &&
                    today.getMonth() === idx;

                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setViewDate(new Date(viewDate.getFullYear(), idx, 1));
                        setViewMode('days');
                      }}
                      style={
                        isCurrentMonth
                          ? { backgroundColor: accentVars.solid, color: accentVars.solidText }
                          : isThisMonth
                            ? { backgroundColor: accentVars.soft, color: accentVars.text }
                            : undefined
                      }
                      className={cn(
                        'py-2.5 rounded-xl text-xs font-semibold transition-colors',
                        !isCurrentMonth && 'text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                      )}
                    >
                      {m}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Years View */}
            {viewMode === 'years' && (
              <div className="grid grid-cols-3 gap-2 py-2">
                {years.map((yr) => {
                  const isCurrentYear = selectedDate?.getFullYear() === yr;
                  const isThisYear = today.getFullYear() === yr;

                  return (
                    <button
                      key={yr}
                      type="button"
                      onClick={() => {
                        setViewDate(new Date(yr, viewDate.getMonth(), 1));
                        setViewMode('months');
                      }}
                      style={
                        isCurrentYear
                          ? { backgroundColor: accentVars.solid, color: accentVars.solidText }
                          : isThisYear
                            ? { backgroundColor: accentVars.soft, color: accentVars.text }
                            : undefined
                      }
                      className={cn(
                        'py-2.5 rounded-xl text-xs font-semibold transition-colors',
                        !isCurrentYear && 'text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]'
                      )}
                    >
                      {yr}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Footer */}
            <div className="flex items-center justify-between pt-2.5 mt-2.5 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={handleClear}
                disabled={!selectedDate}
                className="px-2 py-1 rounded-lg text-xs font-medium text-[var(--text-muted)] hover:text-[var(--status-danger-fg)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={handleToday}
                disabled={isDateDisabled(today)}
                style={{ color: accent === 'amber' ? '#FBBF24' : 'var(--pastel-purple-fg)' }}
                className="px-2 py-1 rounded-lg text-xs font-semibold hover:bg-[var(--bg-surface-hover)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                Today
              </button>
            </div>
          </div>,
          document.body
        )
      : null;

    return (
      <div className="w-full">
        {label && (
          <label htmlFor={id} className="label">
            {label}
          </label>
        )}
        <div ref={containerRef} className="relative flex items-center w-full">
          <input
            ref={(node) => {
              inputRef.current = node;
              assignRef(ref, node);
            }}
            id={id}
            type="date"
            value={value}
            min={min}
            max={max}
            disabled={disabled}
            readOnly={readOnly}
            onKeyDown={handleInputKeyDown}
            className={cn(
              'input pr-10 date-input-custom',
              accent === 'amber' && 'date-input-amber',
              error && 'border-[var(--status-danger-fg)]',
              open && (accent === 'amber' ? 'border-amber-500' : 'border-[var(--color-primary)]'),
              className
            )}
            {...props}
          />
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled || readOnly}
            onClick={togglePopover}
            aria-label="Open calendar"
            className={cn(
              'absolute right-1.5 p-1.5 rounded-lg transition-colors',
              'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]',
              'disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent',
              open && (accent === 'amber' ? 'text-amber-400' : 'text-[var(--pastel-purple-fg)]')
            )}
          >
            <CalendarIcon className="w-4 h-4" />
          </button>
        </div>
        {error && <p className="mt-1 text-xs text-[var(--status-danger-fg)]">{error}</p>}
        {popoverContent}
      </div>
    );
  }
);

DatePicker.displayName = 'DatePicker';
