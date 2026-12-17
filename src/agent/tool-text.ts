// Tool calls that arrive as text instead of the API's tool_calls field. Cheap models and some hosts
// leak their native markup into the reply: DeepSeek's special tokens and DSML, Hermes/Qwen <tool_call> tags,
// Qwen-Coder XML, Mistral [TOOL_CALLS], Llama <|python_tag|>, or a bare JSON object. Each is turned
// into the same {name, args} shape. Only names of tools we offered are accepted from bare JSON, so
// ordinary JSON in a reply is never mistaken for a call.
import { findJsonValues, parseLooseJson, stripFences, unwrapEncoded } from './loose-json.ts';
import { editDistance } from './schema.ts';

export interface TextToolCall { name: string; args: unknown }
export interface ExtractedCalls { calls: TextToolCall[]; text: string }

/** `<｜tool▁call▁begin｜>` and its ASCII spellings. */
function token(name: string) {
  return '<[\\uFF5C|]\\s*' + name.split('_').join('[\\u2581_ ]') + '\\s*[\\uFF5C|]>';
}
const DEEPSEEK_BLOCK = new RegExp(token('tool_calls_begin') + '([\\s\\S]*?)(?:' + token('tool_calls_end') + '|$)', 'g');
const DEEPSEEK_CALL = new RegExp(token('tool_call_begin') + '([\\s\\S]*?)' + token('tool_sep') + '([\\s\\S]*?)(?=' + token('tool_call_end') + '|' + token('tool_call_begin') + '|$)', 'g');
const DEEPSEEK_ANY = new RegExp('<[\\uFF5C|][^<>]{0,40}[\\uFF5C|]>', 'g');
// DeepSeek V3.2/V4 "DSML": <｜DSML｜tool_calls><｜DSML｜invoke name="N"><｜DSML｜parameter name="k" string="true">v</…>.
const DSML = '[\\uFF5C|]{1,2}\\s*DSML\\s*[\\uFF5C|]{1,2}\\s*';
const DSML_BLOCK = new RegExp('<' + DSML + '(?:function_calls|tool_calls)\\s*>([\\s\\S]*?)(?:</' + DSML + '(?:function_calls|tool_calls)\\s*>|$)', 'g');
const DSML_INVOKE = new RegExp('<' + DSML + 'invoke\\s+name\\s*=\\s*"([^"]*)"\\s*>([\\s\\S]*?)(?:</' + DSML + 'invoke\\s*>|(?=<' + DSML + 'invoke)|$)', 'g');
const DSML_PARAMETER = new RegExp('<' + DSML + 'parameter\\s+name\\s*=\\s*"([^"]*)"(?:\\s+string\\s*=\\s*"(true|false)")?\\s*>([\\s\\S]*?)(?:</' + DSML + 'parameter\\s*>|(?=<' + DSML + 'parameter)|(?=</' + DSML + 'invoke)|$)', 'g');
const DSML_ANY = new RegExp('</?' + DSML + '[^>]*>', 'g');
const THINK = /<(think|thinking|reasoning)>[\s\S]*?(?:<\/\1>|$)/gi;
const TOOL_TAG = /<tool_call>\s*([\s\S]*?)\s*(?:<\/tool_call>|(?=<tool_call>)|$)/g;
const QWEN_FUNCTION = /<function=([^>\s]+)>\s*([\s\S]*?)\s*(?:<\/function>|$)/;
const QWEN_PARAMETER = /<parameter=([^>\s]+)>\s*([\s\S]*?)\s*(?:<\/parameter>|(?=<parameter=)|$)/g;

/** Strips hidden reasoning that some models put in the reply text. */
export function stripThinking(text: string): string {
  return text.replace(THINK, '').replace(/^[\s\S]*?<\/think>/i, '');
}

const squashName = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Re-spellings of an offered name: `functions.log_session`, `LogSession`, `log-session`,
 * `log_session_tool`, `log_session"`. Only spelling is repaired; a different word never is.
 */
