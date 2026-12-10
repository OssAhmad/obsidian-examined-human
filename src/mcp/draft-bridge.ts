import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { McpDraftMutationInput, McpDraftMutationResult, McpDraftSnapshot, McpRowDeletion } from '../logger/daily-draft-import.ts';
import { DAILY_EDIT_SECTIONS } from '../logger/daily-row-edit.ts';
import { requireIsoDate } from '../domain/date.ts';

type DesktopServer = Server & { closeAllConnections?(): void };

export interface DesktopHttpModule {
  createServer(handler: (req: IncomingMessage, res: ServerResponse) => void): DesktopServer;
}

export interface McpDraftReadResult extends McpDraftSnapshot {
  revision: string;
}

export interface McpDraftSaveResult extends McpDraftMutationResult {
  revision: string;
}

type McpDraftPreviewResult = Omit<McpDraftSaveResult, 'rows'> & {
  rows: Array<Pick<McpDraftSnapshot['rows'][number], 'section' | 'text'>>;
};

export interface McpDraftBridgeHandlers {
  today: () => string;
  version: string;
  readDraft: (date: string) => Promise<McpDraftReadResult>;
  previewDraft: (date: string, revision: string, input: McpDraftMutationInput) => Promise<McpDraftPreviewResult>;
  saveDraft: (date: string, revision: string, input: McpDraftMutationInput) => Promise<McpDraftSaveResult>;
}

const PROTOCOL_VERSION = '2025-11-25';
const MAX_BODY_BYTES = 512 * 1024;
const ROW_TARGET_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ref: { type: 'string', description: 'Row ref returned by read_daily_draft, e.g. Sessions:markdown:1' },
    section: { type: 'string', enum: DAILY_EDIT_SECTIONS },
  },
  required: ['ref'],
};

const TOOLS = [
  {
    name: 'read_daily_draft',
    description:
      'Read one day\'s Bulk Edit Daily Form Markdown draft, exact row refs (for targeted updates/deletions), validation issues, and its revision token.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        date: { type: 'string', description: 'ISO date (YYYY-MM-DD). Defaults to today.' },
      },
    },
  },
  {
    name: 'save_daily_draft',
    description:
      'Save edited Bulk Edit Markdown and/or targeted row replacements/deletions into a day\'s draft without validating the day. Set preview=true first to inspect effects without writing.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        date: { type: 'string', description: 'ISO date (YYYY-MM-DD) returned by read_daily_draft.' },
        revision: { type: 'string', description: 'Revision token returned by read_daily_draft.' },
        markdown: { type: 'string', description: 'Edited Bulk Edit Daily Form Markdown text.' },
        preview: { type: 'boolean', description: 'Dry-run only (no DB write). Defaults to false.' },
        replace: {
          type: 'array',
          description: 'Explicitly replace existing draft rows in place (safe for changing session times or fields).',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              ...ROW_TARGET_SCHEMA.properties,
              line: { type: 'string', description: 'Replacement row in strict Daily Form Markdown format.' },
            },
            required: ['ref', 'line'],
          },
        },
        delete: {
          type: 'array',
          description: 'Explicitly remove existing draft rows by ref.',
          items: ROW_TARGET_SCHEMA,
        },
      },
      required: ['date', 'revision'],
    },
  },
];

