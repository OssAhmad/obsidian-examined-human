import { connected, host, persist, Session, type Device, type EditResult, type Saved } from './bridge.ts';
import { addIsoDays } from '../../src/domain/date.ts';
import { resolveDateRange } from '../../src/analytics/spec.ts';
import { DASHBOARD_PRESETS } from '../../src/dashboards/dashboard-range.ts';
import type { Context, Edit, Settings } from './model.ts';
import { box, button, card, el, field, fold, grid, icon, input, label, link, main, muted, notice, pair, row,
  select, sheet, sheets, small, title, toast, clearToast, today, warn, confirm, dismiss } from './ui.ts';
import { calendar, home, dashboard } from './reports.ts';
import { disposeHeatmaps } from '../../src/heatmap/render.ts';
import { exerciseRenderState } from '../../src/dashboards/exercise-render.ts';
import { daily, imports, catalogs, addRow } from './edit.ts';
import { mountAndroidSidebar } from './sidebar.ts';
import { practice } from './practice-view.ts';
import { coachState, publishSnapshot, takeLaunch } from './coach-host.ts';
import { nudgeSummary, openNudges } from './nudges-view.ts';
import { polishDashboard } from './dashboard-polish.ts';
import { mountCoachDock } from './coach-dock.ts';
import { dayStrip } from './day-strip.ts';
import type { CoachId } from './coach-art.ts';
import { record } from './timing.ts';
import { DEFAULT_SIDEBAR_CONFIGURATION, parseSidebarConfiguration } from '../../src/sidebar/config.ts';
import { CoachAgent, type CoachApp } from './agent-host.ts';
import { coachSettingsCard } from './coach-settings.ts';
import { customDashboards, customDashboardResult, setCustomDashboard } from './custom-dashboards.ts';
import { selectEngagement } from './dashboard-engagements.ts';
import type { OpenRequest, Screen } from '../../src/agent/host.ts';

declare const __EH_APP_VERSION__:string;
const versionLabel='Examined Human · v'+__EH_APP_VERSION__+' preview';
const names={practice:'Practice',home:'Home',calendar:'Calendar',daily:'Daily Assessment',reports:'Reports',more:'More',
  commitments:'Commitments',engagements:'Engagements',nutrition:'Nutrition',exercise:'Exercise',medical:'Medical',
  finance:'Finance',catalog:'Command Center',settings:'Settings',imports:'Import Markdown',custom:'Custom dashboards'};
type Route=keyof typeof names;
const reports=['engagements','commitments','nutrition','exercise','finance','medical'] as const;
const descriptions=['Sessions, milestones and money','History and checkoffs','Recorded meals and nutrients','Workouts, sets and muscles','Flow, balances and ledger','Reports and observations'];
type Theme = 'dark' | 'light';
interface Prefs extends Settings { keep:number; large:boolean; cards:string[]; sidebarConfiguration:string; theme:Theme }
const defaults:Prefs={reference:'USD',boundary:21,firstDay:1,mealCalorieLimitKcal:0,dailyCalorieLimitKcal:0,minimumProteinG:0,
  keep:0,large:false,theme:'dark',sidebarConfiguration:'',cards:['week','drafts','totals'],forecasts:true,earliest:7,latest:22};
const prefs:Prefs={...defaults,...JSON.parse(localStorage.getItem('eh.display.1')??'{}')};
applyAppearance();
function applyAppearance(){
  document.documentElement.dataset.theme=prefs.theme==='light'?'light':'dark';
  document.documentElement.classList.toggle('large',prefs.large);
}
const header=document.querySelector('header')!, busy=document.getElementById('busy')!;
// Views may put their own title control and a few actions in the app bar (the calendar's month and Today).
const headerTools=el('div','header-tools');
let headerTitle=el('h1');
const drawer=document.querySelector<HTMLDialogElement>('#eh-drawer')!;
const drawerContent=drawer.querySelector<HTMLElement>('.eh-drawer-content')!;
let sidebar:ReturnType<typeof mountAndroidSidebar>|undefined;
let device:Device={name:'',lock:false};
let profile:Awaited<ReturnType<Session['open']>>;
let session:Session|undefined;
let exerciseState=exerciseRenderState();
// Daily Assessment for today is home. Practice (streaks, nudges, guides) is one tap away in the sidebar
// and from the floating coach.
const HOME:Route='daily';
let animated='';
/** What fills the screen below its date or range controls: a redraw of the same screen holds it in place. */
let shownContent:{route:Route;node:HTMLElement}|undefined;
/** An inert copy of the screen's content, its scroll positions and chart pixels included. A save, another day
 * or Refresh shows it in place of "Loading…" until the new content is ready, so the page never blanks or jumps. */
