// The coach in Obsidian: a side panel where typed messages become draft entries, opened dashboards and
// answers. It runs the same agent as the Android app. Sure entries are saved to the day's draft at
// once (with Undo), guesses wait on a one-tap card, and "open finance" or "undo" run without a key.
// Provider, model and key live in Settings → Examined Human → Coach.
import { ItemView, type WorkspaceLeaf } from 'obsidian';
import { Agent, type Reply } from '../agent/loop.ts';
import { keyOrigin } from '../agent/settings.ts';
import type { Card, CardOption } from '../agent/tools.ts';
import { obsidianHost, type CoachServices } from './coach-host.ts';
import { CoachKeys, loadCoachSettings } from './coach-store.ts';
import { obsidianTransport } from './coach-transport.ts';

export const COACH_VIEW_TYPE = 'examined-human-coach';
const LOG_LIMIT = 80;

export type CoachViewServices = CoachServices & { readonly manifest: { version: string } };

/** Error text names the Android settings path; Obsidian keeps the coach under the plugin's tab. */
const obsidianWords = (text: string) => text.replace(/Settings → Coach/g, 'Settings → Examined Human → Coach');

export class CoachView extends ItemView {
  private readonly services: CoachViewServices;
  private readonly keys: CoachKeys;
  private agent?: Agent;
  private agentDatabase = '';
  private catalogStale = false;
  private controller?: AbortController;
  private release?: () => void;
  private logEl!: HTMLElement;
  private input!: HTMLTextAreaElement;
  private sendButton!: HTMLButtonElement;
  private stopButton!: HTMLButtonElement;
  /** Saved blocks whose change Undo can still reverse, oldest first. */
  private undoable: HTMLElement[] = [];

  constructor(leaf: WorkspaceLeaf, services: CoachViewServices) {
    super(leaf);
    this.services = services;
    this.keys = new CoachKeys(services.app);
  }

  getViewType(): string { return COACH_VIEW_TYPE; }
  getDisplayText(): string { return 'Coach'; }
  getIcon(): string { return 'message-circle'; }

