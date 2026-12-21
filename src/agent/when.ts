// Dates, times and durations in the words people use, resolved here instead of by the model:
// cheap models are unreliable at calendar arithmetic, so tools take "yesterday", "last tuesday",
// "11 a.m." or "1h30" as written and this module turns them into ISO dates and HH:mm.

export type Resolved<T> = { value: T; error?: undefined } | { value?: undefined; error: string };

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const WORD_NUMBERS: Readonly<Record<string, number>> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fortyfive: 45, half: 0.5, couple: 2,
};

/** Persian and Arabic-Indic digits, full-width forms and typographic dashes as ASCII. */
export function normalizeDigits(text: string): string {
  return text
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[０-９]/g, d => String(d.charCodeAt(0) - 0xFF10))
    .replace(/[‐-―−]/g, '-')
    .replace(/٫/g, '.').replace(/٬/g, ',');
}

const pad = (n: number) => String(n).padStart(2, '0');
function parseIso(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
const iso = (date: Date) => `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
export function addDays(date: string, days: number): string {
  const value = parseIso(date);
  value.setUTCDate(value.getUTCDate() + days);
  return iso(value);
}
function validDate(y: number, m: number, d: number) {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? iso(date) : undefined;
}
const weekday = (date: string) => parseIso(date).getUTCDay();

/**
 * A calendar date from a phrase, relative to `today` (YYYY-MM-DD). Bare weekdays and month-days
 * mean the most recent one, since people log what already happened; "next …" looks ahead.
 */
export function resolveDate(phrase: string | undefined, today: string): Resolved<string> {
  const text = normalizeDigits(phrase ?? '').toLowerCase().trim().replace(/[.,]+$/, '').replace(/\s+/g, ' ');
  if (!text || /^(?:today|now|tonight|this (?:morning|afternoon|evening)|this day|earlier today|later today)$/.test(text)) return { value: today };
  if (/^(?:yesterday|last night|yesterday (?:morning|afternoon|evening|night))$/.test(text)) return { value: addDays(today, -1) };
  if (/^(?:the )?day before yesterday$/.test(text)) return { value: addDays(today, -2) };
  if (/^(?:tomorrow|tomorrow (?:morning|afternoon|evening|night))$/.test(text)) return { value: addDays(today, 1) };
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (match) {
    const value = validDate(+match[1], +match[2], +match[3]);
    return value ? { value } : { error: `"${phrase}" is not a real date.` };
  }
  match = /^(\d+|[a-z]+) (day|days|week|weeks) (ago|back|earlier)$/.exec(text);
  if (match) {
    const count = /^\d+$/.test(match[1]) ? +match[1] : WORD_NUMBERS[match[1]];
    if (count === undefined || count > 3650) return { error: `Could not read "${phrase}".` };
    return { value: addDays(today, -Math.round(count * (match[2].startsWith('week') ? 7 : 1))) };
  }
  match = /^in (\d+|[a-z]+) (day|days|week|weeks)$/.exec(text);
  if (match) {
    const count = /^\d+$/.test(match[1]) ? +match[1] : WORD_NUMBERS[match[1]];
    if (count === undefined || count > 3650) return { error: `Could not read "${phrase}".` };
    return { value: addDays(today, Math.round(count * (match[2].startsWith('week') ? 7 : 1))) };
  }
  match = /^(?:(last|past|previous|this|next|coming|on) )?([a-z]+)$/.exec(text);
  if (match) {
    const day = WEEKDAYS.findIndex(name => name === match![2] || (match![2].length >= 3 && name.startsWith(match![2])));
    if (day >= 0) {
      const now = weekday(today);
      const modifier = match[1] ?? '';
      if (modifier === 'next' || modifier === 'coming') return { value: addDays(today, ((day - now + 7) % 7) || 7) };
      if (modifier === 'last' || modifier === 'past' || modifier === 'previous') return { value: addDays(today, -(((now - day + 7) % 7) || 7)) };
      return { value: addDays(today, -((now - day + 7) % 7)) };
    }
  }
  // "15 dec", "dec 15", "december 15th 2026", "15th"
  const year = +today.slice(0, 4);
  match = /^(\d{1,2})(?:st|nd|rd|th)?(?: of)? ([a-z]+)\.?(?: (\d{4}))?$/.exec(text) ?? null;
  let parts: { day: number; month: number; year?: number } | undefined;
  if (match) parts = { day: +match[1], month: monthIndex(match[2]), year: match[3] ? +match[3] : undefined };
  match = /^([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/.exec(text);
  if (match) parts = { day: +match[2], month: monthIndex(match[1]), year: match[3] ? +match[3] : undefined };
  if (parts && parts.month > 0) {
    if (parts.year) {
      const value = validDate(parts.year, parts.month, parts.day);
      return value ? { value } : { error: `"${phrase}" is not a real date.` };
    }
    const candidate = validDate(year, parts.month, parts.day);
    if (!candidate) return { error: `"${phrase}" is not a real date.` };
    // Without a year, a date months ahead most likely means last year.
    return { value: candidate > addDays(today, 31) ? validDate(year - 1, parts.month, parts.day) ?? candidate : candidate };
  }
  match = /^(?:the )?(\d{1,2})(?:st|nd|rd|th)$/.exec(text);
  if (match) {
    const [y, m] = [+today.slice(0, 4), +today.slice(5, 7)];
    const value = validDate(y, m, +match[1]);
    if (!value) return { error: `"${phrase}" is not a real date.` };
    return { value: value > today ? validDate(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1, +match[1]) ?? value : value };
  }
  return { error: `Could not read the date "${phrase}". Use YYYY-MM-DD, "today", "yesterday" or a weekday.` };
}

function monthIndex(word: string) {
  const index = MONTHS.findIndex(name => name === word || (word.length >= 3 && name.startsWith(word)));
  return index + 1;
}

export interface ClockTime { minutes: number; /** True when the phrase said am/pm or used 24-hour form. */ explicit: boolean }

/** A clock time: "11", "11am", "3 p.m.", "15:00", "1530", "11.30", "noon", "half past 3". */
export function resolveTime(phrase: string | undefined): Resolved<ClockTime> {
  let text = normalizeDigits(phrase ?? '').toLowerCase().trim().replace(/\s+/g, ' ');
  if (!text) return { error: 'Give a time such as 11:00 or 3pm.' };
  text = text.replace(/^(?:at|from|around|about|~)\s*/, '').replace(/\s*(?:o'?clock|hrs?|h)$/, '');
  if (/^(?:noon|midday|12 noon)$/.test(text)) return { value: { minutes: 720, explicit: true } };
  if (/^midnight$/.test(text)) return { value: { minutes: 0, explicit: true } };
  let match = /^(half|quarter) (past|to) (\d{1,2})(?: ?([ap])\.?m\.?)?$/.exec(text);
  if (match) {
    const base = clock(match[3], 0, match[4]);
    if (!base) return { error: `Could not read the time "${phrase}".` };
    const offset = match[1] === 'half' ? 30 : 15;
    return { value: { minutes: (base.minutes + (match[2] === 'past' ? offset : -offset) + 1440) % 1440, explicit: base.explicit } };
  }
  match = /^(\d{1,2})(?:[:.h](\d{2}))? ?(?:([ap])\.? ?m\.?|(in the morning)|(in the (?:afternoon|evening)|at night|tonight))?$/.exec(text);
  if (match) {
    const meridiem = match[3] ?? (match[4] ? 'a' : match[5] ? 'p' : undefined);
    const value = clock(match[1], match[2] ? +match[2] : 0, meridiem);
    return value ? { value } : { error: `"${phrase}" is not a valid time.` };
  }
  match = /^(\d{2})(\d{2})$/.exec(text);
  if (match) {
    const value = clock(match[1], +match[2], undefined, true);
    return value ? { value } : { error: `"${phrase}" is not a valid time.` };
  }
  return { error: `Could not read the time "${phrase}". Use HH:mm, such as 15:00.` };
}

/** `explicit` is true when the hour cannot be a 12-hour reading: am/pm, 0 or 13-23, a leading zero, or 4-digit form. */
function clock(hourText: string, minute: number, meridiem?: string, fourDigits = false): ClockTime | undefined {
  const hour = +hourText;
  if (minute > 59 || hour > 24) return undefined;
  if (meridiem) {
    if (hour < 1 || hour > 12) return undefined;
    return { minutes: ((hour % 12) + (meridiem === 'p' ? 12 : 0)) * 60 + minute, explicit: true };
  }
  if (hour === 24) return minute === 0 ? { minutes: 1440, explicit: true } : undefined;
  return { minutes: hour * 60 + minute, explicit: fourDigits || hour === 0 || hour > 12 || /^0\d/.test(hourText) };
}

/** A length of time in minutes: "2h", "90 min", "1.5 hours", "1h30", "1:30", "an hour", "half an hour". */
export function resolveDuration(phrase: string | number | undefined): Resolved<number> {
  if (typeof phrase === 'number') return phrase > 0 && phrase <= 1440 ? { value: Math.round(phrase) } : { error: 'A duration must be between 1 minute and 24 hours.' };
  const text = normalizeDigits(phrase ?? '').toLowerCase().trim().replace(/\s+/g, ' ').replace(/^for /, '');
  if (!text) return { error: 'Give a duration such as 90m or 1h30.' };
  if (/^half an? hour$/.test(text)) return { value: 30 };
  if (/^(?:an? )?hour and a half$/.test(text)) return { value: 90 };
  let match = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (match) return finite(+match[1] * 60 + +match[2]);
  match = /^(\d+(?:\.\d+)?|[a-z]+) ?(?:h|hr|hrs|hour|hours)(?: ?(?:and )?(\d+) ?(?:m|min|mins|minute|minutes)?)?$/.exec(text);
  if (match) {
    const hours = /^[\d.]+$/.test(match[1]) ? +match[1] : WORD_NUMBERS[match[1]];
    if (hours === undefined) return { error: `Could not read the duration "${phrase}".` };
    return finite(hours * 60 + (match[2] ? +match[2] : 0));
  }
  match = /^(\d+(?:\.\d+)?|[a-z]+) ?(?:m|min|mins|minute|minutes)$/.exec(text);
  if (match) {
    const minutes = /^[\d.]+$/.test(match[1]) ? +match[1] : WORD_NUMBERS[match[1]];
    return minutes === undefined ? { error: `Could not read the duration "${phrase}".` } : finite(minutes);
  }
  if (/^\d+$/.test(text)) return finite(+text);
  return { error: `Could not read the duration "${phrase}". Use minutes or hours, such as 90m or 1h30.` };
}
function finite(minutes: number): Resolved<number> {
  const value = Math.round(minutes);
  return value > 0 && value <= 1440 ? { value } : { error: 'A duration must be between 1 minute and 24 hours.' };
}

export const hhmm = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

export interface Span { start: string; end: string; minutes: number; assumed?: string }

/**
 * A same-day interval from any two of start, end and duration. When am/pm was left out, the
 * reading that gives a forward interval under twelve hours wins ("11 to 3" is 11:00-15:00).
 */
export function resolveSpan(input: { start?: string; end?: string; duration?: string | number }): Resolved<Span> {
  const duration = input.duration === undefined || input.duration === '' ? undefined : resolveDuration(input.duration);
  if (duration?.error) return { error: duration.error };
  const start = input.start ? resolveTime(input.start) : undefined;
  const end = input.end ? resolveTime(input.end) : undefined;
  if (start?.error) return { error: start.error };
  if (end?.error) return { error: end.error };
  let from = start?.value, to = end?.value;
  const length = duration?.value;
  let assumed: string | undefined;
  // Ending at midnight means the end of the day.
  if (to && to.minutes === 0 && to.explicit && (!from || from.minutes > 0)) to = { ...to, minutes: 1440 };
  // "2 to 4" or "at 3": an hour from 1 to 6 without am/pm is the afternoon. Night owls can say "2am".
  if (from && !from.explicit && from.minutes >= 60 && from.minutes < 420 && !(to?.explicit && to.minutes < 720)) {
    from = { ...from, minutes: from.minutes + 720 };
    if (to && !to.explicit && to.minutes < 720) to = { ...to, minutes: to.minutes + 720 };
    assumed = 'pm';
  }
  if (from && to) {
    if (!to.explicit && to.minutes <= 720 && to.minutes <= from.minutes && to.minutes + 720 > from.minutes) { to = { ...to, minutes: to.minutes + 720 }; assumed = 'pm'; }
    else if (!from.explicit && !to.explicit && from.minutes < 720 && to.minutes <= from.minutes) { to = { ...to, minutes: to.minutes + 720 }; assumed = 'pm'; }
    if (!from.explicit && to.explicit && from.minutes < 720 && from.minutes + 720 < to.minutes && to.minutes - from.minutes > 720) { from = { ...from, minutes: from.minutes + 720 }; assumed = 'pm'; }
  } else if (from && length !== undefined) {
    to = { minutes: from.minutes + length, explicit: true };
  } else if (to && length !== undefined) {
    if (!to.explicit && to.minutes < 720 && to.minutes - length < 0) to = { ...to, minutes: to.minutes + 720 };
    from = { minutes: to.minutes - length, explicit: true };
  } else {
    return { error: 'Give a start and an end time, or one of them and a duration.' };
  }
  if (!from || !to) return { error: 'Give a start and an end time, or one of them and a duration.' };
  if (from.minutes < 0) return { error: 'The session would start before midnight. Split it into two days.' };
  if (to.minutes > 1440 || (to.explicit && from.explicit && to.minutes < from.minutes)) {
    return { error: 'Sessions cannot cross midnight. Log the part after midnight on the next day.' };
  }
  if (to.minutes <= from.minutes) return { error: `The end (${hhmm(to.minutes % 1440)}) must be after the start (${hhmm(from.minutes)}).` };
  const minutes = to.minutes - from.minutes;
  return { value: { start: hhmm(from.minutes), end: to.minutes === 1440 ? '23:59' : hhmm(to.minutes), minutes, assumed } };
}

/** "Thursday 2026-12-17" for prompts. */
export function describeDay(date: string): string {
  const name = WEEKDAYS[weekday(date)];
  return name[0].toUpperCase() + name.slice(1) + ' ' + date;
}
