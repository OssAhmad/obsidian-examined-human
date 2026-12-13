/** Keep the scroll wrapper, data and row actions with the feature that owns them. */
export function createRecordTable(
  host: HTMLElement, headings: readonly string[], options: { cls: string; attr?: Record<string, string> },
): HTMLTableElement {
  const table = host.createEl('table', options);
  const header = table.createEl('thead').createEl('tr');
  for (const text of headings) header.createEl('th', { text, attr: { scope: 'col' } });
  return table;
}

export function appendTextCells(row: HTMLTableRowElement, values: readonly string[]): void {
  for (const text of values) row.createEl('td', { text });
}