function stillFrame(live:HTMLElement){
  const frame=live.cloneNode(true) as HTMLElement;
  frame.classList.add('eh-stale');frame.setAttribute('aria-hidden','true');frame.setAttribute('inert','');
  const scrolled:Array<[number,number,number]>=[];
  live.querySelectorAll('*').forEach((node,i)=>{if(node.scrollLeft||node.scrollTop)scrolled.push([i,node.scrollLeft,node.scrollTop]);});
  const charts=live.querySelectorAll('canvas'),copies=frame.querySelectorAll('canvas');
  charts.forEach((chart,i)=>{try{copies[i]?.getContext('2d')?.drawImage(chart,0,0);}catch{/* the chart stays blank for a moment */}});
  return {frame,settle(){
    const nodes=frame.querySelectorAll('*');
    for(const [i,x,y] of scrolled){const node=nodes[i];if(node){node.scrollLeft=x;node.scrollTop=y;}}
  }};
}
let date=today(),route:Route=HOME,start=addIsoDays(date,-13),end=date,opened='',generation=0,working=false;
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
  clearToast();
  if(tab) history.length=0;
  else if(route!==to) history.push({route,date,scroll:main.scrollTop,left:main.querySelector('.pan')?.scrollLeft??0});
  closeSidebar();
  route=to;if(day)date=day;else if(to==='home'||to==='daily'||to==='practice')date=today();
  sheets.replaceChildren();
  return draw();
}
function back() {
  if(working) return true;
  if(drawer.open){closeSidebar();return true;}
  if(sheets.childElementCount){dismiss();return true;}
  if(dock.close())return true;
  const prev=history.pop();
  if(prev) {route=prev.route;date=prev.date;void draw(prev.scroll,prev.left);return true;}
  if(session && (route!==HOME||date!==today())){void navigate(HOME,today(),true);return true;}
  return false;
}
// The coach logs, opens screens and builds dashboards for typed messages. Its setup is in Settings → Coach.
const SCREEN_ROUTES:Record<Screen,Route>={daily:'daily',calendar:'calendar',engagements:'engagements',commitments:'commitments',
  nutrition:'nutrition',exercise:'exercise',medical:'medical',finance:'finance',dashboards:'reports',custom:'custom',
  catalog:'catalog',settings:'settings',imports:'imports',practice:'practice'};
