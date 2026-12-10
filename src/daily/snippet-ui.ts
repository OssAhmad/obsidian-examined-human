import { Modal, Notice, moment, setIcon, type App } from 'obsidian';
import { isIsoDate } from '../domain/date.ts';
import type { FormWorkflowServices } from '../plugin-services.ts';
import { DAILY_EDIT_SECTIONS, type DailyEditSection } from '../logger/daily-row-edit.ts';
import {
  isMultiEntrySnippet,
  readDailySnippets,
  searchDailySnippets,
  SNIPPET_FORMATS,
  snippetEntries,
  snippetPrefill,
  snippetTemplateLines,
  validateSnippet,
  type DailySnippet,
  type DailySnippetEntry,
} from './snippets.ts';

function renderSnippetEntryBlocks(
  container: HTMLElement,
  initial: DailySnippetEntry[],
  rowsAttr: string,
  includeHints: boolean,
): () => DailySnippetEntry[] {
  const entriesBox = container.createDiv({ cls: 'eh-snippet-blocks' });
  const blockState: Array<{ sectionEl: HTMLSelectElement; rowsEl: HTMLTextAreaElement }> = [];
  const snapshot = (): DailySnippetEntry[] => blockState.map(b => ({ section: b.sectionEl.value as DailyEditSection, template: b.rowsEl.value }));
  const renderBlocks = (items: DailySnippetEntry[]) => {
    entriesBox.empty();
    blockState.length = 0;
    for (const [pos, entry] of items.entries()) {
      const block = entriesBox.createDiv({ cls: 'eh-snippet-block' });
      const head = block.createDiv({ cls: 'eh-snippet-block-head' });
      const sectionLabel = head.createEl('label', { cls: 'eh-entry-field', text: 'Entry type' });
      const sectionEl = sectionLabel.createEl('select');
      for (const choice of DAILY_EDIT_SECTIONS) sectionEl.createEl('option', { value: choice, text: choice });
      sectionEl.value = entry.section;
      if (items.length > 1) {
        head.createEl('button', { text: 'Remove', cls: 'eh-snippet-remove-type', attr: { type: 'button', 'aria-label': `Remove entry type ${pos + 1}` } })
          .addEventListener('click', () => {
            const next = snapshot();
            next.splice(pos, 1);
            renderBlocks(next);
          });
      }
      const rowsLabel = block.createEl('label', { cls: 'eh-entry-field', text: 'Entry rows:' });
      const rowsEl = rowsLabel.createEl('textarea', { cls: 'eh-snippet-rows', attr: { rows: rowsAttr, spellcheck: 'false' } });
      rowsEl.value = entry.template;
      const hint = includeHints ? block.createDiv({ cls: 'eh-commitment-muted' }) : null;
      const updateFormat = () => {
        const format = SNIPPET_FORMATS[sectionEl.value as DailyEditSection];
        rowsEl.placeholder = format;
        hint?.setText(sectionEl.value === 'Sessions'
          ? format + ' (one row per line; or start-end | engagement | notes).'
          : format + ' (one row per line)');
      };
      sectionEl.addEventListener('change', updateFormat);
      updateFormat();
      blockState.push({ sectionEl, rowsEl });
    }
  };
  renderBlocks(initial);
  const addType = container.createEl('button', {
    text: 'Add another entry type',
    cls: 'eh-snippet-add-type',
    attr: { type: 'button' },
  });
  addType.addEventListener('click', () => {
    const current = snapshot();
    const nextSection = DAILY_EDIT_SECTIONS.find(s => !current.some(item => item.section === s)) ?? 'Sessions';
    current.push({ section: nextSection, template: '' });
    renderBlocks(current);
    blockState.at(-1)?.rowsEl.focus();
  });
  return snapshot;
}

export class SnippetSettingsModal extends Modal {
  private snippets: DailySnippet[];
  constructor(app: App, value: unknown, private saveSettings: (next: DailySnippet[]) => Promise<void>) {
    super(app);
    this.snippets = readDailySnippets(value);
  }
  override onOpen(): void { this.render(); }

