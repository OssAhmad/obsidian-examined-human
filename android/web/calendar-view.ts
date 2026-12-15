import type { Page } from './app.ts';
import { addIsoDays } from '../../src/domain/date.ts';
import { DEFAULT_SETTINGS } from '../../src/settings-model.ts';
import { DEFAULT_SESSION_COLORS, formatMinutesAsClock as clock, formatTimeOfDay as time,
  type CalendarEvent } from '../../src/events.ts';
import { MOBILE_GUTTER_WIDTH, MOBILE_PX_PER_MINUTE, renderPortableCalendarGrid, type CalendarGrid } from '../../src/calendar/grid-renderer.ts';
import { badge, box, button, el, fold, muted, pair, pretty, row, sheet, title, warn } from './ui.ts';
import type { QueryResult } from './model.ts';
import { calendarWindowShift, WINDOW_DAYS, WINDOW_STEP } from './calendar-window.ts';

function openSession(page:Page,event:CalendarEvent):void {
  sheet(event.title,badge(event.planningSource==='commitment'?'Commitment projection':
    event.pendingReview||event.sourceKind==='planned'?'Draft or planned':'Recorded'),
    muted(pretty(event.date)+' · '+time(event.startMinutes)+'–'+time(event.endMinutes)+' · '+clock(event.durationMinutes)),
    ...(event.planningWarnings??[]).map(muted),
    event.sessionType&&pair('Session type',event.sessionType),event.notes&&el('p','pre',event.notes),event.dataWarning&&warn(event.dataWarning),
    ...(event.exerciseDetails??[]).map(x=>box(title(x.name),muted(x.notes??''),...x.sets.map((set,i)=>pair('Set '+(i+1),
      [set.weight!=null?'Load '+set.weight:'',set.reps!=null?set.reps+' reps':'',set.durationMinutes!=null?clock(set.durationMinutes):'',
        set.distance!=null?'Distance '+set.distance:'',set.notes].filter(Boolean).join(' · '))))),
    ...(event.milestoneDetails??[]).map(m=>box(title(m.name),muted(m.notes??''),...m.measurements.map(v=>pair(v.metricName,v.metricValue)))),
    button('Open Daily',()=>page.navigate('daily',event.date),'primary'));
}

export async function calendar(page:Page):Promise<HTMLElement> {
  const {date,today}=page.ctx();
  const dayWidth=DEFAULT_SETTINGS.mobileDayColumnWidth, scale=MOBILE_PX_PER_MINUTE;
  const host=el('div','pan eh-android-calendar examined-human-scroll');
  host.setAttribute('role','region');
  host.setAttribute('aria-label','Calendar dates. Scroll horizontally to see earlier or later dates.');
  host.tabIndex=0;
  const notices=el('div');
  const end=(from:string)=>addIsoDays(from,WINDOW_DAYS-1);
  let from=addIsoDays(date,-Math.floor(WINDOW_DAYS/2));
  let grid:CalendarGrid|undefined;
  let timer:number|undefined;
  let pending=false;
  let live=true;

  function mount(result:QueryResult<'calendar'>,start:string) {
    grid?.dispose();
    const forecast=result.projection;
    const days=Array.from({length:WINDOW_DAYS},(_,i)=>{
      const day=addIsoDays(start,i);
      return {date:day,label:pretty(day,{month:'short',day:'numeric'}),weekday:pretty(day,{weekday:'short'})};
    });
    const grouped=new Map<string,CalendarEvent[]>();
    for(const event of [...result.events,...forecast?.events??[]]){
      const group=grouped.get(event.date);
      if(group)group.push(event);else grouped.set(event.date,[event]);
    }
    const now=new Date();
    grid=renderPortableCalendarGrid(host, tag=>host.ownerDocument.createElement(tag),days,grouped,result.dayStates,
      dayWidth,scale,DEFAULT_SESSION_COLORS,async day=>{await page.navigate('daily',day);},event=>openSession(page,event),
      today,now.getHours()*60+now.getMinutes(),true,forecast?.reminders,MOBILE_GUTTER_WIDTH,
      undefined,{scroll:host,body:host},error=>notices.append(warn(String(error))),true);
    notices.replaceChildren(...result.issues.map(i=>warn(i.message)),
      ...(forecast?.warnings.length?[fold('Projection notices',...forecast.warnings.map(warn))]:[]));
  }

  async function shift() {
    if(pending||!live||!host.isConnected)return;
    const direction=calendarWindowShift(host.scrollLeft,host.scrollWidth,host.clientWidth,dayWidth);
    if(!direction)return;
    pending=true;
    const step=direction*WINDOW_STEP;
    const next=addIsoDays(from,step);
    try {
      const result=await page.db.query('calendar',next,end(next));
      if(!live||!host.isConnected||calendarWindowShift(host.scrollLeft,host.scrollWidth,host.clientWidth,dayWidth)!==direction)return;
      const left=host.scrollLeft-step*dayWidth, top=host.scrollTop;
      mount(result,next);
      from=next;
      host.scrollLeft=left;
      host.scrollTop=top;
    } catch (error) {
      if(live&&host.isConnected)notices.append(warn(String(error)));
    } finally {
      pending=false;
      const atEdge=calendarWindowShift(host.scrollLeft,host.scrollWidth,host.clientWidth,dayWidth);
      if(live&&host.isConnected&&atEdge&&atEdge!==direction)scrolled();
    }
  }

  function scrolled():void {
    if(timer!==undefined)window.clearTimeout(timer);
    timer=window.setTimeout(()=>{timer=undefined;void shift();},115);
  }

  page.onDispose(()=>{
    live=false;
    if(timer!==undefined)window.clearTimeout(timer);
    host.removeEventListener('scroll',scrolled);
    grid?.dispose();
  });
  const result=await page.db.query('calendar',from,end(from));
  if(!live)return host;
  mount(result,from);
  requestAnimationFrame(()=>{
    if(!live||!host.isConnected){grid?.dispose();return;}
    const centered=Math.floor(WINDOW_DAYS/2)*dayWidth-(host.clientWidth-MOBILE_GUTTER_WIDTH-dayWidth)/2;
    host.scrollLeft=Math.max(0,centered);
    host.scrollTop=DEFAULT_SETTINGS.initialScrollHour*60*scale;
    host.addEventListener('scroll',scrolled,{passive:true});
  });
  return box(row(title('Calendar timeline'),button('Add session',()=>page.entry('Sessions'),'quiet')),
    notices,host,muted('Swipe left or right to browse dates. Tap a date to open Daily Assessment.'));
}