/** True while the coach saves or opens a screen: the redraw keeps its panel open. */
let coachDraw=false;
async function coachSave(edit:Edit){
  // Saves one at a time, after any running save or open, like a manual edit.
  while(working)await running;
  if(!session)throw new Error('Open a database first.');
  coachDraw=true;
  try{await save(edit,'Saved by the coach');}finally{coachDraw=false;}
}
async function coachOpen(request:OpenRequest){
  if(!session)throw new Error('Open a database first.');
  const to=SCREEN_ROUTES[request.screen];
  if(request.range&&reports.some(r=>r===to))localStorage.setItem('eh-dashboard-range:'+to,request.range);
  if(request.engagementId!==undefined)selectEngagement(session.name,request.engagementId);
  coachDraw=true;
  try{await navigate(to,request.date);}finally{coachDraw=false;}
}
const coachApp:CoachApp={
  session:()=>session,
  focusDay:()=>route==='daily'?date:undefined,
  screen:()=>route==='daily'?names.daily+' for '+date:names[route],
  save:coachSave,
  open:coachOpen,
  showDashboard:async code=>{setCustomDashboard(code);await coachOpen({screen:'custom'});return customDashboardResult();},
};
const coach=new CoachAgent(coachApp);
function openCoachSettings(){
  void navigate('settings').then(()=>document.getElementById('eh-coach-settings')?.scrollIntoView({block:'start'}));
}
const dock=mountCoachDock(document.getElementById('coach-dock')!,{
  snapshot:()=>session?session.query('practice'):Promise.reject(new Error('No database open.')),
  practice:()=>void navigate('practice'),
  coach,
  settings:openCoachSettings,
});
Object.assign(window,{ehBack:back});
/** One write or open at a time. Input is held at once; the Working pill shows only if it runs long.
 * Unless `settle` is false, queued draft saves finish first, so the operation sees what is on disk. */
async function exclusive(operation:()=>Promise<void>,settle=true) {
  if(working) return;
  working=true;busy.hidden=false;busy.classList.remove('is-slow');
  const slow=window.setTimeout(()=>busy.classList.add('is-slow'),400);
  let finished=()=>{};
  running=new Promise<void>(resolve=>{finished=resolve;});
  try {if(settle)await saving;await operation();} finally {clearTimeout(slow);working=false;busy.hidden=true;finished();}
}
/** Settles when the operation that holds `working` ends. */
let running:Promise<void>=Promise.resolve();
// Widgets and nudges read streaks the page publishes. After a save that waits for a quiet moment,
// so the next screen is drawn first; leaving the app publishes at once.
let publishTimer=0;
function publishSoon(delay=2500){
  clearTimeout(publishTimer);
  publishTimer=window.setTimeout(()=>{
    publishTimer=0;
    const active=session;
    if(!active)return;
    if(working){publishSoon(delay);return;}
    void active.query('practice').then(publishSnapshot).catch(()=>{/* published again after the next save or open */});
  },delay);
}
document.addEventListener('visibilitychange',()=>{if(document.hidden&&publishTimer)publishSoon(0);});
function sourceScreen(error?:string) {
  generation++;disposeView();session?.close();session=undefined;history.length=0;
  dock.setVisible(false);delete main.dataset.route;animated='';shownContent=undefined;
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
    // Reachable without a database, so a person can always undo it.
    device.secure&&link('Block screenshots','On · Tap to allow screenshots','camera',toggleSecure),
    small(versionLabel)));
  main.scrollTop=0;
}
async function toggleLock(){
  device.lock=await host<boolean>('lock');
  if(session)await draw(main.scrollTop);else sourceScreen();
}
async function toggleSecure(){
  device.secure=await host<boolean>('secure');
  toast(device.secure?'Screenshots blocked':'Screenshots allowed');
  if(session)await draw(main.scrollTop);else sourceScreen();
}
/** The same Nudges sheet as Practice, so every opt-in can be switched off from Settings. */
function nudgesRow(){
  const node=link('Nudges','Loading…','bell',async()=>{
    const page=current();
    const [snapshot,state]=await Promise.all([page.db.query('practice'),coachState()]);
    if(page.isCurrent())openNudges(snapshot,state,()=>void draw(main.scrollTop));
  });
  void coachState().then(state=>{node.querySelector('small')!.textContent=nudgeSummary(state);},()=>{node.querySelector('small')!.textContent='Off unless you set them up';});
  return node;
}
async function toggleHideNames(){
  device.hideNames=await host<boolean>('hide-names');
  toast(device.hideNames?'Names hidden on widgets and nudges':'Names shown on widgets and nudges');
  if(session)await draw(main.scrollTop);else sourceScreen();
}
async function forget(){
  await saving;
  device=await host<Device>('forget');
  sourceScreen();
}
async function closeDatabase(){
  await saving;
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
        await persist(stage,'',prefs.keep);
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
    shownContent=undefined;
    exerciseState=exerciseRenderState();
    route=HOME;history.length=0;date=today();start=addIsoDays(date,-13);end=date;
  }
  void coachState().then(state=>{if(session===temp)dock.setCoach(state.coach);}).catch(()=>{/* the coach stays hidden */});
  opened=new Date().toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
  device.name=name;
  lastDay=today();nextFull=Date.now()+600000;
  await draw(preserve?top:0,preserve?left:undefined);
  // Widgets and nudges read the latest streaks from the host; Practice publishes its own copy.
  if(route!=='practice')void temp.query('practice').then(publishSnapshot).catch(()=>{/* refreshed on the next open */});
  if(!preserve)void takeLaunch().then(route=>{if(route)launch(route);}).catch(()=>{});
}
/** Widgets and notifications open a route: practice, daily, daily:YYYY-MM-DD, coach (the message box),
 * or share:<text> (text shared from another app, left unsent in the message box). */
