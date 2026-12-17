export type Child = HTMLElement | SVGElement | string | number | false | undefined | null;
export function el<K extends keyof HTMLElementTagNameMap>(tag:K, cls='', ...children:Child[]) {
  const node=document.createElement(tag);
  if(cls) node.className=cls;
  for(const item of children) if(item!==null && item!==undefined && item!==false) node.append(typeof item==='number'?String(item):item);
  return node;
}
export const box=(...items:Child[])=>el('div','stack',...items);
export const row=(...items:Child[])=>el('div','row',...items);
export const grid=(...items:Child[])=>el('div','grid',...items);
export const card=(...items:Child[])=>el('section','card stack',...items);
export const title=(label:string)=>el('h2','',label);
export const muted=(label:string)=>el('p','muted',label);
export const small=(label:string)=>el('small','',label);
export const label=(text:string)=>el('div','label',text);
export const badge=(text:string)=>el('span','badge',text);
export const warn=(text:string)=>el('p','warn',text);
export const stat=(value:Child,name:string)=>el('div','stat',el('b','',value),small(name));
export const pair=(name:Child,value:Child)=>el('div','pair',el('span','',name),el('strong','',value));
export function field(name:string, input:HTMLElement) {
  const control=input.matches('input,textarea,select')?input:input.querySelector('input,textarea,select');
  control?.setAttribute('aria-label',name);
  return el('label','field',small(name),input);
}
export const fold=(name:string,...items:Child[])=>el('details','',el('summary','',name),box(...items));
export const main=document.querySelector('main')!;
export const sheets=document.getElementById('sheets')!;
export const notice=document.getElementById('notice')!;
export const amount=(x:number|null|undefined)=>x==null?'—':x.toLocaleString('en-US',{maximumFractionDigits:3});
export const pretty=(date:string,opts:Intl.DateTimeFormatOptions={month:'short',day:'numeric',weekday:'short'})=>
  new Date(date+'T12:00:00').toLocaleDateString('en-US',opts);
