import assert from 'node:assert/strict';
import test from 'node:test';
import {createSchemaV1Database} from '../../test-support/database.mjs';
import {replacementDatabase,replacementInput} from '../../test-support/daily-reimport.mjs';
import {applyAdminEvents} from '../logger/admin/command-handlers.ts';
import {splitAdminFields} from '../logger/admin/named-fields.ts';
import {engagementScopeIds} from '../domain/engagement-hierarchy.ts';
import {createCommitment,evaluateClosingCommitments,parseConfirmations,writeConfirmations,supersedeCommitments,discontinueCommitment} from './domain.ts';
import {queryCommitmentOccurrences} from '../read-models/commitment-occurrences.ts';
import {inspectDailyNote,writeHistoricalDailyNote,parseSessionInterval} from '../logger/daily-note.ts';
import {minimalDailyForm} from '../logger/daily-row-edit.ts';
import {parseCondition} from './conditions.ts';
import {calendarPeriod,parseSchedule} from './schedule.ts';
import {queryRows} from '../read-models/sql.ts';

function fixture(){
  const db=createSchemaV1Database();
  db.run(`INSERT INTO engagements(name,type_id) SELECT 'Mathematics',id FROM engagement_types WHERE code='course';
  INSERT INTO engagements(name,type_id,parent_id) SELECT 'Algebra',id,1 FROM engagement_types WHERE code='course';
  INSERT INTO engagements(name,type_id,parent_id) SELECT 'Probability',id,1 FROM engagement_types WHERE code='course';`);
  return db;
}
function admin(db,line,date='2026-11-25'){
  const [command,...args]=splitAdminFields(line),errors=[];
  applyAdminEvents(db,[{command,args,raw:line}],date,errors,6);
  return errors;
}
function receipt(db,date){
  db.run('INSERT INTO imported_notes(note_date,file_name,file_path) VALUES(?,?,?)',[date,date+'.md',date+'.md']);
}
function session(db,date,id,start,end){
  db.run('INSERT INTO sessions(engagement_id,date,start_time,end_time,duration_minutes) VALUES(?,?,?,?,?)',[id,date,start,end,60]);
}
test('hierarchy is recursive, canonical and cycle-safe; named fields preserve omitted attributes',()=>{
  const db=fixture();
  try {
    assert.deepEqual(engagementScopeIds(db,[{id:1,recursive:true},{id:2,recursive:false}]).sort(),[1,2,3]);
    assert.deepEqual(admin(db,'ENGAGEMENT_UPDATE | Algebra | notes="A | B" | color=#2563EB | emoji=📐'),[]);
    assert.deepEqual(queryRows(db,'SELECT notes,color,emoji,parent_id FROM engagements WHERE id=2')[0],{notes:'A | B',color:'#2563EB',emoji:'📐',parent_id:1});
    assert.match(admin(db,'ENGAGEMENT_UPDATE | Mathematics | parent=Algebra')[0],/ancestor/);
    assert.throws(()=>db.run('UPDATE engagements SET parent_id=2 WHERE id=1'),/cycle/);
    assert.deepEqual(admin(db,'ENGAGEMENT_UPDATE | Algebra | parent=null'),[]);
    assert.equal(queryRows(db,'SELECT parent_id FROM engagements WHERE id=2')[0].parent_id,null);
    assert.match(admin(db,'ENGAGEMENT_UPDATE | Algebra | notes=a | notes=b')[0],/Duplicate/);
  } finally {db.close();}
});
test('short time notation normalizes; aggregate schedule and compound grammar are deterministic',()=>{
  assert.deepEqual(parseSessionInterval('900-1030'),{start:'09:00',end:'10:30',durationMinutes:90});
  assert.equal(parseSessionInterval('960-1030'),null);
  assert.equal(parseCondition('manual @ 900-1030 AND (sessions.duration >= 1h OR sessions.count >= 3)').kind,'and');
  assert.deepEqual(calendarPeriod(parseSchedule('weekly'),'2026-11-27',6,{start:'2026-11-27',end:null}),{start:'2026-11-21',end:'2026-11-27'});
  assert.equal(calendarPeriod(parseSchedule('every Mon, Fri'),'2026-11-26',1,{start:'2026-11-20',end:null}),null);
});
test('closing-date evaluation counts earlier full-week facts, deduplicates overlap and stores immutable results until closing reimport',()=>{
  const db=fixture();
  try {
    const id=createCommitment(db,['Math week','2026-11-27..','[recursive(Mathematics), Algebra]','weekly','sessions.duration >= 3h'],6);
    receipt(db,'2026-11-21');receipt(db,'2026-11-27');
    session(db,'2026-11-21',2,'09:00','11:00');session(db,'2026-11-21',3,'10:00','12:00');
    assert.deepEqual(evaluateClosingCommitments(db,'2026-11-21'),[]);
    const outcome=evaluateClosingCommitments(db,'2026-11-27')[0];
    assert.equal(outcome.passed,true);assert.equal(outcome.evidence[0].value,180);
    assert.deepEqual(outcome.scopeIds.sort(),[1,2,3]);
    db.run('DELETE FROM sessions');
    evaluateClosingCommitments(db,'2026-11-25');
    assert.equal(queryRows(db,'SELECT passed FROM commitment_results WHERE commitment_id=?',[id])[0].passed,1);
    evaluateClosingCommitments(db,'2026-11-27');
    assert.equal(queryRows(db,'SELECT passed FROM commitment_results WHERE commitment_id=?',[id])[0].passed,0);
    assert.equal(queryCommitmentOccurrences(db,'2026-11-28','2026-12-04','2026-12-05')[0].outcomes[0].state,'failed');
  } finally {db.close();}
});
test('manual confirmation is a timed daily observation and its replacement revises the result',()=>{
  const db=replacementDatabase();
  try {
    const date='2026-08-20';
    createCommitment(db,['Practice window',date+'..','Practice','daily','manual @ 0900-1000']);
    const original=replacementInput();
    const input={...original,sourceText:original.sourceText.replace('#### END','##### Commitments\nENTRIES:\nPractice window | 930\n#### END')};
    assert.equal(inspectDailyNote(db,input).commitmentResults[0].passed,true);
    assert.equal(queryRows(db,'SELECT * FROM commitment_results').length,0,'preview never persists');
    assert.equal(writeHistoricalDailyNote(db,input).commitmentResults[0].passed,true);
    assert.equal(queryRows(db,'SELECT time FROM commitment_confirmations')[0].time,'09:30');
    const changed={...input,replaceExisting:true,sourceText:input.sourceText.replace('930','1000')};
    const preview=inspectDailyNote(db,changed);
    assert.equal(preview.commitmentResults[0].previousPassed,true);
    assert.equal(preview.commitmentResults[0].passed,false);
    assert.equal(writeHistoricalDailyNote(db,changed).commitmentResults[0].passed,false);
    assert.equal(queryRows(db,'SELECT COUNT(*) AS n FROM commitment_confirmations')[0].n,1);
  } finally {db.close();}
});
test('future succession captures completed predecessor periods at the first successor evaluation',()=>{
  const db=fixture();
  try{
    createCommitment(db,['Old practice','2026-11-21..','Algebra','daily','manual']);
    supersedeCommitments(db,['Old practice','inherit=true','New practice','2026-11-28..','Algebra','weekly','manual'],6);
    for(let day=21;day<=27;day++){
      const date='2026-11-'+day;receipt(db,date);
      writeConfirmations(db,date,parseConfirmations(db,['Old practice | 0900'],date));
      evaluateClosingCommitments(db,date);
    }
    receipt(db,'2026-12-04');
    writeConfirmations(db,'2026-12-04',parseConfirmations(db,['New practice | 0900'],'2026-12-04'));
    evaluateClosingCommitments(db,'2026-12-04');
    assert.deepEqual(queryRows(db,"SELECT inherited_streak,local_streak,continuous_streak FROM commitments WHERE name='New practice'")[0],
      {inherited_streak:1,local_streak:1,continuous_streak:2});
  }finally{db.close();}
});
test('interrupted periods are cancelled; one-off commitments have no streak',()=>{
  const db=fixture();
  try{
    createCommitment(db,['Weekly','2026-11-21..','Algebra','weekly','manual'],6);
    discontinueCommitment(db,'Weekly','2026-11-25');
    receipt(db,'2026-11-27');
    assert.deepEqual(evaluateClosingCommitments(db,'2026-11-27'),[]);
    assert.equal(queryCommitmentOccurrences(db,'2026-11-21','2026-11-27','2026-11-28')[0].outcomes.length,0);
    createCommitment(db,['Appointment','2026-11-27..2026-11-27','Algebra','once','manual','planned_start=0900','planned_end=1030']);
    writeConfirmations(db,'2026-11-27',parseConfirmations(db,['Appointment | 1000'],'2026-11-27'));
    assert.equal(evaluateClosingCommitments(db,'2026-11-27')[0].passed,true);
    assert.equal(queryRows(db,"SELECT local_streak FROM commitments WHERE name='Appointment'")[0].local_streak,0);
  }finally{db.close();}
});
test('a failed named update is atomic, food/account updates preserve other attributes, and preview records field differences',()=>{
  const db=replacementDatabase();
  try{
    const before=queryRows(db,"SELECT * FROM accounts WHERE name='Cash'")[0];
    assert.match(admin(db,'ACCOUNT_UPDATE | Cash | address="New address" | unknown=bad')[0],/Unknown field/);
    assert.deepEqual(queryRows(db,"SELECT * FROM accounts WHERE name='Cash'")[0],before);
    assert.deepEqual(admin(db,'FOOD_UPDATE | Eggs | notes="Reviewed | catalog"'),[]);
    const input=replacementInput();
    const sourceText=input.sourceText.replace('##### Admin Events\nENTRIES:', '##### Admin Events\nENTRIES:\nACCOUNT_UPDATE | Cash | address="New address"');
    const preview=inspectDailyNote(db,{...input,sourceText});
    assert.equal(preview.ready,true,preview.errors.join('\n'));
    assert(preview.adminFieldChanges.some(change=>change.field==='address'&&change.after==='New address'));
    assert.deepEqual(queryRows(db,"SELECT * FROM accounts WHERE name='Cash'")[0],before);
  }finally{db.close();}
});
test('missing exchange rates block the preview and import; closing-date rate resolves the import',()=>{
  const db=replacementDatabase();
  try {
    const date='2026-08-20';
    db.run("UPDATE accounts SET currency='EUR' WHERE name='Cash'");
    createCommitment(db,['Spending',date+'..','Practice','daily','transactions.inflow.USD >= 10']);
    const input=replacementInput();
    const preview=inspectDailyNote(db,input);
    assert.equal(preview.ready,false);
    assert.match(preview.errors.join('\n'),/valuation rate for EUR/);
    assert.throws(()=>writeHistoricalDailyNote(db,input),/valuation rate for EUR/);
    assert.equal(queryRows(db,'SELECT * FROM imported_notes').length,0);
    const corrected={...input,sourceText:input.sourceText.replace('Gold | 2000','Gold | 2000\nEUR | 2')};
    assert.equal(inspectDailyNote(db,corrected).ready,true);
    assert.equal(writeHistoricalDailyNote(db,corrected).commitmentResults[0].passed,true);
  } finally {db.close();}
});
test('supersession preserves earlier results and converts seven successful days to one week',()=>{
  const db=fixture();
  try {
    const old=createCommitment(db,['Old','2026-11-21..','Algebra','daily','manual']);
    for(let day=21;day<=27;day++){
      const date='2026-11-'+day;receipt(db,date);
      writeConfirmations(db,date,parseConfirmations(db,['Old | 0900'],date));
      evaluateClosingCommitments(db,date);
    }
    supersedeCommitments(db,['Old','inherit=true','New','2026-11-28..','Algebra','weekly','manual'],6);
    assert.equal(queryRows(db,"SELECT inherited_streak FROM commitments WHERE name='New'")[0].inherited_streak,1);
    assert.equal(queryRows(db,'SELECT COUNT(*) AS n FROM commitment_results WHERE commitment_id=?',[old])[0].n,7);
  } finally {db.close();}
});
test('streak display is explicit and does not alter historical counter storage',()=>{
  const db=fixture();
  try {
    const id=createCommitment(db,['Practice','2026-11-01..','Mathematics','daily','manual','streak_enabled=false']);
    createCommitment(db,['Retreat','2026-11-01..2026-11-03','Mathematics','daily','manual','streak_enabled=true']);
    createCommitment(db,['Appointment','2026-11-02','Mathematics','once','manual']);
    db.run('UPDATE commitments SET local_streak=7,longest_streak=9 WHERE id=?',[id]);
    const read=()=>queryCommitmentOccurrences(db,'2026-11-01','2026-11-03','2026-11-04');
    assert.deepEqual(read().map(c=>c.streakEligible),[false,false,false]);
    assert.deepEqual(admin(db,'COMMITMENT_UPDATE | Practice | streak_enabled=true'),[]);
    assert.equal(read()[0].streakEligible,true);
    assert.equal(queryRows(db,'SELECT longest_streak FROM commitments WHERE id=?',[id])[0].longest_streak,9);
    assert.deepEqual(admin(db,'COMMITMENT_UPDATE | Practice | streak_enabled=auto'),[]);
    assert.equal(read()[0].streakEnabled,null);
  } finally {db.close();}
});

