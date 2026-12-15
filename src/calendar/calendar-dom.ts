interface ElementOptions { cls?: string; text?: string; attr?: Record<string, string> }
export type ElementFactory = <K extends keyof HTMLElementTagNameMap>(tag: K) => HTMLElementTagNameMap[K];

export function appendElement<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement, tag: K, options: ElementOptions = {},
): HTMLElementTagNameMap[K] {
  // This renderer also runs in Android WebView without Obsidian DOM extensions.
  const element = parent.ownerDocument.createElement(tag);
  if (options.cls) element.className = options.cls;
  if (options.text !== undefined) element.textContent = options.text;
  for (const [key, value] of Object.entries(options.attr ?? {})) element.setAttribute(key, value);
  parent.appendChild(element);
  return element;
}