function launch(target:string){
  if(!session)return;
  if(target==='coach'||target.startsWith('share:')){
    const text=target.startsWith('share:')?target.slice(6):'';
    // The coach is hidden on Practice, so quick capture starts from today's Daily Assessment there.
    void (route==='practice'?navigate(HOME,today(),true):Promise.resolve()).then(()=>dock.compose(text));
    return;
  }
  const [to,day]=target.split(':');
  if(to==='daily')void navigate('daily',/^\d{4}-\d{2}-\d{2}$/.test(day??'')?day:today(),true);
  else if(to==='practice')void navigate('practice',today(),true);
}
Object.assign(window,{ehLaunch:launch});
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
  await saving;
  const before=device;
  const selected=await host<Device>('folder');
  device=selected;
  if(selected.folder===before.folder&&selected.name===before.name)return;
  if(selected.name)await load(selected.name);else sourceScreen();
}
// Ordinary draft rows, metrics and snippets show at once and save in the background, in order.
// Validation, imports, bulk merges, schema and catalog changes wait for Android before anything changes.
const QUICK=new Set<Edit['kind']>(['row','metrics','snippet']);
let saving:Promise<void>=Promise.resolve(),unsaved=0,saveEpoch=0;
function finish(message:string,saved:Saved,result?:EditResult){
  const warnings=[saved.warning,(result?.value?.commitmentSqlNotes??result?.commitmentSqlNotes)?.length?'Some SQL conditions had no decision. Review the commitment history.':'',
    result?.ambiguous?'Some rows were ambiguous and were appended. Review the draft.':'',
    result?.overridden?result.overridden+' matching draft rows were updated.':'',
    result?.unchangedSections?.length?'Kept existing sections · '+result.unchangedSections.join(', '):''].filter(Boolean);
  if(saved.backup || warnings.length) sheet(message,saved.backup&&muted('Verified backup in .examined-human-backups/'+saved.backup),
    ...warnings.map(warn),button('Done',dismiss,'primary'));
  else toast(message,'done');
}
function save(edit:Edit,message='Draft saved',day?:string):Promise<void> {
  const active=session!;
  const checksum=active.checksum;
  const quick=QUICK.has(edit.kind);
  return exclusive(async()=>{
    if(active!==session || checksum!==session.checksum) throw new Error('Review this change again.');
    const began=performance.now();
    const reply=await active.edit(edit,quick);
    let saved:Saved|undefined;
    if(!quick){
      try {saved=await persist(reply.stage!,active.stamp,prefs.keep);}
      catch(error){void active.discard();throw error;}
    }
    const moved=!!day&&(route!=='daily'||date!==day);
    const top=moved?0:main.scrollTop,left=moved?undefined:main.querySelector<HTMLElement>('.pan')?.scrollLeft;
    if(day){date=day; route='daily';}
    if(quick)profile=reply.profile??profile;
    // Android read the saved file back and matched its hash, so the worker adopts the same bytes
    // instead of reading the whole file again.
    else try {profile=await active.promote(reply.stage!.checksum,saved!.stamp);}
    catch {
      try {await open(active.name,true);}
      catch {sourceScreen('The save was verified, but the file could not be reopened. Check the folder before retrying.');}
      return;
    }
    sheets.replaceChildren();notice.replaceChildren();
    lastDay=today();nextFull=Date.now()+600000;
    await draw(top,left);
    if(quick){record('save.visible',performance.now()-began);queueSave(active,reply.checksum!,reply.result,edit,message,began);return;}
    record('save.total',performance.now()-began);
    publishSoon();
    finish(message,saved!,reply.result);
  },!quick);
}
/** Writes a change the screen already shows. A failure returns to the last saved state and says what was lost. */
function queueSave(active:Session,checksum:string,result:EditResult|undefined,edit:Edit,message:string,began:number){
  const epoch=saveEpoch;
  unsaved++;toast('Saving…','busy');
  saving=saving.then(async()=>{
    // An earlier failure rolled this change back with it.
    if(epoch!==saveEpoch||active!==session)return;
    try{
      const saved=await persist(await active.upload(checksum),active.stamp,prefs.keep);
      await active.confirm(checksum,saved.stamp);
      record('save.total',performance.now()-began);
      publishSoon();
      if(unsaved===1||saved.warning)finish(message,saved,result);
    }catch(error){
      saveEpoch++;
      await undo(active,edit,error);
    }
  }).finally(()=>{unsaved--;});
}
function describe(edit:Edit):string[]{
  if(edit.kind==='row')return [edit.section+' · '+(edit.line??'Remove this row')];
  if(edit.kind==='snippet')return edit.entries.flatMap(entry=>entry.lines.map(line=>entry.section+' · '+line));
  if(edit.kind==='metrics')return Object.entries(edit.values).filter(([,value])=>String(value??'').trim()).map(([key,value])=>'Daily metrics · '+key+': '+value);
  return [];
}
async function undo(active:Session,edit:Edit,error:unknown){
  if(active!==session)return;
  const later=unsaved-1;
  toast('Not saved');
  let restored;
  try{restored=await active.rollback();}catch{/* reopened below */}
  if(restored){
    profile=restored;
    await draw(main.scrollTop,main.querySelector<HTMLElement>('.pan')?.scrollLeft);
  }else{
    try{await open(active.name,true);}
    catch{sourceScreen('A change could not be saved, and the file could not be reopened. Check the folder before retrying.');return;}
  }
  sheet('Change not saved',warn(error instanceof Error?error.message:String(error)),
    muted('The screen now shows what is saved on this device.'+(later>0?' '+later+' later change'+(later===1?' was':'s were')+' undone with it.':'')),
    ...describe(edit).map(line=>el('p','code',line)),button('Done',dismiss,'primary'));
}
const actions={navigate,save,ctx,draw, setDay:(day:string)=>{date=day;return draw();},
  coachChanged:(id:CoachId)=>dock.setCoach(id),
  entry:(section:'Sessions'|'Commitments')=>addRow(current(),section),
  settings:prefs};
