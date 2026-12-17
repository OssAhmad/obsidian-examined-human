import { appendElement } from './portable-dom.ts';

/** Keep the scroll wrapper, data and row actions with the feature that owns them. Plain DOM, so Android can use it too. */
export function createRecordTable(
  host: HTMLElement, headings: readonly string[], options: { cls: string; attr?: Record<string, string> },
): HTMLTableElement {
  const table = appendElement(host, 'table', options);
  const header = appendElement(appendElement(table, 'thead'), 'tr');
  for (const text of headings) appendElement(header, 'th', { text, attr: { scope: 'col' } });
  return table;
}

export function appendTextCells(row: HTMLTableRowElement, values: readonly string[]): void {
  for (const text of values) appendElement(row, 'td', { text });
}
