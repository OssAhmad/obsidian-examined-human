// Nudge settings. Deliberately few, opt-in and bounded: nothing fires unless the person turns it on,
// a nudge only fires when a streak is actually at risk, and there is a hard daily cap and quiet hours.
import { COACHES, COACH_IDS } from './coach-art.ts';
import { lamp, medallion } from './coach-view.ts';
import { inQuietHours, requestNotifications, saveCoach, testNudge, type CoachState, type GuardTarget, type NudgeSettings } from './coach-host.ts';
import type { PracticeSnapshot } from './practice.ts';
import { button, dismiss, el, field, input, select, sheet, small, toast, warn } from './ui.ts';

function toggle(text: string, checked: boolean, detail?: string) {
  const box = input('', 'checkbox'); box.checked = checked; box.setAttribute('role', 'switch');
  const node = el('label', 'switch-row', el('span', 'switch-text', el('strong', '', text), detail && small(detail)), el('span', 'switch', box, el('span', 'switch-track'), el('span', 'switch-thumb')));
  return { node, box };
}
/** One line describing the current nudge setup, shown on Practice and in Settings. */
export function nudgeSummary(state: CoachState): string {
  const n = state.nudges;
  if (!n.enabled) return 'Off. Nothing will ping you unless you set it up.';
  if (state.status.paused) return 'Paused after a few ignored nudges. Tap to resume or change them.';
  return [n.evening.on && `Evening guard at ${n.evening.time}`, n.rescue.on && `rescue at ${n.rescue.time}`, n.weekly.on && 'weekly letter']
    .filter(Boolean).join(' · ') || 'On, but every nudge is switched off.';
}

