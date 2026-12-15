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
export function toast(text:string) {
  const bar=document.getElementById('toast')!;
  clearTimeout(toastTimer);
  bar.textContent=text;
  toastTimer=window.setTimeout(()=>bar.textContent='',4000);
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
    b.disabled=true;
    try{await action();}catch(e){report(e);}finally{b.disabled=false;}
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
export function suggest(node:HTMLInputElement,values:string[]) {
  const list=el('datalist');
  list.id='choices-'+Math.random().toString(36).slice(2);
  for(const value of values) list.append(new Option(value,value));
  node.setAttribute('list',list.id);
  return el('div','',node,list);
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
