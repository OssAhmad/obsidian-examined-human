/** User-entered times are normalized without changing the stored time format. */
export function normalizeInputTime(raw: string, allowMidnightEnd = false): string | null {
  const value = raw.trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(value) ?? /^(\d{1,2})(\d{2})$/.exec(value);
  if (!match)
    return null;
  const hours = Number(match[1]), minutes = Number(match[2]);
  if (allowMidnightEnd && hours === 24 && minutes === 0)
    return '24:00';
  if (hours > 23 || minutes > 59)
    return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}
export function inputTimeMinutes(raw: string, allowMidnightEnd = false): number | null {
  const time = normalizeInputTime(raw, allowMidnightEnd);
  if (time == null)
    return null;
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}
