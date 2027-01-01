import { connected, host, persist, Session, type Device } from './bridge.ts';
import { addIsoDays, isIsoDate } from '../../src/domain/date.ts';
import { resolveDateRange } from '../../src/analytics/spec.ts';
import { DASHBOARD_PRESETS } from '../../src/dashboards/dashboard-range.ts';
import type { Context, Edit, Settings } from './model.ts';
import { box, button, card, el, field, fold, grid, icon, input, label, link, main, muted, notice, pair, row,
  select, sheet, sheets, small, title, toast, today, warn, confirm, dismiss } from './ui.ts';
import { calendar, home, dashboard } from './reports.ts';
import { disposeHeatmaps } from '../../src/heatmap/render.ts';
import { exerciseRenderState } from '../../src/dashboards/exercise-render.ts';
import { daily, imports, catalogs, addRow } from './edit.ts';
import { mountAndroidSidebar } from './sidebar.ts';
import { DEFAULT_SIDEBAR_CONFIGURATION, parseSidebarConfiguration } from '../../src/sidebar/config.ts';

declare const __EH_APP_VERSION__:string;
const versionLabel='Examined Human · v'+__EH_APP_VERSION__+' preview';
const names={home:'Home',calendar:'Calendar',daily:'Daily Assessment',reports:'Reports',more:'More',
  commitments:'Commitments',engagements:'Engagements',nutrition:'Nutrition',exercise:'Exercise',medical:'Medical',
  finance:'Finance',catalog:'Command Center',settings:'Settings',imports:'Import Markdown'};
type Route=keyof typeof names;
const reports=['engagements','commitments','nutrition','exercise','finance','medical'] as const;
const descriptions=['Sessions, milestones and money','History and checkoffs','Recorded meals and nutrients','Workouts, sets and muscles','Flow, balances and ledger','Reports and observations'];
type Theme = 'dark' | 'light';
interface Prefs extends Settings { birthday:string; keep:number; large:boolean; cards:string[]; sidebarConfiguration:string; theme:Theme }
const defaults:Prefs={reference:'USD',boundary:21,firstDay:1,mealCalorieLimitKcal:0,dailyCalorieLimitKcal:0,minimumProteinG:0,
  birthday:'',keep:0,large:false,theme:'dark',sidebarConfiguration:'',cards:['week','drafts','totals'],forecasts:true,earliest:7,latest:22};
const prefs:Prefs={...defaults,...JSON.parse(localStorage.getItem('eh.display.1')??'{}')};
applyAppearance();
function applyAppearance(){
  document.documentElement.dataset.theme=prefs.theme==='light'?'light':'dark';
  document.documentElement.classList.toggle('large',prefs.large);
}
const header=document.querySelector('header')!, busy=document.getElementById('busy')!;
const drawer=document.querySelector<HTMLDialogElement>('#eh-drawer')!;
const drawerContent=drawer.querySelector<HTMLElement>('.eh-drawer-content')!;
let sidebar:ReturnType<typeof mountAndroidSidebar>|undefined;
let device:Device={name:'',lock:false};
let profile:Awaited<ReturnType<Session['open']>>;
let session:Session|undefined;
let exerciseState=exerciseRenderState();
let date=today(),route:Route='daily',start=addIsoDays(date,-13),end=date,opened='',generation=0,working=false;
let allTime=false;
let lastDay=today(),nextFull=0,checking=false;
const viewCleanups=new Set<()=>void>();
function disposeView(){
  for(const cleanup of viewCleanups){try{cleanup();}catch { /* replace the view even if cleanup failed */ }}
  viewCleanups.clear();
}
const history:Array<{route:Route;date:string;scroll:number;left:number}>=[];
const ctx=():Context=>({date,today:today(),start:route==='calendar'?addIsoDays(date,-3):start,
  end:route==='calendar'?addIsoDays(date,3):end,allTime,settings:prefs});