export function today() {
  const now=new Date();
  return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
}
const paths = {
  home:'M3 11 12 3 21 11V21H15V14H9V21H3Z',
  daily:'M5 3H19V21H5ZM9 8H15M9 12H15M9 16H13',
  calendar:'M3 5H21V21H3ZM7 3V7M17 3V7M3 10H21M8 14H9M14 14H15M8 17H9',
  reports:'M4 20V12M12 20V4M20 20V8',
  more:'M3 3H10V10H3ZM14 3H21V10H14ZM3 14H10V21H3ZM14 14H21V21H14Z',
  brand:'M2 9 12 3 22 9ZM5 12V18M12 12V18M19 12V18M2 21H22',
  plus:'M4 12H20M12 4V20',back:'M15 5 8 12 15 19',next:'M9 5 16 12 9 19',close:'M6 6 18 18M6 18 18 6',
  refresh:'M20 9A8 8 0 1 0 20 15M20 4V9H15',folder:'M2 6V20H22V6H12L10 3H2ZM2 9H22',
  nutrition:'M5 3V8Q5 11 8 11T11 8V3M8 3V21M19 3Q14 5 15 13H19M19 3V21',
  exercise:'M2 9V15M5 6V18M19 6V18M22 9V15M5 12H19',
  medical:'M9 3H15V9H21V15H15V21H9V15H3V9H9Z',
  commitments:'M20 12A8 8 0 1 1 12 4M8 11L12 15 21 4',
  finance:'M3 7H21V20H3V5L17 2V7M21 12H15V16H21',
  engagements:'M3 6H21V21H3ZM8 6V3H16V6M3 12H21M12 11V14',
  settings:'M3 6H8M13 6H21M3 18H13M18 18H21M8 4H13V8H8ZM13 16H18V20H13Z',
  import:'M12 3V15M7 10L12 15 17 10M4 15V21H20V15',lock:'M5 10H19V21H5ZM8 10V7A4 4 0 0 1 16 7V10M12 15V17',
  camera:'M3 8H7L9 5H15L17 8H21V19H3ZM12 16A3 3 0 1 0 12 10A3 3 0 1 0 12 16',
  eye:'M2 12Q12 3 22 12Q12 21 2 12ZM12 15A3 3 0 1 0 12 9A3 3 0 1 0 12 15',
  bell:'M6 17V11A6 6 0 0 1 18 11V17L20 19H4ZM10 22H14',
};
export type Icon=keyof typeof paths;
export function icon(name:Icon) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.classList.add('eh-app-icon');
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',paths[name]);svg.append(path);
  return svg;
}
let toastTimer=0;
/** One status line at the bottom. `busy` stays until replaced; `done` adds a check mark. */
export function toast(text:string,state:''|'busy'|'done'='') {
  const bar=document.getElementById('toast')!;
  clearTimeout(toastTimer);
  bar.textContent=text;
  if(state)bar.dataset.state=state;else delete bar.dataset.state;
  if(state!=='busy')toastTimer=window.setTimeout(()=>{bar.textContent='';delete bar.dataset.state;},state==='done'?2500:4000);
}
/** Clears a finished message; a Saving… line stays until the save settles. */
export function clearToast() {
  const bar=document.getElementById('toast')!;
  if(bar.dataset.state==='busy')return;
  clearTimeout(toastTimer);bar.textContent='';delete bar.dataset.state;
}
export function dismiss() { sheets.lastElementChild?.remove(); }
export function sheet(heading:string,...items:Child[]) {
  const close=button(icon('close'),dismiss,'square');
  close.setAttribute('aria-label','Close');
  const content=el('section','sheet stack',el('div','sheet-head',title(heading),close),...items);
  const overlay=el('div','overlay',content);
  overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label',heading);
  sheets.append(overlay);
  return content;
}
export function report(error:unknown) {
  const message=error instanceof Error?error.message:String(error);
  if(message==='Selection cancelled.'||message==='View closed.') return;
  sheet('Couldn’t complete that',el('p','pre',message),button('Close',dismiss));
}
export type Action=()=>unknown;
export function button(text:Child,action:Action,cls='') {
  const b=el('button',cls,text);
  b.type='button';
  b.onclick=async()=>{
    // A running action stays pressed (see buttons.css); a slow one shows a spinner.
    b.disabled=true;b.setAttribute('aria-busy','true');
    try{await action();}catch(e){report(e);}finally{b.disabled=false;b.removeAttribute('aria-busy');}
  };
  return b;
}
export function link(name:string,desc:string,symbol:Icon,action:Action) {
  return button(row(el('span','tile '+symbol,icon(symbol)),box(el('strong','',name),small(desc)),icon('next')),action,'link');
}
export function input(value='',type='text',placeholder='') {
  const node=el('input'); node.type=type;node.value=value;node.placeholder=placeholder;node.autocomplete='off';
  return node;
}
export function area(value='',lines=5) {
  const node=el('textarea');node.value=value;node.rows=lines;node.spellcheck=false;node.autocomplete='off';return node;
}
export function select(items:(string|[string,string])[],value='') {
  const node=el('select');
  for(const item of items) {
    const [key,name]=typeof item==='string'?[item,item]:item;
    node.add(new Option(name,key));
  }
  if(value) node.value=value;
  return node;
}
export interface Choice { name:string; aliases?:readonly string[]; unit?:string }
interface PickerOptions {
  /** Remembers recent picks under this name and offers them first. */
  recent?:string;
  /** Says when a typed name is not in the catalog (it can still be saved and resolved later). */
  strict?:boolean;
}
let pickers=0;
const SHOWN=8;
const recentKey=(name:string)=>'eh-recent:'+name;
function recentPicks(name?:string):string[] {
  if(!name)return [];
  try{const list=JSON.parse(localStorage.getItem(recentKey(name))??'[]');return Array.isArray(list)?list.filter(x=>typeof x==='string'):[];}
  catch{return [];}
}
function rememberPick(name:string|undefined,value:string) {
  if(!name)return;
  try{localStorage.setItem(recentKey(name),JSON.stringify([value,...recentPicks(name).filter(x=>x!==value)].slice(0,6)));}
  catch{/* Recent picks are a convenience. */}
}
/** Highlights the first place the first typed word appears. */
function marked(text:string,word:string):Child[] {
  const at=word?text.toLowerCase().indexOf(word):-1;
  if(at<0)return [text];
  return [text.slice(0,at),el('b','',text.slice(at,at+word.length)),text.slice(at+word.length)];
}
/**
 * An inline picker for catalog names. Matches appear under the field as you type (names and aliases,
 * best first), so nothing floats over the form or the keyboard. Arrow keys and Enter work too.
 * Choosing moves on to the next empty field.
 */
