import type { Page } from './app.ts';
import { renderMedicalDashboard } from '../../src/medical/medical-render.ts';
import { addRow } from './edit.ts';
import { button, el, field, report, row, select, warn } from './ui.ts';
export async function androidMedicalDashboard(page:Page):Promise<HTMLElement> {
  const shell=el('div','examined-human-medical-view');
  const out=el('div','eh-mobile-medical-body');
  const range=select([['all','All time'],['selected','Selected app dates']]);
  let generation=0;
  const query=(index:number)=>page.db.query('medical',index,range.value==='selected');
  range.onchange=()=>{void show(0).catch(report);};
  async function show(index:number, key?:string):Promise<void> {
    const run=++generation;
    let data=await query(index);
    if(run!==generation)return;
    if(data.needsMigration){out.replaceChildren(warn('Medical records need a schema update in Settings.'));return;}
    if(!data.items.length&&index>0&&data.total>0){
      index=Math.floor((data.total-1)/50);
      data=await query(index);
      if(run!==generation)return;
    }
    const item=data.items.find(entry=>entry.key===key)??data.items[0]??null;
    const record=item?.reportId!=null?await page.db.query('report',item.reportId):null;
    if(run!==generation)return;
    const replacement=el('div');
    renderMedicalDashboard(replacement,data,data.observations,item,record,index,{
      select:k=>{void show(index,k).catch(report);},
      turnPage:p=>{void show(p).catch(report);},
    });
    const main=out.querySelector<HTMLElement>('.examined-human-medical-report');
    const list=out.querySelector<HTMLElement>('.examined-human-medical-sidebar');
    const preserveList=list?.scrollTop??0;
    const preserveDetail=key===undefined?(main?.scrollTop??0):0;
    out.replaceChildren(...Array.from(replacement.children));
    const nextMain=out.querySelector<HTMLElement>('.examined-human-medical-report');
    const nextList=out.querySelector<HTMLElement>('.examined-human-medical-sidebar');
    if(nextMain)nextMain.scrollTop=preserveDetail;
    if(nextList)nextList.scrollTop=preserveList;
  }
  shell.append(field('Medical date range',range),row(button('Medication intake',()=>addRow(page,'Medication'),'quiet'),
    button('Symptom',()=>addRow(page,'Symptoms'),'quiet'),button('Import Medical Form',()=>page.navigate('imports'),'quiet')),out);
  await show(0);
  return shell;
}