export function normalizeToolName(name: string, known: readonly string[]): string {
  const clean = name.trim().replace(/^(?:functions?|tools?)[.:]/i, '').split(/["'`<>(]/)[0].trim();
  if (known.includes(clean)) return clean;
  let squashed = squashName(clean);
  for (let pass = 0; pass < 3; pass++) {
    const match = known.find(tool => squashName(tool) === squashed);
    if (match) return match;
    if (!squashed.endsWith('tool') || squashed === 'tool') break;
    squashed = squashed.slice(0, -4);
  }
  return clean || name.trim();
}

/** A "did you mean" for an unknown name: the same words reordered, or one clearly closest spelling. */
export function suggestToolName(name: string, known: readonly string[]): string | undefined {
  const words = (value: string) => value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).sort().join(' ');
  const reordered = known.filter(tool => words(tool) === words(name));
  if (reordered.length === 1) return reordered[0];
  const target = squashName(name);
  const scored = known.map(tool => {
    const other = squashName(tool);
    const length = Math.max(other.length, target.length) || 1;
    return { tool, score: 1 - editDistance(other, target, length) / length };
  }).sort((a, b) => b.score - a.score);
  if (!scored.length || scored[0].score < 0.7 || scored[1]?.score === scored[0].score) return undefined;
  return scored[0].tool;
}

/** True when a reply carries tool-call markup we could not read; the request should be retried. */
export function hasToolMarkup(text: string): boolean {
  return new RegExp('<' + DSML + '|' + token('tool_call_begin') + '|' + token('tool_calls_begin') + '|<tool_call>|<function=|\\[TOOL_CALLS\\]').test(text);
}

function parseArgs(raw: string): unknown {
  const text = raw.trim();
  if (!text) return {};
  try { return parseLooseJson(text); } catch { return text; }
}

/** One XML parameter value: JSON when it looks like JSON, otherwise text. */
function xmlValue(raw: string): unknown {
  const text = raw.trim();
  if (/^(?:[[{"]|-?\d+(?:\.\d+)?$|true$|false$|null$)/.test(text)) {
    try { return parseLooseJson(text); } catch { /* Plain text below. */ }
  }
  return text;
}

/** `{name, arguments}` and the other shapes models use for one call; undefined when it is not a call. */
function callFromObject(value: unknown, known: readonly string[], strict: boolean): TextToolCall | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const object = value as Record<string, unknown>;
  const fn = object.function && typeof object.function === 'object' ? object.function as Record<string, unknown> : undefined;
  const rawName = fn?.name ?? object.name ?? object.tool ?? object.tool_name ?? object.function ?? object.action;
  if (typeof rawName !== 'string') return undefined;
  const name = normalizeToolName(rawName, known);
  if (strict && !known.includes(name)) return undefined;
  const args = fn?.arguments ?? fn?.parameters ?? object.arguments ?? object.parameters ?? object.args ?? object.input ?? object.params ?? {};
  return { name, args: unwrapEncoded(args) };
}

function callsFromValue(value: unknown, known: readonly string[], strict: boolean): TextToolCall[] {
  const items = Array.isArray(value) ? value : [value];
  const calls = items.map(item => callFromObject(item, known, strict));
  return calls.every(Boolean) ? calls as TextToolCall[] : [];
}

/**
 * Finds tool calls written into a reply. `known` lists the offered tool names. The returned text is
 * what remains for the person, with every call and hidden-reasoning block removed.
 */
export function extractToolCalls(content: string, known: readonly string[]): ExtractedCalls {
  let text = stripThinking(content);
  const calls: TextToolCall[] = [];

  // DeepSeek: <｜tool▁calls▁begin｜><｜tool▁call▁begin｜>NAME<｜tool▁sep｜>ARGS<｜tool▁call▁end｜>…
  // Older V3 builds write "function<｜tool▁sep｜>NAME\n```json\nARGS\n```".
  text = text.replace(DEEPSEEK_BLOCK, (_block, body: string) => {
    for (const match of body.matchAll(DEEPSEEK_CALL)) {
      let name = match[1].trim();
      let args = match[2];
      if (name === 'function' || name === '') {
        const newline = args.indexOf('\n');
        name = (newline < 0 ? args : args.slice(0, newline)).trim();
        args = newline < 0 ? '' : args.slice(newline + 1);
      }
      if (name) calls.push({ name: normalizeToolName(name, known), args: parseArgs(stripFences(args)) });
    }
    return '';
  });
  text = text.replace(DEEPSEEK_ANY, '');

  text = text.replace(DSML_BLOCK, (_block, body: string) => {
    for (const invoke of body.matchAll(DSML_INVOKE)) {
      const args: Record<string, unknown> = {};
      for (const parameter of invoke[2].matchAll(DSML_PARAMETER)) {
        args[parameter[1]] = parameter[2] === 'true' ? parameter[3].trim() : xmlValue(parameter[3]);
      }
      if (invoke[1].trim()) calls.push({ name: normalizeToolName(invoke[1], known), args });
    }
    return '';
  });
  text = text.replace(DSML_ANY, '');

  // Hermes and Qwen: <tool_call>{"name":…,"arguments":…}</tool_call>, or Qwen-Coder XML inside the tag.
  text = text.replace(TOOL_TAG, (_tag, body: string) => {
    const xml = QWEN_FUNCTION.exec(body);
    if (xml) {
      const args: Record<string, unknown> = {};
      for (const parameter of xml[2].matchAll(QWEN_PARAMETER)) args[parameter[1]] = xmlValue(parameter[2]);
      calls.push({ name: normalizeToolName(xml[1], known), args });
      return '';
    }
    try { calls.push(...callsFromValue(parseLooseJson(body), known, false)); } catch { /* Leave unparseable text visible. */ }
    return '';
  });

  // Mistral: [TOOL_CALLS][{...}] or [TOOL_CALLS]name[ARGS]{...}; Llama: <|python_tag|>{...}.
  text = text.replace(/\[TOOL_CALLS\]\s*([A-Za-z_][\w.-]*)\s*\[ARGS\]\s*(\{[\s\S]*?\})(?=\s*\[TOOL_CALLS\]|\s*$)/g, (_m, name: string, args: string) => {
    calls.push({ name: normalizeToolName(name, known), args: parseArgs(args) });
    return '';
  });
  text = text.replace(/(?:\[TOOL_CALLS\]|<\|python_tag\|>)\s*([[{][\s\S]*)$/, (_m, body: string) => {
    try { calls.push(...callsFromValue(parseLooseJson(body), known, false)); } catch { return body; }
    return '';
  });

  // A bare JSON call, fenced or not. Only offered tool names count.
  if (!calls.length) {
    const values = findJsonValues(text);
    const cut: Array<[number, number]> = [];
    for (const { value, start, end } of values) {
      const found = callsFromValue(value, known, true);
      if (found.length) { calls.push(...found); cut.push([start, end]); }
    }
    for (const [start, end] of cut.reverse()) text = text.slice(0, start) + text.slice(end);
    if (cut.length) text = text.replace(/```[\w-]*\s*```/g, '');
  }
  return { calls, text: text.replace(/\n{3,}/g, '\n\n').trim() };
}
