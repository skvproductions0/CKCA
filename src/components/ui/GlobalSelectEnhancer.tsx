import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';
import { cn } from '../../utils/helpers';

interface ParsedOption {
  value: string;
  label: string;
  disabled: boolean;
  group?: string;
}

interface ActiveSelectState {
  element: HTMLSelectElement;
  options: ParsedOption[];
  selectedValue: string;
  highlightedIndex: number;
  accent: 'primary' | 'amber';
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: 'bottom' | 'top';
}

const GAP = 6;
const VIEWPORT_PADDING = 8;
const MAX_MENU_HEIGHT = 280;

function isEnhanceableSelect(target: EventTarget | null): HTMLSelectElement | null {
  if (!(target instanceof HTMLSelectElement)) return null;
  if (target.multiple || target.size > 1) return null;
  if (target.disabled) return null;
  if (target.dataset.nativeSelect === 'true') return null;
  return target;
}

function detectAccent(el: HTMLSelectElement): 'primary' | 'amber' {
  if (el.dataset.accent === 'amber') return 'amber';
  if (el.className.includes('amber')) return 'amber';
  if (window.location.hash.startsWith('#/creator')) return 'amber';
  return 'primary';
}

function extractOptions(select: HTMLSelectElement): ParsedOption[] {
  const result: ParsedOption[] = [];
  for (const child of Array.from(select.children)) {
    if (child instanceof HTMLOptGroupElement) {
      const groupLabel = child.label || undefined;
      for (const opt of Array.from(child.children)) {
        if (opt instanceof HTMLOptionElement) {
          result.push({
            value: opt.value,
            label: opt.textContent ?? opt.label ?? opt.value,
            disabled: opt.disabled || child.disabled,
            group: groupLabel,
          });
        }
      }
    } else if (child instanceof HTMLOptionElement) {
      result.push({
        value: child.value,
        label: child.textContent ?? child.label ?? child.value,
        disabled: child.disabled,
      });
    }
  }
  return result;
}

function computePosition(select: HTMLSelectElement, optionCount: number) {
  const rect = select.getBoundingClientRect();
  const estimatedHeight = Math.min(MAX_MENU_HEIGHT, Math.max(44, optionCount * 36 + 12));
  const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_PADDING - GAP;
  const spaceAbove = rect.top - VIEWPORT_PADDING - GAP;

  const placement: 'bottom' | 'top' =
    spaceBelow < Math.min(estimatedHeight, 180) && spaceAbove > spaceBelow ? 'top' : 'bottom';

  const available = Math.max(110, Math.min(MAX_MENU_HEIGHT, placement === 'bottom' ? spaceBelow : spaceAbove));
  const actualHeight = Math.min(estimatedHeight, available);

  let top = placement === 'bottom' ? rect.bottom + GAP : rect.top - actualHeight - GAP;
  top = Math.max(VIEWPORT_PADDING, Math.min(top, window.innerHeight - actualHeight - VIEWPORT_PADDING));

  const width = Math.max(rect.width, 136);
  let left = rect.left;
  if (left + width > window.innerWidth - VIEWPORT_PADDING) {
    left = Math.max(VIEWPORT_PADDING, window.innerWidth - width - VIEWPORT_PADDING);
  }
  left = Math.max(VIEWPORT_PADDING, left);

  return { top, left, width, maxHeight: available, placement };
}

