
import type { Page } from './app.ts';
import { type DashboardViewType, STOA_ICON_SVG } from '../../src/sidebar/dashboard-navigation.ts';
import { mountSidebar, sidebarEl } from '../../src/sidebar/render.ts';
import { addIsoDays } from '../../src/domain/date.ts';
import { formatMinutesAsClock } from '../../src/events.ts';
import { resolveDateRange } from '../../src/analytics/spec.ts';
import { hasManualCondition } from '../../src/commitments/definitions.ts';
import { addRow } from './edit.ts';
import { matchingConfirmationRows } from '../../src/commitments/manual-interaction.ts';

const routes = {
  'examined-human':'calendar',
  'examined-human-daily-assessment':'daily',
  'examined-human-commitments':'commitments',
  'examined-human-engagement-dashboard':'engagements',
  'examined-human-financial-dashboard':'finance',
  'examined-human-nutrition-dashboard':'nutrition',
  'examined-human-exercise-dashboard':'exercise',
  'examined-human-records':'medical',
  'examined-human-command-center':'catalog',
} as const satisfies Record<DashboardViewType,string>;
export type AndroidSidebarRoute = typeof routes[DashboardViewType];

const iconPaths: Record<string,string> = {
  'refresh-cw':'M20 7v5h-5 M4 17v-5h5 M6 7a7 7 0 0 1 11-2l3 5 M4 14l3 5a7 7 0 0 0 11-2',
  'calendar-clock':'M3 5h16v16H3z M3 9h16 M7 3v4 M15 3v4 M12 12v4h3',
  sun:'M12 2v3m0 14v3M2 12h3m14 0h3m-17-7 2 2m10 10 2 2M5 19l2-2M17 7l2-2 M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  'list-checks':'m3 6 2 2 3-4m-5 9 2 2 3-4m2-4h11m-11 7h11m-11 6h11',
  target:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0 M12 12h.01',
  wallet:'M20 8H5a2 2 0 0 1 0-4h13v4 M3 6v12a2 2 0 0 0 2 2h15V8 M20 11h-5v5h5',
  utensils:'M4 3v7m4-7v7m4-7v7M4 10a4 4 0 0 0 8 0m-4 4v7M20 21V3c-3 1-4 4-4 8h4',
  dumbbell:'M6 6v12M3 9v6m15-9v12m3-9v6M6 12h12',
  'heart-pulse':'M20 12c6-7-3-13-8-6-5-7-14-1-8 6l8 9 8-9z M3 12h5l2-3 3 6 2-3h6',
  'sliders-horizontal':'M3 5h18M3 12h18M3 19h18M8 3v4m8 3v4m-7 3v4',
};

function icon(host:HTMLElement,name:string) {
  const d=host.ownerDocument, svg=d.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('viewBox',name==='examined-human-stoa'?'0 0 100 100':'0 0 24 24');
  if(name==='examined-human-stoa')svg.innerHTML=STOA_ICON_SVG;
  else {
    const path=d.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('d',iconPaths[name]??'');
    path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');
    path.setAttribute('stroke-width','2');path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');svg.append(path);
  }
  host.append(svg);
}

interface AndroidSidebarOptions {
  configuration:string;
  today:string;
  firstDay:number;
  activeRoute:string;
  navigate:(route:AndroidSidebarRoute,date?:string)=>void;
  refresh:()=>void;
  dismiss?:()=>void;
}

