/** Shared renderers use native DOM without patching browser prototypes. */
export function appendElement<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement, tag: K,
  options: { cls?: string; text?: string; value?: string; type?: string; attr?: Record<string, string> } = {},
): HTMLElementTagNameMap[K] {
  const node = parent.ownerDocument.createElement(tag);
  if (options.cls) node.className = options.cls;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.type !== undefined) node.setAttribute('type', options.type);
  if (options.value !== undefined) {
    node.setAttribute('value', options.value);
    if (node instanceof Object && 'value' in node) node.value = options.value;
  }
  for (const [name, value] of Object.entries(options.attr ?? {})) node.setAttribute(name, value);
  parent.appendChild(node);
  return node;
}

const reportDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export function portableReportDate(value: string | null): string {
  if (!value) return '-';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? value : reportDate.format(date);
}