function commitSelectValue(select: HTMLSelectElement, nextValue: string) {
  if (select.value !== nextValue) {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (setter) {
      setter.call(select, nextValue);
    } else {
      select.value = nextValue;
    }
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

/**
 * Globally upgrades native <select> popups (both <Select> and raw <select>)
 * into a theme-specific React Portal dropdown while preserving the real DOM
 * <select> for forms, keyboard navigation, accessibility, and E2E tests.
 */
export function GlobalSelectEnhancer() {
  const [active, setActive] = useState<ActiveSelectState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<ActiveSelectState | null>(null);
  activeRef.current = active;

  const openForSelect = useCallback((select: HTMLSelectElement) => {
    const options = extractOptions(select);
    if (options.length === 0) return;
    const pos = computePosition(select, options.length);
    const selectedIdx = options.findIndex((o) => o.value === select.value && !o.disabled);
    const firstEnabledIdx = options.findIndex((o) => !o.disabled);

    setActive({
      element: select,
      options,
      selectedValue: select.value,
      highlightedIndex: selectedIdx >= 0 ? selectedIdx : firstEnabledIdx,
      accent: detectAccent(select),
      ...pos,
    });
  }, []);

  const selectOption = useCallback((option: ParsedOption) => {
    const current = activeRef.current;
    if (!current || option.disabled) return;
    commitSelectValue(current.element, option.value);
    setActive(null);
    current.element.focus();
  }, []);

  // Intercept native OS popup on mousedown & keyboard triggers globally
  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;

      const target = e.target as Node | null;
      // Click inside our custom dropdown menu: let menu handle it
      if (target && menuRef.current?.contains(target)) {
        return;
      }

      const select = isEnhanceableSelect(target);
      if (select) {
        e.preventDefault();
        select.focus();
        if (activeRef.current?.element === select) {
          setActive(null);
        } else {
          openForSelect(select);
        }
        return;
      }

      if (activeRef.current) {
        setActive(null);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const current = activeRef.current;

      if (current) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setActive(null);
          current.element.focus();
          return;
        }
        if (e.key === 'Tab') {
          setActive(null);
          return;
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          const dir = e.key === 'ArrowDown' ? 1 : -1;
          setActive((prev) => {
            if (!prev || prev.options.length === 0) return prev;
            let idx = prev.highlightedIndex;
            for (let i = 0; i < prev.options.length; i++) {
              idx = (idx + dir + prev.options.length) % prev.options.length;
              if (!prev.options[idx].disabled) {
                return { ...prev, highlightedIndex: idx };
              }
            }
            return prev;
          });
          return;
        }
        if (e.key === 'Home' || e.key === 'End') {
          e.preventDefault();
          e.stopPropagation();
          setActive((prev) => {
            if (!prev) return prev;
            const list = e.key === 'Home'
              ? prev.options.map((o, i) => ({ o, i }))
              : prev.options.map((o, i) => ({ o, i })).reverse();
            const match = list.find((item) => !item.o.disabled);
            return match ? { ...prev, highlightedIndex: match.i } : prev;
          });
          return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          const opt = current.options[current.highlightedIndex];
          if (opt && !opt.disabled) {
            selectOption(opt);
          } else {
            setActive(null);
          }
          return;
        }
        // Simple type-ahead jump
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const ch = e.key.toLowerCase();
          const start = current.highlightedIndex + 1;
          const ordered = [
            ...current.options.slice(start).map((o, i) => ({ o, i: start + i })),
            ...current.options.slice(0, start).map((o, i) => ({ o, i })),
          ];
          const found = ordered.find(
            (item) => !item.o.disabled && item.o.label.trim().toLowerCase().startsWith(ch)
          );
          if (found) {
            setActive((prev) => (prev ? { ...prev, highlightedIndex: found.i } : prev));
          }
        }
        return;
      }

      // Menu is closed: intercept keys that open native Chromium <select> popup
      const select = isEnhanceableSelect(document.activeElement);
      if (!select) return;
      if (
        e.key === 'ArrowDown' ||
        e.key === 'ArrowUp' ||
        e.key === ' ' ||
        e.key === 'Enter' ||
        e.key === 'F4' ||
        (e.altKey && e.key === 'ArrowDown')
      ) {
        e.preventDefault();
        openForSelect(select);
      }
    };

    const handleScrollOrResize = (e: Event) => {
      const current = activeRef.current;
      if (!current) return;
      // Ignore scrolling inside the dropdown menu itself
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) {
        return;
      }
      if (!document.body.contains(current.element)) {
        setActive(null);
        return;
      }
      const rect = current.element.getBoundingClientRect();
      // Close if anchor scrolled completely outside viewport
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        setActive(null);
        return;
      }
      const pos = computePosition(current.element, current.options.length);
      setActive((prev) => (prev ? { ...prev, ...pos } : prev));
    };

    document.addEventListener('mousedown', handleMouseDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);

    return () => {
      document.removeEventListener('mousedown', handleMouseDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [openForSelect, selectOption]);

  // Keep highlighted option scrolled into view
  useLayoutEffect(() => {
    if (!active || !menuRef.current) return;
    const itemEl = menuRef.current.querySelector<HTMLElement>(
      `[data-select-option-idx="${active.highlightedIndex}"]`
    );
    itemEl?.scrollIntoView({ block: 'nearest' });
  }, [active?.highlightedIndex, active?.element]);

  if (!active) return null;

  const isAmber = active.accent === 'amber';
  let lastGroup: string | undefined;

  return createPortal(
    <div
      ref={menuRef}
      role="listbox"
      data-custom-select-portal="true"
      onMouseDown={(e) => {
        // Prevent modal click-outside listeners from closing parent modals
        e.stopPropagation();
      }}
      style={{
        position: 'fixed',
        top: active.top,
        left: active.left,
        width: active.width,
        maxHeight: active.maxHeight,
        zIndex: 10000,
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        boxShadow: 'var(--shadow-modal)',
      }}
      className="rounded-xl border py-1.5 overflow-y-auto scrollbar-subtle select-none animate-datepicker-in"
    >
      {active.options.map((opt, idx) => {
        const showGroupHeader = opt.group && opt.group !== lastGroup;
        lastGroup = opt.group;
        const isSelected = opt.value === active.selectedValue;
        const isHighlighted = idx === active.highlightedIndex;

        return (
          <div key={`${opt.value}-${idx}`}>
            {showGroupHeader && (
              <div className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                {opt.group}
              </div>
            )}
            <button
              type="button"
              role="option"
              aria-selected={isSelected}
              data-select-option-idx={idx}
              disabled={opt.disabled}
              onMouseEnter={() => {
                if (!opt.disabled) {
                  setActive((prev) => (prev ? { ...prev, highlightedIndex: idx } : prev));
                }
              }}
              onClick={() => selectOption(opt)}
              style={
                isSelected
                  ? {
                      backgroundColor: isAmber
                        ? 'rgba(245, 158, 11, 0.16)'
                        : 'var(--color-primary-soft)',
                      color: isAmber ? '#FBBF24' : 'var(--pastel-purple-fg)',
                    }
                  : isHighlighted && !opt.disabled
                    ? { backgroundColor: 'var(--bg-surface-hover)' }
                    : undefined
              }
              className={cn(
                'w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-[13px] transition-colors',
                isSelected ? 'font-semibold' : 'font-medium text-[var(--text-primary)]',
                opt.disabled && 'opacity-40 cursor-not-allowed'
              )}
            >
              <span className="truncate">{opt.label}</span>
              {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
            </button>
          </div>
        );
      })}
    </div>,
    document.body
  );
}
