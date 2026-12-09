import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database } from '../../test-support/database.mjs';
import { applyAdminEvents } from '../logger/admin/command-handlers.ts';
import { splitAdminFields } from '../forms/command-fields.ts';
import { definitions } from './definitions.ts';
import { evaluateClosingCommitments } from './evaluation.ts';
import { formatWeeklyFixedSlots, parseWeeklyFixedSlots } from './fixed-slots.ts';

function fixture(){
  const db=createSchemaV1Database();
  db.run("INSERT INTO engagements(name,type_id) SELECT 'Math',id FROM engagement_types WHERE code='course'");
  return db;
}

function apply(db,raw,today='2026-11-25'){
  const [command,...args] = splitAdminFields(raw);
  const errors = [];
  applyAdminEvents(db,[{command,args,raw}],today,errors,1);
  return errors;
}

test('fixed-slot grammar normalizes shorthand, permits overnight slots, and rejects overlapping intervals across midnight',()=>{
  const slots = parseWeeklyFixedSlots('WED 2300-2400, Monday 9:00-10:00, Mon 10:00-11:00');
  assert.equal(formatWeeklyFixedSlots(slots),'Mon 09:00-10:00, Mon 10:00-11:00, Wed 23:00-24:00');
  assert.throws(()=>parseWeeklyFixedSlots('Mon 09:00-10:00, Mon 09:30-11:00'),/overlap/);
  assert.equal(formatWeeklyFixedSlots(parseWeeklyFixedSlots('Sun 23:00-01:00')),'Sun 23:00-01:00');
  assert.throws(()=>parseWeeklyFixedSlots('Sat 23:00-01:00, Sun 00:30-01:30'),/overlap/);
});

test('Batch persists recurring reservations without a migration; scheduled edits can clear them or preserve on cadence edits',()=>{
  const db=fixture();
  try{
    assert.deepEqual(apply(db,'COMMITMENT_CREATE | Weekly math | 2026-12-01.. | Math | weekly | sessions.duration >= 12h | fixed_slots=Mon 09:00-10:00, Wed 09:00-10:00'),[]);
    assert.equal(definitions(db)[0].schedule.fixedSlots.length,2);
    assert.deepEqual(apply(db,'COMMITMENT_UPDATE | #1 | schedule=weekly | week_start=Sat'),[]);
    assert.equal(definitions(db)[0].weekStart,6);
    assert.equal(definitions(db)[0].schedule.fixedSlots.length,2);
    assert.notEqual(apply(db,'COMMITMENT_UPDATE | #1 | schedule=daily').length,0);
    assert.deepEqual(apply(db,'COMMITMENT_UPDATE | #1 | fixed_slots=null | schedule=daily'),[]);
    assert.deepEqual(definitions(db)[0].schedule,{kind:'daily'});
  }finally{db.close();}
});

test('Batch rejects incompatible fixed-slot rules, and active rules can only change by superseding',()=>{
  const db=fixture();
  const common='COMMITMENT_CREATE | Math rule | 2026-12-01.. | Math';
  try{
    assert.notEqual(apply(db,common+' | daily | sessions.duration >= 12h | fixed_slots=Mon 09:00-10:00').length,0);
    assert.notEqual(apply(db,common+' | weekly | sessions.count <= 12 | fixed_slots=Mon 09:00-10:00').length,0);
    assert.notEqual(apply(db,common+' | weekly | sessions.duration >= 12h @ 11:00-14:00 | fixed_slots=Mon 09:00-10:00').length,0);
    assert.deepEqual(apply(db,common+' | weekly | sessions.duration >= 12h | fixed_slots=Mon 09:00-10:00'),[]);
    assert.notEqual(apply(db,'COMMITMENT_UPDATE | #1 | fixed_slots=null','2026-12-03').length,0);
    assert.deepEqual(apply(db,'COMMITMENT_SUPERSEDE | #1 | inherit=true | Math successor | 2026-12-07.. | Math | weekly | sessions.duration >= 12h | fixed_slots=Wed 11:00-12:00','2026-12-03'),[]);
    assert.equal(definitions(db)[0].successor,2);
    assert.equal(formatWeeklyFixedSlots(definitions(db)[1].schedule.fixedSlots),'Wed 11:00-12:00');
  }finally{db.close();}
});

test('overnight planned start/end round-trip without changing the same-day database constraint',()=>{
  const db=fixture();
  try {
    assert.deepEqual(apply(db,'COMMITMENT_CREATE | Overnight | 2026-12-01.. | Math | once | manual | planned_start=23:00 | planned_end=06:00'),[]);
    assert.equal(definitions(db)[0].plannedStart,'23:00');
    assert.equal(definitions(db)[0].plannedEnd,'06:00');
    assert.deepEqual(apply(db,'COMMITMENT_UPDATE | #1 | planned_start=02:00 | planned_end=05:00'),[]);
    assert.equal(definitions(db)[0].plannedStart,'02:00');
    assert.equal(definitions(db)[0].plannedEnd,'05:00');
    assert.equal(definitions(db)[0].schedule.overnight,undefined);
  } finally { db.close(); }
});

test('fixed reservations on a weekly cap never count as completed work at closing',()=>{
  const db=fixture();
  try {
    assert.deepEqual(apply(db,'COMMITMENT_CREATE | Work cap | 2026-12-07.. | Math | weekly | sessions.duration <= 25h | fixed_slots=Mon 09:00-10:00, Tue 09:00-10:00, Wed 09:00-10:00, Thu 09:00-10:00, Fri 09:00-10:00'),[]);
    for(let day=7;day<=13;day++){
      const date='2026-12-'+String(day).padStart(2,'0');
      db.run('INSERT INTO imported_notes(note_date,file_name,file_path) VALUES (?,?,?)',[date,date+'.md',date+'.md']);
    }
    db.run("INSERT INTO sessions(engagement_id,date,start_time,end_time,duration_minutes) VALUES (1,'2026-12-13','09:00','10:00',60)");
    const result=evaluateClosingCommitments(db,'2026-12-13')[0];
    assert.equal(result.evidence[0].value,60);
    assert.equal(result.passed,true);
  } finally { db.close(); }
});