  async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass('eh-coach-view');
    this.logEl = root.createDiv({ cls: 'eh-coach-log', attr: { role: 'log', 'aria-live': 'polite' } });
    this.intro();
    const form = root.createEl('form', { cls: 'eh-coach-form' });
    this.input = form.createEl('textarea', {
      cls: 'eh-coach-input',
      attr: { 'aria-label': 'Message the coach', placeholder: 'Log, open or ask…', rows: '2', maxlength: '2000', enterkeyhint: 'send' },
    });
    this.sendButton = form.createEl('button', { cls: 'mod-cta', text: 'Send', attr: { type: 'submit' } });
    this.stopButton = form.createEl('button', { text: 'Stop', attr: { type: 'button' } });
    this.stopButton.hidden = true;
    this.stopButton.addEventListener('click', () => this.controller?.abort());
    form.addEventListener('submit', event => {
      event.preventDefault();
      const text = this.input.value;
      if (!text.trim() || this.controller) return;
      this.input.value = '';
      void this.submit(text);
    });
    this.input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); form.requestSubmit(); }
    });
    // Names may have changed outside the coach; the next message reads the catalog again.
    this.release = this.services.watchSourceUpdates(() => { this.catalogStale = true; }, () => null);
  }

  async onClose(): Promise<void> {
    this.controller?.abort();
    this.release?.();
    this.release = undefined;
  }

  /** Puts the cursor in the message box. */
  focusInput(): void { this.input?.focus(); }

  private intro() {
    const settings = loadCoachSettings(this.app);
    const ready = !!this.keys.get(keyOrigin(settings.config));
    const box = this.logEl.createDiv({ cls: 'eh-coach-intro' });
    box.createEl('p', { text: 'Tell the coach what you did, in your own words: “worked on the acme job 11 to 3”, “squats 3x5 at 100kg”, “paid 12.50 for lunch”. It saves to the day’s draft; nothing is final until you validate the day.' });
    if (!ready) {
      box.createEl('p', { cls: 'eh-coach-muted', text: 'Logging by typing needs an API key from a provider. “open finance” and “undo” work without one.' });
      this.settingsButton(box);
    }
  }

  private settingsButton(parent: HTMLElement) {
    const button = parent.createEl('button', { text: 'Open coach settings' });
    button.addEventListener('click', () => {
      if (!this.services.openPluginSettings()) button.replaceWith(createSpan({ cls: 'eh-coach-muted', text: 'Open Settings → Examined Human → Coach.' }));
    });
  }

  private prepare(): Agent {
    const settings = loadCoachSettings(this.app);
    const origin = keyOrigin(settings.config);
    const transport = origin && this.keys.get(origin) ? obsidianTransport(candidate => this.keys.get(candidate)) : undefined;
    const options = {
      config: settings.config, transport, askData: settings.askData, shareNames: settings.shareNames, dashboards: false, stream: false,
    };
    const database = this.services.settings.databasePath;
    if (!this.agent || this.agentDatabase !== database) {
      // Another database means another catalog and another undo history.
      this.agent = new Agent({ ...options, host: obsidianHost(this.services), version: this.services.manifest.version });
      this.agentDatabase = database;
      this.undoable.forEach(block => this.retire(block));
      this.undoable = [];
      this.catalogStale = false;
    } else {
      this.agent.configure(options);
      if (this.catalogStale) { this.agent.refreshCatalog(); this.catalogStale = false; }
    }
    return this.agent;
  }

  private add<T extends HTMLElement>(node: T): T {
    this.logEl.append(node);
    while (this.logEl.childElementCount > LOG_LIMIT) this.logEl.firstElementChild?.remove();
    this.logEl.scrollTop = this.logEl.scrollHeight;
    return node;
  }

  private setBusy(busy: boolean) {
    this.sendButton.hidden = busy;
    this.stopButton.hidden = !busy;
    this.contentEl.toggleClass('is-busy', busy);
    this.logEl.querySelectorAll<HTMLButtonElement>('.eh-coach-card:not(.is-done) button, .eh-coach-undo').forEach(control => { control.disabled = busy; });
    if (!busy) this.syncUndo();
  }

  private retire(block: HTMLElement) {
    block.addClass('is-undone');
    block.querySelector('.eh-coach-undo')?.remove();
  }

  /** Only the newest saved change can be undone; older ones become available as newer ones are undone. */
  private syncUndo() {
    const depth = this.agent?.undoDepth ?? 0;
    while (this.undoable.length > depth) this.retire(this.undoable.pop()!);
    this.undoable.forEach((block, index) => {
      const control = block.querySelector<HTMLButtonElement>('.eh-coach-undo');
      if (control) control.disabled = index !== this.undoable.length - 1;
    });
  }

  private async run(work: (agent: Agent, signal: AbortSignal) => Promise<Reply>, pending?: HTMLElement): Promise<Reply | undefined> {
    if (this.controller) return undefined;
    const controller = new AbortController();
    this.controller = controller;
    this.setBusy(true);
    try {
      const reply = await work(this.prepare(), controller.signal);
      this.render(reply, pending);
      return reply;
    } catch (error) {
      pending?.remove();
      this.error(error instanceof Error ? error.message : String(error));
      return undefined;
    } finally {
      this.controller = undefined;
      this.setBusy(false);
    }
  }

  private async submit(text: string) {
    const message = text.trim();
    if (!message) return;
    this.add(createEl('p', { cls: 'eh-coach-msg from-you', text: message }));
    const pending = this.add(createEl('p', { cls: 'eh-coach-msg from-coach is-pending', text: '…' }));
    await this.run((agent, signal) => agent.send(message, {
      signal,
      onText: shown => { pending.setText(shown); pending.removeClass('is-pending'); },
    }), pending);
    this.input.focus();
  }

  private render(reply: Reply, pending?: HTMLElement) {
    const text = reply.text.trim();
    if (pending) {
      if (text) { pending.setText(text); pending.removeClass('is-pending'); }
      else pending.remove();
    } else if (text) this.add(createEl('p', { cls: 'eh-coach-msg from-coach', text }));
    if (reply.saved?.summary.length) {
      const block = createDiv({ cls: 'eh-coach-saved' });
      block.createEl('strong', { text: 'Saved to the draft' });
      const list = block.createEl('ul');
      for (const line of reply.saved.summary) list.createEl('li', { text: line });
      const undo = block.createEl('button', { cls: 'eh-coach-undo', text: 'Undo' });
      undo.addEventListener('click', () => { void this.run(agent => agent.undo()); });
      this.undoable.push(this.add(block));
    }
    for (const note of reply.notes) this.add(createEl('p', { cls: 'eh-coach-note', text: note }));
    for (const card of reply.cards) this.add(this.cardView(card));
    if (reply.error) this.error(reply.error);
  }

  private error(message: string) {
    const box = this.add(createDiv({ cls: 'eh-coach-error' }));
    box.createEl('p', { text: obsidianWords(message) });
    if (/Settings → Coach/.test(message)) this.settingsButton(box);
  }

  private cardView(card: Card): HTMLElement {
    const view = createDiv({ cls: 'eh-coach-card' });
    view.createEl('strong', { text: card.title });
    if (card.detail) view.createEl('p', { text: card.detail });
    let remember: HTMLInputElement | undefined;
    if (card.alias) {
      const label = view.createEl('label', { cls: 'eh-coach-remember' });
      remember = label.createEl('input', { type: 'checkbox' });
      remember.checked = true;
      label.appendText(` Remember “${card.alias.phrase}” for next time`);
    }
    const options = view.createDiv({ cls: 'eh-coach-card-options' });
    const ordered = [...card.options].sort((a, b) => Number(!!b.primary) - Number(!!a.primary));
    for (const option of ordered) {
      const button = options.createEl('button', { text: option.label, cls: option.primary ? 'mod-cta' : '' });
      button.addEventListener('click', () => {
        if (this.controller) return;
        view.addClass('is-done');
        view.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input').forEach(control => { control.disabled = true; });
        options.replaceChildren(createSpan({ cls: 'eh-coach-chosen', text: option.label }));
        void this.choose(card, option, remember?.checked ?? false);
      });
    }
    return view;
  }

  private choose(card: Card, option: CardOption, remember: boolean) {
    return this.run(agent => agent.choose(card, option, { remember }));
  }
}
