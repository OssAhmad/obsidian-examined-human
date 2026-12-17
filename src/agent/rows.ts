// Daily Form rows written by the coach. The formats match the Daily parser and the row editors:
// a value can never carry a pipe or a line break, so free text is cleaned rather than rejected.
import type { DailySection } from './host.ts';

/** One field of a pipe-delimited row: single line, no delimiter, trimmed. */
export function field(value: unknown): string {
  const text = typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
  return text.replace(/[\r\n]+/g, ' ').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
}

/** Duration in minutes as hh:mm, the app's only duration format. */
export function hhmmDuration(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** Minutes since midnight as HH:mm; 1440 is written 23:59, since a session cannot cross midnight. */
export function clockText(minutes: number): string {
  const value = Math.min(minutes, 1439);
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

export const sessionRow = (start: string, end: string, engagement: string, type: string, notes: string) =>
  type ? `${start}-${end} | ${field(type)} | ${field(engagement)} | ${field(notes)}` : `${start}-${end} | ${field(engagement)} | ${field(notes)}`;

export const mealRow = (food: string, grams: number) => `${field(food)} | ${trimNumber(grams)}`;

export const transactionRow = (amount: number, account: string, engagement: string, description: string) =>
  `${trimNumber(amount)} | ${field(account)} | ${field(engagement)} | ${field(description)}`;

/** Fields joined the way the Daily editor writes them: an empty field shows as "| |". */
const joinFields = (fields: readonly string[]) => fields.join(' | ').replace(/\|\s+\|/g, '| |').replace(/\|\s+\|/g, '| |').trimEnd();

export const exerciseRow = (exercise: string, sets: string, notes: string, owner?: number) =>
  joinFields([field(exercise), `[${sets}]`, field(notes), ...(owner ? [`session: #${owner}`] : [])]);

/** An Exercise Details row pointed at the owner'th session row of its form. */
export const withOwner = (line: string, owner: number) =>
  joinFields([line.replace(/\s*\|\s*session:\s*#\d+\s*$/, '').trimEnd(), `session: #${owner}`]);

/** Health rows need a value in every field, so missing notes are written "-", as the Daily editor does. */
export const medicationRow = (time: string, name: string, amount: number, notes: string) =>
  `${time} | ${field(name)} | ${trimNumber(amount)} | ${field(notes) || '-'}`;

export const symptomRow = (time: string, name: string, notes: string) => `${time} | ${field(name)} | ${field(notes) || '-'}`;

/** A manual commitment check-off, with the name quoted the way Daily Assessment shows saved ones. */
export const commitmentRow = (name: string, time: string) => `${JSON.stringify(name.replace(/[\r\n]+/g, ' ').trim())} | ${time}`;

const UNITS: ReadonlyArray<[RegExp, string, number]> = [
  [/^(?:mcg|µg|μg|ug|micrograms?)$/, 'mass', 0.001], [/^(?:mg|milligrams?|milligrammes?)$/, 'mass', 1], [/^(?:g|gr|grams?|grammes?)$/, 'mass', 1000],
  [/^(?:ml|millilit(?:er|re)s?|cc)$/, 'volume', 1], [/^(?:l|lit(?:er|re)s?)$/, 'volume', 1000],
  [/^(?:tsp|teaspoons?)$/, 'volume', 5], [/^(?:tbsp|tablespoons?)$/, 'volume', 15],
  [/^(?:tablets?|tabs?|pills?|capsules?|caps?|caplets?|softgels?|gummy|gummies|lozenges?|pieces?|pcs?)$/, 'count', 1],
  [/^(?:iu|units?|u)$/, 'iu', 1], [/^(?:drops?|gtts?)$/, 'drop', 1], [/^(?:puffs?|inhalations?)$/, 'puff', 1],
  [/^(?:sprays?)$/, 'spray', 1], [/^(?:patch|patches)$/, 'patch', 1], [/^(?:sachets?)$/, 'sachet', 1],
];
const WORD_NUMBERS: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, half: 0.5, '½': 0.5 };

function unitOf(word: string): { family: string; factor: number } | undefined {
  const key = word.toLowerCase().replace(/\.$/, '');
  const found = UNITS.find(([pattern]) => pattern.test(key));
  return found ? { family: found[1], factor: found[2] } : undefined;
}
function amountOf(text: string): number | undefined {
  const value = text.trim().toLowerCase();
  if (value in WORD_NUMBERS) return WORD_NUMBERS[value];
  const fraction = /^(\d+)\s*\/\s*(\d+)$/.exec(value);
  if (fraction) return Number(fraction[2]) ? Number(fraction[1]) / Number(fraction[2]) : undefined;
  return /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value) ? Number(value) : undefined;
}

/**
 * A dose as said ("400 mg", "0.4g", "2 tablets", "2 x 200mg") as a number in the medication's
 * canonical unit. A bare number is taken to be in that unit already.
 */
export function doseIn(unit: string, phrase: string): { value: number; said?: string } | { error: string } {
  const text = phrase.trim().replace(/(\d),(\d)/g, '$1.$2').replace(/\s+of\s+/g, ' ');
  const match = /^(?:(\d+)\s*[x×*]\s*)?(\d+(?:\.\d+)?|\.\d+|\d+\s*\/\s*\d+|[a-z½]+)\s*([a-zµμ.]+)?$/i.exec(text);
  const count = match?.[1] ? Number(match[1]) : 1;
  const amount = match ? amountOf(match[2]) : undefined;
  if (!match || amount === undefined || !(amount > 0)) return { error: `"${phrase}" is not a dose. Give a number, e.g. 400 or 400 mg.` };
  const value = Math.round(amount * count * 1000) / 1000;
  if (!match[3]) return { value };
  const said = unitOf(match[3]);
  const canonical = unitOf(unit);
  const same = match[3].toLowerCase().replace(/s?\.?$/, '') === unit.toLowerCase().replace(/s?\.?$/, '');
  if (same || (said && canonical && said.family === canonical.family && said.factor === canonical.factor)) return { value };
  if (said && canonical && said.family === canonical.family) return { value: Math.round(value * said.factor / canonical.factor * 1000) / 1000, said: phrase.trim() };
  return { error: `This medication is recorded in ${unit}, and "${phrase}" cannot be converted to ${unit}. Ask the person for the dose in ${unit}.` };
}

export function trimNumber(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

const RESISTANCE = /^(BW|\+?\d+(?:\.\d+)?)x(\d+)(?:@(\d+(?:\.\d+)?)(min|s))?$/i;
const ENDURANCE = /^(\d+(?:\.\d+)?)(min|km)$/i;

export interface SetInput {
  sets?: number;
  reps?: number;
  /** Kilograms, or pounds with unit lb. */
  weight?: number;
  unit?: 'kg' | 'lb';
  /** Seconds each set was held, for holds such as planks. */
  hold_seconds?: number;
  minutes?: number;
  distance_km?: number;
  /** Varied sets in the row grammar: "80x8, 85x6, BWx12". */
  set_list?: string;
}

/** The set list of an Exercise Details row, without brackets, or an error the model can fix. */
export function encodeSets(input: SetInput): { sets: string; count: number } | { error: string } {
  if (input.set_list && input.set_list.trim()) {
    const tokens = input.set_list.replace(/^\[|\]$/g, '').split(/[,;]/).map(token => token.trim().replace(/\s+/g, '').replace(/kg/gi, '')).filter(Boolean);
    const bad = tokens.find(token => !RESISTANCE.test(token) && !ENDURANCE.test(token));
    if (bad) return { error: `"${bad}" is not a set. Write sets like 80x8 (kg x reps), BWx12, BWx1@60s, 30min or 5km.` };
    return { sets: tokens.join(', '), count: tokens.length };
  }
  const minutes = positive(input.minutes);
  const distance = positive(input.distance_km);
  const reps = positive(input.reps);
  if (reps !== undefined) {
    if (!Number.isInteger(reps)) return { error: 'reps must be a whole number.' };
    const count = Math.max(1, Math.round(positive(input.sets) ?? 1));
    if (count > 50) return { error: 'Use at most 50 sets in one entry.' };
    const kg = input.weight && input.weight > 0 ? (input.unit === 'lb' ? input.weight * 0.45359237 : input.weight) : undefined;
    const hold = positive(input.hold_seconds);
    const token = `${kg === undefined ? 'BW' : trimNumber(Math.round(kg * 10) / 10)}x${reps}${hold ? `@${trimNumber(hold)}s` : ''}`;
    return { sets: Array(count).fill(token).join(', '), count };
  }
  if (positive(input.hold_seconds) !== undefined) {
    const count = Math.max(1, Math.round(positive(input.sets) ?? 1));
    return { sets: Array(count).fill(`BWx1@${trimNumber(positive(input.hold_seconds)!)}s`).join(', '), count };
  }
  if (minutes !== undefined || distance !== undefined) {
    return { sets: [minutes !== undefined ? `${trimNumber(minutes)}min` : '', distance !== undefined ? `${trimNumber(distance)}km` : ''].filter(Boolean).join(', '), count: 1 };
  }
  return { error: 'Give reps (with sets and weight), minutes, distance_km, or set_list.' };
}

function positive(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

export const MEAL_SECTIONS: Readonly<Record<string, DailySection>> = {
  breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks',
};

/** Session rows' times, for overlap and owner checks. */
export function sessionTimes(text: string): { start: number; end: number; rest: string[] } | undefined {
  const parts = text.split('|').map(part => part.trim());
  const match = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(parts[0] ?? '');
  if (!match) return undefined;
  return { start: Number(match[1]) * 60 + Number(match[2]), end: Number(match[3]) * 60 + Number(match[4]), rest: parts.slice(1) };
}
