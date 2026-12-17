// Provider presets and the two wire formats the coach speaks: OpenAI-style Chat Completions (DeepSeek,
// OpenAI, Mistral, Groq, Cerebras, Gemini, OpenRouter, any compatible server) and Anthropic Messages.
// No SDKs: requests are plain JSON and responses are read from SSE `data:` payloads, streamed or not.
// Facts checked 2026-12-17 against each provider's docs.
import type { Schema } from './schema.ts';

export type Dialect = 'openai' | 'anthropic';
export interface Preset {
  id: string;
  label: string;
  dialect: Dialect;
  /** For OpenAI-style APIs, the URL that /chat/completions is appended to. For Anthropic, the /v1 root. */
  baseUrl: string;
  model: string;
  models: readonly string[];
  /** Where to create an API key. */
  keyPage: string;
  /** One line for the settings screen. */
  note: string;
  /** Request fields that keep the model fast (reasoning off or low). */
  fast?: Readonly<Record<string, unknown>>;
  /** DeepSeek's beta endpoint enforces tool schemas when `strict` is set. */
  strictUrl?: string;
  tokensField?: 'max_tokens' | 'max_completion_tokens';
  /** Sends stream_options.include_usage (some servers reject unknown fields). */
  streamUsage?: boolean;
  /** Sends parallel_tool_calls: true. */
  parallelParam?: boolean;
  /** Sampling temperature; left out where the provider asks for its default (Claude, Gemini 3, gpt-oss, OpenAI). */
  temperature?: number;
  /** The reasoning field this provider requires back in later requests (DeepSeek with thinking on). */
  echoReasoning?: 'reasoning_content';
}

/** Anthropic API version sent with every Claude request. */
export const ANTHROPIC_VERSION = '2026-10-21';

export const PRESETS: readonly Preset[] = [
  {
    id: 'deepseek', label: 'DeepSeek', dialect: 'openai', baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash',
    models: ['deepseek-flash', 'deepseek-v4-pro'], keyPage: 'https://platform.deepseek.com/api_keys',
    note: 'Cheapest. Thinking is turned off for speed; half price outside 01–04 and 06–10 UTC on weekdays.',
    fast: { thinking: { type: 'disabled' } }, strictUrl: 'https://api.deepseek.com/beta', streamUsage: true,
    temperature: 0, echoReasoning: 'reasoning_content',
  },
  {
    id: 'openai', label: 'OpenAI', dialect: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-6-luna',
    models: ['gpt-6-luna', 'gpt-5.4-nano'], keyPage: 'https://platform.openai.com/api-keys',
    note: 'Fast and cheap. Tools need reasoning off on Chat Completions.',
    fast: { reasoning_effort: 'none' }, tokensField: 'max_completion_tokens', streamUsage: true, parallelParam: true,
  },
  {
    id: 'anthropic', label: 'Anthropic (Claude)', dialect: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-haiku-5-5',
    models: ['claude-haiku-5-5'], keyPage: 'https://platform.claude.com/settings/keys',
    note: 'Claude Haiku 5.5: reliable tool use, prompt caching.',
    // Low effort keeps adaptive thinking short or skips it; disabling thinking can turn tool calls into plain text.
    fast: { output_config: { effort: 'low' } },
  },
  {
    id: 'mistral', label: 'Mistral', dialect: 'openai', baseUrl: 'https://api.mistral.ai/v1', model: 'mistral-small-latest',
    models: ['mistral-small-latest', 'ministral-8b-2512', 'ministral-3b-2512'], keyPage: 'https://console.mistral.ai/api-keys',
    note: 'Quick first answer; prepaid.', parallelParam: true, temperature: 0.1,
  },
  {
    id: 'groq', label: 'Groq', dialect: 'openai', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b',
    models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'], keyPage: 'https://console.groq.com/keys',
    note: 'Very fast open models.', fast: { reasoning_effort: 'low' }, tokensField: 'max_completion_tokens', streamUsage: true,
  },
  {
    id: 'cerebras', label: 'Cerebras', dialect: 'openai', baseUrl: 'https://api.cerebras.ai/v1', model: 'gpt-oss-120b',
    models: ['gpt-oss-120b', 'qwen-3.8-27b'], keyPage: 'https://cloud.cerebras.ai/platform',
    note: 'Fastest output (about 3,000 tokens a second).', fast: { reasoning_effort: 'low' }, tokensField: 'max_completion_tokens', streamUsage: true,
  },
  {
    id: 'gemini', label: 'Google Gemini', dialect: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.5-flash-lite',
    models: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite'], keyPage: 'https://aistudio.google.com/apikey',
    note: 'Free tier available; free-tier prompts may be used by Google.', fast: { reasoning_effort: 'low' }, streamUsage: true,
  },
  {
    id: 'openrouter', label: 'OpenRouter', dialect: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-v4.1-flash-1214',
    models: ['deepseek/deepseek-v4.1-flash-1214', 'openai/gpt-6-luna', 'openrouter/free'], keyPage: 'https://openrouter.ai/settings/keys',
    note: 'One key for many models, including free ones.', streamUsage: true, parallelParam: true,
  },
  {
    id: 'custom', label: 'Other (OpenAI-compatible)', dialect: 'openai', baseUrl: '', model: '', models: [], keyPage: '',
    note: 'Any server that speaks OpenAI Chat Completions with tools.',
  },
];

