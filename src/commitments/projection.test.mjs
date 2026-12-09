import assert from 'node:assert/strict';
import test from 'node:test';
import {projectCommitments,guessSessionMinutes} from './projection.ts';
import {parseSchedule,calendarPeriod} from './schedule.ts';
import {parseCondition} from './conditions.ts';
import {addIsoDays} from '../domain/date.ts';

const today='2026-11-29';
const period={start:today,end:'2026-12-05',state:'open'};
const base={start:today,end:null,discontinued:null,weekStart:0,schedule:parseSchedule('weekly'),scopes:[],successor:null,inherit:false,inherited:0,inheritedDays:0,plannedStart:null,plannedEnd:null,color:null,emoji:null,notes:null,streakEnabled:null};
const owners=[{id:1,name:'Math',type:'course'},{id:2,name:'Algebra',type:'course'}];
const opts={from:today,through:period.end,today,now:480,earliest:480,latest:1080};
function def(id,name,condition,scopeIds,extra={}){
  return {...base,id,name,condition:parseCondition(condition),scopeIds,outcomes:[period],...extra};
}
function fact(date,start,end,name='Algebra'){
  return {id:'fact-'+date,startMinutes:start,endMinutes:end,durationMinutes:end-start,date,engagementName:name,title:name,engagementType:'course',kind:'timed',sessionType:'study'};
}
test('annual anniversary is not an annual aggregate, including leap dates',()=>{
  const life={start:'2024-01-01',end:null};
  assert.deepEqual(calendarPeriod(parseSchedule('yearly on 02-29'),'2024-02-29',1,life),{start:'2024-02-29',end:'2024-02-29'});
  assert.equal(calendarPeriod(parseSchedule('yearly on 02-29'),'2025-02-28',1,life),null);
  assert.deepEqual(calendarPeriod(parseSchedule('yearly'),'2026-11-29',1,life),{start:'2026-01-01',end:'2026-12-31'});
  assert.throws(()=>parseSchedule('yearly on 02-30'));
});
test('shared child projections satisfy overlapping parent duration without doubling, avoid staged data, and stay deterministic',()=>{
  const defs=[def(1,'Math','sessions.duration >= 4h',[1,2]),def(2,'Algebra','sessions.duration >= 4h',[2])];
  const facts=[fact(today,480,540)];
  const result=projectCommitments(defs,owners,facts,opts);
  assert.deepEqual(result,projectCommitments(defs,owners,facts,opts));
  assert.equal(result.events.reduce((s,e)=>s+e.durationMinutes,0),180);
  assert.ok(result.events.every(e=>e.planningSource==='commitment'&&e.engagementName==='Algebra'&&(e.date!==today||e.startMinutes>=540)));
  assert.equal(result.warnings.length,0);
});
test('count estimates sample prior duration and use bounded fallback without history',()=>{
  const d=def(1,'Math','sessions.count >= 3',[2]);
  const result=projectCommitments([d],owners,[fact('2026-11-28',480,500)],opts);
  assert.equal(result.events.length,3);
  assert.ok(result.events.every(e=>e.durationMinutes===20));
  for(let i=0;i<100;i++){const value=guessSessionMinutes([],String(i));assert.ok(value>=10&&value<=120);}
});
test('fixed projections may overlap each other but are replaced by actual or staged activity; untimed reminders remain',()=>{
  const single={start:today,end:today,state:'open'};
  const fixed={schedule:parseSchedule('once'),outcomes:[single],plannedStart:'09:00',plannedEnd:'10:00'};
  const defs=[def(1,'Meeting','manual',[1],fixed),def(2,'Call','manual',[2],fixed),def(3,'Birthday','manual',[2],{schedule:parseSchedule('once'),outcomes:[single]})];
  const result=projectCommitments(defs,owners,[],opts);
  assert.equal(result.events.length,2);
  assert.deepEqual(result.reminders[today],['Birthday']);
  const replaced=projectCommitments(defs,owners,[fact(today,555,570)],opts);
  assert.equal(replaced.events.length,0);
});
test('overflow is explicitly reported without covering real activity',()=>{
  const d=def(1,'Heavy','sessions.duration >= 8h',[2],{outcomes:[{start:today,end:today,state:'open'}]});
  const result=projectCommitments([d],owners,[fact(today,480,540)],{...opts,latest:600});
  assert.ok(result.overflowMinutes>0);
  assert.ok(result.events.every(e=>e.date===today&&e.startMinutes>=540&&e.endMinutes<=600));
});

