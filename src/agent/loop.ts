// The coach's loop. One message usually costs one model call: the model answers with tool calls,
// the app resolves names and times in code, saves every sure row of that step in one draft save
// per day, and composes the reply itself. The model is called again only to read data back or to
// fix a call that failed. Guesses, choices, deletions and catalog changes wait on a card.
import { McpServer } from './mcp.ts';
import {
  Accumulator, buildRequest, describeHttpError, presetFor,
  type Completion, type Dialect, type ProviderConfig, type Turn, type Usage, type WireTool,
} from './providers.ts';
import { extractToolCalls, hasToolMarkup, stripThinking } from './tool-text.ts';
import { parseLooseJson } from './loose-json.ts';
import { describeDay, resolveDate } from './when.ts';
import {
  aliasCommand, callOrder, squashRow, toolsFor,
  type Card, type CardOption, type Effect, type MetricValues, type StagedRow, type ToolContext,
} from './tools.ts';
import { contextLine, systemPrompt } from './prompt.ts';
import { matchLocal, type LocalAction } from './local.ts';
import { withOwner } from './rows.ts';
import { SCREEN_TITLES, type AgentCatalog, type AgentHost, type DailySection, type DayView } from './host.ts';

export interface TransportRequest { url: string; body: string; dialect: Dialect; stream: boolean }
export class HttpError extends Error {
  readonly status: number;
  readonly body: string;
  constructor(status: number, body: string) {
    super(`HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}
export interface Transport {
  /** Sends one request. Streamed replies pass each SSE data payload to onData; others pass the whole body once. */
  send(request: TransportRequest, onData: (payload: string) => void, signal?: AbortSignal): Promise<void>;
}

export interface AgentOptions {
  config: ProviderConfig;
  /** Missing until the person adds a key; local commands still work. */
  transport?: Transport;
  host: AgentHost;
  /** Lets the model run read-only SQL over validated history. */
  askData: boolean;
  /** Sends catalog names in the system prompt. */
  shareNames: boolean;
  dashboards: boolean;
  stream?: boolean;
  maxSteps?: number;
  version?: string;
}

export interface SavedChange {
  id: string;
  summary: string[];
  rows: Array<{ date: string; section: DailySection; line: string }>;
  metrics: Array<{ date: string; previous: MetricValues }>;
}

export interface Reply {
  /** The model's own words, if it wrote any. */
  text: string;
  /** Rows and metrics saved to drafts by this reply; undo() reverses the latest. */
  saved?: SavedChange;
  /** Decisions for the person. */
  cards: Card[];
  /** Short lines about what else happened: screens opened, entries already there, undo results. */
  notes: string[];
  error?: string;
  stats: { steps: number; ms: number; usage: Usage; local: boolean };
}

class Stop extends Error {}
const ZERO: Usage = { input: 0, output: 0, cached: 0 };
const addUsage = (a: Usage, b: Usage): Usage => ({ input: a.input + b.input, output: a.output + b.output, cached: a.cached + b.cached });
let changeCount = 0;
const changeId = () => `change-${Date.now().toString(36)}-${++changeCount}`;
const TRANSIENT = new Set([408, 409, 425, 429, 500, 502, 503, 504, 520, 522, 524, 529]);
const HISTORY_TURNS = 40;
const TOOL_TEXT_LIMIT = 6000;

// Plain timers on purpose: the agent also runs in Node tests and in the Android page, outside Obsidian's windows.
const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(new Stop());
  const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
  const abort = () => { clearTimeout(timer); reject(new Stop()); };
  signal?.addEventListener('abort', abort, { once: true });
});

interface StepResult { id: string; text: string; isError: boolean; kind: 'read' | 'write' | 'card' | 'open' | 'error' | 'note'; rejected?: boolean }

export class Agent {
  private turns: Turn[] = [];
  private undoStack: SavedChange[] = [];
  private catalogCache?: Promise<AgentCatalog>;
  private system?: string;
  private server!: McpServer<ToolContext>;
  private wireTools!: WireTool[];
  private busy = false;
  private options: AgentOptions;

  constructor(options: AgentOptions) {
    this.options = options;
    this.setup();
  }

  private setup() {
    const tools = toolsFor(this.options);
    this.server = new McpServer({ name: 'examined-human-coach', version: this.options.version ?? '0.2.5' }, tools);
    this.wireTools = tools.map(tool => ({ name: tool.name, description: tool.description, parameters: tool.inputSchema }));
    this.system = undefined;
  }

  /** New provider, key or privacy choices. The conversation is kept unless the tools changed. */
  configure(options: Partial<AgentOptions>) {
    const reset = ['askData', 'shareNames', 'dashboards'].some(key => key in options && (options as Record<string, unknown>)[key] !== (this.options as unknown as Record<string, unknown>)[key]);
    const dialect = options.config && presetFor(options.config.preset).dialect !== presetFor(this.options.config.preset).dialect;
    this.options = { ...this.options, ...options };
    if (reset || dialect) { this.setup(); this.turns = []; }
  }

  /** Forgets the conversation; saved entries stay. */
  reset() { this.turns = []; this.system = undefined; }
  /** The catalog changed outside the coach. */
  refreshCatalog() { this.catalogCache = undefined; this.system = undefined; }
  get canUndo() { return this.undoStack.length > 0; }
  /** How many saved changes undo() can still reverse, newest last. */
  get undoDepth() { return this.undoStack.length; }
  get history(): readonly Turn[] { return this.turns; }
  /** The MCP server with this session's tools, for external clients. */
  get mcp() { return this.server; }

  private catalog() {
    this.catalogCache ??= this.options.host.catalog();
    this.catalogCache.catch(() => { this.catalogCache = undefined; });
    return this.catalogCache;
  }

  private async context(): Promise<ToolContext> {
    const host = this.options.host;
    const catalog = await this.catalog();
    const today = host.today();
    const focusDay = host.focusDay?.();
    const days = new Map<string, Promise<DayView>>();
    return {
      host, catalog, today, now: host.now(), focus: focusDay && focusDay <= today ? focusDay : today, staged: [], askData: this.options.askData,
      day(date) {
        let view = days.get(date);
        if (!view) {
          view = host.day(date);
          days.set(date, view);
          view.catch(() => days.delete(date));
        }
        return view;
      },
      forget: () => days.clear(),
    };
  }

  /** Handles one message from the person. */
  async send(message: string, hooks: { onText?: (text: string) => void; signal?: AbortSignal } = {}): Promise<Reply> {
    if (this.busy) throw new Error('The coach is still working on the previous message.');
    this.busy = true;
    const started = Date.now();
    const reply: Reply = { text: '', cards: [], notes: [], stats: { steps: 0, ms: 0, usage: ZERO, local: false } };
    const mark = this.turns.length;
    try {
      const text = message.trim();
      if (!text) return reply;
      let context = await this.context();
      const local = matchLocal(text, context.today, this.options.host.screens);
      if (local) {
        reply.stats.local = true;
        await this.runLocal(local, reply);
        this.turns.push({ role: 'user', text }, { role: 'assistant', text: [...reply.notes, ...(reply.saved?.summary ?? [])].join('\n') || 'Done.' });
        return reply;
      }
      const transport = this.options.transport;
      if (!transport) {
        reply.error = 'Add an API key in Settings → Coach to log by typing. Commands like "open finance" and "undo" work without one.';
        return reply;
      }
      this.system ??= systemPrompt(context.catalog, this.options);
      this.turns.push({ role: 'user', text, context: contextLine({ ...context, screen: this.options.host.screen?.() }) });
      const saved: SavedChange = { id: changeId(), summary: [], rows: [], metrics: [] };
      const done = new Set<string>();
      let invalid = 0;
      let finished = false;
      const maxSteps = this.options.maxSteps ?? 6;
      while (reply.stats.steps < maxSteps) {
        reply.stats.steps++;
        const completion = await this.complete(hooks);
        reply.stats.usage = addUsage(reply.stats.usage, completion.usage);
        if (completion.finish === 'refusal') {
          this.turns.length = mark;
          reply.error = 'The model declined this request. Try wording it differently.';
          return reply;
        }
        let calls = completion.calls;
        let said = stripThinking(completion.text).trim();
        let raw: unknown = completion.raw;
        if (!calls.length) {
          const found = extractToolCalls(completion.text, this.server.names());
          if (found.calls.length) {
            calls = found.calls.map((call, index) => ({ id: `text_${reply.stats.steps}_${index + 1}`, name: call.name, args: typeof call.args === 'string' ? call.args : JSON.stringify(call.args ?? {}) }));
            said = found.text;
            raw = undefined;
          }
        }
        const dialect = presetFor(this.options.config.preset).dialect;
        this.turns.push({ role: 'assistant', text: raw === undefined ? '' : completion.text, calls, raw, dialect });
        if (!calls.length) {
          reply.text = said;
          finished = true;
          break;
        }
        if (said && !reply.text) reply.text = said;
        const truncated = completion.finish === 'length' || completion.finish === 'max_tokens';
        const results = await this.runStep(calls, truncated, context, done, saved, reply);
        for (const result of results) {
          this.turns.push({ role: 'tool', callId: result.id, text: result.text.slice(0, TOOL_TEXT_LIMIT), isError: result.isError });
        }
        invalid = results.every(result => result.rejected) ? invalid + 1 : 0;
        if (invalid >= 3) {
          reply.error = 'The model could not form a valid request. Try saying it differently.';
          finished = true;
          break;
        }
        if (!results.some(result => result.kind === 'read' || result.kind === 'error')) { finished = true; break; }
        context = await this.context();
      }
      if (!finished) reply.notes.push(`Stopped after ${maxSteps} steps.`);
      if (saved.summary.length) {
        reply.saved = saved;
        this.undoStack.push(saved);
      }
      // The person sees the app's summary instead of a second model call; keep it in the history.
      if (!finished || this.turns[this.turns.length - 1]?.role === 'tool') {
        this.note([...(reply.saved?.summary.map(line => `Saved: ${line}`) ?? []), ...reply.notes, ...reply.cards.map(card => `Asked: ${card.title}`)].join('\n') || 'Done.');
      }
      return reply;
    } catch (error) {
      // Leave no call without its result in the history.
      this.turns.length = mark;
      const summary = reply.saved?.summary ?? [];
      if (summary.length) this.turns.push({ role: 'user', text: message.trim() }, { role: 'assistant', text: summary.map(line => `Saved: ${line}`).join('\n') });
      reply.error = error instanceof Stop ? 'Stopped.' : error instanceof Error ? error.message : String(error);
      return reply;
    } finally {
      reply.stats.ms = Date.now() - started;
      this.busy = false;
    }
  }

  private async runLocal(action: LocalAction, reply: Reply) {
    if (action.kind === 'undo') {
      reply.notes.push(...await this.undoChange());
      return;
    }
    if (action.kind === 'missing') {
      reply.notes.push(`${SCREEN_TITLES[action.screen]} is not in this app.`);
      return;
    }
    await this.options.host.open(action.request);
    const { range, date } = action.request;
    reply.notes.push(`Opened ${SCREEN_TITLES[action.request.screen]}${range ? ` (${range.replace(/-/g, ' ')})` : ''}${date ? ` for ${describeDay(date)}` : ''}.`);
  }

  /** Runs one step's calls, saves what they staged, and returns one result per call in the model's order. */
  private async runStep(calls: Completion['calls'], truncated: boolean, context: ToolContext, done: Set<string>, saved: SavedChange, reply: Reply): Promise<StepResult[]> {
    const results = new Array<StepResult>(calls.length);
    const order = calls.map((call, index) => ({ call, index })).sort((a, b) => callOrder(a.call.name) - callOrder(b.call.name) || a.index - b.index);
    const metrics: Array<Extract<Effect, { kind: 'metrics' }>> = [];
    const writes: number[] = [];
    const sessionCards: Array<{ card: Card; date: string }> = [];
    const waiting: Array<{ index: number; date: string; tool: string; args: Record<string, unknown> }> = [];
    let opened: Extract<Effect, { kind: 'open' }> | undefined;
    for (const { call, index } of order) {
      const source = call.args?.trim() || '{}';
      let args: unknown;
      try { args = JSON.parse(source); } catch {
        if (truncated && index === calls.length - 1) {
          results[index] = { id: call.id, text: 'Your reply was cut off inside this call, so nothing was done. Call it again.', isError: true, kind: 'error' };
          continue;
        }
        try { args = parseLooseJson(source); } catch { args = source; }
      }
      const signature = `${call.name}:${JSON.stringify(args)}`;
      if (done.has(signature)) {
        results[index] = { id: call.id, text: 'Already done earlier in this reply; not repeated.', isError: false, kind: 'note' };
        continue;
      }
      const outcome = await this.server.callTool(call.name, args, context);
      const effect = outcome.effect as Effect | undefined;
      const text = outcome.result.content.map(item => item.text).join('\n');
      const result: StepResult = { id: call.id, text, isError: Boolean(outcome.result.isError), kind: outcome.result.isError ? 'error' : 'note', rejected: Boolean(outcome.rejected) };
      switch (effect?.kind) {
        case 'stage': result.kind = 'write'; writes.push(index); done.add(signature); break;
        case 'metrics': result.kind = 'write'; writes.push(index); metrics.push(effect); done.add(signature); break;
        case 'card': {
          result.kind = 'card';
          reply.cards.push(effect.card);
          if (outcome.name === 'log_session') {
            const said = outcome.args?.date;
            const date = typeof said === 'string' && said.trim() ? resolveDate(said, context.today).value : context.focus;
            if (date) sessionCards.push({ card: effect.card, date });
          }
          break;
        }
        case 'open': result.kind = 'open'; opened = effect; break;
        case 'read': result.kind = 'read'; break;
        case 'undo': {
          result.kind = 'note';
          const lines = await this.undoChange();
          context.forget();
          result.text = lines.join(' ');
          reply.notes.push(...lines);
          break;
        }
        case 'needs-session':
          if (outcome.args) waiting.push({ index, date: effect.date, tool: outcome.name ?? call.name, args: outcome.args });
          break;
      }
      if (result.kind === 'note' && !result.isError && effect?.kind !== 'undo') reply.notes.push(text);
      results[index] = result;
    }
    // Exercise sets for a workout session that waits on a card are logged when the person confirms it.
    for (const item of waiting) {
      const target = sessionCards.find(entry => entry.date === item.date);
      if (!target) continue;
      for (const option of target.card.options) {
        if (option.rerun?.tool === 'log_session') option.then = [...(option.then ?? []), { tool: item.tool, args: item.args }];
      }
      results[item.index] = { id: results[item.index].id, text: 'Waiting for the person to confirm the workout session on the card; these sets will be logged with it.', isError: false, kind: 'card' };
    }
    if (context.staged.length || metrics.length) {
      const commit = await this.commit(context.staged, metrics);
      context.forget();
      if (commit.change) {
        saved.summary.push(...commit.change.summary);
        saved.rows.push(...commit.change.rows);
        saved.metrics.push(...commit.change.metrics);
      }
      for (const index of writes) {
        const result = results[index];
        result.text = commit.error ? `NOT saved: ${commit.error}` : result.text.replace(/^Staged:/, 'Saved to the draft:');
        if (commit.error) { result.isError = true; result.kind = 'error'; }
      }
      if (commit.error) reply.notes.push(`Not saved: ${commit.error}`);
      context.staged = [];
    }
    if (opened) {
      await this.options.host.open(opened.request);
      reply.notes.push(`Opened ${opened.label}.`);
    }
    return results;
  }

  /**
   * Saves staged rows, one draft save per day. Exercise sets that belong to a session saved in the same
   * step say `session: #k` (the k-th new session); sets for an existing session use its day ordinal
   * and go in a separate save, since a save with new sessions numbers only its own.
   */
  private async commit(rows: readonly StagedRow[], metrics: ReadonlyArray<Extract<Effect, { kind: 'metrics' }>>): Promise<{ change?: SavedChange; error?: string }> {
    const host = this.options.host;
    const change: SavedChange = { id: changeId(), summary: [], rows: [], metrics: [] };
    const dates = [...new Set(rows.map(row => row.date))];
    try {
      for (const date of dates) {
        const list = rows.filter(row => row.date === date);
        const sessions = list.filter(row => row.section === 'Sessions');
        const first: StagedRow[] = [];
        const second: StagedRow[] = [];
        for (const row of list) {
          if (row.section !== 'Exercise Details') first.push(row);
          else if (row.owner?.kind === 'staged') {
            row.line = withOwner(row.line, sessions.indexOf(row.owner.row) + 1);
            first.push(row);
          } else if (sessions.length) second.push(row);
          else first.push(row);
        }
        for (const batch of [first, second]) {
          if (!batch.length) continue;
          const sections = [...new Set(batch.map(row => row.section))];
          await host.append(date, sections.map(section => ({ section, lines: batch.filter(row => row.section === section).map(row => row.line) })));
          change.rows.push(...batch.map(row => ({ date, section: row.section, line: row.line })));
          change.summary.push(...batch.map(row => row.summary));
        }
      }
      for (const item of metrics) {
        await host.setMetrics(item.date, item.values);
        change.metrics.push({ date: item.date, previous: item.previous });
        change.summary.push(item.summary);
      }
      return { change };
    } catch (error) {
      return { change: change.summary.length ? change : undefined, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** The person answered a card. Runs what the option says without a model call. */
  async choose(card: Card, option: CardOption, extras: { remember?: boolean } = {}): Promise<Reply> {
    if (this.busy) throw new Error('The coach is still working on the previous message.');
    this.busy = true;
    const started = Date.now();
    const reply: Reply = { text: '', cards: [], notes: [], stats: { steps: 0, ms: 0, usage: ZERO, local: true } };
    try {
      const host = this.options.host;
      const commands = [...(option.admin ?? [])];
      const name = card.alias && option.rerun ? option.rerun.args[card.alias.field] : undefined;
      if (extras.remember && card.alias && typeof name === 'string' && !name.startsWith('!') && name.toLowerCase() !== card.alias.phrase.toLowerCase()) {
        commands.push(aliasCommand(card.alias.kind, name, card.alias.phrase));
      }
      if (commands.length) {
        if (!host.admin) throw new Error('Catalog changes are not available here.');
        await host.admin(commands);
        this.refreshCatalog();
        reply.notes.push(...commands.map(describeCommand));
      }
      if (option.remove) {
        await this.removeMatching(option.remove.date, option.remove.section, option.remove.text, option.remove.key);
        reply.notes.push(`Removed ${option.remove.text}.`);
      }
      if (option.rerun) {
        const context = await this.context();
        const metrics: Array<Extract<Effect, { kind: 'metrics' }>> = [];
        for (const call of [option.rerun, ...(option.then ?? [])]) {
          const outcome = await this.server.callTool(call.tool, call.args, context);
          const effect = outcome.effect as Effect | undefined;
          const text = outcome.result.content.map(item => item.text).join('\n');
          if (effect?.kind === 'card') reply.cards.push(effect.card);
          else if (effect?.kind === 'metrics') metrics.push(effect);
          else if (effect?.kind === 'open') { await host.open(effect.request); reply.notes.push(`Opened ${effect.label}.`); }
          else if (effect?.kind !== 'stage') reply.notes.push(text);
        }
        if (context.staged.length || metrics.length) {
          const commit = await this.commit(context.staged, metrics);
          if (commit.change) { reply.saved = commit.change; this.undoStack.push(commit.change); }
          if (commit.error) reply.error = `Not saved: ${commit.error}`;
        }
      }
      if (!option.admin && !option.remove && !option.rerun) reply.notes.push('Cancelled.');
      this.note([`The person chose "${option.label}" for: ${card.title}`, ...(reply.saved?.summary.map(line => `Saved: ${line}`) ?? []), ...reply.notes].join('\n'));
      return reply;
    } catch (error) {
      reply.error = error instanceof Error ? error.message : String(error);
      return reply;
    } finally {
      reply.stats.ms = Date.now() - started;
      this.busy = false;
    }
  }

  /** Reverses the coach's latest saved change. */
  async undo(): Promise<Reply> {
    const started = Date.now();
    const notes = await this.undoChange();
    this.note(notes.join('\n'));
    return { text: '', cards: [], notes, stats: { steps: 0, ms: Date.now() - started, usage: ZERO, local: true } };
  }

  private async undoChange(): Promise<string[]> {
    const change = this.undoStack.pop();
    if (!change) return ['There is nothing of the coach\'s to undo.'];
    const missing: string[] = [];
    for (const row of [...change.rows].reverse()) {
      if (!await this.removeMatching(row.date, row.section, row.line)) missing.push(row.line);
    }
    for (const item of [...change.metrics].reverse()) await this.options.host.setMetrics(item.date, item.previous);
    return [
      `Undid: ${change.summary.join('; ')}`,
      ...(missing.length ? [`Not found (changed since?): ${missing.join('; ')}`] : []),
    ];
  }

  /** Deletes the last draft row matching `line` (ignoring spacing and session numbers). */
  private async removeMatching(date: string, section: DailySection, line: string, key?: string): Promise<boolean> {
    const day = await this.options.host.day(date);
    const rows = day.sections[section];
    const wanted = squashRow(line);
    const row = (key ? rows.find(item => item.key === key && squashRow(item.text) === wanted) : undefined)
      ?? [...rows].reverse().find(item => squashRow(item.text) === wanted);
    if (!row) return false;
    await this.options.host.removeRow(date, section, row.key);
    return true;
  }

  /** Records what the person saw, so the next request knows; merges with a previous note. */
  private note(text: string) {
    if (!text) return;
    const last = this.turns[this.turns.length - 1];
    if (last?.role === 'assistant' && !last.calls?.length && !last.raw) last.text = `${last.text}\n${text}`;
    else this.turns.push({ role: 'assistant', text });
  }

  /** The history sent to the model: the latest turns, starting at a message from the person. */
  private window(): Turn[] {
    if (this.turns.length <= HISTORY_TURNS) return this.turns;
    let start = this.turns.length - HISTORY_TURNS;
    while (start < this.turns.length && (this.turns[start].role !== 'user' || this.turns[start].callId)) start++;
    // Dropping old turns changes what earlier reasoning was based on, so its signatures are dropped too.
    return this.turns.slice(start).map(turn => turn.dialect === 'anthropic' && Array.isArray(turn.raw)
      ? { ...turn, raw: (turn.raw as Array<{ type?: string }>).filter(block => block.type !== 'thinking' && block.type !== 'redacted_thinking') }
      : turn);
  }

  /** One model reply, with quiet retries for busy servers, dropped connections, empty replies and leaked markup. */
  private async complete(hooks: { onText?: (text: string) => void; signal?: AbortSignal }): Promise<Completion> {
    const config = this.options.config;
    const preset = presetFor(config.preset);
    const label = preset.id === 'custom' ? 'The provider' : preset.label;
    const stream = this.options.stream ?? true;
    const { url, body } = buildRequest(config, { system: this.system!, turns: this.window(), tools: this.wireTools, maxTokens: 2048, stream });
    let quietRetry = true;
    for (let attempt = 0; ; attempt++) {
      if (hooks.signal?.aborted) throw new Stop();
      const accumulator = new Accumulator(preset.dialect);
      let shown = '';
      try {
        await this.options.transport!.send({ url, body, dialect: preset.dialect, stream }, payload => {
          for (const event of accumulator.push(payload)) {
            if (event.type === 'text') { shown += event.delta; hooks.onText?.(shown); }
          }
        }, hooks.signal);
      } catch (error) {
        if (hooks.signal?.aborted || error instanceof Stop) throw new Stop();
        if (error instanceof HttpError) {
          if (TRANSIENT.has(error.status) && attempt < 2) { await wait((error.status === 429 ? 1500 : 600) * 3 ** attempt * (0.9 + Math.random() * 0.2), hooks.signal); continue; }
          throw new Error(describeHttpError(error.status, error.body, label));
        }
        if (attempt < 2) { await wait(600 * 3 ** attempt, hooks.signal); continue; }
        throw new Error(`Could not reach ${label}: ${error instanceof Error ? error.message : String(error)}`);
      }
      const completion = accumulator.result();
      if (completion.error) {
        if (attempt < 1) { await wait(600, hooks.signal); continue; }
        throw new Error(`${label}: ${completion.error}`);
      }
      const empty = !completion.text.trim() && !completion.calls.length;
      const garbled = !completion.calls.length && hasToolMarkup(completion.text) && !extractToolCalls(completion.text, this.server.names()).calls.length;
      if ((empty || garbled) && quietRetry) { quietRetry = false; continue; }
      if (empty) throw new Error(`${label} sent an empty reply. Try again.`);
      return completion;
    }
  }
}

function describeCommand(command: string): string {
  const [name, ...args] = command.split('|').map(part => part.trim());
  if (name.endsWith('_ALIAS_ADD')) return `Remembered “${args[1]}” as ${args[0]}.`;
  if (name.endsWith('_CREATE')) return `Created ${name.split('_')[0].toLowerCase()} “${args[0]}”.`;
  return `Applied ${name}.`;
}
