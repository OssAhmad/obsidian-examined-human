// Turns a person's words ("my day job", "squats", "the visa card") into one catalog record. Tools
// take names, not ids, so one model call can log a session without a lookup round trip; this
// resolver does the matching deterministically and says how sure it is.
import { editDistance } from './schema.ts';
import { normalizeDigits } from './when.ts';

export interface Named {
  id: string | number;
  name: string;
  aliases?: readonly string[];
  /** How often it was used; breaks ties toward what the person logs most. */
  uses?: number;
}
export type MatchVia = 'exact' | 'alias' | 'prefix' | 'words' | 'initials' | 'contains' | 'typo';
export interface Ranked<T extends Named> { item: T; score: number; via: MatchVia; matched: string }
export type Confidence = 'exact' | 'strong' | 'guess';
export type Resolution<T extends Named> =
  | { kind: 'one'; match: Ranked<T>; confidence: Confidence }
  | { kind: 'ambiguous'; options: Ranked<T>[] }
  | { kind: 'none'; suggestions: Ranked<T>[] };

const FILLER = /^(?:my|the|a|an|our|his|her|their|for|at|on|in|to|with|some)\s+/;

export function normalizeName(text: string): string {
  return normalizeDigits(text).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[’'`]/g, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
function query(text: string) {
  let value = normalizeName(text);
  for (let previous = ''; previous !== value;) { previous = value; value = value.replace(FILLER, ''); }
  return value;
}
const words = (text: string) => text.split(' ').filter(Boolean);

/** English plurals folded for comparison: "squats" → "squat", "studies" → "study". */
function stem(word: string) {
  if (word.length < 4) return word;
  if (word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (/(?:ches|shes|xes|sses|zes)$/.test(word)) return word.slice(0, -2);
  return word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}
const stems = (text: string) => words(text).map(stem).join(' ');

function tokenScore(token: string, candidates: readonly string[]) {
  let best = 0;
  for (const word of candidates) {
    if (word === token) return 1;
    if (stem(word) === stem(token)) best = Math.max(best, 0.95);
    else if (token.length >= 2 && word.startsWith(token)) best = Math.max(best, 0.9);
    else if (word.length >= 3 && token.startsWith(word)) best = Math.max(best, 0.8);
    else if (token.length >= 4 && editDistance(token, word, 2) <= (token.length >= 7 ? 2 : 1)) best = Math.max(best, 0.75);
  }
  return best;
}

/** "ml course" → "machine learning course" when the name has words with those initials. */
function expandInitials(q: string, nameWords: readonly string[]) {
  return words(q).map(token => {
    if (token.length < 2 || token.length > 5 || !/^[a-z]+$/.test(token)) return token;
    for (let i = 0; i + token.length <= nameWords.length; i++) {
      const run = nameWords.slice(i, i + token.length);
      if (run.map(word => word[0]).join('') === token) return run.join(' ');
    }
    return token;
  }).join(' ');
}

/** How well `q` (normalized query) names `text` (a name or alias), from 0 to 1. */
function score(q: string, text: string, alias: boolean): { score: number; via: MatchVia } {
  const n = normalizeName(text);
  if (!n || !q) return { score: 0, via: 'typo' };
  if (q === n) return { score: alias ? 0.97 : 1, via: alias ? 'alias' : 'exact' };
  let best: { score: number; via: MatchVia } = { score: 0, via: 'typo' };
  const take = (value: number, via: MatchVia) => { if (value > best.score) best = { score: value, via }; };
  const nt = words(n);
  const sq = stems(q), sn = stems(n);
  if (sq === sn) take(0.95, alias ? 'alias' : 'exact');
  // "pushups" names "Push-up", "work out" names "Workout".
  const zq = q.replace(/ /g, ''), zn = n.replace(/ /g, '');
  if (sq.replace(/ /g, '') === sn.replace(/ /g, '') || stem(zq) === stem(zn)) take(0.95, alias ? 'alias' : 'exact');
  for (const [a, b, discount] of [[q, n, 0], [sq, sn, 0.02]] as const) {
    if (a.length >= 2 && b.startsWith(a)) take(0.86 + 0.06 * (a.length / b.length) - discount, 'prefix');
    if (b.length >= 3 && a.startsWith(b + ' ')) take(0.84 - discount, 'prefix');
  }
  const expanded = expandInitials(q, nt);
  if (expanded !== q && (expanded === n || n.startsWith(expanded))) take(0.9, 'initials');
  const qt = words(expanded);
  if (qt.length && nt.length) {
    const perQuery = qt.map(token => tokenScore(token, nt));
    const covered = nt.filter(word => qt.some(token => tokenScore(token, [word]) >= 0.75)).length;
    take(0.3 * (covered / nt.length) + 0.6 * (perQuery.reduce((a, b) => a + b, 0) / qt.length), expanded === q ? 'words' : 'initials');
  }
  if (q.length >= 2 && nt.length >= 2 && nt.map(word => word[0]).join('') === q.replace(/ /g, '')) take(0.8, 'initials');
  if (q.length >= 3 && n.includes(q)) take(0.74, 'contains');
  const distance = editDistance(q, n, 3);
  if (distance <= 3) take(Math.max(0, 0.85 - 0.08 * distance - (q.length < 5 ? 0.15 : 0)), 'typo');
  return best;
}

/**
 * Words people add to a name without meaning another record: "the acme job", "spanish class",
 * "thesis writing". They are dropped when the record's own name does not contain them, and a match
 * found that way is never more than strong.
 */
const GENERIC = new Set(['job', 'project', 'work', 'class', 'course', 'lesson', 'session', 'workout', 'training', 'practice', 'stuff',
  'task', 'thing', 'activity', 'gig', 'writing', 'reading', 'studying', 'study', 'working', 'coding', 'meeting', 'call', 'card', 'account']);

function scoreItem(q: string, text: string, alias: boolean) {
  const best = score(q, text, alias);
  const own = new Set(words(normalizeName(text)).map(stem));
  const kept = words(q).filter(word => !GENERIC.has(stem(word)) || own.has(stem(word)));
  if (kept.length && kept.length < words(q).length) {
    const trimmed = score(kept.join(' '), text, alias);
    const value = Math.min(0.95, trimmed.score - 0.03);
    if (value > best.score) return { score: value, via: trimmed.via };
  }
  return best;
}

/** The best matches for `text`, highest first. */
export function rankNames<T extends Named>(text: string, items: readonly T[], limit = 5): Ranked<T>[] {
  const q = query(text);
  if (!q) return [];
  const ranked: Ranked<T>[] = [];
  for (const item of items) {
    let best = { ...scoreItem(q, item.name, false), matched: item.name };
    for (const alias of item.aliases ?? []) {
      const value = scoreItem(q, alias, true);
      if (value.score > best.score) best = { ...value, matched: alias };
    }
    if (best.score < 0.4) continue;
    const bonus = Math.min(0.03, Math.log1p(item.uses ?? 0) / 200);
    ranked.push({ item, score: Math.min(1, best.score + (best.score < 0.97 ? bonus : 0)), via: best.via, matched: best.matched });
  }
  return ranked.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name)).slice(0, limit);
}

/** One record when the words clearly name it; otherwise the options to ask about, or suggestions. */
export function resolveName<T extends Named>(text: string, items: readonly T[]): Resolution<T> {
  const ranked = rankNames(text, items, 6);
  const [top, second] = ranked;
  if (!top || top.score < 0.6) return { kind: 'none', suggestions: ranked.slice(0, 3) };
  if (top.score >= 0.97 && (!second || second.score < 0.97)) return { kind: 'one', match: top, confidence: 'exact' };
  const gap = second ? top.score - second.score : 1;
  if (gap >= 0.08) return { kind: 'one', match: top, confidence: top.score >= 0.85 ? 'strong' : 'guess' };
  return { kind: 'ambiguous', options: ranked.filter(item => top.score - item.score < 0.15).slice(0, 4) };
}