  private render(): void {
    this.contentEl.empty();
    this.setTitle('Daily snippets');
    this.contentEl.createEl('p', { text: 'Snippets prefill a normal Daily Assessment editor. Leave any fields you want to enter later blank.' });
    for (const [index, snippet] of this.snippets.entries()) {
      const entries = snippetEntries(snippet);
      const rowCount = entries.reduce((sum, entry) => sum + snippetTemplateLines(entry.template).filter(Boolean).length, 0);
      const summary = entries.length > 1
        ? `${entries.map(e => e.section).join(' + ')} (${rowCount} rows)`
        : rowCount > 1
          ? `${snippet.section} (${rowCount} rows)`
          : snippet.section;
      const row = this.contentEl.createDiv({ cls: 'setting-item' });
      row.createDiv({ cls: 'setting-item-name', text: snippet.name + ' · ' + summary });
      const actions = row.createDiv({ cls: 'setting-item-control' });
      actions.createEl('button', { text: 'Edit', attr: { 'aria-label': 'Edit ' + snippet.name } })
        .addEventListener('click', () => this.edit(index));
    }
    this.contentEl.createEl('button', { text: 'New snippet', cls: 'mod-cta' }).addEventListener('click', () => this.edit());
  }

  private edit(index?: number): void {
    const selected = index === undefined ? undefined : this.snippets[index];
    this.contentEl.empty();
    this.setTitle(selected ? 'Edit snippet' : 'New snippet');
    const fields = this.contentEl.createDiv({ cls: 'eh-entry-fields' });
    const nameLabel = fields.createEl('label', { cls: 'eh-entry-field', text: 'Snippet name' });
    const name = nameLabel.createEl('input', { type: 'text', value: selected?.name ?? '', placeholder: 'Push day' });
    const readBlocks = renderSnippetEntryBlocks(
      this.contentEl,
      selected ? snippetEntries(selected) : [{ section: 'Sessions', template: '' }],
      '3',
      true,
    );
    const error = this.contentEl.createDiv({ cls: 'eh-inline-status', attr: { role: 'alert' } });
    const buttons = this.contentEl.createDiv({ cls: 'modal-button-container' });
    const save = buttons.createEl('button', { text: 'Save snippet', cls: 'mod-cta' });
    const cancel = buttons.createEl('button', { text: 'Cancel' });
    const remove = selected ? buttons.createEl('button', { text: 'Delete snippet', cls: 'mod-warning' }) : null;
    const addType = this.contentEl.querySelector<HTMLButtonElement>('.eh-snippet-add-type');
    const persist = async (next: DailySnippet[]) => {
      save.disabled = cancel.disabled = true;
      if (addType) addType.disabled = true;
      if (remove) remove.disabled = true;
      try {
        await this.saveSettings(next);
        this.snippets = next;
        this.render();
      } catch (reason) {
        error.setText(String(reason));
        save.disabled = cancel.disabled = false;
        if (addType) addType.disabled = false;
        if (remove) remove.disabled = false;
      }
    };
    save.addEventListener('click', () => {
      const next = this.snippets.filter((_, position) => position !== index);
      try {
        const entries = readBlocks();
        const definition = validateSnippet({ name: name.value, section: entries[0].section, template: entries[0].template, entries }, next);
        next.splice(index ?? next.length, 0, definition);
        void persist(next);
      } catch (reason) { error.setText(reason instanceof Error ? reason.message : String(reason)); }
    });
    remove?.addEventListener('click', () => { void persist(this.snippets.filter((_, position) => position !== index)); });
    cancel.addEventListener('click', () => this.render());
    name.focus();
  }
}

export class ApplySnippetModal extends Modal {
  private closed = false;
  private readonly databasePath: string;
  constructor(app: App, private plugin: FormWorkflowServices, private date: string, private snippet: DailySnippet) {
    super(app);
    this.databasePath = plugin.settings.databasePath;
  }