test('EH-0175: 91-day window aggregates infeasible schedule-window warnings and preserves feasible projections',()=>{
  const windowToday='2026-12-04', from='2026-10-20', through='2027-01-18';
  const wakeOutcomes=[];
  for(let d='2026-12-01';d<=through;d=addIsoDays(d,1))wakeOutcomes.push({start:d,end:d,state:'open'});
  const wake=def(1,'Wake up before 6 a.m.','sessions.count >= 1 @ 05:00-07:00',[2],{
    start:'2026-12-01',schedule:parseSchedule('daily'),outcomes:wakeOutcomes,
  });
  const feasible=def(2,'Study Math','sessions.duration >= 2h',[2],{
    start:'2026-12-04',schedule:parseSchedule('daily'),outcomes:[{start:'2026-12-04',end:'2026-12-04',state:'open'}],
  });
  const heavy=def(3,'Heavy overlap','sessions.duration >= 18h',[2],{
    start:'2026-12-05',schedule:parseSchedule('daily'),outcomes:[{start:'2026-12-05',end:'2026-12-05',state:'open'}],
  });
  const result=projectCommitments([wake,feasible,heavy],owners,[],{from,through,today:windowToday,now:420,earliest:420,latest:1320});
  assert.equal(result.warningGroups.length,1);
  const wakeGroup=result.warningGroups.find(g=>g.commitmentId===1);
  assert.ok(wakeGroup);
  assert.equal(wakeGroup.count,46);
  assert.match(wakeGroup.reason,/05:00–07:00.*07:00–22:00/);
  assert.equal(result.warnings.length,1);
  assert.ok(result.overflowMinutes>0);
  assert.ok(result.events.some(e=>e.title==='Study Math'&&e.date==='2026-12-04'));
});

test('EH-0178: fixed weekly slots are honored and only the unreserved target is filled',()=>{
  const schedule = {kind:'weekly',fixedSlots:[1,3,5].map(day=>({day,start:540,end:600}))};
  const d=def(5,'Linear algebra','sessions.duration >= 12h',[2],{schedule});
  const result=projectCommitments([d],owners,[],opts);
  const fixed=result.events.filter(e=>!e.timeEstimated);
  const flexible=result.events.filter(e=>e.timeEstimated);
  assert.deepEqual(fixed.map(e=>[e.date,e.startMinutes,e.endMinutes]),[
    ['2026-11-30',540,600],['2026-12-02',540,600],['2026-12-04',540,600],
  ]);
  assert.equal(flexible.reduce((sum,e)=>sum+e.durationMinutes,0),540);
  assert.ok(flexible.every(e=>fixed.every(f=> f.date!==e.date||f.startMinutes>=e.endMinutes||f.endMinutes<=e.startMinutes)));
  assert.deepEqual(result.warnings,[]);
});

test('EH-0178: drafts replace slots, conflicting observations are not credited, and imported dates stay locked',()=>{
  const schedule = {kind:'weekly',fixedSlots:[1,3,5].map(day=>({day,start:540,end:600}))};
  const d=def(5,'Linear algebra','sessions.duration >= 4h',[2],{schedule});
  const done={...fact('2026-11-30',540,600),planningSource:'daily-form'};
  const collision=fact('2026-12-02',550,575,'Math');
  const result=projectCommitments([d],owners,[done,collision],{...opts,importedDates:new Set(['2026-12-04'])});
  assert.ok(result.events.every(e=>e.timeEstimated&&e.date!=='2026-12-04'));
  assert.equal(result.events.reduce((sum,e)=>sum+e.durationMinutes,0),180);
  assert.deepEqual(result.warningGroups.map(({dates})=>dates),[['2026-12-02']]);
  assert.match(result.warnings[0],/fixed slot overlaps a recorded or draft session/i);
});

test('EH-0178: fixed projections from different commitments cannot double-book a weekly slot',()=>{
  const schedule = {kind:'weekly',fixedSlots:[{day:1,start:540,end:600}]};
  const priority=def(5,'Algebra','sessions.duration >= 1h',[2],{schedule});
  const second=def(6,'Math','sessions.duration >= 1h',[1],{schedule});
  const result=projectCommitments([second,priority],owners,[],opts);
  assert.deepEqual(result.events.filter(e=>!e.timeEstimated).map(e=>e.title),['Algebra']);
  assert.equal(result.events.filter(e=>e.title==='Math').reduce((n,e)=>n+e.durationMinutes,0),60);
  assert.match(result.warnings[0],/another fixed projection/);
});

