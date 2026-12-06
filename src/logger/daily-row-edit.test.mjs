import assert from 'node:assert/strict';
import test from 'node:test';
import {applyDailyMetricsEdit,applyDailyRowEdit,stagedDailyRows,minimalDailyForm,readStagedDailyMetrics} from './daily-row-edit.ts';
const date='2026-11-29';
test('staging appends, edits and deletes exact rows without touching other text or line endings',()=>{
  const nl='\r\n';
  const original=('private diary\n'+minimalDailyForm(date)+'\nprivate footer').replaceAll('\n',nl);
  const add=(source,section,line)=>applyDailyRowEdit(source,date,{section,line});
  const first=add(original,'Sessions','09:00-10:00 | study | Algebra |');
  const second=add(first,'Sessions','10:00-11:00 | study | Probability |');
  const rows=stagedDailyRows(second,date,'Sessions');
  assert.deepEqual(rows.map(r=>r.text),['09:00-10:00 | study | Algebra |','10:00-11:00 | study | Probability |']);
  const edited=applyDailyRowEdit(second,date,{section:'Sessions',row:rows[1],line:'10:15-11:00 | study | Probability |'});
  assert.throws(()=>applyDailyRowEdit(edited,date,{section:'Sessions',row:rows[1],line:null}),/changed/);
  assert.equal(applyDailyRowEdit(edited,date,{section:'Sessions',row:stagedDailyRows(edited,date,'Sessions')[1],line:null}),first);
  assert.ok(!/(?<!\r)\n/.test(edited));
  assert.ok(edited.startsWith('private diary')&&edited.endsWith('private footer'));
});
test('confirmation selectors, grouped meal and medical rows remain separately addressable',()=>{
  let source=minimalDailyForm(date);
  source=applyDailyRowEdit(source,date,{section:'Commitments',line:'#7 | 09:00'});
  assert.equal(stagedDailyRows(source,date,'Commitments')[0].text,'#7 | 09:00');
  assert.throws(()=>applyDailyRowEdit(source,date,{section:'Commitments',line:'#7 | 09:00'}),/already staged/);
  source=applyDailyRowEdit(source,date,{section:'Breakfast',line:'Toast | 50g'});
  source=applyDailyRowEdit(source,date,{section:'Medication',line:'09:00 | Recorded item | 1 | notes'});
  assert.equal(stagedDailyRows(source,date,'Breakfast').length,1);
  assert.equal(stagedDailyRows(source,date,'Medication').length,1);
  assert.equal(stagedDailyRows(source,date,'Lunch').length,0);
  assert.throws(()=>applyDailyRowEdit(source,'2026-11-30',{section:'Sessions',line:'bad'}),/date changed/);
  assert.throws(()=>applyDailyRowEdit(source,date,{section:'Sessions',line:'##### Injected heading'}),/one nonempty/);
});

test('EH-0183: daily metrics read/write updates keys cleanly and validates numeric bounds',()=>{
  const source=minimalDailyForm(date);
  const edited=applyDailyMetricsEdit(source,date,{mood:'8',energy:'7',stress:'2',weight_kg:'71.5',notes:'Steady focus'});
  assert.deepEqual(readStagedDailyMetrics(edited,date),{mood:'8',energy:'7',stress:'2',weight_kg:'71.5',notes:'Steady focus'});
  assert.throws(()=>applyDailyMetricsEdit(source,date,{mood:'bad'}),/valid numeric/);
  assert.throws(()=>applyDailyMetricsEdit(source,date,{weight_kg:'-5'}),/valid numeric/);
});