export function generateMcpToken(): string {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function fixedTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

function loadDesktopHttp(): DesktopHttpModule | null {
  const scope = globalThis as { require?: (id: string) => unknown; window?: { require?: (id: string) => unknown } };
  const loader = scope.require ?? scope.window?.require;
  if (typeof loader !== 'function') return null;
  try {
    return loader('http') as DesktopHttpModule;
  } catch {
    return null;
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(body));
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    req.on('data', (chunk: Uint8Array) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.destroy();
        reject(Object.assign(new Error('Request body too large.'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = new TextDecoder().decode(concatBytes(chunks));
        resolve(JSON.parse(text));
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload.'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function concatBytes(chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of chunks) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function requireIsoDateArg(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Pass the date in YYYY-MM-DD format.');
  requireIsoDate(value, 'Date');
  return value;
}

function requireObject(value: unknown, label: string, fields: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  const unexpected = Object.keys(value).find(key => !fields.includes(key));
  if (unexpected !== undefined) throw new Error(`Unknown field "${unexpected}" in ${label}.`);
  return value as Record<string, unknown>;
}

function requireText(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} must be a nonempty string.`);
  return value;
}

function parseTargets<T>(
  value: unknown, label: string, fields: readonly string[], parse: (row: Record<string, unknown>, label: string) => T,
): T[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error(`${label} must be an array.`);
  return value.map((item, index) => {
    const itemLabel = `${label}[${index}]`;
    return parse(requireObject(item, itemLabel, fields), itemLabel);
  });
}

function parseRowTarget(row: Record<string, unknown>, label: string): McpRowDeletion {
  const ref = requireText(row.ref, label + '.ref');
  if (row.section === undefined) return { ref };
  const section = DAILY_EDIT_SECTIONS.find(section => section === row.section);
  if (!section) throw new Error(`${label}.section must name a supported Daily section.`);
  return { ref, section };
}

function formatReadSummary(result: McpDraftReadResult): string {
  const lines = [
    `Date: ${result.date} (${result.validated ? 'validated' : result.hasDrafts ? 'draft' : 'empty'})`,
    `Revision: ${result.revision}`,
    `Rows (${result.rows.length}):`,
    ...result.rows.map(row => `- ${row.ref} => ${row.text}`),
  ];
  if (result.issues.length) {
    lines.push(`Issues (${result.issues.length}):`);
    for (const issue of result.issues) lines.push(`- ${issue.section}${issue.key ? ':' + issue.key : ''}: ${issue.message}`);
  }
  lines.push('', result.markdown);
  return lines.join('\n');
}

function formatSaveSummary(result: McpDraftSaveResult | McpDraftPreviewResult): string {
  const status = result.preview ? 'Preview (not saved)' : result.saved > 0 ? 'Saved draft' : 'No draft changes';
  const lines = [
    `${status} for ${result.date}`,
    `${result.preview ? 'Base revision' : 'Revision'}: ${result.revision}`,
    `Changes: ${result.saved} total, ${result.overridden} replaced, ${result.deleted} deleted, ${result.ambiguous} ambiguous`,
  ];
  if (result.warnings.length) {
    lines.push('Warnings:', ...result.warnings.map(w => `- ${w}`));
  }
  if (result.issues.length) {
    lines.push(`Remaining issues (${result.issues.length}):`, ...result.issues.map(i => `- ${i.section}: ${i.message}`));
  } else {
    lines.push('Remaining issues: 0');
  }
  return lines.join('\n');
}

export class McpDraftBridge {
  private server: DesktopServer | null = null;
  private boundPort: number | null = null;
  private lifecycle: Promise<unknown> = Promise.resolve();
  private generation = 0;

  constructor(
    private handlers: McpDraftBridgeHandlers,
    private httpLoader: () => DesktopHttpModule | null = loadDesktopHttp,
  ) {}

  get port(): number | null {
    return this.boundPort;
  }

  get running(): boolean {
    return this.boundPort !== null;
  }

  start(port: number, token: string): Promise<number | null> {
    const generation = ++this.generation;
    const isCurrent = () => generation === this.generation;
    this.boundPort = null;
    return this.transition(async () => {
      await this.closeListener();
      if (!isCurrent()) return null;
      if (!token.trim()) throw new Error('MCP draft bridge requires an authentication token.');
      const http = this.httpLoader();
      if (!http) throw new Error('Node http module is only available on Obsidian Desktop.');

      const server = http.createServer((req, res) => {
        void this.handleRequest(req, res, port, token, isCurrent);
      });

      const actualPort = await new Promise<number>((resolve, reject) => {
        const onError = (error: Error) => reject(error);
        server.once('error', onError);
        server.listen(port, '127.0.0.1', () => {
          server.removeListener('error', onError);
          const address = server.address();
          resolve(typeof address === 'object' && address ? address.port : port);
        });
      }).catch((error: unknown) => {
        if (isCurrent()) throw error;
        return null;
      });
      if (actualPort === null) return null;
      this.server = server;
      if (!isCurrent()) {
        await this.closeListener();
        return null;
      }
      this.boundPort = actualPort;
      return actualPort;
    });
  }

  stop(): Promise<void> {
    this.generation++;
    this.boundPort = null;
    return this.transition(() => this.closeListener());
  }

  private transition<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.lifecycle.then(operation);
    this.lifecycle = result.catch(() => undefined);
    return result;
  }

  private async closeListener(): Promise<void> {
    const active = this.server;
    this.server = null;
    if (!active) return;
    await new Promise<void>(resolve => {
      active.close(() => resolve());
      active.closeAllConnections?.();
    });
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse, expectedPort: number, token: string, isCurrent: () => boolean): Promise<void> {
    if (!isCurrent()) {
      sendJson(res, 503, { error: 'The MCP bridge configuration changed. Reconnect.' });
      return;
    }
    // Reject browser cross-origin requests cleanly per MCP transport security rules.
    if (req.headers.origin) {
      sendJson(res, 403, { error: 'Browser Origin requests are not permitted.' });
      return;
    }
    const host = req.headers.host?.toLowerCase();
    const activePort = this.boundPort ?? expectedPort;
    const allowedHosts = new Set([
      `127.0.0.1:${activePort}`,
      `localhost:${activePort}`,
      '127.0.0.1',
      'localhost',
    ]);
    if (!host || !allowedHosts.has(host)) {
      sendJson(res, 403, { error: 'Invalid Host header.' });
      return;
    }

    const auth = req.headers.authorization ?? '';
    const presented = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length).trim() : '';
    if (!presented || !fixedTimeEqual(presented, token)) {
      sendJson(res, 401, { error: 'Unauthorized' }, { 'WWW-Authenticate': 'Bearer' });
      return;
    }

    const urlPath = (req.url ?? '/').split('?')[0];
    if (urlPath !== '/mcp') {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }
    if (req.method === 'GET') {
      sendJson(res, 405, { error: 'SSE streams are disabled on this stateless endpoint; use POST /mcp.' }, { Allow: 'POST' });
      return;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'POST' });
      return;
    }

    let message: unknown;
    try {
      message = await readJsonBody(req);
    } catch (error) {
      const code = (error as { statusCode?: number }).statusCode ?? 400;
      sendJson(res, code, { jsonrpc: '2.0', id: null, error: { code: -32700, message: error instanceof Error ? error.message : String(error) } });
      return;
    }
    if (!isCurrent()) {
      sendJson(res, 503, { error: 'The MCP bridge configuration changed. Reconnect.' });
      return;
    }

    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Expected a single JSON-RPC 2.0 object.' } });
      return;
    }

    const rpc = message as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
    const id = rpc.id ?? null;
    if (rpc.id === undefined) {
      res.writeHead(202);
      res.end();
      return;
    }
    if (rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') {
      sendJson(res, 400, { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid JSON-RPC request.' } });
      return;
    }

    try {
      if (rpc.method === 'initialize') {
        sendJson(res, 200, {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: { name: 'examined-human-drafts', version: this.handlers.version },
          },
        });
        return;
      }
      if (rpc.method === 'ping') {
        sendJson(res, 200, { jsonrpc: '2.0', id, result: {} });
        return;
      }
      if (rpc.method === 'tools/list') {
        sendJson(res, 200, { jsonrpc: '2.0', id, result: { tools: TOOLS } });
        return;
      }
      if (rpc.method === 'tools/call') {
        const result = await this.callTool(rpc.params);
        sendJson(res, 200, { jsonrpc: '2.0', id, result });
        return;
      }
      sendJson(res, 200, { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${rpc.method}` } });
    } catch (error) {
      sendJson(res, 200, {
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: error instanceof Error ? error.message : String(error) },
      });
    }
  }

  private async callTool(params: unknown) {
    try {
      const request = requireObject(params, 'Tool parameters', ['name', 'arguments', '_meta']);
      const name = requireText(request.name, 'Tool name');
      if (name === 'read_daily_draft') {
        const args = requireObject(request.arguments === undefined ? {} : request.arguments, 'Read arguments', ['date']);
        const date = requireIsoDateArg(args.date === undefined ? this.handlers.today() : args.date);
        const result = await this.handlers.readDraft(date);
        return {
          content: [{ type: 'text', text: formatReadSummary(result) }],
          structuredContent: result,
        };
      }
      if (name === 'save_daily_draft') {
        const args = requireObject(request.arguments, 'Save arguments', ['date', 'revision', 'markdown', 'preview', 'replace', 'delete']);
        const date = requireIsoDateArg(args.date);
        const revision = requireText(args.revision, 'Revision');
        const { markdown, preview } = args;
        if (markdown !== undefined && typeof markdown !== 'string') throw new Error('Markdown must be a string.');
        if (preview !== undefined && typeof preview !== 'boolean') throw new Error('Preview must be a boolean.');
        const input: McpDraftMutationInput = {
          markdown,
          replace: parseTargets(args.replace, 'replace', ['ref', 'section', 'line'], (row, label) => ({
            ...parseRowTarget(row, label),
            line: requireText(row.line, label + '.line'),
          })),
          delete: parseTargets(args.delete, 'delete', ['ref', 'section'], parseRowTarget),
        };
        const result = preview
          ? await this.handlers.previewDraft(date, revision, input)
          : await this.handlers.saveDraft(date, revision, input);
        return {
          content: [{ type: 'text', text: formatSaveSummary(result) }],
          structuredContent: result,
        };
      }
      return { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true };
    } catch (error) {
      return { content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], isError: true };
    }
  }
}
