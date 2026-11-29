import assert from 'node:assert/strict';
import test from 'node:test';
import {createSchemaV1Database} from '../../test-support/database.mjs';
import {createCommitment,definitions} from '../commitments/definitions.ts';
import {queryCommitmentHeatmap,queryEngagementHeatmap} from './heatmap.ts';
import {yearRange,heatmapGrid} from '../heatmap/calendar.ts';
import {queryRows} from './sql.ts';

function fixture(){
 const db=createSchemaV1Database();
 db.run("INSERT INTO engagements(id,name,type_id) SELECT 1,'Math',id FROM engagement_types WHERE code='course'");
 db.run("INSERT INTO engagements(id,name,type_id,parent_id) SELECT 2,'Algebra',id,1 FROM engagement_types WHERE code='course'");
 return db;
}
const today='2026-01-19';
const weekRange={mode:'week',from:'2026-01-05',through:'2026-01-25'};
function result(db,id,start,end,passed){db.run('INSERT INTO commitment_results(commitment_id,period_start,period_end,passed,evidence) VALUES(?,?,?,?,?)',[id,start,end,Number(passed),'{}']);}
test('engagement heatmaps offer imported years and preserve direct facts and recursive interval unions',()=>{
 const db=fixture();try{
  for(const date of ['2025-10-01','2026-01-05'])db.run('INSERT INTO imported_notes(note_date,file_name,file_path) VALUES(?,?,?)',[date,date+'.md',date+'.md']);
  db.run("INSERT INTO sessions(engagement_id,date,start_time,end_time,duration_minutes) VALUES(1,'2026-01-05','09:00','10:00',60),(2,'2026-01-05','09:30','10:30',60)");
  const range=yearRange(2026),grid=heatmapGrid(range,1);
  const direct=queryEngagementHeatmap(db,1,false,range,1),recursive=queryEngagementHeatmap(db,1,true,range,1);
  const index=grid.cells.findIndex(c=>c.start==='2026-01-05');
  assert.deepEqual(direct.years,[2025,2026]);
  assert.equal(direct.values[index].minutes,60);
  assert.equal(recursive.values[index].minutes,90);
  assert.equal(recursive.values[index-1].observed,false);
 }finally{db.close();}
});
test('daily commitment weekly cells require all applicable days; failures and incomplete weeks are distinct',()=>{
 const db=fixture();try{
  const id=createCommitment(db,['Daily','2026-01-05..','Math','daily','manual']);
  for(let day=5;day<=18;day++){const d='2026-01-'+String(day).padStart(2,'0');result(db,id,d,d,day!==14);}
  const def=definitions(db)[0];
  const values=queryCommitmentHeatmap(db,def,weekRange,1,today).values;
  assert.deepEqual(values.map(x=>x.state),['passed','failed','open']);
  const day=queryCommitmentHeatmap(db,def,yearRange(2026),1,today).values;
  assert.equal(day[3].state,'empty');assert.equal(day[4].state,'passed');assert.equal(day[13].state,'failed');assert.equal(day[18].state,'open');
  assert.equal(queryRows(db,'SELECT COUNT(*) AS n FROM commitment_results')[0].n,14);
 }finally{db.close();}
});
test('weekly results fill their applicable days; selected weekdays and missed closing dates remain accurate',()=>{
 const db=fixture();try{
  const weekly=createCommitment(db,['Weekly','2026-01-05..','Math','weekly','manual']);
  const weekdays=createCommitment(db,['MWF','2026-01-05..','Math','every Mon, Wed, Fri','manual']);
  result(db,weekly,'2026-01-05','2026-01-11',true);
  for(const day of ['05','07','09'])result(db,weekdays,'2026-01-'+day,'2026-01-'+day,true);
  const defs=definitions(db);
  const year=yearRange(2026);
  const weeklyDays=queryCommitmentHeatmap(db,defs[0],year,1,today).values;
  assert.ok(weeklyDays.slice(4,11).every(x=>x.state==='passed'));
  assert.ok(weeklyDays.slice(11,18).every(x=>x.state==='failed'));
  assert.match(weeklyDays[11].description,/closing date not imported/);
  const weekdayResult=queryCommitmentHeatmap(db,defs[1],weekRange,1,today).values;
  assert.deepEqual(weekdayResult.map(x=>x.state),['passed','failed','open']);
  assert.equal(queryCommitmentHeatmap(db,defs[1],year,1,today).values[5].state,'empty');
 }finally{db.close();}
});

test('one-off and bounded commitments mark their scheduled dates independently of outcome fill',()=>{
 const db=fixture();try{
  const id=createCommitment(db,['Gift','2026-01-21','Math','once','manual']);
  const bounded=createCommitment(db,['Retreat','2026-01-05..2026-01-07','Math','daily','manual']);
  result(db,bounded,'2026-01-05','2026-01-05',true);
  const defs=definitions(db),year=yearRange(2026);
  const gift=queryCommitmentHeatmap(db,defs.find(d=>d.id===id),year,1,today).values;
  assert.deepEqual(gift.flatMap((v,i)=>v.deadline?[i+1]:[]),[21]);
  assert.equal(gift[20].state,'open');
  const retreat=queryCommitmentHeatmap(db,defs.find(d=>d.id===bounded),year,1,today).values;
  assert.deepEqual(retreat.flatMap((v,i)=>v.deadline?[i+1]:[]),[5,6,7]);
  assert.equal(retreat[4].state,'passed');assert.equal(retreat[5].state,'failed');
  assert.equal(queryCommitmentHeatmap(db,defs.find(d=>d.id===id),weekRange,1,today).values[2].deadline,true);
 }finally{db.close();}
});
