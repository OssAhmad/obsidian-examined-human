// The coach as a floating button in the bottom-right corner. Tap it for a thought; the first one
// speaks to today's streak, like the widget, and "Another thought" draws from the coach's maxims.
// It stays out of the way: hidden on Practice (the coach is already there), behind sheets and while typing.
import { COACHES, type CoachId } from './coach-art.ts';
import { maxim, pickLine, situationFor } from './coach-lines.ts';
import { coachColors, coachFigure, reducedMotion, typewrite, type CoachHandle } from './coach-view.ts';
import type { PracticeSnapshot } from './practice.ts';
import { mountCoachChat } from './coach-chat.ts';
import type { CoachAgent } from './agent-host.ts';

interface Options {
  /** Today's streaks, for the first line of the day. */
  snapshot: () => Promise<PracticeSnapshot>;
  /** Opens Practice, where streaks, nudges and the guide choice live. */
  practice: () => void;
  /** Logs, opens screens and answers questions from typed messages. */
  coach: CoachAgent;
  /** Opens Settings → Coach. */
  settings: () => void;
}
export interface Dock {
  setCoach(id: CoachId): void;
  setVisible(visible: boolean): void;
  /** Closes the thought; true when it was open (the back button uses this). */
  close(): boolean;
  /** Opens the panel and sends a message, as if typed. */
  ask(text: string): void;
  /** Opens the panel with the message box ready, holding `text` unsent (widget, shortcut, Share). */
  compose(text?: string): void;
  /** Whether the panel is open. */
  readonly isOpen: boolean;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};

export function mountCoachDock(root: HTMLElement, options: Options): Dock {
  let coach: CoachId | null = null, visible = false, open = false, last = '', closing = 0;
  /** A quick-capture request that arrived before the coach was known. */
  let waiting: string | undefined;
  let fabFigure: CoachHandle | undefined, popFigure: CoachHandle | undefined;

  const fab = el('button', 'coach-fab');
  fab.type = 'button';
  fab.setAttribute('aria-expanded', 'false');
  fab.setAttribute('aria-controls', 'coach-pop');
  const face = el('span', 'coach-fab-face');
  fab.append(face);

  const pop = el('section', 'coach-pop');
  pop.id = 'coach-pop';
  pop.setAttribute('role', 'dialog');
  pop.hidden = true;
  const portrait = el('span', 'coach-pop-face');
  const name = el('strong', 'coach-pop-name');
  name.id = 'coach-pop-name';
  pop.setAttribute('aria-labelledby', name.id);
  const role = el('small', 'coach-pop-role');
  const dismiss = el('button', 'coach-pop-close', '×');
  dismiss.type = 'button';
  dismiss.setAttribute('aria-label', 'Close');
  const line = el('p', 'coach-pop-line');
  line.setAttribute('aria-live', 'polite');
  const another = el('button', 'coach-pop-more', 'Another thought');
  another.type = 'button';
  const streaks = el('button', 'coach-pop-link', 'Streaks and guides');
  streaks.type = 'button';
  const head = el('div', 'coach-pop-head');
  const who = el('div', 'coach-pop-who');
  who.append(name, role);
  head.append(portrait, who, dismiss);
  const actions = el('div', 'coach-pop-actions');
  actions.append(another, streaks);
  pop.append(head, line, actions);
  root.append(pop, fab);
  const chat = mountCoachChat(pop, options.coach, {
    collapse: () => { hide(); },
    settings: () => { hide(); options.settings(); },
  });

  function paint(id: CoachId) {
    coachColors(root, id);
    fabFigure = coachFigure(id, 'calm', 52);
    face.replaceChildren(fabFigure.node);
    popFigure = coachFigure(id, 'calm', 46);
    portrait.replaceChildren(popFigure.node);
    name.textContent = COACHES[id].name;
    role.textContent = COACHES[id].title;
    fab.setAttribute('aria-label', 'A thought from ' + COACHES[id].short);
  }
  function sync() {
    root.hidden = !visible || !coach;
    document.body.classList.toggle('has-coach', !root.hidden);
  }
  function say(text: string, mood?: Parameters<CoachHandle['setMood']>[0]) {
    last = text;
    if (mood) popFigure?.setMood(mood);
    popFigure?.talk(typewrite(line, text));
  }
  async function show() {
    if (!coach || open) return;
    open = true;
    clearTimeout(closing);
    pop.hidden = false;
    pop.classList.remove('leaving');
    root.classList.add('is-open');
    fab.setAttribute('aria-expanded', 'true');
    fabFigure?.react('hop');
    line.textContent = '…';
    chat.focus();
    const id = coach;
    try {
      const snapshot = await options.snapshot();
      if (!open || coach !== id) return;
      const { situation, vars } = situationFor(snapshot);
      const today = pickLine(id, situation, snapshot.today, vars);
      say(today.text, today.mood);
    } catch {
      if (open && coach === id) say(maxim(id, last));
    }
  }
  function hide(): boolean {
    if (!open) return false;
    open = false;
    root.classList.remove('is-open');
    fab.setAttribute('aria-expanded', 'false');
    pop.classList.add('leaving');
    closing = window.setTimeout(() => { pop.hidden = true; pop.classList.remove('leaving'); }, reducedMotion() ? 0 : 150);
    return true;
  }

  fab.addEventListener('click', () => { if (open) hide(); else void show(); });
  dismiss.addEventListener('click', () => { hide(); fab.focus(); });
  another.addEventListener('click', () => {
    if (!coach) return;
    popFigure?.react('nod');
    say(maxim(coach, last));
  });
  streaks.addEventListener('click', () => { hide(); options.practice(); });
  document.addEventListener('pointerdown', event => {
    if (open && !root.contains(event.target as Node)) hide();
  });
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && hide()) { event.stopPropagation(); fab.focus(); }
  });
  // Out of the way while typing in the page; the keyboard takes that corner.
  document.addEventListener('focusin', event => {
    const target = event.target as HTMLElement;
    root.classList.toggle('is-typing', !root.contains(target) && target.matches('input:not([type=checkbox]):not([type=radio]),textarea,select'));
  });
  document.addEventListener('focusout', () => root.classList.remove('is-typing'));

  return {
    setCoach(id) {
      if (id !== coach) {
        coach = id;
        hide();
        paint(id);
        sync();
      }
      if (waiting !== undefined) { const text = waiting; waiting = undefined; this.compose(text); }
    },
    setVisible(next) {
      if (!next) hide();
      visible = next;
      sync();
      if (next && coach && waiting !== undefined) { const text = waiting; waiting = undefined; this.compose(text); }
    },
    close: hide,
    ask(text) {
      if (!coach || !visible) return;
      void show();
      chat.send(text);
    },
    compose(text = '') {
      if (!coach || !visible) { waiting = text; return; }
      void show();
      chat.compose(text);
    },
    get isOpen() { return open; },
  };
}
