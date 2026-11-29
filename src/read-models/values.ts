import type { SqlValue } from 'sql.js';

export function nullableNumber(value: SqlValue | undefined): number | null {
  return value == null || value === '' ? null : Number(value);
}

export function nullableText(value: SqlValue | undefined): string | null {
  return value == null || String(value).trim() === '' ? null : String(value);
}

/** Legacy dashboard facts: normalize numeric values to finite numbers and trim text. */
export function finiteNumber(value: SqlValue | undefined): number | null {
  if (value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function trimmedText(value: SqlValue | undefined): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text || null;
}