export interface ProviderConfig {
  preset: string;
  baseUrl: string;
  model: string;
  /** Turn reasoning off or low (the preset's `fast` fields). */
  fast: boolean;
  /** DeepSeek strict tool schemas. */
  strict: boolean;
  /** Extra request fields as JSON, for advanced users. */
  extra: string;
}
/** Request headers, key included. Android adds these in native code so the key never reaches the web view. */
export function authHeaders(dialect: Dialect, key: string): Record<string, string> {
  return dialect === 'anthropic'
    ? { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': ANTHROPIC_VERSION }
    : { 'content-type': 'application/json', authorization: `Bearer ${key}` };
}
export function presetFor(id: string): Preset { return PRESETS.find(preset => preset.id === id) ?? PRESETS[PRESETS.length - 1]; }
export function defaultConfig(id = 'deepseek'): ProviderConfig {
  const preset = presetFor(id);
  return { preset: preset.id, baseUrl: preset.baseUrl, model: preset.model, fast: true, strict: false, extra: '' };
}

/** Where a request goes. Android binds the stored key to this origin, so a changed URL never receives it. */
export function endpoint(config: ProviderConfig): string {
  const preset = presetFor(config.preset);
  const base = (config.strict && preset.strictUrl ? preset.strictUrl : config.baseUrl || preset.baseUrl).replace(/\/+$/, '');
  return preset.dialect === 'anthropic' ? base + '/messages' : base + '/chat/completions';
}

export interface WireTool { name: string; description: string; parameters: Schema }
export interface Call { id: string; name: string; args: string; /** Provider fields to echo back (Gemini thought signatures). */ extra?: Record<string, unknown> }
export interface Turn {
  role: 'user' | 'assistant' | 'tool';
  text: string;
  /** User turns: the app's context line (date, time, screen), sent apart from the person's words. */
  context?: string;
  calls?: Call[];
  callId?: string;
  isError?: boolean;
  /** The provider's own assistant message, sent back unchanged (reasoning fields, signatures). */
  raw?: unknown;
  /** The dialect that produced `raw`. */
  dialect?: Dialect;
}

/**
 * DeepSeek strict mode: every object lists all its properties as required, optional ones become
 * nullable, additionalProperties is false, and length limits are dropped.
 */
export function strictSchema(schema: Schema): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (schema.description) out.description = schema.description;
  if (schema.enum) { out.type = 'string'; out.enum = schema.enum; }
  else if (schema.type) out.type = schema.type;
  if (schema.minimum !== undefined) out.minimum = schema.minimum;
  if (schema.maximum !== undefined) out.maximum = schema.maximum;
  if (schema.type === 'array' && schema.items) out.items = strictSchema(schema.items);
  if (schema.type === 'object') {
    const properties: Record<string, unknown> = {};
    const required = new Set(schema.required ?? []);
    for (const [name, child] of Object.entries(schema.properties ?? {})) {
      const value = strictSchema(child);
      properties[name] = required.has(name) ? value : { anyOf: [value, { type: 'null' }] };
    }
    out.properties = properties;
    out.required = Object.keys(properties);
    out.additionalProperties = false;
  }
  return out;
}

function extraFields(config: ProviderConfig): Record<string, unknown> {
  const preset = presetFor(config.preset);
  let extra: Record<string, unknown> = {};
  if (config.extra.trim()) {
    const parsed: unknown = JSON.parse(config.extra);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Extra request options must be a JSON object.');
    extra = parsed as Record<string, unknown>;
  }
  return { ...(config.fast ? preset.fast ?? {} : {}), ...extra };
}

export interface RequestInput { system: string; turns: readonly Turn[]; tools: readonly WireTool[]; maxTokens: number; stream: boolean }

