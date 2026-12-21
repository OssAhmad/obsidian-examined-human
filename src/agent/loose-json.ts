// Cheap models write "almost JSON": single quotes, unquoted keys, trailing commas, Python literals,
// comments, smart quotes, code fences, quotes left unescaped inside text, or an answer cut off at
// the token limit. This parser accepts what they actually send and returns plain data. It never
// evaluates anything.

export class LooseJsonError extends Error {}

const CLOSERS: Readonly<Record<string, string>> = {
  '"': '"', "'": "'", '“': '”', '”': '”', '‘': '’', '’': '’', '„': '”', '`': '`',
};
const LITERALS: Readonly<Record<string, unknown>> = {
  true: true, false: false, null: null, True: true, False: false, None: null, undefined: null, nil: null, NULL: null,
};
const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/;

/** The text inside the first fenced code block that holds a value, or the text itself. */
export function stripFences(text: string): string {
  const fence = /```[\w-]*[ \t]*\r?\n?([\s\S]*?)(?:```|$)/g;
  for (let match = fence.exec(text); match; match = fence.exec(text)) {
    if (/[[{]/.test(match[1])) return match[1];
  }
  return text;
}

/** Parses the first JSON-like value in `text`. Throws LooseJsonError when there is none. */
export function parseLooseJson(text: string): unknown {
  const source = stripFences(text);
  const start = source.search(/[[{]/);
  const parser = new Parser(source, start < 0 ? 0 : start);
  parser.skip();
  if (parser.done()) throw new LooseJsonError('No JSON value found.');
  return unwrapEncoded(parser.value());
}

/** Every top-level object or array in prose, with where it was found. Unparseable fragments are skipped. */
export function findJsonValues(text: string): Array<{ value: unknown; start: number; end: number }> {
  const found: Array<{ value: unknown; start: number; end: number }> = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c !== '{' && c !== '[') continue;
    const parser = new Parser(text, i);
    try {
      const value = parser.value();
      if (value !== null && typeof value === 'object' && parser.index > i + 1) {
        found.push({ value, start: i, end: parser.index });
        i = parser.index - 1;
      }
    } catch { /* Not a value here; keep scanning. */ }
  }
  return found;
}

/** Arguments are sometimes JSON inside a JSON string ("{\"a\":1}"). */
export function unwrapEncoded(value: unknown): unknown {
  for (let depth = 0; depth < 2 && typeof value === 'string'; depth++) {
    const trimmed = value.trim();
    if (!/^[[{]/.test(trimmed)) break;
    try { value = new Parser(trimmed, 0).value(); } catch { break; }
  }
  return value;
}

class Parser {
  index: number;
  private readonly text: string;
  constructor(text: string, start: number) {
    this.text = text;
    this.index = start;
  }

  done() { return this.index >= this.text.length; }

  /** Whitespace and // or /* comments. */
  skip() {
    const s = this.text;
    for (;;) {
      while (this.index < s.length && /\s/.test(s[this.index])) this.index++;
      if (s.startsWith('//', this.index)) {
        const end = s.indexOf('\n', this.index);
        this.index = end < 0 ? s.length : end + 1;
      } else if (s.startsWith('/*', this.index)) {
        const end = s.indexOf('*/', this.index + 2);
        this.index = end < 0 ? s.length : end + 2;
      } else return;
    }
  }

  value(depth = 0): unknown {
    if (depth > 64) throw new LooseJsonError('Value nested too deeply.');
    this.skip();
    const c = this.text[this.index];
    if (c === undefined) throw new LooseJsonError('Unexpected end of input.');
    if (c === '{') return this.object(depth);
    if (c === '[') return this.array(depth);
    if (c in CLOSERS) return this.string();
    const number = NUMBER.exec(this.text.slice(this.index, this.index + 64));
    if (number && this.delimitedAfter(this.index + number[0].length)) {
      this.index += number[0].length;
      return Number(number[0]);
    }
    const word = this.bareword(/[,}\]\r\n]/);
    if (!word) throw new LooseJsonError(`Unexpected "${c}" at ${this.index}.`);
    return word in LITERALS ? LITERALS[word] : word;
  }

  private delimitedAfter(at: number) {
    const rest = this.text.slice(at).trimStart();
    return rest === '' || /^[,}\]]/.test(rest) || /^\/[/*]/.test(rest);
  }

  private object(depth: number) {
    this.index++;
    const out: Record<string, unknown> = {};
    for (;;) {
      this.skip();
      const c = this.text[this.index];
      if (c === undefined) return out;
      if (c === '}') { this.index++; return out; }
      if (c === ',' || c === ';') { this.index++; continue; }
      if (c === ']') return out;
      const key = c in CLOSERS ? this.string() : this.bareword(/[:=,}\s]/);
      if (!key) throw new LooseJsonError(`Expected a key at ${this.index}.`);
      this.skip();
      if (this.text[this.index] === ':' || this.text[this.index] === '=') this.index++;
      this.skip();
      const next = this.text[this.index];
      if (next === undefined || next === '}' || next === ',') { out[key] = null; continue; }
      out[key] = this.value(depth + 1);
    }
  }

  private array(depth: number) {
    this.index++;
    const out: unknown[] = [];
    for (;;) {
      this.skip();
      const c = this.text[this.index];
      if (c === undefined) return out;
      if (c === ']') { this.index++; return out; }
      if (c === ',') { this.index++; continue; }
      if (c === '}') return out;
      out.push(this.value(depth + 1));
    }
  }

  /**
   * A quoted string. A closing quote that is not followed by a delimiter is treated as part of the
   * text, so `"he said "hi" today"` survives, and an apostrophe inside 'don't' does too.
   */
  private string() {
    const s = this.text;
    const open = s[this.index++];
    const close = CLOSERS[open];
    let out = '';
    while (this.index < s.length) {
      const c = s[this.index++];
      if (c === '\\') {
        const e = s[this.index++];
        if (e === undefined) break;
        if (e === 'n') out += '\n';
        else if (e === 't') out += '\t';
        else if (e === 'r') out += '\r';
        else if (e === 'b') out += '\b';
        else if (e === 'f') out += '\f';
        else if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(s.slice(this.index, this.index + 4))) {
          out += String.fromCharCode(parseInt(s.slice(this.index, this.index + 4), 16));
          this.index += 4;
        } else out += e;
        continue;
      }
      if (close.includes(c) && this.closesHere()) return out;
      out += c;
    }
    return out;
  }

  private closesHere() {
    const rest = this.text.slice(this.index);
    if (/^\s*(?:$|[,}\]:]|\/[/*])/.test(rest)) return true;
    // A newline followed by something that starts a key or closes a block also ends the text.
    return /^[ \t]*\r?\n\s*(?:["'“}\]]|[A-Za-z_$][\w$-]*\s*[:=])/.test(rest);
  }

  private bareword(stop: RegExp) {
    const start = this.index;
    while (this.index < this.text.length && !stop.test(this.text[this.index])) this.index++;
    return this.text.slice(start, this.index).trim();
  }
}
