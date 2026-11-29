import { parse } from 'yaml';
import { addIsoDays, requireIsoDate } from '../domain/date.ts';
import { startOfWeek } from '../commitments/schedule.ts';
import type { AnalysisParameters, AnalysisQuery, AnalysisValue } from './types.ts';

export const RENDERERS = ['table', 'metric', 'line', 'bar', 'stacked', 'scatter', 'heatmap', 'progress', 'commitments', 'tree', 'graph'] as const;
export type RendererKind = typeof RENDERERS[number];
export interface AnalysisSpec extends AnalysisQuery {
  render: RendererKind;
  title?: string;
  x?: string;
  y?: string;
  series?: string;
  label?: string;
  value?: string;
  target?: string;
  id?: string;
  parent?: string;
  status?: string;
  format?: 'duration' | 'number' | 'text';
  unit?: string;
  color?: string;
  background?: string;
  text_color?: string;
  colors?: Record<string,string>;
  color_column?: string;
  height: number;
  from?: string;
  to?: string;
}

export interface DateRange { from: string; to: string }

export function resolveDateRange(range: string, today: string, firstDay = 1): DateRange | null {
  requireIsoDate(today, 'Today');
  const value = range.trim().toLowerCase();
  const absolute=/^(\d{4}-\d{2}-\d{2})(?:\.\.(\d{4}-\d{2}-\d{2}))?$/.exec(value);
  if(absolute){
    const from=absolute[1],to=absolute[2]??from;
    requireIsoDate(from,'Range start');requireIsoDate(to,'Range end');
    if(from>to)throw new Error('Range start follows range end.');
    return {from,to};
  }
  if (value === 'all-time' || value === 'all') return null;
  if (value === 'today') return { from: today, to: today };
  if (value === 'yesterday') {
    const date = addIsoDays(today, -1);
    return { from: date, to: date };
  }
  if (value === 'this-week' || value === 'last-week' || value === 'previous-week') {
    const from = addIsoDays(startOfWeek(today, firstDay), value === 'this-week' ? 0 : -7);
    return { from, to: addIsoDays(from, 6) };
  }
  if (['this-month', 'last-month', 'previous-month', 'this-year', 'last-year', 'previous-year'].includes(value)) {
    const date = new Date(today + 'T00:00:00Z');
    const year = value.endsWith('year'), prior = !value.startsWith('this');
    date.setUTCDate(1);
    if (year) date.setUTCMonth(0);
    if (prior) date.setUTCMonth(date.getUTCMonth() - (year ? 12 : 1));
    const from = date.toISOString().slice(0, 10);
    date.setUTCMonth(date.getUTCMonth() + (year ? 12 : 1));
    return { from, to: addIsoDays(date.toISOString().slice(0, 10), -1) };
  }
  const match = /^(past|next)-(\d+)-(days|weeks)$/.exec(value);
  if (match) {
    const count = Number(match[2]) * (match[3] === 'weeks' ? 7 : 1);
    if (!Number.isSafeInteger(count) || count < 1 || count > 36_500) throw new Error('Range must contain 1 to 36,500 days.');
    return match[1] === 'past' ? { from: addIsoDays(today, 1 - count), to: today }
      : { from: today, to: addIsoDays(today, count - 1) };
  }
  throw new Error(`Unknown relative range: ${range}`);
}

function mapping(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new Error(`${label} must be a YAML mapping.`);
  }
  return value as Record<string, unknown>;
}

export function requireHexColor(value:unknown,label:string):string{
  if(typeof value!=='string'||!/^#[0-9a-f]{6}$/i.test(value.trim()))throw new Error(`${label} must be a quoted #RRGGBB color.`);
  return value.trim();
}

export function parseAnalysis(source: string, today: string, firstDay = 1): AnalysisSpec {
  if (source.length > 65_536) throw new Error('Analysis block is too large.');
  let sql = source.trim();
  let options: Record<string, unknown> = {};
  // Only treat a separator as YAML if the block starts with a mapping, not
  // when a SQL comment or a string contains a separator.
  if (/^\s*[a-z_]+\s*:/i.test(source)) {
    const separator = /^---[ \t]*$/m.exec(source);
    if (!separator || separator.index == null) throw new Error('Separate YAML options and SQL using a line containing ---.');
    options = mapping(parse(source.slice(0, separator.index), { maxAliasCount: 0 }) as unknown, 'Analysis options');
    sql = source.slice(separator.index + separator[0].length).trim();
  }
  const allowed = new Set(['render','title','x','y','series','label','value','target','id','parent','status','format','unit','height','range','from','to','params','color','background','text_color','colors','color_column']);
  for (const key of Object.keys(options)) if (!allowed.has(key)) throw new Error(`Unknown analysis option: ${key}`);
  const string = (key: string): string | undefined => {
    const v = options[key];
    if (v == null) return undefined;
    if (typeof v !== 'string' || !v.trim() || v.length > 500) throw new Error(`${key} must be text.`);
    return v;
  };
  const render = string('render') ?? 'table';
  if (!(RENDERERS as readonly string[]).includes(render)) throw new Error(`Unknown renderer: ${render}`);
  const format = string('format');
  if (format && !['duration','number','text'].includes(format)) throw new Error('Use format: duration, number or text.');
  let from = string('from'), to = string('to');
  const range = string('range');
  if (range) {
    if (from || to) throw new Error('Use range or from/to, not both.');
    const resolved = resolveDateRange(range, today, firstDay);
    from = resolved?.from;
    to = resolved?.to;
  }
  if (from) requireIsoDate(from, 'from');
  if (to) requireIsoDate(to, 'to');
  if (from && to && from > to) throw new Error('from must not follow to.');
  const params: AnalysisParameters = { ':today': today };
  if (from) params[':from'] = from;
  if (to) params[':to'] = to;
  if (options.params != null) {
    for (const [key, value] of Object.entries(mapping(options.params, 'params'))) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || ['today','from','to'].includes(key)) throw new Error(`Invalid or reserved parameter: ${key}`);
      if (value !== null && typeof value !== 'string' && (typeof value !== 'number' || !Number.isFinite(value))) {
        throw new Error(`Parameter ${key} must be text, a number or null.`);
      }
      params[':' + key] = value as AnalysisValue;
    }
  }
  const height = options.height ?? 300;
  if (typeof height !== 'number' || !Number.isFinite(height) || height < 120 || height > 800) throw new Error('height must be 120–800 px.');
  const spec: AnalysisSpec = { sql, params, render: render as RendererKind, height, from, to,
    format: format as AnalysisSpec['format'] };
  for (const key of ['title','x','y','series','label','value','target','id','parent','status','unit','color_column'] as const) spec[key] = string(key);
  for(const key of ['color','background','text_color'] as const)if(options[key]!=null)spec[key]=requireHexColor(options[key],key);
  if(options.colors!=null){
    const entries=Object.entries(mapping(options.colors,'colors'));
    if(entries.length>200)throw new Error('colors supports at most 200 entries.');
    spec.colors=Object.fromEntries(entries.map(([key,value])=>{
      if(!key.trim()||key.length>500)throw new Error('Color keys must be nonempty labels of at most 500 characters.');
      return [key,requireHexColor(value,'colors.'+key)];
    }));
  }
  return spec;
}
