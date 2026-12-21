export function dashboardElement<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement, tag: K, options: {cls?: string; text?: string; type?: string; value?: string; attr?: Record<string, string>} = {},
): HTMLElementTagNameMap[K] {
  const child = parent.ownerDocument.createElement(tag);
  if (options.cls) child.className = options.cls;
  if (options.text !== undefined) child.textContent = options.text;
  if (options.type !== undefined) child.setAttribute('type', options.type);
  if (options.value !== undefined) child.setAttribute('value', options.value);
  for (const [key, value] of Object.entries(options.attr ?? {})) child.setAttribute(key, value);
  parent.appendChild(child);
  return child;
}

export function formatDashboardDateLabel(value: string, format: 'MMM D'|'MMM YYYY'|'MMM D, YYYY'): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parsed = new Date(value + 'T12:00:00Z');
  if (Number.isNaN(parsed.getTime()) || !parsed.toISOString().startsWith(value)) return value;
  const month = new Intl.DateTimeFormat(undefined, {month: 'short', timeZone: 'UTC'}).format(parsed);
  const day = parsed.getUTCDate();
  return format === 'MMM D' ? `${month} ${day}`
    : format === 'MMM YYYY' ? `${month} ${parsed.getUTCFullYear()}` : `${month} ${day}, ${parsed.getUTCFullYear()}`;
}

export function dashboardTable(host: HTMLElement, headings: readonly string[], options: {cls: string}): HTMLTableElement {
  const table = dashboardElement(host, 'table', options);
  const header = dashboardElement(dashboardElement(table, 'thead'), 'tr');
  for (const text of headings) dashboardElement(header, 'th', {text, attr: {scope: 'col'}});
  return table;
}

export function dashboardCells(row: HTMLTableRowElement, values: readonly string[]): void {
  for (const text of values) dashboardElement(row, 'td', {text});
}

export function formatDashboardDate(value: string | null): string {
  if (!value) return '—';
  return formatDashboardDateLabel(value, 'MMM D, YYYY');
}

export function formatDashboardDuration(totalMinutes: number): string {
  const minutes = Math.max(0, Math.round(totalMinutes));
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

export function formatDashboardNumber(value: number, maximumFractionDigits = 1): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits }).format(value);
}

export function formatDashboardAmount(value: number, currency: string): string {
  const maximumFractionDigits = value !== 0 && Math.abs(value) < 0.01 ? 8 : 2;
  return `${formatDashboardNumber(value, maximumFractionDigits)} ${currency}`;
}

export function formatDashboardPercent(value: number | null): string {
  return value == null ? '—' : `${formatDashboardNumber(value * 100, 1)}%`;
}

export function humanizeDashboardCode(value: string | null): string {
  if (!value) return 'Unspecified';
  return value.split('_').join(' ').replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

export function createDashboardMetric(
  container: HTMLElement,
  label: string,
  value: string,
  detail: string,
  tone?: 'positive' | 'negative' | 'warning',
): HTMLElement {
  const card = dashboardElement(container, 'div', { cls: `examined-human-domain-metric${tone ? ` is-${tone}` : ''}` });
  dashboardElement(card, 'div', { cls: 'examined-human-domain-metric-label', text: label });
  dashboardElement(card, 'div', { cls: 'examined-human-domain-metric-value', text: value });
  dashboardElement(card, 'div', { cls: 'examined-human-domain-metric-detail', text: detail });
  return card;
}

export function createDashboardPanel(
  container: HTMLElement,
  title: string,
  subtitle: string,
  wide = false,
): HTMLElement {
  const panel = dashboardElement(container, 'section', { cls: `examined-human-domain-panel${wide ? ' is-wide' : ''}` });
  const header = dashboardElement(panel, 'div', { cls: 'examined-human-domain-panel-header' });
  dashboardElement(header, 'h3', { text: title });
  dashboardElement(header, 'div', { cls: 'examined-human-domain-panel-subtitle', text: subtitle });
  return panel;
}

export interface DashboardBarRecord {
  label: string;
  value: number;
  displayValue: string;
  detail?: string;
}

export function renderDashboardBars(container: HTMLElement, records: DashboardBarRecord[]): void {
  if (records.length === 0) {
    dashboardElement(container, 'div', { cls: 'examined-human-domain-empty', text: 'No data was recorded in this period.' });
    return;
  }
  const max = Math.max(...records.map((record) => Math.abs(record.value)), 1);
  const list = dashboardElement(container, 'div', { cls: 'examined-human-domain-bars' });
  for (const record of records) {
    const row = dashboardElement(list, 'div', { cls: 'examined-human-domain-bar-row' });
    const heading = dashboardElement(row, 'div', { cls: 'examined-human-domain-bar-heading' });
    dashboardElement(heading, 'span', { text: record.label });
    dashboardElement(heading, 'strong', { text: record.displayValue });
    const track = dashboardElement(row, 'div', { cls: 'examined-human-domain-bar-track' });
    const fill = dashboardElement(track, 'div', { cls: 'examined-human-domain-bar-fill' });
    fill.style.width = `${Math.max(2, (Math.abs(record.value) / max) * 100)}%`;
    if (record.detail) dashboardElement(row, 'div', { cls: 'examined-human-domain-bar-detail', text: record.detail });
  }
}

export interface DashboardTrendRecord {
  label: string;
  value: number;
  displayValue: string;
  ariaLabel: string;
}

export interface DashboardLineRecord {
  label: string;
  value: number | null;
  displayValue: string;
  ariaLabel: string;
}

function svgElement<K extends keyof SVGElementTagNameMap>(
  parent: Element,
  name: K,
  attributes: Record<string, string> = {},
): SVGElementTagNameMap[K] {
  const child = parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) child.setAttribute(key, value);
  parent.appendChild(child);
  return child;
}