test('EH-0178: partial view still reserves fixed slots after its last visible date',()=>{
  const schedule = {kind:'weekly',fixedSlots:[{day:5,start:540,end:600}]};
  const d=def(5,'Linear algebra','sessions.duration >= 1h',[2],{schedule});
  const result=projectCommitments([d],owners,[],{...opts,through:'2026-12-02'});
  assert.deepEqual(result.events,[]);
  assert.deepEqual(result.warnings,[]);
});

test('EH-0170: explicit overnight and outside-hours projections preserve time, while flexible work remains in hours',()=>{
  const single={start:today,end:today,state:'open'};
  const midnight=def(71,'Early plan','manual',[1],{schedule:parseSchedule('once'),outcomes:[single],plannedStart:'02:00',plannedEnd:'05:00'});
  const overnight=def(72,'Overnight plan','manual',[1],{schedule:parseSchedule('once'),outcomes:[single],plannedStart:'23:00',plannedEnd:'06:00'});
  const math=def(73,'Math practice','sessions.duration >= 3h',[2]);
  const result=projectCommitments([midnight,overnight,math],owners,[],{...opts,now:0});
  assert.deepEqual(result.events.filter(e=>e.title==='Early plan').map(e=>[e.date,e.startMinutes,e.endMinutes]),[[today,120,300]]);
  const pieces=result.events.filter(e=>e.title==='Overnight plan');
  assert.deepEqual(pieces.map(e=>[e.date,e.startMinutes,e.endMinutes]),[[today,1380,1440],['2026-11-30',0,360]]);
  assert.ok(pieces[0].projectionGroupId);
  assert.equal(pieces[0].projectionGroupId,pieces[1].projectionGroupId);
  assert.equal(pieces.reduce((sum,e)=>sum+e.durationMinutes,0),420);
  const flexible=result.events.filter(e=>e.title==='Math practice');
  assert.equal(flexible.reduce((sum,e)=>sum+e.durationMinutes,0),180);
  assert.ok(flexible.every(e=>e.startMinutes>=opts.earliest&&e.endMinutes<=opts.latest));
});

test('EH-0170: yesterday’s overnight reservation can continue today without duplicating a locked day',()=>{
  const start='2026-11-28';
  const d=def(72,'Night plan','manual',[1],{start,schedule:parseSchedule('once'),outcomes:[{start,end:start,state:'passed'}],plannedStart:'23:00',plannedEnd:'06:00'});
  const result=projectCommitments([d],owners,[],{...opts,now:120,importedDates:new Set([start])});
  assert.deepEqual(result.events.map(e=>[e.date,e.startMinutes,e.endMinutes]),[[today,0,360]]);
});

test('EH-0178: five reserved hours under a 25h cap leave 20h flexible, and a logged replacement counts once',()=>{
  const schedule = {kind:'weekly',fixedSlots:[1,2,3,4,5].map(day=>({day,start:540,end:600}))};
  const workCap=def(80,'Work cap','sessions.duration <= 25h',[2],{schedule});
  const workFloor=def(81,'Work target','sessions.duration >= 28h',[2]);
  const totals=result=>[result.events.filter(e=>!e.timeEstimated).reduce((sum,e)=>sum+e.durationMinutes,0),
    result.events.filter(e=>e.timeEstimated).reduce((sum,e)=>sum+e.durationMinutes,0)];
  assert.deepEqual(totals(projectCommitments([workCap,workFloor],owners,[],opts)),[300,1200]);
  const logged=fact('2026-11-30',540,600);
  assert.deepEqual(totals(projectCommitments([workCap,workFloor],owners,[logged],opts)),[240,1200]);
  const extra=fact('2026-11-29',540,600);
  assert.deepEqual(totals(projectCommitments([workCap,workFloor],owners,[logged,extra],opts)),[240,1140]);
});

test('EH-0178: another engagement remains unrestricted, and a cap window does not consume outside time',()=>{
  const schedule = {kind:'weekly',fixedSlots:[{day:1,start:540,end:600}]};
  const cap=def(80,'Morning cap','sessions.duration <= 1h @ 08:00-12:00',[2],{schedule});
  const floor=def(81,'Work target','sessions.duration >= 2h',[2]);
  const other=def(82,'Math target','sessions.duration >= 2h',[1]);
  const {events}=projectCommitments([cap,floor,other],owners,[],opts);
  assert.equal(events.filter(e=>e.title==='Math target').reduce((n,e)=>n+e.durationMinutes,0),120);
  const flexible=events.filter(e=>e.title==='Work target');
  assert.equal(flexible.reduce((n,e)=>n+e.durationMinutes,0),60);
  assert.ok(flexible.every(e=>e.startMinutes>=720));
});