export function mountAndroidSidebar(host:HTMLElement,page:Page,opts:AndroidSidebarOptions) {
  const view=mountSidebar(host,{
    ...opts,icon,
    active:()=>Object.keys(routes).find(key=>routes[key as DashboardViewType]===opts.activeRoute),
    navigate:type=>opts.navigate(routes[type]),
    refresh:button=>button.addEventListener('click',opts.refresh),
    loadFold:key=>{const state=localStorage.getItem(key);return state==='true'?true:state==='false'?false:undefined;},
    saveFold:(key,open)=>localStorage.setItem(key,String(open)),
    renderBlock:async (el,block,alive)=>{
      const muted=(text:string)=>sidebarEl(el,'div','eh-navigation-muted',text);
      if(block.type==='file'){muted(block.label+' (vault files are unavailable in this app)');return;}
      if(block.type==='analysis'){
        if(block.spec.title)sidebarEl(el,'h4','',block.spec.title);
        const data=await page.db.query('sidebarAnalysis',block.spec);
        if(!alive())return;
        if(!data.rows.length){muted('No rows returned.');return;}
        const wrap=sidebarEl(el,'div','eh-analysis-table-scroll');
        const table=sidebarEl(wrap,'table','eh-analysis-table');
        const head=sidebarEl(sidebarEl(table,'thead'),'tr');
        for(const column of data.columns)sidebarEl(head,'th','',column);
        const body=sidebarEl(table,'tbody');
        for(const row of data.rows.slice(0,100)){
          const tr=sidebarEl(body,'tr');
          for(const cell of row)sidebarEl(tr,'td','',String(cell??'—'));
        }
        if(data.truncated||data.rows.length>100)muted('Showing the first 100 rows. Narrow the query for more detail.');
        return;
      }
      if(block.type==='lifetime'){
        const r=await page.db.query('sidebarLifetime');
        if(!alive())return;
        sidebarEl(el,'strong','eh-navigation-time',formatMinutesAsClock(r.totalMinutes));
        muted(r.sessionCount+' sessions across '+r.engagementCount+' engagements · '+r.recordedDays+' days');
        return;
      }
      const range=resolveDateRange(block.range,opts.today,opts.firstDay);
      if(!range)return;
      if(block.type==='calendar'){
        for(let date=range.from;date<=range.to&&date<=addIsoDays(range.from,60);date=addIsoDays(date,1)){
          const target=date;sidebarEl(el,'button','',date).onclick=()=>opts.navigate('daily',target);
        }
        return;
      }
      if(block.type==='activity'){
        const through=range.to<opts.today?range.to:opts.today;
        const r=range.from>through?{events:[]}:await page.db.query('sidebarActivity',range.from,through);
        if(!alive())return;
        sidebarEl(el,'strong','eh-navigation-time',formatMinutesAsClock(r.events.reduce((sum,e)=>sum+e.durationMinutes,0)));
        muted(r.events.length+' sessions');
        sidebarEl(el,'button','eh-text-control eh-sidebar-draft-link',through===opts.today?"+ Add to today's draft":'+ Add draft ('+through+')')
          .onclick=()=>opts.navigate('daily',through);
        return;
      }
      const rows=await page.db.query('commitments',range.from,range.to,true);
      let scope:Set<number>|undefined;
      if(block.engagement){
        const {engagements}=await page.db.query('catalog'), needle=block.engagement.toLowerCase();
        const root=engagements.find(e=>[e.name,...e.aliases].some(n=>n.toLowerCase()===needle));
        scope=new Set(root?[root.id]:[]);
        if(root&&block.recursive){
          let last=-1;
          while(last!==scope.size){
            last=scope.size;
            for(const e of engagements)if(e.parentId!=null&&scope.has(e.parentId))scope.add(e.id);
          }
        }
      }
      if(!alive())return;
      let count=0;
      for(const row of rows){
        if(block.cadence&&!block.cadence.includes(row.schedule.kind))continue;
        if(block.domains&&!block.domains.some(d=>row.domains.some(domain=>domain===d)))continue;
        if(scope&&!row.scopeIds.some(id=>scope.has(id)))continue;
        for(const outcome of row.outcomes){
          if(block.upcoming&&outcome.start<=opts.today||block.activeOnly&&(outcome.start>opts.today||outcome.end<opts.today))continue;
          count++;
          const card=sidebarEl(el,'div','eh-commitment-row is-'+outcome.state.replaceAll(' ','-'));
          if(row.color)card.style.setProperty('--eh-commitment-color',row.color);
          const heading=sidebarEl(card,'div','eh-check-heading');
          const identity=sidebarEl(heading,'div','eh-check-identity');
          const manual=!block.upcoming&&outcome.state==='open'&&outcome.start<=opts.today&&outcome.end>=opts.today&&opts.today>=row.start&&hasManualCondition(row.condition);
          const control=sidebarEl(identity,'button','eh-check-toggle eh-text-control',outcome.state==='passed'?'✓':outcome.state==='failed'?'×':'○');
          control.type='button';
          control.setAttribute('aria-label',manual?'Open manual confirmation for '+row.name:'Open '+row.name);
          sidebarEl(identity,'span','',row.emoji?row.emoji+' '+row.name:row.name);
          const meta=sidebarEl(heading,'div','eh-check-meta');
          if(outcome.progress?.draft)sidebarEl(meta,'span','eh-draft-pill','Draft');
          sidebarEl(meta,'span','eh-commitment-muted',outcome.end!==outcome.start?outcome.end:outcome.state);
          control.onclick=()=>{
            if(!manual||page.ctx().date!==opts.today){opts.navigate(manual?'daily':'commitments',manual?opts.today:undefined);return;}
            control.disabled=true;
            void page.db.query('daily').then(day=>{
              if(!alive())return;
              const existing=matchingConfirmationRows(day.editor.sections.Commitments,row.id,row.name);
              if(existing.length>1){opts.navigate('daily',opts.today);return;}
              opts.dismiss?.();
              return addRow(page,'Commitments',existing[0],{commitment:'#'+row.id});
            }).catch(error=>{if(alive())muted(String(error));}).finally(()=>{control.disabled=false;});
          };
        }
      }
      if(!count)muted('No applicable commitments.');
    },
  });

  const flush=()=>view.saveFoldState();
  const onVisibilityChange=()=>{if(host.ownerDocument.visibilityState==='hidden')flush();};
  host.ownerDocument.defaultView?.addEventListener('pagehide',flush);
  host.ownerDocument.addEventListener('visibilitychange',onVisibilityChange);
  return {...view,dispose:()=>{
    host.ownerDocument.defaultView?.removeEventListener('pagehide',flush);
    host.ownerDocument.removeEventListener('visibilitychange',onVisibilityChange);
    view.dispose();
  }};
}
