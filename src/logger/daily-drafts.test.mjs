import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database, SQL } from '../../test-support/database.mjs';
import { queryRows } from '../read-models/sql.ts';
import { minimalDailyForm,applyDailyRowEdit } from './daily-row-edit.ts';
import { inspectDailyNote,writeHistoricalDailyNote } from './daily-note.ts';
import {
  exportDirectDaily, readDirectDaily, readValidatedDailyDates, saveDailyDraft, saveDailyMarkdownDraft,
  validateDailyDraft, writeDirectDaily,
} from './daily-direct.ts';

const today='2026-01-02';
const tomorrow='2026-01-03';
const yesterday='2026-01-01';
const thresholds={mealCalorieLimitKcal:0,dailyCalorieLimitKcal:0,minimumProteinG:0,databasePath:'Example.db',dailySnippets:[],sidebarConfiguration:'test'};

function makeDatabase(){
  const db=createSchemaV1Database();
  db.run("INSERT INTO engagements(id,name,type_id,status_id) SELECT 900,'Example',(SELECT MIN(id) FROM engagement_types),(SELECT MIN(id) FROM engagement_statuses)");
  db.run("INSERT INTO accounts(id,name,currency) VALUES(900,'Wallet','USD')");
  db.run("INSERT INTO exercises(id,name,category) VALUES(900,'Test squat','strength')");
  return db;
}
const count=(db,table)=>queryRows(db,'SELECT count(*) AS n FROM '+table)[0].n;
const stage=(db,section,line,key,date=today)=>saveDailyDraft(db,{date,today,section,line,key,thresholds});

test('incomplete drafts persist across database reopen, report all errors, and promote at most once',()=>{
  let db=makeDatabase();
  try{
    stage(db,'Sessions',' | study | Unknown engagement | Remember notes');
    stage(db,'Transactions','bad | Unknown account | Example');
    stage(db,'Sessions','09:00-10:00 | exercise | Example | Lift');
    stage(db,'Exercise Details','Test squat | [40x10] | session: #2');
    const bytes=db.export();db.close();db=new SQL.Database(bytes);
    assert.equal(count(db,'sessions'),0);
    assert.equal(count(db,'transactions'),0);
    assert.equal(count(db,'daily_metrics'),0);
    const draft=readDirectDaily(db,today);
    assert.equal(draft.hasDrafts,true);
    assert.equal(draft.validated,false);
    assert.equal(draft.sections.Sessions.length,2);
    assert.ok(draft.sections.Sessions.every(r=>r.draft));
    assert.match(exportDirectDaily(db,today),/Remember notes/);
    assert.throws(()=>validateDailyDraft(db,today,today,thresholds),error=>{
      for(const token of ['Sessions row 1','Unknown engagement','Transactions row 1','Unknown account'])
        assert.ok(error.message.includes(token),error.message);
      return true;
    });
    assert.equal(count(db,'sessions'),0,'valid row rolls back with invalid ones');
    assert.equal(count(db,'exercise_sets'),0);
    stage(db,'Sessions','11:00-12:00 | study | Example | Remember notes',draft.sections.Sessions[0].key);
    stage(db,'Transactions','-5 | Wallet | Example | fixture',draft.sections.Transactions[0].key);
    validateDailyDraft(db,today,today,thresholds);
    assert.equal(count(db,'sessions'),2);
    assert.equal(count(db,'transactions'),1);
    assert.equal(queryRows(db,'SELECT s.start_time FROM session_exercises se JOIN sessions s ON s.id=se.session_id')[0].start_time,'09:00');
    assert.equal(readDirectDaily(db,today).validated,true);
    assert.equal(readDirectDaily(db,today).hasDrafts,false);
    assert.deepEqual(readValidatedDailyDates(db),[today]);
    validateDailyDraft(db,today,today,thresholds);
    assert.equal(count(db,'sessions'),2);
  }finally{db.close();}
});

test('future dates accept only draft rows, and edits preserve canonical rows until validated',()=>{
  const db=makeDatabase();
  try{
    stage(db,'Sessions',' | | Unknown',undefined,tomorrow);
    assert.equal(readDirectDaily(db,tomorrow).sections.Sessions.length,1);
    assert.throws(()=>validateDailyDraft(db,tomorrow,today,thresholds),/earlier date/);
    writeDirectDaily(db,{date:yesterday,today,section:'Sessions',line:'07:00-08:00 | | Example | Original',thresholds});
    validateDailyDraft(db,yesterday,today,thresholds);
    const row=readDirectDaily(db,yesterday).sections.Sessions[0];
    stage(db,'Sessions','07:00-08:00 | | Example | Update',row.key,yesterday);
    assert.deepEqual(readValidatedDailyDates(db),[]);
    assert.equal(queryRows(db,'SELECT notes FROM sessions WHERE id=?',[Number(row.key)])[0].notes,'Original');
    validateDailyDraft(db,yesterday,today,thresholds);
    assert.equal(queryRows(db,'SELECT notes FROM sessions WHERE id=?',[Number(row.key)])[0].notes,'Update');
    assert.equal(count(db,'sessions'),1);
  }finally{db.close();}
});

test('whole Markdown draft round trips with no writes, and explicit validation supports today',()=>{
  const db=makeDatabase();
  try{
    const code=queryRows(db,'SELECT code FROM engagement_types ORDER BY id LIMIT 1')[0].code;
    const status=queryRows(db,'SELECT code FROM engagement_statuses ORDER BY id LIMIT 1')[0].code;
    const text=applyDailyRowEdit(minimalDailyForm(today),today,{section:'Sessions',line:'07:00-08:00 | | New Engagement | From note'})
      .replace('#### END','##### Admin Events\nENTRIES:\nENGAGEMENT_CREATE | New Engagement | '+code+' | '+status+' | Fixture description\n\n#### END');
    const input={noteDate:today,todayDate:today,fileName:'Fixture.md',filePath:'Fixture.md',sourceText:text,
      sourceChecksum:'fixture-checksum',pluginVersion:'test',nutritionThresholds:thresholds,activeMarkdownOnly:true,replaceExisting:true,validationDraft:true};
    const peek=inspectDailyNote(db,input);
    assert.equal(peek.ready,true,peek.errors.join('\n'));
    assert.equal(count(db,'engagements'),1);
    assert.equal(count(db,'sessions'),0);
    saveDailyMarkdownDraft(db,today,'Journal text outside this form\n'+text+'\nPrivate text outside this form');
    assert.match(exportDirectDaily(db,today),/#### EH Daily Form[\s\S]*ENGAGEMENT_CREATE[\s\S]*#### END/);
    assert.doesNotMatch(exportDirectDaily(db,today),/text outside this form/);
    assert.equal(readDirectDaily(db,today).sections.Sessions[0].draft,true);
    assert.equal(readDirectDaily(db,today).hasMarkdownDraft,true);
    assert.equal(count(db,'sessions'),0);
    assert.throws(()=>writeHistoricalDailyNote(db,{...input,validationDraft:false}),/Today and future/);
    writeHistoricalDailyNote(db,input);
    assert.equal(count(db,'engagements'),2);
    assert.equal(count(db,'sessions'),1);
    assert.equal(count(db,'note_sources'),0);
  }finally{db.close();}
});
