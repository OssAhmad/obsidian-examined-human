import type { App } from 'obsidian';

export const DASHBOARD_PRESETS=['today','this-week','last-week','this-month','last-month','this-year','last-year','past-7-days','past-30-days','past-365-days','all-time'];
export function renderPeriodControl(parent:HTMLElement,app:App,key:string,fallback:string,onChange:(value:string)=>void):string {
  const stored:unknown=app.loadLocalStorage?.('eh-dashboard-range:'+key);
  const current=typeof stored==='string'?stored:fallback;
  const selector=parent.createEl('select',{attr:{'aria-label':'Date range'}});
  const options=[...new Set([...DASHBOARD_PRESETS,current])];
  for(const value of options)selector.createEl('option',{value,text:value.replace(/-/g,' ')});
  selector.createEl('option',{value:'custom',text:'Custom range…'});
  selector.createEl('option',{value:'past-n',text:'Past N days…'});
  selector.value=current;
  const custom=parent.createDiv({cls:'eh-dashboard-custom-range'});
  custom.hidden=true;
  const from=custom.createEl('input',{type:'date',attr:{'aria-label':'Start date'}});
  const through=custom.createEl('input',{type:'date',attr:{'aria-label':'End date'}});
  const days=custom.createEl('input',{type:'number',value:'30',attr:{min:'1',max:'3650','aria-label':'Past days'}});
  const apply=custom.createEl('button',{text:'Apply'});
  const save=(value:string)=>{app.saveLocalStorage?.('eh-dashboard-range:'+key,value);onChange(value);};
  selector.addEventListener('change',()=>{
    custom.hidden=selector.value!=='custom'&&selector.value!=='past-n';
    from.hidden=through.hidden=selector.value==='past-n';days.hidden=selector.value!=='past-n';
    if(custom.hidden)save(selector.value);
  });
  apply.addEventListener('click',()=>{
    if(selector.value==='custom'&&from.value&&through.value&&from.value<=through.value)save(from.value+'..'+through.value);
    else if(selector.value==='past-n'&&Number.isInteger(Number(days.value))&&Number(days.value)>0&&Number(days.value)<=3650)save('past-'+days.value+'-days');
  });
  return current;
}
