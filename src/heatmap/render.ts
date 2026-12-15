import { appendElement, portableReportDate } from '../ui/portable-dom.ts';
import { addIsoDays } from '../domain/date.ts';
import { formatMinutesAsClock } from '../events.ts';
import { WEEKDAYS } from '../commitments/schedule.ts';
import { heatmapGrid, yearRange, lifeRange, initialHeatmapYear, intersectsRange, containsDate, LIFE_WEEKS, type HeatmapRange, type HeatmapMode } from './calendar.ts';
import type { HeatmapData } from '../read-models/heatmap.ts';
import { mountWindowedHeatmapRows, type WindowedHeatmapRows } from './windowed-rows.ts';

const activeHeatmaps = new WeakMap<Element, () => void>();
const retainedCounts = new WeakMap<Element, () => number>();
export function retainedHeatmapCellCount(root: ParentNode): number {
  let total = 0;
  for (const element of Array.from(root.querySelectorAll('.eh-shared-heatmap'))) {
    total += retainedCounts.get(element)?.() ?? 0;
  }
  return total;
}
export function disposeHeatmaps(root:ParentNode):void {
  for(const element of Array.from(root.querySelectorAll('.eh-shared-heatmap-scroll'))) activeHeatmaps.get(element)?.();
}

export interface HeatmapOptions {
  app: { loadLocalStorage?(key: string): unknown; saveLocalStorage?(key: string, value: string | number): void };
  formatDate?: (date: string | null) => string;
  key:string;
  today:string;
  from:string|null;
  through:string;
  firstDay:number;
  birthday?:string;
  color?:string;
  markers?:{start:string|null;target:string|null;complete:string|null};
  load:(range:HeatmapRange)=>Promise<HeatmapData>;
}
export function renderSharedHeatmap(host:HTMLElement,options:HeatmapOptions):void{
  const formatDashboardDate = options.formatDate ?? portableReportDate;
  const toolbar=appendElement(host, 'div', {cls:'eh-shared-heatmap-toolbar'});
  const mode=appendElement(toolbar, 'select',{attr:{'aria-label':'Heatmap time grouping'}});
  appendElement(mode, 'option',{text:'Day',value:'day'});appendElement(mode, 'option',{text:'Week',value:'week'});
  const saved:unknown=options.app.loadLocalStorage?.('eh-heatmap-mode:'+options.key);
  mode.value=saved==='week'?'week':'day';
  const earlier=appendElement(toolbar, 'button',{text:'‹',cls:'eh-text-control',attr:{'aria-label':'Earlier heatmap period'}});
  const yearSelect=appendElement(toolbar, 'select',{attr:{'aria-label':'Heatmap year'}});
  const later=appendElement(toolbar, 'button',{text:'›',cls:'eh-text-control',attr:{'aria-label':'Later heatmap period'}});
  const caption=appendElement(toolbar, 'span', {cls:'eh-commitment-muted'});
  const scroller=appendElement(host, 'div', {cls:'eh-shared-heatmap-scroll'});
  scroller.dataset.ehScrollKey='heatmap:'+options.key;
  const details=appendElement(host, 'div', {cls:'eh-heatmap-details',attr:{'aria-live':'polite'}});
  const currentYear=Number(options.today.slice(0,4));
  const anchorYear=initialHeatmapYear(options.today,options.through);
  const chosen:unknown=options.app.loadLocalStorage?.('eh-heatmap-year:'+options.key+':'+anchorYear);
  let year=typeof chosen==='number'&&Number.isInteger(chosen)&&chosen>=1&&chosen<=9999?chosen:anchorYear;
  let years=[...new Set([currentYear,year,anchorYear])].sort((a,b)=>a-b);
  let lifeAnchor=options.through;
  let revision=0,activeScrollKey:string|null=null,activePanKey:string|null=null;
  let windowed:WindowedHeatmapRows|null=null;
  activeHeatmaps.set(scroller,()=>{revision++;windowed?.dispose();windowed=null;activeHeatmaps.delete(scroller);});
  scroller.addEventListener('scroll',()=>{
    if(activeScrollKey)options.app.saveLocalStorage?.(activeScrollKey,scroller.scrollTop);
    if(activePanKey)options.app.saveLocalStorage?.(activePanKey,scroller.scrollLeft);
  });
  const rememberYear=()=>options.app.saveLocalStorage?.('eh-heatmap-year:'+options.key+':'+anchorYear,year);
  const updateYearOptions=()=>{
    yearSelect.replaceChildren();
    for(const value of years)appendElement(yearSelect, 'option',{text:String(value),value:String(value)});
    yearSelect.value=String(year);
  };
  updateYearOptions();
  const draw=async()=>{
    const ticket=++revision;
    windowed?.dispose();windowed=null;
    const grouping:HeatmapMode=mode.value==='week'?'week':'day';
    const range=grouping==='day'?yearRange(year):lifeRange(lifeAnchor,options.firstDay,options.birthday);
    yearSelect.hidden=grouping==='week';
    const days=heatmapGrid(range,options.firstDay);
    earlier.disabled=grouping==='day'?years.indexOf(year)===0:false;
    later.disabled=grouping==='day'?years.indexOf(year)===years.length-1:false;
    caption.textContent=grouping==='day'?`${year} · ${days.cells.length} days`:
      `${formatDashboardDate(range.from)} – ${formatDashboardDate(range.through)} · 100 × 52 weeks`;
    activeScrollKey=null;activePanKey=null;
    if(grouping==='week')scroller.classList.add('is-life');else scroller.classList.remove('is-life');
    scroller.replaceChildren();details.textContent='Select a square to inspect its date and records.';
    appendElement(scroller, 'div', {text:'Loading heatmap…',cls:'eh-commitment-muted'});
    try{
      const data=await options.load(range);
      if(ticket!==revision||!scroller.isConnected)return;
      years=[...new Set([...years,...data.years,currentYear,year])].sort((a,b)=>a-b);
      updateYearOptions();
      earlier.disabled=grouping==='day'&&years.indexOf(year)===0;
      later.disabled=grouping==='day'&&years.indexOf(year)===years.length-1;
      scroller.replaceChildren();
      const body=appendElement(scroller, 'div', {cls:'eh-shared-heatmap-body'});
      if(grouping==='day'){
        const labels=appendElement(body, 'div', {cls:'eh-heatmap-day-labels'});
        for(let i=0;i<7;i++)appendElement(labels, 'span', {text:WEEKDAYS[(options.firstDay+i)%7]});
      }
      const grid=appendElement(body, 'div', {cls:`eh-shared-heatmap ${grouping==='week'?'is-life':'is-year'}`,attr:{'aria-label':grouping==='day'?'Year of daily activity':'100 years of weekly activity'}});
      grid.style.setProperty('--eh-heatmap-columns',String(days.columns));
      grid.style.setProperty('--eh-heatmap-color',options.color??'var(--interactive-accent)');
      const active=data.values.map(x=>x.minutes??0).filter(n=>n>0).sort((a,b)=>a-b);
      const scale=active[Math.ceil(active.length*0.95)-1]??1;
      let inspectedIndex=-1;
      const cellLabel=(index:number):string=>{
        const cell=days.cells[index];
        if(!cell)return '';
        const value=data.values[index]??{};
        const dateLabel=cell.start===cell.end?formatDashboardDate(cell.start):`${formatDashboardDate(cell.start)} – ${formatDashboardDate(cell.end)}`;
        const description=value.description??(value.observed?`${formatMinutesAsClock(value.minutes??0)} logged`:`No records for this ${grouping}`);
        const markerLabels:string[]=[];
        if(containsDate(cell,options.markers?.start))markerLabels.push('Started');
        if(containsDate(cell,options.markers?.target))markerLabels.push('Target date');
        if(containsDate(cell,options.markers?.complete))markerLabels.push('Completed');
        return `${dateLabel} · ${description}${markerLabels.length?' · '+markerLabels.join(', '):''}`;
      };
      const coordIndex=new Map<string,number>();
      if(grouping==='day'){
        for(let i=0;i<days.cells.length;i++){
          const c=days.cells[i];coordIndex.set(`${c.row},${c.column}`,i);
        }
      }
      const todayIndex=days.cells.findIndex(cell=>containsDate(cell,options.today));
      let activeTabIndex=todayIndex>=0?todayIndex:0;
      const buttonsByIndex=new Map<number,HTMLButtonElement>();
      retainedCounts.set(grid,()=>buttonsByIndex.size);
      const setCellTabIndex=(button:HTMLButtonElement,tabIndex:number)=>{
        button.tabIndex=tabIndex;
        button.setAttribute('tabindex',String(tabIndex));
      };
      const inspectCell=(index:number,focusCell=false)=>{
        if(index<0||index>=days.cells.length)return;
        const priorTab=buttonsByIndex.get(activeTabIndex);
        activeTabIndex=index;
        const prior=buttonsByIndex.get(inspectedIndex);
        inspectedIndex=index;
        details.textContent=cellLabel(index);
        if(focusCell&&grouping==='week')windowed?.mount(Math.floor(index/52));
        if(priorTab&&priorTab!==buttonsByIndex.get(index))setCellTabIndex(priorTab,-1);
        prior?.classList.remove('is-inspected');
        const target=buttonsByIndex.get(index);
        if(target){
          setCellTabIndex(target,0);
          target.classList.add('is-inspected');
        }
        if(focusCell){
          target?.focus();
          target?.scrollIntoView?.({block:'nearest',inline:'nearest'});
        }
      };
      const drawCell=(parent:HTMLElement,index:number)=>{
        const cell=days.cells[index];
        if(!cell)return;
        const value=data.values[index]??{};
        const markerLabels:string[]=[];
        if(containsDate(cell,options.markers?.start))markerLabels.push('Started');
        if(containsDate(cell,options.markers?.target))markerLabels.push('Target date');
        if(containsDate(cell,options.markers?.complete))markerLabels.push('Completed');
        const label=cellLabel(index);
        const square=appendElement(parent, 'button',{cls:'eh-shared-heatmap-cell',attr:{type:'button','aria-label':label}});
        setCellTabIndex(square,index===activeTabIndex?0:-1);
        square.dataset.ehCellIndex=String(index);
        buttonsByIndex.set(index,square);
        square.style.gridRow=String(grouping==='week'?1:cell.row+1);square.style.gridColumn=String(cell.column+1);
        if(intersectsRange(cell,options.from,options.through))square.classList.add('is-period');
        if(containsDate(cell,options.today))square.classList.add('is-current');
        if(index===inspectedIndex)square.classList.add('is-inspected');
        if(markerLabels.includes('Started')||markerLabels.includes('Target date'))square.classList.add('is-milestone-start');
        if(markerLabels.includes('Completed'))square.classList.add('is-milestone-complete');
        if(value.deadline)square.classList.add('is-deadline');
        if(value.state)square.classList.add('is-'+value.state);
        else {
          const minutes=value.minutes??0;
          const intensity=minutes>0?Math.max(8,100*Math.min(1,(minutes/scale)**1.65)):0;
          square.style.setProperty('--eh-heatmap-intensity',intensity+'%');
        }
        square.addEventListener('click',()=>inspectCell(index));
      };
      const ensureTabStop = () => {
        if (buttonsByIndex.has(activeTabIndex)) return;
        for (const [index, button] of buttonsByIndex) {
          activeTabIndex = index;
          setCellTabIndex(button, 0);
          break;
        }
      };
      if (grouping === 'day') {
        for (let index = 0; index < days.cells.length; index++) drawCell(grid, index);
      } else {
        windowed = mountWindowedHeatmapRows(grid, scroller, days.rows, (row, rowIndex) => {
          for (let col = 0; col < 52; col++) drawCell(row, rowIndex * 52 + col);
          ensureTabStop();
        }, (_row, rowIndex) => {
          for (let col = 0; col < 52; col++) buttonsByIndex.delete(rowIndex * 52 + col);
          ensureTabStop();
        });
      }
      grid.addEventListener('keydown',event=>{
        const target=event.target as {dataset?:Record<string,string>} | null;
        const index=Number(target?.dataset?.ehCellIndex);
        if(!Number.isInteger(index))return;
        let next=-1;
        if(grouping==='week'){
          if(event.key==='Home')next=Math.floor(index/52)*52;
          else if(event.key==='End')next=Math.min(days.cells.length-1,Math.floor(index/52)*52+51);
          else {
            const delta=event.key==='ArrowDown'?52:event.key==='ArrowUp'?-52:event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:0;
            if(delta)next=index+delta;
          }
        }else{
          const cell=days.cells[index];
          if(!cell)return;
          if(event.key==='Home')next=0;
          else if(event.key==='End')next=days.cells.length-1;
          else if(event.key==='ArrowDown'){
            next=coordIndex.get(`${cell.row+1},${cell.column}`)??(index+1<days.cells.length?index+1:-1);
          }else if(event.key==='ArrowUp'){
            next=coordIndex.get(`${cell.row-1},${cell.column}`)??(index-1>=0?index-1:-1);
          }else if(event.key==='ArrowRight'){
            next=coordIndex.get(`${cell.row},${cell.column+1}`)??(cell.column+1<days.columns?days.cells.length-1:-1);
          }else if(event.key==='ArrowLeft'){
            next=coordIndex.get(`${cell.row},${cell.column-1}`)??(cell.column-1>=0?0:-1);
          }
        }
        if(next<0||next>=days.cells.length)return;
        event.preventDefault();
        inspectCell(next,true);
      });
      if(grouping==='week'){
        const key='eh-heatmap-scroll:'+options.key+':'+range.from;
        const previous:unknown=options.app.loadLocalStorage?.(key);
        const current=todayIndex<0?undefined:windowed?.rows[Math.floor(todayIndex/52)];
        window.requestAnimationFrame(()=>{
          if(ticket!==revision||!scroller.isConnected)return;
          if(typeof previous==='number'&&Number.isFinite(previous))scroller.scrollTop=previous;
          else if(current?.isConnected)scroller.scrollTop=Math.max(0,current.offsetTop-scroller.clientHeight/2);
          activeScrollKey=key;
        });
      }else{
        const panKey='eh-heatmap-pan:'+options.key+':'+year;
        const previousPan:unknown=options.app.loadLocalStorage?.(panKey);
        window.requestAnimationFrame(()=>{
          if(ticket!==revision||!scroller.isConnected)return;
          if(typeof previousPan==='number'&&Number.isFinite(previousPan)){
            scroller.scrollLeft=previousPan;
          }else if(todayIndex>=0&&scroller.scrollWidth>scroller.clientWidth){
            const currentCell=buttonsByIndex.get(todayIndex);
            const targetLeft=currentCell?.offsetLeft
              ?currentCell.offsetLeft-scroller.clientWidth*0.65
              :(days.cells[todayIndex].column/Math.max(1,days.columns))*scroller.scrollWidth-scroller.clientWidth*0.65;
            scroller.scrollLeft=Math.max(0,Math.min(scroller.scrollWidth-scroller.clientWidth,targetLeft));
          }
          activePanKey=panKey;
        });
      }
    }catch(error){if(ticket===revision){scroller.replaceChildren();appendElement(scroller, 'div', {cls:'eh-inline-status',text:'Heatmap unavailable: '+String(error)});}}
  };
  const shift=(direction:number)=>{
    if(mode.value==='day'){
      const candidate=years[years.indexOf(year)+direction];
      if(candidate!==undefined){year=candidate;yearSelect.value=String(year);rememberYear();}
    }else lifeAnchor=addIsoDays(lifeAnchor,direction*LIFE_WEEKS*7);
    void draw();
  };
  earlier.addEventListener('click',()=>shift(-1));later.addEventListener('click',()=>shift(1));
  yearSelect.addEventListener('change',()=>{year=Number(yearSelect.value);rememberYear();void draw();});
  mode.addEventListener('change',()=>{
    options.app.saveLocalStorage?.('eh-heatmap-mode:'+options.key,mode.value);
    lifeAnchor=options.through;void draw();
  });
  void draw();
}