  override onOpen(): void {
    this.closed = false;
    this.contentEl.empty();
    this.setTitle(`${this.snippet.name} · ${this.date}`);
    const entries = snippetEntries(this.snippet);
    if (entries.some(item => item.section === 'Sessions') && entries.some(item => item.section === 'Exercise Details')) {
      this.contentEl.createEl('p', { text: 'Exercise session numbers refer to the Sessions rows in this snippet.' });
    }
    const readBlocks = renderSnippetEntryBlocks(
      this.contentEl,
      entries.map(item => ({ ...item })),
      '4',
      false,
    );
    const error = this.contentEl.createDiv({ cls: 'eh-inline-status', attr: { role: 'alert' } });
    const actions = this.contentEl.createDiv({ cls: 'modal-button-container' });
    const save = actions.createEl('button', { text: 'Add to draft', cls: 'mod-cta', attr: { type: 'button' } });
    const cancel = actions.createEl('button', { text: 'Cancel', attr: { type: 'button' } });
    const addType = this.contentEl.querySelector<HTMLButtonElement>('.eh-snippet-add-type');
    cancel.addEventListener('click', () => this.close());
    save.addEventListener('click', () => {
      if (save.disabled) return;
      if (this.databasePath !== this.plugin.settings.databasePath) {
        error.setText('The database changed. Reopen this snippet to apply it.');
        return;
      }
      const batch = readBlocks().map(entry => ({
        section: entry.section,
        lines: entry.template.split(/\r?\n/).map(line => line.trim()).filter(Boolean),
      })).filter(entry => entry.lines.length > 0);
      if (!batch.length) { error.setText('Enter at least one entry row.'); return; }
      save.disabled = cancel.disabled = true;
      if (addType) addType.disabled = true;
      error.setText('');
      const reader = typeof (this.plugin.database as Partial<{ readDailyEditor: unknown }>)?.readDailyEditor === 'function'
        ? this.plugin.database
        : this.plugin.logger;
      void reader.readDailyEditor(this.databasePath, this.date)
        .then(editor => {
          if (this.databasePath !== this.plugin.settings.databasePath) throw new Error('The database changed. Reopen this snippet to apply it.');
          return this.plugin.logger.saveDailySnippetEntries(this.databasePath, editor.checksum, this.date,
            moment().format('YYYY-MM-DD'), batch);
        })
        .then(async result => {
          this.close();
          const count = result.value;
          new Notice(`Added ${count} snippet ${count === 1 ? 'row' : 'rows'} to draft.`);
          if (this.databasePath === this.plugin.settings.databasePath) {
            await this.plugin.refreshDraftViews({ date: this.date, databaseChecksum: result.databaseChecksum }).catch(() => {
              new Notice('Snippet saved. Refresh Daily Assessment to see it.');
            });
          }
        })
        .catch((caught: unknown) => {
          if (this.closed) return;
          error.setText(caught instanceof Error ? caught.message : String(caught));
          save.disabled = cancel.disabled = false;
          if (addType) addType.disabled = false;
        });
    });
  }

  override onClose(): void {
    this.closed = true;
    this.contentEl.empty();
  }
}

let snippetPickerId=0;