function navigate(to:Route,day?:string,tab=false) {
  document.getElementById('toast')!.textContent='';
  if(tab) history.length=0;
  else if(route!==to) history.push({route,date,scroll:main.scrollTop,left:main.querySelector('.pan')?.scrollLeft??0});
  closeSidebar();
  route=to;if(day)date=day;else if(to==='home'||to==='daily')date=today();
  sheets.replaceChildren();
  return draw();
}
function back() {
  if(working) return true;
  if(drawer.open){closeSidebar();return true;}
  if(sheets.childElementCount){dismiss();return true;}
  const prev=history.pop();
  if(prev) {route=prev.route;date=prev.date;void draw(prev.scroll,prev.left);return true;}
  if(session && (route!=='daily'||date!==today())){void navigate('daily',today(),true);return true;}
  return false;
}
Object.assign(window,{ehBack:back});
async function exclusive(operation:()=>Promise<void>) {
  if(working) return;
  working=true;busy.hidden=false;
  try {await operation();} finally {working=false;busy.hidden=true;}
}
function sourceScreen(error?:string) {
  generation++;disposeView();session?.close();session=undefined;history.length=0;
  closeSidebar();sheets.replaceChildren();header.replaceChildren();notice.replaceChildren();
  document.getElementById('toast')!.textContent='';
  const pick=button(row(icon('folder'),device.folder?'Choose another folder':'Choose a folder'),async()=>{
    device=await host<Device>('folder');sourceScreen();
  },device.folder?'':'primary');
  main.replaceChildren(el('div','welcome stack',
    el('div','welcome-art',icon('brand'),label('EXAMINED HUMAN'),el('h1','','Your days, in one place.'),
      el('p','','Keep your records on this device. No account or internet connection required.')),
    error&&warn(error),
    device.folder&&card(label('Selected folder'),el('strong','pre',device.folder),
      ...[...(device.files??[])].sort((a,b)=>a===device.name?-1:b===device.name?1:a.localeCompare(b))
        .map(name=>link(name,name===device.name?'Reopen database':'Open database','daily',()=>load(name))),
      !device.files?.length&&muted('No .db files here yet.'),
      button('Create database',create,'primary')),
    !device.folder&&muted('Choose the local folder containing your EH .db file, or choose an empty folder to start fresh.'),
    pick,device.folder&&button('Forget folder',forget,'quiet'),
    link('Screen lock',device.lock?'On · Tap to turn off':'Off · Use your phone’s screen lock','lock',toggleLock),
    small(versionLabel)));
  main.scrollTop=0;
}
async function toggleLock(){
  device.lock=await host<boolean>('lock');
  if(session)await draw(main.scrollTop);else sourceScreen();
}
async function forget(){
  device=await host<Device>('forget');
  sourceScreen();
}
async function closeDatabase(){
  const available=await host<Device>('state');
  await host('close');
  device=available;
  sourceScreen();
}
function create(){
  const name=input('EH.db');
  sheet('Create database',field('File name',name),muted('Includes starter food and exercise catalogs. Your personal records start empty.'),
    button('Create in this folder',()=>exclusive(async()=>{
      const file=name.value.trim();
      const temp=new Session(file,ctx);
      try {
        const {stage}=await temp.create();
        await persist(stage,prefs.keep);
      } finally {temp.close();}
      await open(file,false);
    }),'primary'));
}
async function open(name:string,preserve:boolean) {
  const top=main.scrollTop,left=main.querySelector('.pan')?.scrollLeft;
  const temp=new Session(name,ctx);
  try {
    profile=await temp.open();
  } catch(e) {temp.close();throw e;}
  session?.close();session=temp;
  generation++;closeSidebar();sheets.replaceChildren();notice.replaceChildren();
  if(!preserve){
    exerciseState=exerciseRenderState();
    route='daily';history.length=0;date=today();start=addIsoDays(date,-13);end=date;
  }
  opened=new Date().toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
  device.name=name;
  lastDay=today();nextFull=Date.now()+600000;
  await draw(preserve?top:0,preserve?left:undefined);
}
function load(name:string,preserve=false){return exclusive(()=>open(name,preserve));}
async function changeDatabase(){
  const available=await host<Device>('state');
  if(!available.folder)throw new Error('Choose a folder in Settings first.');
  const active=session!.name;
  sheet('Change database',muted(available.folder),...(available.files??[]).map(name=>
    link(name,name===active?'Current database':'Open this database','daily',()=>name===active?dismiss():load(name))),
    button('Create database',create,'quiet'));
}
async function changeFolder(){
  const before=device;
  const selected=await host<Device>('folder');
  device=selected;
  if(selected.folder===before.folder&&selected.name===before.name)return;
  if(selected.name)await load(selected.name);else sourceScreen();
}
function save(edit:Edit,message='Draft saved',day?:string):Promise<void> {
  const active=session!;
  const checksum=active.checksum;
  const commit=()=>exclusive(async()=>{
    if(active!==session || checksum!==session.checksum) throw new Error('Review this change again.');
    const {stage,result}=await active.edit(edit);
    const saved=await persist(stage,prefs.keep);
    if(day){date=day; route='daily';}
    try {await open(active.name,true);}
    catch {
      sourceScreen('The save was verified, but the file could not be reopened. Check the folder before retrying.');
      return;
    }
    const warnings=[saved.warning,(result?.value?.commitmentSqlNotes??result?.commitmentSqlNotes)?.length?'Some SQL conditions had no decision. Review the commitment history.':'',
      result?.ambiguous?'Some rows were ambiguous and were appended. Review the draft.':'',
      result?.overridden?result.overridden+' matching draft rows were updated.':'',
      result?.unchangedSections?.length?'Kept existing sections · '+result.unchangedSections.join(', '):''].filter(Boolean);
    if(saved.backup || warnings.length) sheet(message,saved.backup&&muted('Verified backup in .examined-human-backups/'+saved.backup),
      ...warnings.map(warn),button('Done',dismiss,'primary'));
    else toast(message);
  });
  return commit();
}
const actions={navigate,save,ctx,draw, setDay:(day:string)=>{date=day;return draw();},
  entry:(section:'Sessions'|'Commitments')=>addRow(current(),section),
  settings:prefs};
