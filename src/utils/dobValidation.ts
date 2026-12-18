export type DobRole = 'student' | 'teacher';

export interface DobBounds {
  min: string;
  max: string;
  minAge: number;
  maxAge: number;
}

function toLocalIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDisplayDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  if (!y || !m || !d) return iso;
  return `${d}-${m}-${y}`;
}

export function getLocalTodayIso(): string {
  return toLocalIso(new Date());
}

export function getDobBounds(role: DobRole = 'student'): DobBounds {
  const now = new Date();
  const minAge = role === 'teacher' ? 18 : 2;
  const maxAge = role === 'teacher' ? 80 : 35;

  const maxDate = new Date(now.getFullYear() - minAge, now.getMonth(), now.getDate());
  const minDate = new Date(now.getFullYear() - maxAge, now.getMonth(), now.getDate());

  return {
    min: toLocalIso(minDate),
    max: toLocalIso(maxDate),
    minAge,
    maxAge,
  };
}

/**
 * Validates a YYYY-MM-DD Date of Birth string.
 * Returns a human-readable error message, or null when valid (or empty).
 */
export function validateDateOfBirth(
  value: string | null | undefined,
  role: DobRole = 'student'
): string | null {
  if (!value || !value.trim()) return null;

  const trimmed = value.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return 'Please enter a valid Date of Birth.';
  }

  const [y, m, d] = trimmed.split('-').map(Number);
  const parsed = new Date(y, m - 1, d);
  if (
    isNaN(parsed.getTime()) ||
    parsed.getFullYear() !== y ||
    parsed.getMonth() !== m - 1 ||
    parsed.getDate() !== d
  ) {
    return 'Please enter a valid Date of Birth.';
  }

  const todayIso = getLocalTodayIso();
  if (trimmed === todayIso) {
    return "Date of Birth can't be today's date.";
  }
  if (trimmed > todayIso) {
    return "Date of Birth can't be a future date.";
  }

  const { min, max, minAge, maxAge } = getDobBounds(role);
  const label = role === 'teacher' ? 'Teacher' : 'Student';

  if (trimmed > max) {
    return `${label} must be at least ${minAge} years old (DOB can't be after ${formatDisplayDate(max)}).`;
  }
  if (trimmed < min) {
    return `Please enter a valid Date of Birth (${label.toLowerCase()} age can't exceed ${maxAge} years).`;
  }

  return null;
}