export function renderDashboardLine(container: HTMLElement, records: DashboardLineRecord[], ariaLabel: string): void {
  const values = records.map((record) => record.value).filter((value): value is number => value != null && Number.isFinite(value));
  if (values.length === 0) {
    dashboardElement(container, 'div', { cls: 'examined-human-domain-empty', text: 'No valued balance history is available in this period.' });
    return;
  }
  const width = 760;
  const height = 250;
  const padding = { top: 18, right: 18, bottom: 38, left: 68 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  let minimum = Math.min(...values);
  let maximum = Math.max(...values);
  if (minimum === maximum) {
    const breathingRoom = Math.max(Math.abs(minimum) * 0.05, 1);
    minimum -= breathingRoom;
    maximum += breathingRoom;
  }
  const x = (index: number): number => padding.left + (records.length === 1 ? plotWidth / 2 : (index / (records.length - 1)) * plotWidth);
  const y = (value: number): number => padding.top + ((maximum - value) / (maximum - minimum)) * plotHeight;
  const svg = svgElement(container, 'svg', {
    class: 'examined-human-domain-line-chart',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': ariaLabel,
  });
  svgElement(svg, 'line', {
    class: 'examined-human-domain-line-axis',
    x1: String(padding.left), y1: String(padding.top + plotHeight),
    x2: String(width - padding.right), y2: String(padding.top + plotHeight),
  });
  if (minimum <= 0 && maximum >= 0) {
    svgElement(svg, 'line', {
      class: 'examined-human-domain-line-zero',
      x1: String(padding.left), y1: String(y(0)), x2: String(width - padding.right), y2: String(y(0)),
    });
  }

  let segment: string[] = [];
  const flushSegment = (): void => {
    if (segment.length === 0) return;
    svgElement(svg, 'polyline', {
      class: 'examined-human-domain-line-series',
      points: segment.join(' '),
    });
    segment = [];
  };
  records.forEach((record, index) => {
    if (record.value == null || !Number.isFinite(record.value)) {
      flushSegment();
      return;
    }
    segment.push(`${x(index)},${y(record.value)}`);
  });
  flushSegment();

  records.forEach((record, index) => {
    if (record.value == null || !Number.isFinite(record.value)) return;
    const point = svgElement(svg, 'circle', {
      class: 'examined-human-domain-line-point',
      cx: String(x(index)), cy: String(y(record.value)), r: records.length <= 60 ? '3.2' : '2.2',
      tabindex: '0',
      'aria-label': `${record.ariaLabel}: ${record.displayValue}`,
    });
    const title = svgElement(point, 'title');
    title.textContent = `${record.ariaLabel}: ${record.displayValue}`;
  });

  const axisLabels: Array<{ x: number; y: number; text: string; anchor: string }> = [
    { x: padding.left - 8, y: padding.top + 4, text: formatDashboardNumber(maximum, 2), anchor: 'end' },
    { x: padding.left - 8, y: padding.top + plotHeight, text: formatDashboardNumber(minimum, 2), anchor: 'end' },
  ];
  const dateIndexes = [...new Set([0, Math.floor((records.length - 1) / 2), records.length - 1])];
  for (const index of dateIndexes) {
    axisLabels.push({
      x: x(index), y: height - 12, text: records[index].label,
      anchor: index === 0 ? 'start' : index === records.length - 1 ? 'end' : 'middle',
    });
  }
  for (const label of axisLabels) {
    const text = svgElement(svg, 'text', {
      class: 'examined-human-domain-line-label',
      x: String(label.x), y: String(label.y), 'text-anchor': label.anchor,
    });
    text.textContent = label.text;
  }
}

export function renderDashboardTrend(container: HTMLElement, records: DashboardTrendRecord[]): void {
  if (records.length === 0) {
    dashboardElement(container, 'div', { cls: 'examined-human-domain-empty', text: 'No trend data was recorded in this period.' });
    return;
  }
  const max = Math.max(...records.map((record) => record.value), 1);
  const chart = dashboardElement(container, 'ol', { cls: 'examined-human-domain-trend' });
  for (const record of records) {
    const item = dashboardElement(chart, 'li', {
      cls: 'examined-human-domain-trend-item',
      attr: { 'aria-label': `${record.ariaLabel}: ${record.displayValue}`, title: `${record.ariaLabel}: ${record.displayValue}` },
    });
    // A zero day is a faint baseline, not a full-height bar; the item's label still states the value.
    dashboardElement(item, 'div', {
      cls: record.value === 0 ? 'examined-human-domain-trend-value is-zero' : 'examined-human-domain-trend-value',
      text: record.value === 0 ? '' : record.displayValue,
      attr: { style: `--examined-human-domain-height:${Math.max(4, (record.value / max) * 100)}%` },
    });
    dashboardElement(item, 'div', { cls: 'examined-human-domain-trend-label', text: record.label });
  }
}