function current(){
  const active=session!,ticket=generation,day=date;
  return {...actions,db:active,exerciseState,isCurrent:()=>generation===ticket&&session===active,onDispose:(cleanup:()=>void)=>{
    if(generation!==ticket||session!==active)cleanup();else viewCleanups.add(cleanup);
  },save:(edit:Edit,message?:string,target?:string)=>{
    if(session!==active||ticket!==generation||day!==date)throw new Error('The active day or database changed. Reopen this action.');
    return save(edit,message,target);
  }};
}
export type Page=ReturnType<typeof current>;
function closeSidebar(){
  sidebar?.dispose();sidebar=undefined;
  if(drawer.open)drawer.close();
}
function showSidebar(){
  if(!session||drawer.open)return;
  const close=button(icon('close'),closeSidebar,'square');close.ariaLabel='Close sidebar';
  const host=el('div','eh-drawer-panels');
  drawerContent.replaceChildren(el('div','eh-drawer-top',close),host,
    el('div','eh-drawer-utilities',button('Overview',()=>navigate('home'),'quiet'),button('All dashboards',()=>navigate('reports'),'quiet'),
      button('Import Markdown',()=>navigate('imports'),'quiet'),button('Settings',()=>navigate('settings'),'quiet')));
  drawer.showModal();close.focus();
  const controller=mountAndroidSidebar(host,current(),{configuration:prefs.sidebarConfiguration,today:today(),firstDay:prefs.firstDay,
    activeRoute:route,dismiss:closeSidebar,navigate:(to,day)=>{void navigate(to,day);},refresh:()=>{void load(session!.name,true);}});
  sidebar=controller;
  void controller.ready.catch(error=>{if(sidebar===controller)host.append(warn(String(error)));});
}
drawer.addEventListener('cancel',event=>{event.preventDefault();closeSidebar();});
drawer.addEventListener('click',event=>{if(event.target===drawer)closeSidebar();});
function dateBar() {
  const day=input(date,'date');
  day.setAttribute('aria-label','Selected date');
  day.onchange=()=>{if(day.value)void actions.setDay(day.value);};
  const move=(n:number)=>button(icon(n<0?'back':'next'),()=>actions.setDay(addIsoDays(date,n)),'square');
  const prev=move(-1),next=move(1);prev.ariaLabel='Previous day';next.ariaLabel='Next day';
  return el('div','row date-bar',prev,day,next,button('Today',()=>actions.setDay(today()),'quiet'));
}
function range() {
  const key='eh-dashboard-range:'+route;
  const fallback=route==='medical'?'all-time':route==='commitments'?'past-365-days':'past-14-days';
  let period=localStorage.getItem(key)??fallback;
  const now=today();
  let scope;
  try {scope=resolveDateRange(period,now,prefs.firstDay);}
  catch {period=fallback;scope=resolveDateRange(period,now,prefs.firstDay);}
  allTime=scope===null;
  // Commitment projections use the same bounded all-time horizon as Obsidian.
  start=scope?.from??addIsoDays(now,-3290);
  end=scope?.to??(route==='commitments'?addIsoDays(now,365):now);
  const choices=[...new Set([...DASHBOARD_PRESETS,'past-14-days','past-90-days',period])];
  const selector=select(choices.map((v):[string,string]=>[v,v.includes('..')?v.replace('..',' – '):v.replaceAll('-',' ')]),period);
  selector.add(new Option('Custom range…','custom'));
  selector.add(new Option('Past N days…','past-n'));
  selector.ariaLabel='Date range';
  const set=(value:string)=>{
    resolveDateRange(value,now,prefs.firstDay);
    localStorage.setItem(key,value);
    dismiss();
    return draw();
  };
  selector.onchange=()=>{
    const value=selector.value;
    selector.value=period;
    if(value==='custom'){
      const from=input(scope?.from??now,'date'),to=input(scope?.to??now,'date');
      sheet('Custom range',grid(field('Start date',from),field('End date',to)),button('Apply',()=>{
        if(!from.value||!to.value||from.value>to.value||from.value<addIsoDays(to.value,-3659))throw new Error('Select a range of up to ten years.');
        return set(from.value+'..'+to.value);
      },'primary'));
    }else if(value==='past-n'){
      const days=input('30','number');
      sheet('Past N days',field('Past days',days),button('Apply',()=>{
        if(!Number.isInteger(days.valueAsNumber)||days.valueAsNumber<1||days.valueAsNumber>3650)throw new Error('Enter 1 to 3650 days.');
        return set('past-'+days.valueAsNumber+'-days');
      },'primary'));
    }else void set(value);
  }
  return row(icon('calendar'),selector);
}
function settingsPage(){
  const reference=input(prefs.reference), boundary=input(String(prefs.boundary),'number'), keep=input(String(prefs.keep),'number');
  const birthday=input(isIsoDate(prefs.birthday)&&prefs.birthday<=today()?prefs.birthday:'','date');
  birthday.max=today();
  const birthdayError=el('div');birthdayError.setAttribute('aria-live','polite');
  birthday.oninput=()=>birthdayError.replaceChildren();
  const first=select(['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map((day,i)=>[String(i),day]),String(prefs.firstDay));
  const theme=select([['dark','Dark'],['light','Light']],prefs.theme);
  const large=input('','checkbox');large.checked=prefs.large;
  const forecasts=input('','checkbox');forecasts.checked=!!prefs.forecasts;
  const earliest=input(String(prefs.earliest),'number'),latest=input(String(prefs.latest),'number');
  const numeric=['mealCalorieLimitKcal','dailyCalorieLimitKcal','minimumProteinG'] as const;
  const thresholds=numeric.map(key=>input(String(prefs[key]),'number'));
  const list=box(),order=[...prefs.cards];
  const cards={week:'Last seven days',drafts:'Drafts',totals:'Lifetime totals'};
  function configure(){
    list.replaceChildren(...Object.entries(cards).sort(([a],[b])=>(order.includes(a)?order.indexOf(a):9)-(order.includes(b)?order.indexOf(b):9)).map(([key,text])=>{
      const enabled=input('','checkbox');enabled.checked=order.includes(key);
      enabled.onchange=()=>{if(enabled.checked)order.push(key);else order.splice(order.indexOf(key),1);configure();};
      return row(el('label','check',enabled,text),enabled.checked&&order.indexOf(key)>0&&button('Move up',()=>{
        const i=order.indexOf(key);order.splice(i,1);order.splice(i-1,0,key);configure();
      },'quiet'));
    }));
  }
  configure();
  const yaml=el('textarea','eh-sidebar-config-editor');yaml.rows=12;yaml.spellcheck=false;
  yaml.value=prefs.sidebarConfiguration||DEFAULT_SIDEBAR_CONFIGURATION;
  const details=el('div','eh-sidebar-preview');details.setAttribute('aria-live','polite');
  const parseYaml=()=>parseSidebarConfiguration(yaml.value,today(),Number(first.value));
  const preview=()=>{
    try {
      const sections=parseYaml();
      details.replaceChildren(muted('Valid configuration.'),...sections.map(section=>fold(section.title,
        ...section.blocks.map(block=>small(block.type+('range' in block?' · '+block.range:''))))));
    } catch (error) {details.replaceChildren(warn(error instanceof Error?error.message:String(error)));}
  };
  return box(card(title('Appearance'),field('Theme',theme),el('label','check',large,'Larger text'),label('Overview cards'),list),
    card(title('Programmable sidebar'),muted('Use the same YAML as Obsidian. Preview it, then save preferences to apply.'),field('Sidebar YAML',yaml),
      row(button('Validate / Preview',preview),button('Reset to default',()=>{yaml.value=DEFAULT_SIDEBAR_CONFIGURATION;preview();})),details),
    card(title('Day and valuation'),grid(field('Week begins',first),field('Sleep cutoff hour',boundary)),
    field('Birthday (optional)',birthday),
    muted('Anchors Week heatmaps to your birth week. Leave blank for a rolling view. Saved on this device only.'),
    button('Clear birthday',()=>{birthday.value='';birthdayError.replaceChildren();birthday.focus();},'quiet'),birthdayError,
    field('Reference currency',reference),el('label','check',forecasts,'Show Calendar projections'),
    grid(field('Earliest hour',earliest),field('Latest hour',latest)),
    fold('Nutrition thresholds',...thresholds.map((node,i)=>field(['Meal kcal','Daily kcal','Minimum protein (g)'][i],node)))),
    card(title('File safety'),field('Daily backups to keep',keep),muted('Zero keeps all backups. Cleanup runs only after a successful whole-form write.'),
      link('Screen lock',device.lock?'Enabled':'Disabled','lock',toggleLock)),
    button('Save preferences',()=>{
      const nums=[boundary,keep,...thresholds].map(n=>Number(n.value));
      if(!reference.value.trim()||nums.some(n=>!Number.isFinite(n)||n<0)||nums[0]>23||!Number.isInteger(nums[0])||!Number.isSafeInteger(nums[1])||nums[1]>2147483647)throw new Error('Check the reference unit, hour (0–23) and backup count.');
      const birthDate=birthday.value;
      if(birthday.validity.badInput||(birthDate&&(!isIsoDate(birthDate)||birthDate>today()))){
        birthdayError.replaceChildren(warn('Enter a valid past or current birthday, or leave it blank.'));birthday.focus();return;
      }
      birthdayError.replaceChildren();
      const a=earliest.valueAsNumber,b=latest.valueAsNumber;
      if(!Number.isInteger(a)||!Number.isInteger(b)||a<0||b>24||a>=b)throw new Error('Choose a projection window between 0 and 24 hours.');
      try {parseYaml();}catch {preview();details.scrollIntoView({block:'nearest'});return;}
      Object.assign(prefs,{sidebarConfiguration:yaml.value===DEFAULT_SIDEBAR_CONFIGURATION?'':yaml.value,forecasts:forecasts.checked,earliest:a,latest:b,reference:reference.value.trim().toUpperCase(),firstDay:Number(first.value),boundary:nums[0],
        birthday:birthDate,keep:nums[1],theme:theme.value==='light'?'light':'dark',large:large.checked,cards:order});
      numeric.forEach((key,i)=>prefs[key]=nums[i+2]);
      localStorage.setItem('eh.display.1',JSON.stringify(prefs));applyAppearance();
      toast('Preferences saved');
    },'primary'),
    card(title('Database'),muted(device.folder+'/'+session!.name),pair('Opened',opened),pair('Session dates',profile.firstDate?profile.firstDate+' – '+profile.lastDate:'No sessions'),
      button('Check schema',async()=>{
        const review=await session!.query('upgrade');
        if(!review.needed){toast('Schema is up to date');return;}
        confirm('Update schema',box(warn('Keep a separate copy before updating. This changes the database schema.'),muted(Object.entries(review).filter(([k,v])=>k.startsWith('needs')&&v).map(([k])=>k.slice(5)).join(', '))),
          ()=>save({kind:'upgrade'},'Schema updated'),'Update',true);
      }),button('Change database',changeDatabase),button('Change folder',changeFolder,'quiet'),
      button('Close database',closeDatabase),
      button('Forget folder',()=>confirm('Forget folder?',muted('Close the database and release folder access. Your files and backups stay where they are.'),
        forget,'Forget folder'),'quiet'),small(versionLabel)),
    button('License and acknowledgments',async()=>sheet('Acknowledgments',el('p','pre',await (await fetch('notices.txt')).text())),'quiet'));
}
async function draw(top=0,left?:number) {
  if(!session)return;
  const ticket=++generation,page=current();
  disposeView();
  const refresh=button(icon('refresh'),()=>load(session!.name,true),'square');refresh.ariaLabel='Refresh database';
  const menu=button(el('span','eh-drawer-icon','☰'),showSidebar,'square');menu.ariaLabel='Open EH sidebar';
  menu.setAttribute('aria-haspopup','dialog');menu.setAttribute('aria-controls',drawer.id);
  const previous=history.length?button(icon('back'),back,'square'):null;
  if(previous)previous.ariaLabel='Go back';
  header.replaceChildren(row(menu,previous,el('h1','',route==='home'?'Examined Human':names[route]),refresh));
  const body=box();main.replaceChildren(body);
  page.onDispose(()=>disposeHeatmaps(body));
  if(route==='daily'||route==='calendar')body.append(dateBar());
  if(reports.some(r=>r===route))body.append(range());
  else {allTime=false;end=today();start=addIsoDays(end,-13);}
  const loading=muted('Loading…');body.append(loading);
  try {
    const content=await (async()=>{
      switch(route) {
        case 'home':return home(page);
        case 'daily':return daily(page);
        case 'calendar':return calendar(page);
        case 'reports':return box(label('Explore your records'),card(...reports.map((key,i)=>link(names[key],descriptions[i],key,()=>navigate(key)))));
        case 'more':return box(card(link('Command Center','Catalogs, commitments and batch commands','engagements',()=>navigate('catalog')),
          link('Import Markdown','Daily and Medical Forms','import',()=>navigate('imports')),link('Settings','Home, dates, backup retention and screen lock','settings',()=>navigate('settings'))),
          card(label('Current database'),title(session!.name),muted(device.folder+' · Opened at '+opened),
            button('Database settings',()=>navigate('settings'))),small(versionLabel));
        case 'imports':return imports(page);
        case 'catalog':return catalogs(page);
        case 'settings':return settingsPage();
        default:return dashboard(page,route);
      }
    })();
    if(ticket!==generation)return;
    loading.replaceWith(content);
    const pan=main.querySelector<HTMLElement>('.pan');
    if(pan)pan.scrollLeft=left??Math.max(0,(pan.scrollWidth-pan.clientWidth-44)/2);
    main.scrollTop=top;
  }catch(e){if(ticket===generation)loading.replaceWith(warn(e instanceof Error?e.message:'Report unavailable.'));}
}
async function check(){
  const active=session;
  if(!active||checking||working||document.hidden||notice.childElementCount)return;
  checking=true;
  const update=(text:string)=>{if(session===active)notice.replaceChildren(row(small(text),button('Refresh',()=>load(active.name,true),'quiet')));};
  try{
    const stamp=await host<string>('fingerprint',{name:active.name});
    if(today()!==lastDay)update('A new day has started.');
    else if(stamp!==active.stamp||Date.now()>=nextFull) {
      const digest=await host<string>('hash',{name:active.name});
      if(active!==session)return;
      if(digest!==active.checksum)update('Updated data available.');
      else{active.stamp=stamp;nextFull=Date.now()+600000;}
    }
  }catch{update('Source unavailable or busy.');}finally{checking=false;}
}
setInterval(check,10000);
document.addEventListener('visibilitychange',()=>void check());
void connected.then(async()=>{
  try{
    device=await host<Device>('state');
    if(device.folder && device.name)await load(device.name);else sourceScreen();
  }catch(e){
    device.folder??='Previous folder unavailable';
    sourceScreen(e instanceof Error?e.message:'Choose the folder again.');
  }
});