export function buildRequest(config: ProviderConfig, input: RequestInput): { url: string; body: string } {
  const preset = presetFor(config.preset);
  const url = endpoint(config);
  const model = config.model || preset.model;
  if (!model) throw new Error('Choose a model in Settings → Coach.');
  if (preset.dialect === 'anthropic') {
    const body: Record<string, unknown> = {
      model, max_tokens: input.maxTokens, stream: input.stream,
      // A fixed read point after the tools and system prompt, plus automatic caching of the growing chat.
      cache_control: { type: 'ephemeral' },
      system: [{ type: 'text', text: input.system, cache_control: { type: 'ephemeral' } }],
      tools: input.tools.map(tool => ({ name: tool.name, description: tool.description, input_schema: tool.parameters, ...(input.stream ? { eager_input_streaming: true } : {}) })),
      messages: anthropicMessages(input.turns),
      ...extraFields(config),
    };
    return { url, body: JSON.stringify(body) };
  }
  const strict = config.strict && Boolean(preset.strictUrl);
  const body: Record<string, unknown> = {
    model,
    messages: [{ role: 'system', content: input.system }, ...openAiMessages(input.turns, preset.echoReasoning)],
    tools: input.tools.map(tool => ({ type: 'function', function: {
      name: tool.name, description: tool.description,
      parameters: strict ? strictSchema(tool.parameters) : tool.parameters, ...(strict ? { strict: true } : {}),
    } })),
    tool_choice: 'auto',
    ...(preset.temperature !== undefined ? { temperature: preset.temperature } : {}),
    stream: input.stream,
    [preset.tokensField ?? 'max_tokens']: input.maxTokens,
    ...(input.stream && preset.streamUsage ? { stream_options: { include_usage: true } } : {}),
    ...(preset.parallelParam ? { parallel_tool_calls: true } : {}),
    ...extraFields(config),
  };
  return { url, body: JSON.stringify(body) };
}

function openAiMessages(turns: readonly Turn[], echoReasoning?: string) {
  return turns.map(turn => {
    if (turn.role === 'user') return { role: 'user', content: turn.context ? `${turn.context}\n${turn.text}` : turn.text };
    if (turn.role === 'tool') return { role: 'tool', tool_call_id: turn.callId, content: turn.text };
    if (turn.raw && turn.dialect === 'openai') {
      const { reasoning_content: reasoning, ...rest } = turn.raw as Record<string, unknown>;
      return echoReasoning && reasoning ? { ...rest, [echoReasoning]: reasoning } : rest;
    }
    return {
      role: 'assistant', content: turn.text || (turn.calls?.length ? null : ''),
      ...(turn.calls?.length ? { tool_calls: turn.calls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.args }, ...call.extra })) } : {}),
    };
  });
}

function parsedInput(args: string): unknown {
  try { const value: unknown = JSON.parse(args || '{}'); return value && typeof value === 'object' ? value : {}; } catch { return {}; }
}

function anthropicMessages(turns: readonly Turn[]) {
  const out: Array<{ role: 'user' | 'assistant'; content: unknown }> = [];
  for (const turn of turns) {
    if (turn.role === 'tool') {
      const block = { type: 'tool_result', tool_use_id: turn.callId, content: turn.text, ...(turn.isError ? { is_error: true } : {}) };
      const last = out[out.length - 1];
      // All results for one assistant turn go back in a single user message.
      if (last?.role === 'user' && Array.isArray(last.content) && (last.content as Array<{ type: string }>).every(item => item.type === 'tool_result')) {
        (last.content as unknown[]).push(block);
      } else out.push({ role: 'user', content: [block] });
    } else if (turn.role === 'user') {
      out.push({ role: 'user', content: turn.context ? [{ type: 'text', text: turn.context }, { type: 'text', text: turn.text }] : turn.text });
    } else if (turn.raw && turn.dialect === 'anthropic') {
      out.push({ role: 'assistant', content: turn.raw });
    } else {
      const content: unknown[] = [];
      if (turn.text) content.push({ type: 'text', text: turn.text });
      for (const call of turn.calls ?? []) content.push({ type: 'tool_use', id: call.id, name: call.name, input: parsedInput(call.args) });
      out.push({ role: 'assistant', content: content.length ? content : [{ type: 'text', text: '…' }] });
    }
  }
  return out;
}

export interface Usage { input: number; output: number; cached: number }
export interface Completion {
  text: string;
  calls: Call[];
  reasoning: string;
  finish: string;
  usage: Usage;
  /** The assistant message to send back on the next request. */
  raw: unknown;
  error?: string;
}
export type StreamEvent = { type: 'text'; delta: string } | { type: 'call'; index: number; name: string } | { type: 'args'; index: number; delta: string };