export function suggest(node:HTMLInputElement,values:readonly (string|Choice)[],options:PickerOptions={}) {
  const choices=values.map(value=>typeof value==='string'?{name:value}:value);
  const keyed=choices.map(choice=>({choice,keys:[choice.name,...choice.aliases??[]].map(key=>key.toLowerCase())}));
  const known=new Set(keyed.flatMap(item=>item.keys));
  const id='picker-'+(++pickers);
  const list=el('div','picker-list');
  list.id=id;list.setAttribute('role','listbox');list.hidden=true;
  const note=el('small','picker-note','Not in your catalog yet. You can save it and resolve it in Command Center.');
  note.hidden=true;
  const wrap=el('div','picker',node,list,note);
  node.autocomplete='off';
  node.setAttribute('role','combobox');node.setAttribute('aria-autocomplete','list');
  node.setAttribute('aria-expanded','false');node.setAttribute('aria-controls',id);
  let shown:HTMLButtonElement[]=[],active=-1;

  function ranked(query:string):{choice:Choice;alias?:string}[] {
    const words=query.split(/\s+/).filter(Boolean);
    const found:{choice:Choice;alias?:string;score:number}[]=[];
    for(const {choice,keys} of keyed){
      let best=-1,alias:string|undefined;
      keys.forEach((key,i)=>{
        if(!words.every(word=>key.includes(word)))return;
        let score=key===query?400:key.startsWith(query)?300:(' '+key).includes(' '+words[0])?200:100;
        score+=(i===0?2:0)-Math.min(key.length,99)/100;
        if(score>best){best=score;alias=i?choice.aliases?.[i-1]:undefined;}
      });
      if(best>=0)found.push({choice,alias,score:best});
    }
    return found.sort((a,b)=>b.score-a.score||a.choice.name.localeCompare(b.choice.name));
  }
  function highlight(index:number) {
    active=index;
    shown.forEach((option,i)=>option.setAttribute('aria-selected',String(i===index)));
    const current=shown[index];
    if(current){node.setAttribute('aria-activedescendant',current.id);current.scrollIntoView({block:'nearest'});}
    else node.removeAttribute('aria-activedescendant');
  }
  function close() {
    list.hidden=true;list.replaceChildren();shown=[];active=-1;
    node.setAttribute('aria-expanded','false');node.removeAttribute('aria-activedescendant');
  }
  function choose(name:string) {
    node.value=name;
    rememberPick(options.recent,name);
    close();note.hidden=true;
    node.dispatchEvent(new Event('input',{bubbles:true}));
    node.dispatchEvent(new Event('change',{bubbles:true}));
    const form=node.closest('.sheet')??document;
    const fields=Array.from(form.querySelectorAll<HTMLInputElement>('input:not([type=hidden]):not([type=checkbox]):not([disabled]),textarea,select'));
    const next=fields[fields.indexOf(node)+1];
    if(next&&!next.value)next.focus();else node.blur();
  }
  function draw() {
    const query=node.value.trim().toLowerCase();
    const recent=recentPicks(options.recent).filter(name=>known.has(name.toLowerCase()));
    const matches:{choice:Choice;alias?:string}[]=query?ranked(query)
      :[...recent.map(name=>({choice:choices.find(c=>c.name===name)??{name}})),...choices.filter(c=>!recent.includes(c.name)).map(choice=>({choice}))];
    note.hidden=!options.strict||!query||known.has(query)||matches.length>0;
    const exact=matches.length===1&&matches[0].choice.name.toLowerCase()===query;
    if(!matches.length||exact){close();return;}
    const opened=list.hidden;
    shown=matches.slice(0,query?SHOWN:6).map(({choice,alias},i)=>{
      const meta=[alias&&'also '+alias,choice.unit].filter(Boolean).join(' · ');
      const option=el('button','picker-option',el('span','picker-name',...marked(choice.name,query.split(/\s+/)[0]??'')),meta?el('small','picker-meta',meta):null);
      option.type='button';option.id=id+'-'+i;option.tabIndex=-1;
      option.setAttribute('role','option');option.setAttribute('aria-selected','false');
      if(!query&&i<recent.length)option.classList.add('is-recent');
      option.addEventListener('mousedown',event=>event.preventDefault());
      option.addEventListener('click',()=>choose(choice.name));
      return option;
    });
    const more=matches.length-shown.length;
    list.replaceChildren(...shown);
    if(more>0&&query)list.append(el('div','picker-more',more+' more · keep typing'));
    list.hidden=false;node.setAttribute('aria-expanded','true');active=-1;
    if(opened)requestAnimationFrame(()=>wrap.scrollIntoView({block:'nearest'}));
  }
  node.addEventListener('input',event=>{if(event.isTrusted)draw();});
  node.addEventListener('focus',draw);
  node.addEventListener('keydown',event=>{
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){
      event.preventDefault();
      if(list.hidden)draw();
      if(shown.length)highlight(event.key==='ArrowDown'?(active+1)%shown.length:active<=0?shown.length-1:active-1);
    } else if(event.key==='Enter'&&active>=0){event.preventDefault();shown[active].click();}
    else if(event.key==='Escape'&&!list.hidden){event.preventDefault();event.stopPropagation();close();}
  });
  node.addEventListener('change',()=>{if(known.has(node.value.trim().toLowerCase()))rememberPick(options.recent,choices.find(c=>c.name.toLowerCase()===node.value.trim().toLowerCase())?.name??node.value.trim());});
  wrap.addEventListener('focusout',event=>{
    if(wrap.contains(event.relatedTarget as Node|null))return;
    close();
    const value=node.value.trim().toLowerCase();
    note.hidden=!options.strict||!value||known.has(value);
  });
  return wrap;
}
export function pages<T>(data:readonly T[],render:(item:T,index:number)=>HTMLElement,size=25) {
  if(!data.length)return muted('No entries in this range.');
  const result=box();let offset=0;
  function more() {
    result.querySelector(':scope > .load')?.remove();
    const until=Math.min(offset+size,data.length);
    while(offset<until) { result.append(render(data[offset],offset));offset++; }
    if(offset<data.length) result.append(button('Show more · '+(data.length-offset)+' left',more,'load'));
  }
  more();return result;
}
export function confirm(heading:string,detail:Child,action:Action,text='Confirm',destructive=false) {
  const agree=input('','checkbox');
  const yes=button(text,action,destructive?'danger':'primary');
  if(destructive) {
    yes.disabled=true;
    agree.onchange=()=>yes.disabled=!agree.checked;
  }
  sheet(heading,detail,destructive&&el('label','check',agree,'I understand this replaces existing records.'),grid(button('Cancel',dismiss),yes));
}
