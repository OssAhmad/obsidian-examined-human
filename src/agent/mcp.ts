// A minimal Model Context Protocol server with no SDK and no transport. The built-in coach calls it
// in-process; the same JSON-RPC handler can sit behind a socket or HTTP, the way the desktop plugin's
// draft bridge does. It speaks the stateless MCP 2026-07-28 (server/discover, per-request _meta) and
// still answers the 2025-11-25 initialize handshake for older clients.
import { coerceObject, type Schema } from './schema.ts';
import { normalizeToolName, suggestToolName } from './tool-text.ts';

export const MCP_PROTOCOL_VERSION = '2026-07-28';
export const MCP_SUPPORTED_VERSIONS = ['2026-07-28', '2025-11-25'] as const;
const META_VERSION = 'io.modelcontextprotocol/protocolVersion';

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}
export interface TextContent { type: 'text'; text: string }
export interface CallToolResult { content: TextContent[]; structuredContent?: unknown; isError?: boolean }

/** What a tool did, for the app (cards, undo, navigation); never sent to the model. */
export interface ToolEffect { kind: string; [key: string]: unknown }
export interface ToolOutcome { result: CallToolResult; effect?: ToolEffect }

export interface AgentTool<C = unknown> {
  name: string;
  title: string;
  description: string;
  inputSchema: Schema & { type: 'object' };
  annotations?: ToolAnnotations;
  /** Other field names models use for this tool's inputs: squashed name → real name. */
  synonyms?: Readonly<Record<string, string>>;
  run(args: Record<string, unknown>, context: C): Promise<ToolOutcome> | ToolOutcome;
}
export interface Resource { uri: string; name: string; title?: string; description?: string; mimeType: string; read(): string }

export const text = (value: string, structuredContent?: unknown): CallToolResult =>
  ({ content: [{ type: 'text', text: value }], ...(structuredContent === undefined ? {} : { structuredContent }) });
export const failure = (value: string): CallToolResult => ({ content: [{ type: 'text', text: value }], isError: true });

interface Rpc { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown }
export interface CallOutcome extends ToolOutcome {
  /** The tool that ran, after spelling repair. */
  name?: string;
  /** The repaired arguments. */
  args?: Record<string, unknown>;
  /** Why the call did not run: an unknown tool or arguments that could not be repaired. */
  rejected?: 'unknown-tool' | 'arguments';
}

export class McpServer<C = unknown> {
  private readonly info: { name: string; version: string; instructions?: string };
  private readonly tools: readonly AgentTool<C>[];
  private readonly resources: readonly Resource[];

  constructor(info: { name: string; version: string; instructions?: string }, tools: readonly AgentTool<C>[], resources: readonly Resource[] = []) {
    this.info = info;
    this.tools = tools;
    this.resources = resources;
  }

  /** Tools in a fixed order, so prompts that embed them stay byte-identical and cacheable. */
  listTools() {
    return this.tools.map(tool => ({
      name: tool.name, title: tool.title, description: tool.description, inputSchema: tool.inputSchema,
      ...(tool.annotations ? { annotations: tool.annotations } : {}),
    }));
  }

  tool(name: string) { return this.tools.find(tool => tool.name === name); }
  names() { return this.tools.map(tool => tool.name); }

  /**
   * Repairs the tool name's spelling and the arguments, then runs the tool. Problems come back as a
   * tool error that says what to fix; nothing runs with arguments that failed validation.
   */
  async callTool(name: string, args: unknown, context: C): Promise<CallOutcome> {
    const known = this.names();
    const repaired = normalizeToolName(name, known);
    const tool = this.tool(repaired);
    if (!tool) {
      const hint = suggestToolName(name, known);
      return {
        rejected: 'unknown-tool',
        result: failure(`There is no tool named "${name}".${hint ? ` Did you mean ${hint}?` : ''} Available tools: ${known.join(', ')}. Nothing was done.`),
      };
    }
    const { value, problems } = coerceObject(tool.inputSchema, args, tool.synonyms);
    if (problems.length) {
      const fields = Object.keys(tool.inputSchema.properties ?? {}).join(', ');
      return {
        name: tool.name, args: value, rejected: 'arguments',
        result: failure(`${tool.name} did NOT run. ${problems.join(' ')} Its fields are: ${fields}. Pass them directly, not inside "arguments".`),
      };
    }
    try {
      return { ...await tool.run(value, context), name: tool.name, args: value };
    } catch (error) {
      return { name: tool.name, args: value, result: failure(error instanceof Error ? error.message : String(error)) };
    }
  }

  /** One JSON-RPC 2.0 message. Notifications return null. */
  async handle(message: unknown, context: C): Promise<object | null> {
    const rpc = (message && typeof message === 'object' ? message : {}) as Rpc;
    if (rpc.id === undefined) return null;
    const id = rpc.id;
    const params = (rpc.params && typeof rpc.params === 'object' ? rpc.params : {}) as Record<string, unknown>;
    const meta = (params._meta && typeof params._meta === 'object' ? params._meta : {}) as Record<string, unknown>;
    const stateless = meta[META_VERSION] === MCP_PROTOCOL_VERSION || rpc.method === 'server/discover';
    const complete = (result: object, cached = false) =>
      ({ jsonrpc: '2.0', id, result: stateless ? { resultType: 'complete', ...result, ...(cached ? { ttlMs: 300_000, cacheScope: 'private' } : {}) } : result });
    const error = (code: number, text: string) => ({ jsonrpc: '2.0', id, error: { code, message: text } });
    if (rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') return error(-32600, 'Invalid JSON-RPC request.');
    if (typeof meta[META_VERSION] === 'string' && !(MCP_SUPPORTED_VERSIONS as readonly string[]).includes(meta[META_VERSION])) {
      return error(-32602, `Unsupported protocol version ${String(meta[META_VERSION])}. Supported: ${MCP_SUPPORTED_VERSIONS.join(', ')}.`);
    }
    const capabilities = { tools: { listChanged: false }, ...(this.resources.length ? { resources: { listChanged: false } } : {}) };
    switch (rpc.method) {
      case 'server/discover':
        return complete({
          supportedVersions: MCP_SUPPORTED_VERSIONS, capabilities,
          serverInfo: { name: this.info.name, version: this.info.version },
          ...(this.info.instructions ? { instructions: this.info.instructions } : {}),
        }, true);
      case 'initialize':
        return complete({
          protocolVersion: '2025-11-25', capabilities,
          serverInfo: { name: this.info.name, version: this.info.version },
          ...(this.info.instructions ? { instructions: this.info.instructions } : {}),
        });
      case 'ping': return complete({});
      case 'tools/list': return complete({ tools: this.listTools() }, true);
      case 'tools/call': {
        if (typeof params.name !== 'string') return error(-32602, 'tools/call needs a tool name.');
        if (!this.tool(normalizeToolName(params.name, this.names()))) return error(-32602, `Unknown tool: ${params.name}`);
        const { result } = await this.callTool(params.name, params.arguments ?? {}, context);
        return complete(result);
      }
      case 'resources/list':
        return complete({ resources: this.resources.map(({ uri, name, title, description, mimeType }) => ({ uri, name, title, description, mimeType })) }, true);
      case 'resources/read': {
        const resource = this.resources.find(item => item.uri === params.uri);
        if (!resource) return error(stateless ? -32602 : -32002, `Resource not found: ${String(params.uri)}`);
        return complete({ contents: [{ uri: resource.uri, mimeType: resource.mimeType, text: resource.read() }] }, true);
      }
      default: return error(-32601, `Method not found: ${rpc.method}`);
    }
  }
}
