// The coach's link to the Android app. Drafts are saved through the app's own save queue (the screen
// shows them at once, the file is written in the background), screens open through its navigation,
// and provider requests go through native code, which holds the API key. The page never sees a key.
import { host as native, openStream, type Session } from './bridge.ts';
import { Agent, HttpError, type Reply, type Transport } from '../../src/agent/loop.ts';
import { ANTHROPIC_VERSION, presetFor, type ProviderConfig } from '../../src/agent/providers.ts';
import { keyOrigin, readCoachSettings, type CoachSettings } from '../../src/agent/settings.ts';
import type { AgentHost, DashboardResult, OpenRequest } from '../../src/agent/host.ts';
import type { Card, CardOption } from '../../src/agent/tools.ts';
import type { Edit } from './model.ts';
import { today } from './ui.ts';

declare const __EH_APP_VERSION__: string;

/** Everything here stays on the phone; only the API key is stored natively. */
export type { CoachSettings } from '../../src/agent/settings.ts';
export { keyOrigin } from '../../src/agent/settings.ts';
const STORE = 'eh.coach.agent.1';

export function coachSettings(): CoachSettings {
  try { return readCoachSettings(JSON.parse(localStorage.getItem(STORE) ?? 'null')); }
  catch { return readCoachSettings(null); }
}

export function saveCoachSettings(value: CoachSettings) { localStorage.setItem(STORE, JSON.stringify(value)); }

/** Which origins have a saved key, each with its last four characters. */
export async function savedKeys(): Promise<Record<string, string>> {
  return (await native<{ keys: Record<string, string> }>('agent-state')).keys;
}
/** Opens the native key dialog; resolves with the new key list, or rejects when cancelled. */
export async function askForKey(config: ProviderConfig): Promise<Record<string, string>> {
  const origin = keyOrigin(config);
  if (!origin) throw new Error('Enter an https address for the provider first.');
  return (await native<{ keys: Record<string, string> }>('agent-key', { baseUrl: origin, label: presetFor(config.preset).label,
    theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark' })).keys;
}
export async function forgetKey(origin?: string): Promise<Record<string, string>> {
  return (await native<{ keys: Record<string, string> }>('agent-forget', { baseUrl: origin ?? '' })).keys;
}

/** Native code posts each SSE payload back by stream number; the key is added there, never here. */
const nativeTransport: Transport = {
  async send(request, onData, signal) {
    const { stream, close } = openStream(onData);
    const abort = () => { void native('agent-cancel', { stream }).catch(() => { /* already finished */ }); };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const done = await native<{ status: number; body?: string }>('agent-send', {
        stream, url: request.url, body: request.body, dialect: request.dialect, sse: request.stream, version: ANTHROPIC_VERSION,
      });
      if (done.status < 200 || done.status > 299) throw new HttpError(done.status, done.body ?? '');
    } finally {
      signal?.removeEventListener('abort', abort);
      close();
    }
  },
};

/** What the coach may do in the app. */
export interface CoachApp {
  session(): Session | undefined;
  /** The day on screen when Daily Assessment is open. */
  focusDay(): string | undefined;
  /** The screen's title, for the model's context line. */
  screen(): string;
  /** Saves like a manual edit: waits for any running save, then shows the change at once. */
  save(edit: Edit): Promise<void>;
  open(request: OpenRequest): Promise<void>;
  showDashboard(code: string): Promise<DashboardResult>;
}

const pad = (value: number) => String(value).padStart(2, '0');

function androidHost(app: CoachApp): AgentHost {
  const session = () => {
    const active = app.session();
    if (!active) throw new Error('Open a database first.');
    return active;
  };
  return {
    today: () => today(),
    now: () => { const now = new Date(); return pad(now.getHours()) + ':' + pad(now.getMinutes()); },
    focusDay: () => app.focusDay(),
    screen: () => app.screen(),
    catalog: () => session().query('agentCatalog'),
    day: date => session().query('agentDay', date),
    append: (date, entries) => app.save({ kind: 'snippet', entryDate: date,
      entries: entries.map(entry => ({ section: entry.section, lines: [...entry.lines] })) }),
    removeRow: (date, section, key) => app.save({ kind: 'row', section, key, line: null, entryDate: date }),
    // The draft keeps metrics as one set, so unchanged values are sent again with the new ones.
    setMetrics: async (date, values) => {
      const current = (await session().query('agentDay', date)).metrics;
      const merged = { ...current };
      for (const [key, value] of Object.entries(values)) if (value !== undefined) merged[key as keyof typeof merged] = value;
      await app.save({ kind: 'metrics', entryDate: date, values: merged });
    },
    open: request => app.open(request),
    showDashboard: code => app.showDashboard(code),
    sql: async query => {
      const result = await session().query('agentSql', query);
      return { columns: result.columns, rows: result.rows, truncated: result.truncated };
    },
    admin: commands => app.save({ kind: 'admin', commands: [...commands] }),
  };
}

/** One coach per app run. The conversation lives in memory only and ends when the app closes. */
export class CoachAgent {
  private agent?: Agent;
  private readonly app: CoachApp;
  private keys?: Record<string, string>;
  private session?: Session;
  /** The file as the coach last left it; any other change refreshes its catalog. */
  private checksum = '';
  private controller?: AbortController;

  constructor(app: CoachApp) { this.app = app; }

  get busy() { return !!this.controller; }
  /** How many of the coach's saved changes Undo can still reverse. */
  get undoDepth() { return this.agent?.undoDepth ?? 0; }

  /** A key was added or removed in Settings. */
  setKeys(keys: Record<string, string>) { this.keys = keys; }

  /** Whether a key is saved for the configured provider. */
  async ready(): Promise<boolean> {
    try { this.keys ??= await savedKeys(); } catch { this.keys = {}; }
    return !!this.keys[keyOrigin(coachSettings().config)];
  }

  private async prepare(): Promise<Agent> {
    const settings = coachSettings();
    const transport = await this.ready() ? nativeTransport : undefined;
    const options = { config: settings.config, transport, askData: settings.askData, shareNames: settings.shareNames, dashboards: settings.dashboards };
    const active = this.app.session();
    if (!this.agent || active !== this.session) {
      this.agent = new Agent({ ...options, host: androidHost(this.app), version: typeof __EH_APP_VERSION__ === 'undefined' ? 'test' : __EH_APP_VERSION__ });
      this.session = active;
      this.checksum = active?.checksum ?? '';
    } else {
      this.agent.configure(options);
      if (active && active.checksum !== this.checksum) this.agent.refreshCatalog();
    }
    return this.agent;
  }

  private async run(work: (agent: Agent, signal: AbortSignal) => Promise<Reply>): Promise<Reply> {
    if (this.controller) throw new Error('The coach is still answering.');
    const controller = new AbortController();
    this.controller = controller;
    try {
      return await work(await this.prepare(), controller.signal);
    } finally {
      this.controller = undefined;
      this.checksum = this.app.session()?.checksum ?? '';
    }
  }

  send(message: string, onText?: (text: string) => void) {
    return this.run((agent, signal) => agent.send(message, { onText, signal }));
  }
  choose(card: Card, option: CardOption, remember: boolean) {
    return this.run(agent => agent.choose(card, option, { remember }));
  }
  undo() { return this.run(agent => agent.undo()); }
  stop() { this.controller?.abort(); }
  /** Forgets the conversation; saved entries stay. */
  reset() { this.agent?.reset(); }
}
