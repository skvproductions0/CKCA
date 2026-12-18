export type DobRole = 'student' | 'teacher';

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

function normalizeToIso(raw: string | Date): string | null {
  if (raw instanceof Date) {
    if (isNaN(raw.getTime())) return null;
    return toLocalIso(raw);
  }
  const str = String(raw).trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }
  const parsed = new Date(str);
  if (isNaN(parsed.getTime())) return null;
  return toLocalIso(parsed);
}

/**
 * Validates Date of Birth on the server. Throws a clear Error if invalid.
 */
export function assertValidDateOfBirth(
  value: unknown,
  role: DobRole = 'student'
): void {
  if (value === null || value === undefined || value === '') return;

  const iso =
    value instanceof Date || typeof value === 'string'
      ? normalizeToIso(value)
      : null;

  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    throw new Error('Please enter a valid Date of Birth.');
  }

  const [y, m, d] = iso.split('-').map(Number);
  const parsed = new Date(y, m - 1, d);
  if (
    isNaN(parsed.getTime()) ||
    parsed.getFullYear() !== y ||
    parsed.getMonth() !== m - 1 ||
    parsed.getDate() !== d
  ) {
    throw new Error('Please enter a valid Date of Birth.');
  }

  const now = new Date();
  const todayIso = toLocalIso(now);
  if (iso === todayIso) {
    throw new Error("Date of Birth can't be today's date.");
  }
  if (iso > todayIso) {
    throw new Error("Date of Birth can't be a future date.");
  }

  const minAge = role === 'teacher' ? 18 : 2;
  const maxAge = role === 'teacher' ? 80 : 35;
  const maxIso = toLocalIso(new Date(now.getFullYear() - minAge, now.getMonth(), now.getDate()));
  const minIso = toLocalIso(new Date(now.getFullYear() - maxAge, now.getMonth(), now.getDate()));
  const label = role === 'teacher' ? 'Teacher' : 'Student';

  if (iso > maxIso) {
    throw new Error(
      `${label} must be at least ${minAge} years old (DOB can't be after ${formatDisplayDate(maxIso)}).`
    );
  }
  if (iso < minIso) {
    throw new Error(
      `Please enter a valid Date of Birth (${label.toLowerCase()} age can't exceed ${maxAge} years).`
    );
  }
}
