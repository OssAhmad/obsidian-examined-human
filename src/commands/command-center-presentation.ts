export const COMMAND_TABS = [
  ['foods', 'Foods'], ['engagements', 'Engagements'], ['commitments', 'Commitments'], ['exercises', 'Exercises'],
  ['accounts', 'Accounts'], ['health', 'Health'], ['valuation', 'Valuation'], ['batch', 'Batch'],
] as const;
export type CommandCenterTab = typeof COMMAND_TABS[number][0];

function add<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, cls: string, text?: string, attr: Record<string,string> = {}): HTMLElementTagNameMap[K] {
  if (typeof parent.createEl === 'function') return parent.createEl(tag, { cls, text, attr });
  const result = parent.ownerDocument.createElement(tag);
  result.className = cls;
  if (text != null) result.textContent = text;
  for (const [k,v] of Object.entries(attr)) result.setAttribute(k,v);
  parent.appendChild(result);
  return result;
}

export function renderCommandTabs(parent: HTMLElement, active: CommandCenterTab, counts: Partial<Record<CommandCenterTab,number | null>>, select: (tab: CommandCenterTab) => void): void {
  const tabs = add(parent, 'div', 'examined-human-command-tabs', undefined, { 'aria-label':'Command Center sections' });
  for (const [tab, label] of COMMAND_TABS) {
    const count = counts[tab];
    add(tabs, 'button', tab === active ? 'is-selected' : '', count == null ? label : label + ' (' + count + ')',
      { type:'button', 'aria-pressed':String(tab === active) }).addEventListener('click', () => select(tab));
  }
}

export function renderCommandCatalogRow(parent: HTMLElement, name: string, meta: string, selected: boolean, activate: () => void): void {
  const button = add(parent, 'button', 'examined-human-command-food-item' + (selected ? ' is-selected' : ''), undefined, { type:'button', title:name });
  add(button, 'strong', 'examined-human-command-item-name', name);
  add(button, 'span', 'examined-human-command-item-meta', meta);
  button.addEventListener('click', activate);
}

export function renderCommandBatch(parent: HTMLElement, review: (lines: string[]) => void): void {
  const panel = add(parent,'section','examined-human-daily-panel examined-human-command-batch');
  add(panel,'h3','','Batch commands');
  add(panel,'div','examined-human-daily-section-subtitle','Paste one command per line. Review the validated batch and confirm to save it to the database.');
  const input = add(panel,'textarea','',undefined,{rows:'12','aria-label':'Batch commands',placeholder:'SESSION_TYPE_ADD | code | label | description'});
  const actions = add(panel,'div','examined-human-modal-actions');
  add(actions,'button','mod-cta','Review batch',{type:'button'}).addEventListener('click', () => review(input.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean)));
}