test('EH-0176: staged COMMITMENT_SUPERSEDE handles import date != transition, straddling weekly boundary, lifecycle labels, and inheritance',()=>{
  const db=replacementDatabase();
  try {
    // Weekly predecessor starts Saturday 2026-11-14 (weekStart=6 -> Sat..Fri).
    createCommitment(db,['Old weekly','2026-11-14..','Practice','weekly','manual'],6);
    const base=replacementInput();
    const importDay=(date,commitLines,adminLines=[])=>{
      const body=minimalDailyForm(date)
        .replace('##### Sessions\nENTRIES:','##### Sessions\nENTRIES:\n09:00-10:00 | Practice | Session')
        .replace('##### Commitments\nENTRIES:',['##### Commitments','ENTRIES:',...commitLines].join('\n'))
        .replace('#### END', [...(adminLines.length ? ['##### Admin Events', 'ENTRIES:', ...adminLines, ''] : []), '#### END'].join('\n'));
      return writeHistoricalDailyNote(db,{...base,noteDate:date,todayDate:'2026-12-10',fileName:`${date}.md`,filePath:`${date}.md`,sourceText:body});
    };
    // Week 1 closes 2026-11-20 (passed).
    importDay('2026-11-20',['Old weekly | 09:00']);
    // Stage COMMITMENT_SUPERSEDE on 2026-11-22 with effective start 2026-11-25 (mid-week straddling 2026-11-21..2026-11-27).
    importDay('2026-11-22',[],['COMMITMENT_SUPERSEDE | Old weekly | inherit=true | New weekly | 2026-11-25.. | Practice | weekly | manual | week_start=Sat']);

    // Day before transition (2026-11-24): Old weekly is active, New weekly is scheduled.
    const before=queryCommitmentOccurrences(db,'2026-11-14','2026-11-28','2026-11-24');
    assert.equal(before.find(c=>c.name==='Old weekly').lifecycle,'active');
    assert.equal(before.find(c=>c.name==='New weekly').lifecycle,'scheduled');
    assert.equal(before.find(c=>c.name==='Old weekly').streak.local,1);

    // Transition day (2026-11-25): Old weekly becomes superseded and stops closing; New weekly becomes active and previews inherited=1.
    const onTransition=queryCommitmentOccurrences(db,'2026-11-14','2026-11-28','2026-11-25');
    assert.equal(onTransition.find(c=>c.name==='Old weekly').lifecycle,'superseded');
    assert.equal(onTransition.find(c=>c.name==='New weekly').lifecycle,'active');
    assert.equal(onTransition.find(c=>c.name==='New weekly').streak.inherited,1);
    assert.equal(onTransition.find(c=>c.name==='New weekly').streak.continuous,1);

    // First closing date after transition (2026-11-27): only New weekly closes; Old weekly's straddling period was cancelled, recorded week 1 preserved.
    const evals=importDay('2026-11-27',['New weekly | 09:00']).commitmentResults;
    assert.deepEqual(evals.map(e=>e.name),['New weekly']);
    assert.equal(evals[0].passed,true);
    assert.equal(queryRows(db,"SELECT COUNT(*) AS n FROM commitment_results WHERE commitment_id=1")[0].n,1);
    assert.deepEqual(queryRows(db,"SELECT inherited_streak,local_streak,continuous_streak FROM commitments WHERE name='New weekly'")[0],
      {inherited_streak:1,local_streak:1,continuous_streak:2});
  } finally {db.close();}
});
