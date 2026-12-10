import { Modal, setIcon, type App } from 'obsidian';
import { isIsoDate } from '../domain/date.ts';
import { DAILY_EDIT_SECTIONS, type DailyEditSection } from '../logger/daily-row-edit.ts';
import { readDailySnippets, searchDailySnippets, SNIPPET_FORMATS, snippetPrefill, validateSnippet, type DailySnippet } from './snippets.ts';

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
      const row = this.contentEl.createDiv({ cls: 'setting-item' });
      row.createDiv({ cls: 'setting-item-name', text: snippet.name + ' · ' + snippet.section });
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
    const name = nameLabel.createEl('input', { type: 'text', value: selected?.name ?? '', placeholder: 'morning meeting' });
    const sectionLabel = fields.createEl('label', { cls: 'eh-entry-field', text: 'Entry type' });
    const section = sectionLabel.createEl('select');
    for (const choice of DAILY_EDIT_SECTIONS) section.createEl('option', { value: choice, text: choice });
    section.value = selected?.section ?? 'Sessions';
    const templateLabel = this.contentEl.createEl('label', { cls: 'eh-entry-field', text: 'Markdown row template' });
    const template = templateLabel.createEl('input', { type: 'text', value: selected?.template ?? '' });
    const hint = this.contentEl.createDiv({ cls: 'eh-commitment-muted' });
    const updateHint = () => {
      const format = SNIPPET_FORMATS[section.value as DailyEditSection];
      template.placeholder = format;
      hint.setText(section.value === 'Sessions'
        ? format + ' (or start-end | engagement | notes without a type).'
        : format);
    };
    section.addEventListener('change', updateHint);
    updateHint();
    const error = this.contentEl.createDiv({ cls: 'eh-inline-status', attr: { role: 'alert' } });
    const buttons = this.contentEl.createDiv({ cls: 'modal-button-container' });
    const save = buttons.createEl('button', { text: 'Save snippet', cls: 'mod-cta' });
    const cancel = buttons.createEl('button', { text: 'Cancel' });
    const remove = selected ? buttons.createEl('button', { text: 'Delete snippet', cls: 'mod-warning' }) : null;
    const persist = async (next: DailySnippet[]) => {
      save.disabled = cancel.disabled = true;
      if (remove) remove.disabled = true;
      try {
        await this.saveSettings(next);
        this.snippets = next;
        this.render();
      } catch (reason) {
        error.setText(String(reason));
        save.disabled = cancel.disabled = false;
        if (remove) remove.disabled = false;
      }
    };
    save.addEventListener('click', () => {
      const next = this.snippets.filter((_, position) => position !== index);
      try {
        const definition = validateSnippet({ name: name.value, section: section.value as DailyEditSection, template: template.value }, next);
        next.splice(index ?? next.length, 0, definition);
        void persist(next);
      } catch (reason) { error.setText(reason instanceof Error ? reason.message : String(reason)); }
    });
    remove?.addEventListener('click', () => { void persist(this.snippets.filter((_, position) => position !== index)); });
    cancel.addEventListener('click', () => this.render());
    name.focus();
  }
}

let snippetPickerId=0;

export function renderSnippetPicker(host:HTMLElement,getSnippets:()=>unknown,expand:(section:DailyEditSection,prefill:string[])=>void):void {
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
      row.createSpan({cls:'eh-snippet-section',text:snippet.section});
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
}): void {
  const button = host.createEl('button', {
    cls: 'examined-human-toolbar-button clickable-icon',
    attr: { 'aria-label': 'Jump to date', title: 'Jump to date' },
  });
  setIcon(button, 'calendar');
  button.addEventListener('click', () => new DateJumpModal(options.app, options.date, options.onDate).open());
  const open = options.onOpen;
  if (open) renderSnippetPicker(host,options.snippets,open);
}