export function renderSnippetPicker(
  host:HTMLElement,
  getSnippets:()=>unknown,
  expand:(section:DailyEditSection,prefill:string[])=>void,
  onApplySnippet?:(snippet:DailySnippet)=>void,
):void {
  const box=host.createDiv({cls:'eh-snippet-picker'});
  const id='eh-snippet-list-'+(++snippetPickerId);
  const trigger=box.createEl('button',{cls:'examined-human-toolbar-button',text:'Add Snippet',
    attr:{type:'button','aria-expanded':'false','aria-controls':id}});
  const dropdown=box.createDiv({cls:'eh-snippet-dropdown'});
  dropdown.hidden=true;
  const input=dropdown.createEl('input',{type:'text',placeholder:'Search snippets…',
    attr:{'aria-label':'Search snippets',autocomplete:'off',role:'combobox','aria-autocomplete':'list','aria-expanded':'false','aria-controls':id}});
  const list=dropdown.createDiv({cls:'eh-snippet-options',attr:{id,role:'listbox','aria-label':'Saved snippets'}});
  const status=dropdown.createDiv({cls:'eh-snippet-empty',attr:{role:'status'}});
  let snippets:DailySnippet[]=[];
  let matches:DailySnippet[]=[];
  let rows:HTMLButtonElement[]=[];
  let selected=-1;

  function setOpen(open:boolean) {
    dropdown.hidden=!open;
    trigger.setAttribute('aria-expanded',String(open));
    input.setAttribute('aria-expanded',String(open));
    if(!open)input.removeAttribute('aria-activedescendant');
  }
  function select(index:number,scroll=false) {
    selected=index;
    for(const [i,row] of rows.entries())row.setAttribute('aria-selected',String(index===i));
    const active=rows[index];
    if(active) {
      input.setAttribute('aria-activedescendant',active.getAttribute('id')??'');
      if(scroll)active.scrollIntoView?.({block:'nearest'});
    } else input.removeAttribute('aria-activedescendant');
  }
  function choose(snippet:DailySnippet) {
    setOpen(false);
    trigger.focus();
    if(onApplySnippet&&isMultiEntrySnippet(snippet)){
      onApplySnippet(snippet);
      return;
    }
    expand(snippet.section,snippetPrefill(snippet.section,snippet.template));
  }
  function render() {
    matches=searchDailySnippets(snippets,input.value);
    list.empty();
    status.setText(snippets.length ? (matches.length?'':'No matching snippets.') : 'No snippets yet. Add one in Examined Human settings.');
    rows=matches.map((snippet,index)=>{
      const row=list.createEl('button',{cls:'eh-snippet-option',
        attr:{id:id+'-'+index,type:'button',role:'option',tabindex:'-1','aria-selected':'false'}});
      row.createSpan({text:snippet.name});
      const entries=snippetEntries(snippet);
      const sectionLabel=entries.length>1
        ? `${entries.length} types (${entries.map(e=>e.section).join(', ')})`
        : isMultiEntrySnippet(snippet)
          ? `${snippet.section} (${snippetTemplateLines(snippet.template).length} rows)`
          : snippet.section;
      row.createSpan({cls:'eh-snippet-section',text:sectionLabel});
      row.addEventListener('mousedown',event=>event.preventDefault());
      row.addEventListener('click',()=>choose(snippet));
      return row;
    });
    select(matches.length?0:-1);
    list.scrollTop=0;
  }
  trigger.addEventListener('click',()=>{
    if(!dropdown.hidden){setOpen(false);return;}
    snippets=readDailySnippets(getSnippets());
    input.value='';
    setOpen(true);
    render();
    input.focus();
  });
  input.addEventListener('input',render);
  box.addEventListener('focusout',event=>{
    if(!dropdown.hidden&&!box.contains(event.relatedTarget as Node|null))setOpen(false);
  });
  box.addEventListener('keydown',event=>{
    if(dropdown.hidden||event.isComposing)return;
    if(event.key==='Escape'){
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.focus();
      return;
    }
    if(event.target!==input||!matches.length)return;
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){
      event.preventDefault();
      event.stopPropagation();
      const direction=event.key==='ArrowDown'?1:-1;
      select((selected+direction+matches.length)%matches.length,true);
    }else if(event.key==='Enter'&&selected>=0){
      event.preventDefault();
      event.stopPropagation();
      choose(matches[selected]);
    }
  });
}

class DateJumpModal extends Modal {
  constructor(app: App, private date: string, private changeDate: (date: string) => void) { super(app); }
  override onOpen(): void {
    this.setTitle('Jump to date');
    const form = this.contentEl.createEl('form');
    const label = form.createEl('label', { cls: 'eh-entry-field', text: 'Daily Assessment date' });
    const input = label.createEl('input', { type: 'date', value: this.date, attr: { required: 'true' } });
    form.createDiv({ cls: 'modal-button-container' }).createEl('button', { text: 'Go to date', cls: 'mod-cta', attr: { type: 'submit' } });
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!isIsoDate(input.value)) return;
      this.close();
      this.changeDate(input.value);
    });
    input.focus();
  }
}

export function renderSnippetDateControls(host: HTMLElement, options: {
  app: App;
  date: string;
  snippets: () => unknown;
  onDate: (date: string) => void;
  onOpen?: (section: DailyEditSection, prefill: string[]) => void;
  onApplySnippet?: (snippet: DailySnippet) => void;
}): void {
  const button = host.createEl('button', {
    cls: 'examined-human-toolbar-button clickable-icon',
    attr: { 'aria-label': 'Jump to date', title: 'Jump to date' },
  });
  setIcon(button, 'calendar');
  button.addEventListener('click', () => new DateJumpModal(options.app, options.date, options.onDate).open());
  const open = options.onOpen;
  if (open) renderSnippetPicker(host, options.snippets, open, options.onApplySnippet);
}
