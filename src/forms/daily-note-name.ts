import { normalizeJournalFolder } from './journal-folder.ts';
import { requireIsoDate } from '../domain/date.ts';

export const DEFAULT_DAILY_NOTE_NAME_FORMAT = 'YYYY-MM-DD';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function renderDatePattern(pattern: string, date: string): string {
  requireIsoDate(date, 'Daily note date');
  const [yearStr, monthStr, dayStr] = date.split('-');
  const month = Number(monthStr);
  const day = Number(dayStr);
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  const tokens: Record<string, string> = {
    YYYY: yearStr,
    YY: yearStr.slice(-2),
    MMMM: MONTHS_LONG[month - 1],
    MMM: MONTHS_SHORT[month - 1],
    MM: monthStr,
    M: String(month),
    DD: dayStr,
    D: String(day),
    dddd: DAYS_LONG[dow],
    ddd: DAYS_SHORT[dow],
  };
  return pattern.replace(/\[([^\]]*)\]|(YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd)/g, (full, literal: string | undefined, token: string | undefined) => {
    if (literal !== undefined) return literal;
    return token ? tokens[token] : full;
  });
}

function renderNotePath(pattern: string, date: string): string {
  const segments = renderDatePattern(pattern, date).split('/');
  if (segments.includes('..')) {
    throw new Error('Daily note naming convention cannot use ".." segments.');
  }
  return segments.filter(part => part && part !== '.').join('/');
}

export function normalizeDailyNoteNameFormat(raw: string): string {
  const normalized = raw.trim().replace(/\\/g, '/');
  if (!normalized) return DEFAULT_DAILY_NOTE_NAME_FORMAT;
  if (
    normalized.startsWith('/')
    || /^[A-Za-z]:\//.test(normalized)
    || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(normalized)
  ) {
    throw new Error('Daily note naming convention must stay inside the Journal folder. Absolute paths are not supported.');
  }
  const parts = normalized.split('/').filter((part) => part && part !== '.');
  if (parts.length === 0) return DEFAULT_DAILY_NOTE_NAME_FORMAT;
  if (parts.some((part) => part === '..')) {
    throw new Error('Daily note naming convention cannot use ".." segments.');
  }
  if (/[*?"<>|:]/.test(normalized)) {
    throw new Error('Daily note naming convention cannot contain *, ?, ", <, >, |, or : characters.');
  }
  const clean = parts.join('/');
  const samples = ['2025-01-02', '2026-01-02', '2026-02-03', '2026-02-04'].map(date => renderNotePath(clean, date));
  if (new Set(samples).size !== samples.length) {
    throw new Error('Include year, month, and day tokens (for example YYYY-MM-DD) so each date has a unique note name.');
  }
  return clean;
}

export function formatDailyNoteRelativePath(journalFolder: string, nameFormat: string, date: string): string {
  const folder = normalizeJournalFolder(journalFolder);
  const pattern = normalizeDailyNoteNameFormat(nameFormat);
  const rendered = renderNotePath(pattern, date);
  const filePart = rendered.toLowerCase().endsWith('.md') ? rendered : `${rendered}.md`;
  return folder ? `${folder}/${filePart}` : filePart;
}
