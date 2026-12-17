// "Practice": the coach home. Streaks, today's commitments, the coach and gentle nudges.
import type { Page } from './app.ts';
import { addIsoDays } from '../../src/domain/date.ts';
import { COACHES, COACH_IDS, type CoachId, type LampState } from './coach-art.ts';
import { pickLine, situationFor } from './coach-lines.ts';
import { celebrate, coachColors, coachFigure, countUp, lamp, medallion, typewrite, reducedMotion } from './coach-view.ts';
import { coachState, publishSnapshot, saveCoach, type CoachState } from './coach-host.ts';
import { isMilestone, type CommitmentPractice, type PracticeSnapshot } from './practice.ts';
import { nudgeSummary, openNudges } from './nudges-view.ts';
import { button, el, pretty, toast } from './ui.ts';

const SEEN = 'eh.practice.seen.1';
interface Seen { db: string; date: string; streak: number; done: boolean }
const STATUS_TEXT: Record<CommitmentPractice['status'], string> = {
  done: 'Kept', pending: 'Kept · validate to count', due: 'Due today', open: 'In progress', rest: 'Rest day', missed: 'Start again',
};
const UNIT_WORD = (n: number, unit: string) => n === 1 ? unit : unit + 's';

export function examinedLamp(s: PracticeSnapshot): LampState {
  return s.examined.todayDone ? 'lit' : s.examined.streak > 0 || s.examined.rescue ? 'ember' : 'out';
}

/** Load, render and publish the practice snapshot; also used after saves to refresh widgets. */
export async function refreshPractice(page: Page): Promise<PracticeSnapshot> {
  const snapshot = await page.db.query('practice');
  void publishSnapshot(snapshot).catch(() => { /* widgets refresh on the next save */ });
  return snapshot;
}

/** First visible character, as the widgets show it. */
const initial = (name: string) => (Array.from(name.trim())[0] ?? '•').toUpperCase();

function ring(progress: number, color: string): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 44 44'); svg.setAttribute('class', 'progress-ring'); svg.setAttribute('aria-hidden', 'true');
  const track = document.createElementNS(NS, 'circle'), bar = document.createElementNS(NS, 'circle');
  for (const c of [track, bar]) { c.setAttribute('cx', '22'); c.setAttribute('cy', '22'); c.setAttribute('r', '18'); c.setAttribute('fill', 'none'); c.setAttribute('stroke-width', '4'); }
  track.setAttribute('class', 'track'); bar.setAttribute('class', 'bar');
  bar.setAttribute('stroke', color); bar.setAttribute('stroke-linecap', 'round');
  bar.style.setProperty('--progress', String(progress));
  // A zero-length arc with round caps would still paint a dot, so an empty ring is just the track.
  svg.append(track);
  if (progress > 0) svg.append(bar);
  return svg;
}

function commitmentCard(item: CommitmentPractice, index: number, page: Page): HTMLElement {
  const color = item.color ?? 'var(--coach-accent)';
  const done = item.status === 'done' || item.status === 'pending';
  const glyph = el('div', 'pc-glyph', ring(done ? 1 : item.progress, color), el('span', 'pc-emoji', item.emoji ?? (done ? '✓' : initial(item.name))));
  const flame = lamp(done ? 'lit' : item.streak > 0 ? 'ember' : 'out', 26);
  const count = el('b', 'pc-count', '0');
  const card = button(el('div', 'pc-inner', glyph,
    el('div', 'pc-text', el('strong', '', item.name), el('small', '', item.cadence + ' · ' + item.engagement),
      el('span', 'pc-status status-' + item.status, STATUS_TEXT[item.status] + (item.progressText && !done ? ' · ' + item.progressText : ''))),
    el('div', 'pc-streak', flame, count, el('small', '', UNIT_WORD(item.streak, item.unit)))), () => page.navigate('commitments'), 'practice-commitment');
  card.style.setProperty('--i', String(index));
  card.style.setProperty('--item-color', color);
  card.setAttribute('aria-label', `${item.name}: ${STATUS_TEXT[item.status]}. Streak ${item.streak} ${UNIT_WORD(item.streak, item.unit)}.`);
  setTimeout(() => countUp(count, item.streak, 0, 700), 200 + index * 60);
  return card;
}

function weekStrip(s: PracticeSnapshot): HTMLElement {
  return el('div', 'week-strip', ...s.examined.week.map((day, i) => {
    const isToday = day.date === s.today;
    const dot = el('div', 'wk-day' + (day.done ? ' done' : '') + (isToday ? ' today' : ''),
      el('span', 'wk-name', pretty(day.date, { weekday: 'narrow' })),
      el('span', 'wk-dot', day.done ? lamp('lit', 22) : isToday ? lamp(s.examined.streak > 0 ? 'ember' : 'out', 22) : ''));
    dot.style.setProperty('--i', String(i));
    dot.setAttribute('aria-label', pretty(day.date, { weekday: 'long', month: 'short', day: 'numeric' }) + (day.done ? ': examined' : ': not examined'));
    return dot;
  }));
}

function coachPicker(state: CoachState, onPick: (id: CoachId) => void): HTMLElement {
  return el('div', 'coach-picker', ...COACH_IDS.map(id => {
    const figure = coachFigure(id, id === state.coach ? 'cheer' : 'calm', 76);
    const pick = button(el('div', 'cp-inner', figure.node, el('strong', '', COACHES[id].short), el('small', '', COACHES[id].title)),
      () => { figure.react('hop'); onPick(id); }, 'coach-choice' + (id === state.coach ? ' chosen' : ''));
    coachColors(pick, id);
    pick.setAttribute('aria-pressed', String(id === state.coach));
    pick.setAttribute('aria-label', `${COACHES[id].name}, ${COACHES[id].title}`);
    return pick;
  }));
}