/** A JSON scalar as text; anything else as empty. */
const textOf = (value: unknown) => typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';

interface PartialCall { id: string; name: string; args: string; extra?: Record<string, unknown> }

/** Builds one completion from SSE `data:` payloads, or from one whole non-streamed response body. */
export class Accumulator {
  private text = '';
  private reasoning = '';
  private finish = '';
  private error?: string;
  private usage: Usage = { input: 0, output: 0, cached: 0 };
  private calls: PartialCall[] = [];
  private blocks: Array<Record<string, unknown>> = [];
  private blockCall = new Map<number, number>();

  private readonly dialect: Dialect;

  constructor(dialect: Dialect) { this.dialect = dialect; }

  push(payload: string): StreamEvent[] {
    const data = payload.trim();
    if (!data || data === '[DONE]') return [];
    let json: Record<string, unknown>;
    try { json = JSON.parse(data) as Record<string, unknown>; } catch { return []; }
    return this.dialect === 'anthropic' ? this.anthropic(json) : this.openai(json);
  }

  private openai(json: Record<string, unknown>): StreamEvent[] {
    const events: StreamEvent[] = [];
    const error = json.error as { message?: string } | undefined;
    if (error) this.error = error.message ?? JSON.stringify(error);
    const usage = json.usage as Record<string, unknown> | undefined;
    if (usage) {
      const details = usage.prompt_tokens_details as Record<string, number> | undefined;
      this.usage = {
        input: Number(usage.prompt_tokens ?? 0), output: Number(usage.completion_tokens ?? 0),
        cached: Number(usage.prompt_cache_hit_tokens ?? details?.cached_tokens ?? 0),
      };
    }
    const choice = (json.choices as Array<Record<string, unknown>> | undefined)?.[0];
    if (!choice) return events;
    if (choice.finish_reason) this.finish = textOf(choice.finish_reason);
    const part = (choice.delta ?? choice.message) as Record<string, unknown> | undefined;
    if (!part) return events;
    const reasoning = part.reasoning_content ?? part.reasoning;
    if (typeof reasoning === 'string') this.reasoning += reasoning;
    if (typeof part.content === 'string' && part.content) {
      this.text += part.content;
      events.push({ type: 'text', delta: part.content });
    }
    const calls = part.tool_calls as Array<Record<string, unknown>> | undefined;
    for (const delta of calls ?? []) {
      const fn = (delta.function ?? {}) as { name?: string; arguments?: string | object };
      // Servers differ: most send `index`; some reuse index 0 for parallel calls, send a new id on every
      // fragment, or send no index at all. A named fragment with a new id always starts a new call.
      let index = typeof delta.index === 'number' ? delta.index : fn.name ? this.calls.length : Math.max(0, this.calls.length - 1);
      const slot = this.calls[index];
      if (slot && fn.name && slot.name && delta.id !== undefined && textOf(delta.id) !== slot.id) index = this.calls.length;
      let call = this.calls[index];
      if (!call) {
        call = { id: textOf(delta.id), name: '', args: '' };
        this.calls[index] = call;
      }
      if (!call.id && delta.id !== undefined) call.id = textOf(delta.id);
      if (fn.name && !call.name) { call.name = fn.name; events.push({ type: 'call', index, name: fn.name }); }
      if (fn.arguments !== undefined) {
        const text = typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments);
        call.args += text;
        events.push({ type: 'args', index, delta: text });
      }
      for (const [key, value] of Object.entries(delta)) {
        if (!['index', 'id', 'type', 'function'].includes(key)) call.extra = { ...call.extra, [key]: value };
      }
    }
    return events;
  }

  private anthropic(json: Record<string, unknown>): StreamEvent[] {
    const events: StreamEvent[] = [];
    switch (json.type) {
      case 'message_start': {
        const usage = (json.message as { usage?: Record<string, number> } | undefined)?.usage ?? {};
        this.usage = { input: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0), output: usage.output_tokens ?? 0, cached: usage.cache_read_input_tokens ?? 0 };
        break;
      }
      case 'content_block_start': {
        const index = Number(json.index);
        const block = { ...(json.content_block as Record<string, unknown>) };
        this.blocks[index] = block;
        if (block.type === 'tool_use') {
          const name = textOf(block.name);
          this.blockCall.set(index, this.calls.length);
          this.calls.push({ id: String(block.id), name, args: '' });
          block.input = undefined;
          events.push({ type: 'call', index: this.calls.length - 1, name });
        }
        if (block.type === 'text' && typeof block.text === 'string' && block.text) { this.text += block.text; events.push({ type: 'text', delta: block.text }); }
        break;
      }
      case 'content_block_delta': {
        const index = Number(json.index);
        const delta = json.delta as Record<string, unknown>;
        const block = this.blocks[index];
        if (delta.type === 'text_delta' && typeof delta.text === 'string') {
          this.text += delta.text;
          if (block) block.text = textOf(block.text) + delta.text;
          events.push({ type: 'text', delta: delta.text });
        } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          const call = this.calls[this.blockCall.get(index) ?? -1];
          if (call) { call.args += delta.partial_json; events.push({ type: 'args', index: this.blockCall.get(index)!, delta: delta.partial_json }); }
        } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string' && block) {
          block.thinking = textOf(block.thinking) + delta.thinking;
        } else if (delta.type === 'signature_delta' && typeof delta.signature === 'string' && block) {
          block.signature = textOf(block.signature) + delta.signature;
        }
        break;
      }
      case 'message_delta': {
        const delta = json.delta as { stop_reason?: string } | undefined;
        if (delta?.stop_reason) this.finish = delta.stop_reason;
        const usage = json.usage as { output_tokens?: number } | undefined;
        if (usage?.output_tokens !== undefined) this.usage.output = usage.output_tokens;
        break;
      }
      case 'error':
        this.error = (json.error as { message?: string } | undefined)?.message ?? 'The provider reported an error.';
        break;
      case 'message': {
        // A whole, non-streamed response.
        const usage = (json.usage ?? {}) as Record<string, number>;
        this.usage = { input: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0), output: usage.output_tokens ?? 0, cached: usage.cache_read_input_tokens ?? 0 };
        this.finish = textOf(json.stop_reason);
        for (const block of (json.content as Array<Record<string, unknown>> | undefined) ?? []) {
          this.blocks.push({ ...block });
          if (block.type === 'text') { this.text += textOf(block.text); events.push({ type: 'text', delta: textOf(block.text) }); }
          if (block.type === 'tool_use') this.calls.push({ id: String(block.id), name: String(block.name), args: JSON.stringify(block.input ?? {}) });
        }
        break;
      }
    }
    return events;
  }

  result(): Completion {
    const seen = new Set<string>();
    const calls = this.calls.filter(Boolean).map(({ id, name, args, extra }, index) => {
      // Some servers send no id or repeat one (call_0 for every call); ids must be unique to pair results.
      let unique = id || `call_${index + 1}`;
      while (seen.has(unique)) unique += '_';
      seen.add(unique);
      return { id: unique, name, args, ...(extra ? { extra } : {}) };
    });
    let raw: unknown;
    if (this.dialect === 'anthropic') {
      raw = this.blocks.filter(Boolean).map(block => {
        if (block.type !== 'tool_use') return block;
        const call = this.calls.find(item => item.id === block.id);
        return { type: 'tool_use', id: block.id, name: block.name, input: parsedInput(call?.args ?? '{}') };
      });
    } else {
      raw = {
        role: 'assistant', content: this.text || (calls.length ? null : ''),
        ...(this.reasoning ? { reasoning_content: this.reasoning } : {}),
        ...(calls.length ? { tool_calls: calls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.args }, ...call.extra })) } : {}),
      };
    }
    return { text: this.text, calls, reasoning: this.reasoning, finish: this.finish, usage: this.usage, raw, ...(this.error ? { error: this.error } : {}) };
  }
}

/** Plain words for an HTTP failure; never includes request headers. */
export function describeHttpError(status: number, body: string, label: string): string {
  let detail = '';
  try {
    const json = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
    detail = typeof json.error === 'string' ? json.error : json.error?.message ?? json.message ?? '';
  } catch { detail = body.slice(0, 200); }
  detail = detail.replace(/\s+/g, ' ').trim().slice(0, 240);
  if (status === 401 || status === 403) return `${label} rejected the API key. Check it in Settings → Coach.` + (detail ? ` (${detail})` : '');
  if (status === 402) return `${label} says the account has no balance left. Top it up, then try again.`;
  if (status === 404) return `${label} does not know this model or address. Check the model name in Settings → Coach.` + (detail ? ` (${detail})` : '');
  if (status === 429) return `${label} is rate limiting requests. Wait a moment and try again.`;
  if (status >= 500) return `${label} had a server error (${status}). Try again in a moment.`;
  return `${label} returned ${status}${detail ? `: ${detail}` : '.'}`;
}
