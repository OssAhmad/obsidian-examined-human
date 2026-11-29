/** Delimited command fields, with JSON string quoting for new commands.
 * Legacy positional rows keep their original unquoted interpretation.
 */
export function splitQuotedFields(text: string, delimiter: string): string[] {
  const fields = [''];
  let quoted = false;
  let escaped = false;
  for (const ch of text) {
    if (escaped) {
      fields[fields.length - 1] += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && quoted) {
      fields[fields.length - 1] += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      quoted = !quoted;
      fields[fields.length - 1] += ch;
      continue;
    }
    if (ch === delimiter && !quoted)
      fields.push('');
    else
      fields[fields.length - 1] += ch;
  }
  if (quoted)
    throw new Error('Unclosed quoted command field.');
  return fields.map(field => field.trim());
}
export function decodeCommandValue(raw: string): string | null {
  const text = raw.trim();
  if (text === 'null')
    return null;
  if (text.startsWith('"')) {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'string')
      throw new Error('Expected a quoted string.');
    return value;
  }
  return text;
}
export function decodeSelector(raw: string): string {
  return raw.trim().startsWith('"') ? decodeCommandValue(raw) ?? '' : raw.trim();
}
export function parseNamedFields(args: readonly string[]): Map<string, string | null> {
  const fields = new Map<string, string | null>();
  for (const arg of args) {
    const match = /^([a-z_][a-z0-9_]*)\s*=\s*(.*)$/i.exec(arg);
    if (!match)
      throw new Error(`Expected field=value: ${arg}`);
    const key = match[1].toLowerCase();
    if (fields.has(key))
      throw new Error(`Duplicate field: ${key}`);
    fields.set(key, decodeCommandValue(match[2]));
  }
  if (!fields.size)
    throw new Error('Specify at least one named field.');
  return fields;
}
export function isNamedUpdate(command: string, args: readonly string[]): boolean {
  return command.endsWith('_UPDATE') && args.length > 1 && /^[a-z_][a-z0-9_]*\s*=/i.test(args[1]);
}
export function splitAdminFields(line: string): string[] {
  const delimiter = /^\s*[A-Z_]+\s*([|;])/.exec(line)?.[1] ?? '|';
  const positional = line.split(delimiter).map(field => field.trim());
  const command = positional[0];
  const named = isNamedUpdate(command, positional.slice(1))
    || (command === 'ENGAGEMENT_CREATE' && /^[a-z_][a-z0-9_]*\s*=/i.test(positional[2] ?? ''));
  if (!named && !command.startsWith('COMMITMENT_') && !positional[1]?.startsWith('"'))
    return positional;
  return splitQuotedFields(line, delimiter);
}
/** Shared, deterministic serializer for Command Center and future dashboards. */
export function formatNamedCommand(command: string, selector: string, fields: ReadonlyMap<string, string | null>): string {
  if (!/^[A-Z_]+$/.test(command))
    throw new Error('Invalid command name.');
  const encode = (value: string | null): string => value === null ? 'null' : JSON.stringify(value);
  return [command, encode(selector), ...[...fields].map(([key, value]) => {
      if (!/^[a-z_][a-z0-9_]*$/.test(key))
        throw new Error('Invalid command field.');
      return `${key}=${encode(value)}`;
    })].join(' | ');
}
