// Typing to the coach, inside the floating coach's panel. One message usually becomes one model call:
// sure entries are saved to the day's draft at once (with Undo), guesses wait on a one-tap card, and
// "open finance" or "undo" run on the phone without the network. Setup lives in Settings → Coach.
import type { CoachAgent } from './agent-host.ts';
import type { Reply } from '../../src/agent/loop.ts';
import type { Card, CardOption } from '../../src/agent/tools.ts';

interface Hooks {
  /** Hides the panel so a screen the coach opened can be seen. */
  collapse(): void;
  /** Opens Settings, where the provider and key are chosen. */
  settings(): void;
}
export interface CoachChat {
  /** Puts the cursor in the message box when the coach can answer. */
  focus(): void;
  /** Sends text from outside the panel, as if typed. */
  send(text: string): void;
  /** Puts text in the message box, unsent, and focuses it (quick capture and shared text). */
  compose(text: string): void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};
const button = (text: string, cls: string, action: () => void) => {
  const node = el('button', cls, text);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
};
/** Keeps the transcript short: it is only for this sitting. */
const LOG_LIMIT = 60;

export function mountCoachChat(root: HTMLElement, coach: CoachAgent, hooks: Hooks): CoachChat {
  const log = el('div', 'coach-chat-log');
  log.setAttribute('role', 'log');
  log.setAttribute('aria-live', 'polite');
  log.hidden = true;
  const form = el('form', 'coach-chat-form');
  const input = el('textarea', 'coach-chat-input');
  input.rows = 1;
  input.maxLength = 2000;
  input.setAttribute('enterkeyhint', 'send');
  input.setAttribute('aria-label', 'Message the coach');
  input.placeholder = 'Log, open or ask…';
  input.spellcheck = true;
  const send = el('button', 'coach-chat-send');
  send.type = 'submit';
  send.setAttribute('aria-label', 'Send');
  send.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l15-7-5 15-3-6z" fill="currentColor"/></svg>';
  const stop = button('Stop', 'coach-chat-stop', () => coach.stop());
  stop.hidden = true;
  form.append(input, send, stop);
  root.append(log, form);

  /** Saved blocks whose changes Undo can still reverse, oldest first. */
  const undoable: HTMLElement[] = [];

  function add(node: HTMLElement) {
    log.hidden = false;
    root.classList.add('has-chat');
    log.append(node);
    while (log.childElementCount > LOG_LIMIT) log.firstElementChild?.remove();
    node.scrollIntoView({ block: 'nearest' });
    log.scrollTop = log.scrollHeight;
    return node;
  }
  function size() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 120) + 'px';
  }
  function setBusy(busy: boolean) {
    send.hidden = busy;
    stop.hidden = !busy;
    form.classList.toggle('is-busy', busy);
    if (busy) log.querySelectorAll<HTMLButtonElement>('.coach-card button,.coach-undo').forEach(control => { control.disabled = true; });
    if (!busy) syncUndo();
  }
  /** Only the newest saved change can be undone; older ones become available as newer ones are undone. */
  function syncUndo() {
    while (undoable.length > coach.undoDepth) {
      const block = undoable.pop()!;
      block.classList.add('is-undone');
      block.querySelector('.coach-undo')?.remove();
    }
    undoable.forEach((block, i) => {
      const control = block.querySelector<HTMLButtonElement>('.coach-undo');
      if (control) control.disabled = i !== undoable.length - 1;
    });
    log.querySelectorAll<HTMLButtonElement>('.coach-card:not(.is-done) button').forEach(control => { control.disabled = false; });
  }

  function render(reply: Reply, pending?: HTMLElement) {
    const text = reply.text.trim();
    if (pending) {
      if (text) { pending.textContent = text; pending.classList.remove('is-pending'); }
      else pending.remove();
    } else if (text) add(el('p', 'coach-msg from-coach', text));
    if (reply.saved?.summary.length) {
      const block = el('div', 'coach-saved');
      block.append(el('strong', '', 'Saved to the draft'));
      const list = el('ul');
      for (const line of reply.saved.summary) list.append(el('li', '', line));
      block.append(list);
      block.append(button('Undo', 'coach-undo', () => { void act(() => coach.undo()); }));
      undoable.push(add(block));
    }
    for (const note of reply.notes) add(el('p', 'coach-note', note));
    for (const card of reply.cards) add(cardView(card));
    if (reply.error) {
      const box = el('div', 'coach-error');
      box.append(el('p', '', reply.error));
      if (/Settings → Coach/.test(reply.error)) box.append(button('Open Settings', 'coach-link', () => hooks.settings()));
      add(box);
    }
  }

  function cardView(card: Card) {
    const view = el('div', 'coach-card');
    view.append(el('strong', '', card.title));
    if (card.detail) view.append(el('p', '', card.detail));
    let remember: HTMLInputElement | undefined;
    if (card.alias) {
      const label = el('label', 'coach-remember');
      remember = el('input');
      remember.type = 'checkbox';
      remember.checked = true;
      label.append(remember, document.createTextNode(` Remember “${card.alias.phrase}” for next time`));
      view.append(label);
    }
    const options = el('div', 'coach-card-options');
    const ordered = [...card.options].sort((a, b) => Number(!!b.primary) - Number(!!a.primary));
    for (const option of ordered) {
      options.append(button(option.label, option.primary ? 'is-primary' : '', () => {
        view.classList.add('is-done');
        view.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button,input').forEach(control => { control.disabled = true; });
        view.querySelector('.coach-card-options')?.replaceChildren(el('span', 'coach-chosen', option.label));
        void choose(card, option, remember?.checked ?? false);
      }));
    }
    view.append(options);
    return view;
  }

  async function act(work: () => Promise<Reply>, pending?: HTMLElement) {
    setBusy(true);
    try {
      const reply = await work();
      render(reply, pending);
      return reply;
    } catch (error) {
      pending?.remove();
      add(el('div', 'coach-error', error instanceof Error ? error.message : String(error)));
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  function choose(card: Card, option: CardOption, remember: boolean) {
    return act(() => coach.choose(card, option, remember));
  }

  async function submit(text: string) {
    const message = text.trim();
    if (!message || coach.busy) return;
    add(el('p', 'coach-msg from-you', message));
    const pending = add(el('p', 'coach-msg from-coach is-pending', '…'));
    const reply = await act(() => coach.send(message, shown => {
      pending.textContent = shown;
      pending.classList.remove('is-pending');
    }), pending);
    // A message that only opened a screen steps aside so the screen can be seen.
    if (reply && !reply.error && !reply.cards.length && !reply.saved && !reply.text.trim()
      && reply.notes.length && reply.notes.every(note => note.startsWith('Opened '))) hooks.collapse();
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const text = input.value;
    if (!text.trim() || coach.busy) return;
    input.value = '';
    size();
    void submit(text);
  });
  input.addEventListener('input', size);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); form.requestSubmit(); }
  });

  return {
    focus() { void coach.ready().then(on => { if (on) input.focus({ preventScroll: true }); }); },
    send(text) { void submit(text); },
    compose(text) {
      if (text) input.value = text;
      size();
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
    },
  };
}