const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function openNudges(snapshot: PracticeSnapshot, state: CoachState, done: () => void) {
  const n: NudgeSettings = structuredClone(state.nudges);
  const coach = COACHES[state.coach];
  const { node: face, coach: figure } = medallion(state.coach, 'calm', 72);
  const intro = el('div', 'nudge-intro', face, el('p', '', `${coach.short} will only speak up when a streak you chose is actually at risk. Never more than ${n.maxPerDay === 1 ? 'once' : 'twice'} a day, never in quiet hours, and never for every commitment.`));

  const master = toggle('Allow nudges', n.enabled, 'Off by default. You can turn everything off here at any time.');
  const permission = el('div', 'nudge-permission');
  const showPermission = (p: CoachState['status']['permission']) => permission.replaceChildren(
    p === 'denied' ? warn('Android notifications are blocked for Examined Human. Allow them in Android Settings → Apps → Examined Human → Notifications.') : '');
  showPermission(state.status.permission);

  // Evening guard
  const evening = toggle('Evening streak guard', n.evening.on, 'One evening nudge, only if a guarded streak is still open that day.');
  const eveningTime = input(n.evening.time, 'time');
  const dayChips = el('div', 'day-chips', ...DAYS.map((d, i) => {
    const chip = button(d, () => { chip.classList.toggle('on'); chip.setAttribute('aria-pressed', String(chip.classList.contains('on'))); }, 'day-chip' + (n.evening.days.includes(i) ? ' on' : ''));
    chip.setAttribute('aria-label', DAY_NAMES[i]); chip.setAttribute('aria-pressed', String(n.evening.days.includes(i))); chip.dataset.day = String(i);
    return chip;
  }));
  const targets: Array<{ key: GuardTarget; name: string; streak: number }> = [
    { key: 'examined', name: 'Examined days', streak: snapshot.examined.streak },
    ...snapshot.commitments.filter(c => c.unit === 'day').map(c => ({ key: c.id as GuardTarget, name: c.name, streak: c.streak })),
  ];
  const guards = targets.map(t => {
    const box = input('', 'checkbox'); box.checked = n.evening.guard.includes(t.key);
    return { key: t.key, box, node: el('label', 'check guard', box, el('span', '', t.name), t.streak ? el('small', 'guard-streak', lamp('ember', 18), String(t.streak)) : '') };
  });
  const guardList = el('div', 'guard-list', small('Guard these streaks'), ...guards.map(g => g.node));

  // Rescue and weekly
  const rescue = toggle('Rescue yesterday', n.rescue.on, 'A morning nudge only when yesterday went unexamined and a streak can still be saved.');
  const rescueTime = input(n.rescue.time, 'time');
  const weekly = toggle('Weekly letter', n.weekly.on, 'One short reflection on the weeks you showed up. Skipped when the week was empty.');
  const weeklyDay = select(DAY_NAMES.map((d, i): [string, string] => [String(i), d]), String(n.weekly.day));
  const weeklyTime = input(n.weekly.time, 'time');

  // Guardrails
  const cap = select([['1', 'At most 1 a day'], ['2', 'At most 2 a day']], String(n.maxPerDay));
  const quietStart = input(n.quiet.start, 'time'), quietEnd = input(n.quiet.end, 'time');
  const voice = select([['rotate', 'Take turns'], ...COACH_IDS.map((id): [string, string] => [id, COACHES[id].name])], n.voice);

  const body = el('div', 'nudge-body stack',
    el('div', 'nudge-group', evening.node, el('div', 'nudge-detail', field('Time', eveningTime), dayChips, guardList)),
    el('div', 'nudge-group', rescue.node, el('div', 'nudge-detail', field('Time', rescueTime))),
    el('div', 'nudge-group', weekly.node, el('div', 'nudge-detail', el('div', 'grid', field('Day', weeklyDay), field('Time', weeklyTime)))),
    el('div', 'nudge-group', el('strong', '', 'Guardrails'),
      el('div', 'grid', field('Daily limit', cap), field('Coach voice', voice)),
      el('div', 'grid', field('Quiet from', quietStart), field('Quiet until', quietEnd)),
      small('Ignore three nudges in a row and they pause themselves. You will see a note here, not another notification.')));
  const sync = () => {
    body.classList.toggle('disabled', !master.box.checked);
    for (const [t, detail] of [[evening, 0], [rescue, 1], [weekly, 2]] as const) body.children[detail].classList.toggle('collapsed', !t.box.checked);
  };
  for (const t of [master, evening, rescue, weekly]) t.box.addEventListener('change', sync);
  master.box.addEventListener('change', async () => {
    if (!master.box.checked) return;
    const next = await requestNotifications();
    showPermission(next.status.permission);
    if (next.status.permission === 'denied') figure.setMood('worried'); else figure.react('hop');
  });
  sync();

  const paused = state.status.paused ? el('div', 'nudge-paused', el('p', '', 'Nudges paused themselves after three went unanswered in a row. No hard feelings.'),
    button('Resume nudges', async () => { await saveCoach({ resume: true }); toast('Nudges resumed'); dismiss(); done(); }, 'primary')) : '';
  const errors = el('div', 'nudge-errors');
  const save = button('Save nudges', async () => {
    const next: NudgeSettings = {
      enabled: master.box.checked, voice: voice.value as NudgeSettings['voice'], maxPerDay: cap.value === '2' ? 2 : 1,
      quiet: { start: quietStart.value || '22:00', end: quietEnd.value || '08:00' },
      evening: { on: evening.box.checked, time: eveningTime.value || '20:30',
        days: Array.from(dayChips.querySelectorAll<HTMLElement>('.day-chip.on')).map(c => Number(c.dataset.day)),
        guard: guards.filter(g => g.box.checked).map(g => g.key) },
      rescue: { on: rescue.box.checked, time: rescueTime.value || '09:30' },
      weekly: { on: weekly.box.checked, day: Number(weeklyDay.value), time: weeklyTime.value || '18:00' },
    };
    const problems: string[] = [];
    const check = (on: boolean, time: string, what: string) => { if (on && inQuietHours(time, next.quiet)) problems.push(`${what} at ${time} falls inside quiet hours.`); };
    check(next.evening.on, next.evening.time, 'The evening guard'); check(next.rescue.on, next.rescue.time, 'The rescue nudge'); check(next.weekly.on, next.weekly.time, 'The weekly letter');
    if (next.evening.on && !next.evening.days.length) problems.push('Pick at least one day for the evening guard.');
    if (next.evening.on && !next.evening.guard.length) problems.push('Pick at least one streak for the evening guard to protect.');
    errors.replaceChildren(...problems.map(warn));
    if (problems.length) { figure.setMood('worried'); errors.scrollIntoView({ block: 'nearest' }); return; }
    await saveCoach({ nudges: next });
    toast(next.enabled ? 'Nudges saved' : 'Nudges off');
    dismiss(); done();
  }, 'primary');
  const preview = button('Preview a nudge', async () => {
    const next = await requestNotifications();
    showPermission(next.status.permission);
    if (next.status.permission === 'granted') { await testNudge('evening'); toast('Sent a preview notification'); }
  }, 'quiet');
  sheet('Nudges', intro, paused, master.node, permission, body, errors, el('div', 'grid', preview, save));
}