function current(){
  const active=session!,ticket=generation,day=date;
  return {...actions,db:active,exerciseState,isCurrent:()=>generation===ticket&&session===active,onDispose:(cleanup:()=>void)=>{
    if(generation!==ticket||session!==active)cleanup();else viewCleanups.add(cleanup);
  },heading:(...nodes:(Node|string)[])=>{
    if(generation===ticket&&session===active)headerTitle.replaceChildren(...nodes);
  },toolbar:(...nodes:(Node|null)[])=>{
    if(generation===ticket&&session===active)headerTools.replaceChildren(...nodes.filter((node):node is Node=>node!==null));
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
    el('div','eh-drawer-utilities',button('Practice',()=>navigate('practice'),'quiet'),button('Overview',()=>navigate('home'),'quiet'),button('All dashboards',()=>navigate('reports'),'quiet'),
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
  return dayStrip({date,today:today(),firstDay:prefs.firstDay,pick:day=>actions.setDay(day)});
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
  selector.ariaLabel='More date ranges';
  // Quick chips for the ranges people switch between most; the list keeps every preset and custom ranges.
  const quick:[string,string,string][]=[['past-7-days','7 days','Past 7 days'],['past-14-days','14 days','Past 14 days'],['past-30-days','30 days','Past 30 days'],
    ['past-90-days','90 days','Past 90 days'],['past-365-days','Year','Past 365 days'],['all-time','All time','All time']];
  const chips=quick.map(([value,text,name])=>{
    const chip=button(text,()=>period===value?undefined:set(value));
    chip.ariaLabel=name;chip.setAttribute('aria-pressed',String(period===value));
    return chip;
  });
  const resting=quick.some(([value])=>value===period)?'more':period;
  if(resting==='more'){const more=new Option('More…','more',true,true);more.hidden=true;selector.prepend(more);selector.value='more';}
  else selector.classList.add('is-active');
  const set=(value:string)=>{
    resolveDateRange(value,now,prefs.firstDay);
    localStorage.setItem(key,value);
    dismiss();
    return draw();
  };
  selector.onchange=()=>{
    const value=selector.value;
    selector.value=resting;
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
  const bar=el('div','eh-range',icon('calendar'),el('div','eh-range-chips',...chips,selector));
  bar.setAttribute('role','group');bar.ariaLabel='Date range';
  requestAnimationFrame(()=>bar.querySelector<HTMLElement>('[aria-pressed=true],.is-active')?.scrollIntoView({inline:'center',block:'nearest'}));
  return bar;
}
function settingsPage(){
  const reference=input(prefs.reference), boundary=input(String(prefs.boundary),'number'), keep=input(String(prefs.keep),'number');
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
    field('Reference currency',reference),el('label','check',forecasts,'Show Calendar projections'),
    grid(field('Earliest hour',earliest),field('Latest hour',latest)),
    fold('Nutrition thresholds',...thresholds.map((node,i)=>field(['Meal kcal','Daily kcal','Minimum protein (g)'][i],node)))),
    card(title('File safety'),field('Daily backups to keep',keep),muted('Zero keeps all backups. Cleanup runs only after a successful whole-form write.')),
    card(title('Privacy and notifications'),muted('All optional and off unless you turn them on. Each takes effect right away.'),
      link('Screen lock',device.lock?'On · Locks the app and its recent-apps preview':'Off · Tap to require your phone’s screen lock','lock',toggleLock),
      link('Block screenshots',device.secure?'On · Screenshots and the recent-apps preview are blocked':'Off · Screenshots are allowed','camera',toggleSecure),
      link('Hide names outside the app',device.hideNames?'On · Widgets and nudges show streaks only':'Off · Widgets and nudges name your commitments','eye',toggleHideNames),
      nudgesRow()),
    button('Save preferences',()=>{
      const nums=[boundary,keep,...thresholds].map(n=>Number(n.value));
      if(!reference.value.trim()||nums.some(n=>!Number.isFinite(n)||n<0)||nums[0]>23||!Number.isInteger(nums[0])||!Number.isSafeInteger(nums[1])||nums[1]>2147483647)throw new Error('Check the reference unit, hour (0–23) and backup count.');
      const a=earliest.valueAsNumber,b=latest.valueAsNumber;
      if(!Number.isInteger(a)||!Number.isInteger(b)||a<0||b>24||a>=b)throw new Error('Choose a projection window between 0 and 24 hours.');
      try {parseYaml();}catch {preview();details.scrollIntoView({block:'nearest'});return;}
      Object.assign(prefs,{sidebarConfiguration:yaml.value===DEFAULT_SIDEBAR_CONFIGURATION?'':yaml.value,forecasts:forecasts.checked,earliest:a,latest:b,reference:reference.value.trim().toUpperCase(),firstDay:Number(first.value),boundary:nums[0],
        keep:nums[1],theme:theme.value==='light'?'light':'dark',large:large.checked,cards:order});
      numeric.forEach((key,i)=>prefs[key]=nums[i+2]);
      localStorage.setItem('eh.display.1',JSON.stringify(prefs));applyAppearance();
      toast('Preferences saved');
    },'primary'),
    coachSettingsCard(coach),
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
  const drawn=performance.now(),shown=route;
  const ticket=++generation,page=current();
  const held=shownContent?.route===route&&shownContent.node.isConnected?stillFrame(shownContent.node):undefined;
  shownContent=undefined;
  disposeView();
  if(!coachDraw)dock.close();
  dock.setVisible(route!=='practice');
  const refresh=button(icon('refresh'),()=>load(session!.name,true),'square');refresh.ariaLabel='Refresh database';
  const menu=button(el('span','eh-drawer-icon','☰'),showSidebar,'square');menu.ariaLabel='Open EH sidebar';
  menu.setAttribute('aria-haspopup','dialog');menu.setAttribute('aria-controls',drawer.id);
  const previous=history.length?button(icon('back'),back,'square'):null;
  if(previous)previous.ariaLabel='Go back';
  headerTitle=el('h1','',route==='home'?'Examined Human':names[route]);
  headerTools.replaceChildren();
  header.replaceChildren(row(menu,previous,headerTitle,headerTools,refresh));
  main.dataset.route=route;
  const body=box();main.replaceChildren(body);
  page.onDispose(()=>disposeHeatmaps(body));
  if(route==='daily')body.append(dateBar());
  if(reports.some(r=>r===route))body.append(range());
  else {allTime=false;end=today();start=addIsoDays(end,-13);}
  const loading=held?.frame??muted('Loading…');
  if(!held)loading.classList.add('eh-loading');
  body.append(loading);body.setAttribute('aria-busy','true');
  if(held){held.settle();main.scrollTop=top;shownContent={route,node:held.frame};}
  try {
    const content=await (async()=>{
      switch(route) {
        case 'practice':return practice(page);
        case 'home':return home(page);
        case 'daily':return daily(page);
        case 'calendar':return calendar(page);
        case 'reports':return box(label('Explore your records'),card(...reports.map((key,i)=>link(names[key],descriptions[i],key,()=>navigate(key))),
          link(names.custom,'Paste eh-analysis code and see it as a dashboard','reports',()=>navigate('custom'))));
        case 'custom':return customDashboards(page,device.folder??'');
        case 'more':return box(card(link('Command Center','Catalogs, commitments and batch commands','engagements',()=>navigate('catalog')),
          link('Import Markdown','Daily and Medical Forms','import',()=>navigate('imports')),link('Settings','Home, dates, backups and privacy','settings',()=>navigate('settings'))),
          card(label('Current database'),title(session!.name),muted(device.folder+' · Opened at '+opened),
            button('Database settings',()=>navigate('settings'))),small(versionLabel));
        case 'imports':return imports(page);
        case 'catalog':return catalogs(page);
        case 'settings':return settingsPage();
        default:return dashboard(page,route);
      }
    })();
    if(ticket!==generation)return;
    record('draw.'+shown,performance.now()-drawn);
    loading.replaceWith(content);body.removeAttribute('aria-busy');
    shownContent={route:shown,node:content};
    // Cards settle in when a screen opens, not again on every day switch or save.
    const fresh=top===0&&animated!==shown;animated=shown;
    if(!['practice','calendar','reports','more','imports','catalog','settings','custom'].includes(route))page.onDispose(polishDashboard(body,fresh));
    const pan=main.querySelector<HTMLElement>('.pan');
    if(pan)pan.scrollLeft=left??Math.max(0,(pan.scrollWidth-pan.clientWidth-44)/2);
    main.scrollTop=top;
  }catch(e){
    if(ticket!==generation)return;
    shownContent=undefined;body.removeAttribute('aria-busy');
    loading.replaceWith(warn(e instanceof Error?e.message:'Report unavailable.'));
  }
}
async function check(){
  const active=session;
  if(!active||checking||working||unsaved||document.hidden||notice.childElementCount)return;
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
