import type { DailyEditSection } from '../../src/logger/daily-row-edit.ts';
import type { Page } from './app.ts';
import { addRow, type EntryOptions } from './edit.ts';
import { button, el, input, muted, pages, select, sheet } from './ui.ts';

type Options = Omit<EntryOptions,'date'> & { recordId?: number; choose?: boolean };
export async function openDashboardEntry(page:Page, date:string, section:DailyEditSection, options:Options={}) {
  if (!date || date>page.ctx().today) throw new Error('Select an entry date no later than today.');
  const target={...options,date};
  if (options.recordId===undefined && !options.choose) return addRow(page,section,undefined,target);
  const rows=await page.db.query('entryRows',date,section);
  if (!page.isCurrent()) return;
  if (options.recordId!==undefined) {
    const row=rows.find(entry=>entry.key===String(options.recordId));
    if (row) return addRow(page,section,row,target);
    if (!rows.some(entry=>entry.key.startsWith('markdown:'))) {
      sheet('Entry unavailable',muted('This entry is missing or has changed in the working draft. Review that day before editing.'),
        button('Open Daily Assessment',()=>page.navigate('daily',date)));
      return;
    }
  }
  sheet('Edit '+section,muted(date),options.recordId!==undefined&&muted('This day has a Markdown draft. Choose the exact row to edit.'),rows.length
    ? pages(rows,row=>button(row.text,()=>addRow(page,section,row,target)))
    : muted('No entries for this date.'),button('Add entry',()=>addRow(page,section,undefined,target)));
}

interface Capture {
  noun:string;
  sections:readonly DailyEditSection[];
  date?:string;
  add?:boolean;
  edit?:boolean;
  options?:Options;
}

// The report's date range and last visited Daily page never determine a write target.
export function capture(page:Page, config:Capture) {
  const block=el('div','eh-command-inline-controls eh-android-capture');
  const date=input(config.date??page.ctx().today,'date');
  date.max=page.ctx().today;
  date.ariaLabel=config.noun+' date';
  if(!config.date)block.append(date);
  const choices=select(config.sections.map((key):[string,string]=>[key,key==='Medication'?'Medication intake':key==='Symptoms'?'Symptom':key]));
  if(config.sections.length>1){
    choices.ariaLabel=config.noun+' entry type';
    block.append(choices);
  }
  function open(choose:boolean) {
    return openDashboardEntry(page,date.value,config.sections[choices.selectedIndex],{...config.options,choose});
  }
  if(config.add!==false) block.append(button('Add '+config.noun,()=>open(false)));
  if(config.edit) block.append(button('Edit '+config.noun,()=>open(true)));
  return block;
}