export async function practice(page: Page): Promise<HTMLElement> {
  const [snapshot, state] = await Promise.all([refreshPractice(page), coachState()]);
  const coachId = state.coach;
  const coach = COACHES[coachId];
  const e = snapshot.examined;
  const { situation, vars } = situationFor(snapshot);
  const line = pickLine(coachId, situation, snapshot.today, vars);

  // --- Hero: coach, speech bubble, lamp and streak ---
  const { node: portrait, coach: figure } = medallion(coachId, line.mood, 128);
  const bubble = el('p', 'bubble-text');
  bubble.setAttribute('aria-live', 'polite');
  const speech = el('div', 'bubble', el('span', 'bubble-name', coach.short), bubble);
  const streakNumber = el('span', 'hero-number', '0');
  const heroLamp = lamp(examinedLamp(snapshot), 74);
  const streakLabel = e.todayDone ? 'day streak · today examined' : e.rescue ? 'days to rescue' : e.streak > 0 ? 'day streak · today still open' : 'start a streak today';
  const cta = e.rescue
    ? button('Examine yesterday', () => page.navigate('daily', e.rescue!.date), 'primary hero-cta')
    : button(e.todayDone ? 'Review today' : 'Examine today', () => page.navigate('daily'), 'primary hero-cta');
  const hero = el('section', 'practice-hero',
    el('div', 'hero-top', portrait, speech),
    el('div', 'hero-streak', heroLamp, el('div', 'hero-count', streakNumber, el('small', '', streakLabel)),
      el('div', 'hero-best', el('b', '', String(Math.max(e.longest, e.streak))), el('small', '', 'best'))),
    weekStrip(snapshot), cta);
  coachColors(hero, coachId);
  portrait.addEventListener('click', () => {
    figure.react('hop');
    const again = pickLine(coachId, situation, snapshot.today + ':' + Date.now(), vars);
    figure.setMood(again.mood);
    figure.talk(typewrite(bubble, again.text));
  });
  portrait.setAttribute('role', 'button'); portrait.setAttribute('aria-label', 'Ask ' + coach.short + ' for another thought');
  setTimeout(() => {
    countUp(streakNumber, e.rescue ? e.rescue.streak : e.streak, 0, 1000);
    figure.talk(typewrite(bubble, line.text, () => speech.classList.add('typing')));
  }, reducedMotion() ? 0 : 380);

  // --- Commitments ---
  const ordered = [...snapshot.commitments].sort((a, b) => order(a) - order(b) || b.streak - a.streak);
  const list = ordered.length
    ? el('div', 'practice-list', ...ordered.map((item, i) => commitmentCard(item, i, page)))
    : el('div', 'practice-empty', coachFigure(coachId, 'calm', 64).node,
      el('p', '', 'No streaks yet. Add a recurring commitment in Command Center and it will appear here.'),
      button('Open Command Center', () => page.navigate('catalog'), 'quiet'));
  const keptToday = snapshot.commitments.filter(c => c.status === 'done' || c.status === 'pending').length;

  // --- Coach picker and nudges ---
  const picker = coachPicker(state, async id => {
    if (id === state.coach) return;
    await saveCoach({ coach: id });
    page.coachChanged(id);
    toast(COACHES[id].short + ' is your coach now');
    setTimeout(() => void page.draw(), reducedMotion() ? 0 : 450);
  });
  const n = state.nudges;
  const nudges = button(el('div', 'nudge-row', el('span', 'nudge-bell' + (n.enabled && !state.status.paused ? ' on' : ''), '🔔'),
    el('div', 'pc-text', el('strong', '', 'Nudges'), el('small', '', nudgeSummary(state))), el('span', 'chev', '›')),
  () => openNudges(snapshot, state, () => void page.draw()), 'practice-nudges');

  const view = el('div', 'practice stack',
    hero,
    el('div', 'section-head', el('h2', '', 'Streaks'), el('small', '', `${keptToday} of ${snapshot.commitments.length} kept today`)),
    list,
    el('div', 'section-head', el('h2', '', 'Your coach'), el('small', '', 'Tap to switch')),
    picker,
    nudges,
    el('p', 'practice-foot', 'Streaks count validated days. Drafts show as “validate to count” until you validate the day.'));
  coachColors(view, coachId);

  // Celebrate the moment today flips to examined, once per day and database.
  const seen = JSON.parse(localStorage.getItem(SEEN) ?? 'null') as Seen | null;
  const now: Seen = { db: page.db.name, date: snapshot.today, streak: e.streak, done: e.todayDone };
  localStorage.setItem(SEEN, JSON.stringify(now));
  if (seen && seen.db === now.db && seen.date === now.date && !seen.done && now.done) {
    const milestone = isMilestone(e.streak);
    const cheer = pickLine(coachId, milestone ? 'milestone' : 'done', snapshot.today, vars);
    setTimeout(() => void celebrate({ coach: coachId, title: milestone ? `${e.streak}-day milestone` : 'Day examined', line: cheer.text,
      from: Math.max(0, e.streak - 1), to: e.streak, milestone }), 250);
  }
  return view;
}
function order(c: CommitmentPractice): number {
  return { due: 0, open: 1, missed: 2, pending: 3, done: 4, rest: 5 }[c.status];
}
export const yesterday = (today: string) => addIsoDays(today, -1);
