import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database, SQL } from '../../test-support/database.mjs';
import { queryRows } from '../read-models/sql.ts';
import { minimalDailyForm,applyDailyRowEdit } from './daily-row-edit.ts';
import { inspectDailyNote,writeHistoricalDailyNote } from './daily-note.ts';
import {
  exportDirectDaily, readDailyEditorState, readDirectDaily, readValidatedDailyDates, saveDailyDraft, saveDailyMarkdownDraft,
  saveDailySnippetBatch, validateDailyDraft, writeDirectDaily, readFutureDraftDates, inspectDirectDailyDraft,
} from './daily-direct.ts';

import { queryDailyAssessment } from '../read-models/daily.ts';
import { createCommitment } from '../commitments/definitions.ts';
import { applyDailyDraftImport, planDailyDraftImport, saveBulkDailyDraft } from './daily-draft-import.ts';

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
    stage(db,'Transactions','bad | Unknown account | Example | ');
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
      for(const token of ['Session #1','Unknown engagement','Transaction #1','Unknown account'])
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

test('valid draft data renders for a future day while only invalid rows need attention',()=>{
  const db=makeDatabase();
  try{
    db.run("INSERT INTO foods(name,calories_kcal_per_100g,protein_g_per_100g,carbs_g_per_100g,fat_g_per_100g,salt_g_per_100g) VALUES('Oats',370,12,70,6,0)");
    stage(db,'Sessions',' | study | Example | Missing time',undefined,tomorrow);
    stage(db,'Sessions','09:00-10:00 | exercise | Example | Lift',undefined,tomorrow);
    stage(db,'Exercise Details','Test squat | [40x10] | session: #2',undefined,tomorrow);
    stage(db,'Breakfast','Oats | 50',undefined,tomorrow);
    stage(db,'Lunch','Unknown food | 50',undefined,tomorrow);
    stage(db,'Transactions','-5 | Wallet | Example | fixture',undefined,tomorrow);
    stage(db,'Transactions','bad | Unknown account | Example',undefined,tomorrow);
    const editor=readDirectDaily(db,tomorrow);
    assert.deepEqual(readFutureDraftDates(db,today),[tomorrow]);
    const preview=inspectDirectDailyDraft(db,tomorrow,today,thresholds,(issues,keys)=>({
      issues,keys,assessment:queryDailyAssessment(db,tomorrow,today,undefined,21,false),
    }));
    assert.deepEqual(preview.issues.map(issue=>issue.section).sort(),['Lunch','Sessions','Transactions']);
    const [session]=preview.assessment.sessionResult.events;
    assert.equal(session.startMinutes,540);
    assert.equal(session.exerciseDetails[0].name,'Test squat');
    assert.equal(preview.keys.Sessions[session.id],editor.sections.Sessions[1].key);
    assert.equal(preview.assessment.meals[0].food,'Oats');
    assert.equal(preview.assessment.metrics.calories,185);
    assert.equal(preview.assessment.transactions[0].amount,-5);
    assert.equal(preview.keys.Transactions[preview.assessment.transactions[0].id],editor.sections.Transactions[0].key);
    for(const table of ['sessions','daily_meals','transactions','exercise_sets','daily_metrics'])assert.equal(count(db,table),0);
    const empty='2026-01-04';
    stage(db,'Sessions',' | | Pending',undefined,empty);
    stage(db,'Sessions',null,readDirectDaily(db,empty).sections.Sessions[0].key,empty);
    assert.deepEqual(readFutureDraftDates(db,today),[tomorrow]);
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
    assert.deepEqual(queryRows(db,'SELECT notes FROM sessions'),[{notes:'Update'}]);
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

test('a saved Markdown draft displays only valid sessions and links each bad row to its editor key', async()=>{
  const { persistenceVault }=await import('../../test-support/persistence-vault.mjs');
  const { LoggerService }=await import('./service.ts');
  const db=makeDatabase();
  const draft=applyDailyRowEdit(applyDailyRowEdit(minimalDailyForm(tomorrow),tomorrow,{
    section:'Sessions',line:' | study | Example | missing time',
  }),tomorrow,{section:'Sessions',line:'13:00-14:00 | study | Example | good time'});
  saveDailyMarkdownDraft(db,tomorrow,draft);
  const bytes=db.export();
  db.close();
  const {app,state}=persistenceVault({original:bytes,filePath:'unused.md',text:''});
  const logger=new LoggerService(app,'test');
  const editor=await logger.readDailyEditor('EH.db',tomorrow,{
    databasePath:'EH.db',noteDate:tomorrow,todayDate:today,fileName:tomorrow,filePath:'@eh/days/'+tomorrow,
    nutritionThresholds:thresholds,
  });
  assert.deepEqual(editor.display.issues.map(({section,key})=>({section,key})),[{section:'Sessions',key:'markdown:1'}]);
  assert.match(editor.display.issues[0].message,/invalid interval/);
  assert.deepEqual(editor.display.inspection.preview.sessions.map(row=>row.ordinal),[2]);
  assert.equal(state.writes,0);
  assert.deepEqual(state.bytes,bytes);
});

test('opening a stored Markdown draft skips the canonical editor queries',()=>{
  const db=makeDatabase();
  try{
    writeDirectDaily(db,{date:today,today,section:'Sessions',line:'07:00-08:00 | Example | original',thresholds});
    const key=readDirectDaily(db,today).sections.Sessions[0].key;
    stage(db,'Sessions','07:00-08:10 | Example | draft',key);
    const queries=[];
    const prepare=db.prepare.bind(db);
    db.prepare=(sql,...args)=>{queries.push(sql);return prepare(sql,...args);};
    assert.match(readDirectDaily(db,today).sections.Sessions[0].text,/draft$/);
    assert.doesNotMatch(queries.join('\n'),/\bFROM (sessions|transactions|daily_metrics|daily_meals)\b/i);
  }finally{db.close();}
});

test('row-by-row import revises matched entries, keeps omitted entries, and can be repeated without duplicates',()=>{
  const db=makeDatabase();
  try{
    writeDirectDaily(db,{date:today,today,section:'Sessions',line:'07:00-08:00 | Example | original',thresholds});
    writeDirectDaily(db,{date:today,today,section:'Sessions',line:'07:30-08:30 | Example | omitted overlap',thresholds});
    writeDirectDaily(db,{date:today,today,section:'Transactions',line:'-10 | Wallet | Example | coffee',thresholds});
    stage(db,'Sessions','11:00-11:30 | Example | existing draft');
    const before=readDirectDaily(db,today);
    let note=minimalDailyForm(today);
    for(const [section,line] of [['Sessions','07:00-08:10 | Example | updated'],
      ['Sessions','09:00-10:00 | exercise | Example | new'],
      ['Transactions','-12 | Wallet | Example | coffee'],
      ['Exercise Details','Test squat | [40x10] | | session: #2']])
      note=applyDailyRowEdit(note,today,{section,line});
    const plan=planDailyDraftImport(db,note,today);
    assert.deepEqual(plan.rows[0].candidates.map(row=>row.key),[before.sections.Sessions[0].key]);
    assert.deepEqual(plan.rows[1].candidates,[]);
    assert.equal(applyDailyDraftImport(db,note,today,today,thresholds,{}),4);
    assert.equal(count(db,'sessions'),2);
    assert.equal(count(db,'exercise_sets'),0);
    const working=readDirectDaily(db,today);
    assert.deepEqual(working.sections.Sessions.map(row=>row.text.split('|').at(-1).trim()),['updated','omitted overlap','existing draft','new']);
    assert.match(working.sections['Exercise Details'][0].text,/session: #4$/);
    assert.equal(applyDailyDraftImport(db,note,today,today,thresholds,{}),0);
    assert.equal(readDirectDaily(db,today).sections.Sessions.length,4);
    validateDailyDraft(db,today,today,thresholds);
    assert.equal(count(db,'sessions'),4);
    assert.equal(count(db,'exercise_sets'),1);
    assert.equal(queryRows(db,'SELECT COUNT(*) AS n FROM sessions WHERE notes=?',['updated'])[0].n,1);
  }finally{db.close();}
});

test('Bulk Edit replaces the entire draft, removes omissions, and saves incomplete observations',()=>{
  const db=makeDatabase();
  try{
    stage(db,'Sessions','07:00-08:00 | Example | original');
    stage(db,'Transactions','-5 | Wallet | Example | Keep this');
    const before=exportDirectDaily(db,today);
    let incoming=applyDailyRowEdit(minimalDailyForm(today),today,{section:'Sessions',line:'07:00-08:30 | Example | revised'});
    incoming=applyDailyRowEdit(incoming,today,{section:'Sessions',line:' | Missing engagement | incomplete'});
    assert.deepEqual(saveBulkDailyDraft(db,incoming,today,today,thresholds),
      {saved:1});
    const result=readDirectDaily(db,today);
    assert.deepEqual(result.sections.Sessions.map(row=>row.text),['07:00-08:30 | Example | revised',' | Missing engagement | incomplete']);
    assert.equal(result.sections.Transactions.length,0);
    assert.equal(result.validated,false);
    assert.equal(count(db,'sessions'),0);
    saveDailyMarkdownDraft(db,today,before);
    const malformedMetric=before.replace(/^mood:$/m,'mood: rough');
    assert.equal(saveBulkDailyDraft(db,malformedMetric,today,today,thresholds).saved,1);
    assert.match(exportDirectDaily(db,today),/mood: rough/);
    assert.equal(count(db,'daily_metrics'),0);
  }finally{db.close();}
});

test('one merge updates several canonical rows when it creates the first Markdown draft',()=>{
  const db=makeDatabase();
  try{
    for(const line of ['07:00-08:00 | Example | first','09:00-10:00 | Example | second'])
      writeDirectDaily(db,{date:today,today,section:'Sessions',line,thresholds});
    writeDirectDaily(db,{date:today,today,section:'Transactions',line:'-10 | Wallet | Example | coffee',thresholds});

    let incoming=minimalDailyForm(today);
    for(const [section,line] of [['Sessions','09:00-10:15 | Example | revised second'],
      ['Sessions','07:00-08:15 | Example | revised first'],['Transactions','-12 | Wallet | Example | coffee']])
      incoming=applyDailyRowEdit(incoming,today,{section,line});

    assert.equal(applyDailyDraftImport(db,incoming,today,today,thresholds,{}),3);
    const draft=readDirectDaily(db,today);
    assert.equal(draft.hasMarkdownDraft,true);
    assert.match(draft.sections.Sessions[0].text,/07:00-08:15.*revised first/);
    assert.match(draft.sections.Sessions[1].text,/09:00-10:15.*revised second/);
    assert.match(draft.sections.Transactions[0].text,/^-12 \|/);
    assert.equal(queryRows(db,'SELECT amount FROM transactions')[0].amount,-10);
    assert.equal(applyDailyDraftImport(db,incoming,today,today,thresholds,{}),0);
  }finally{db.close();}
});

test('deleting a draft session preserves the exercise owner through preview and validation',()=>{
  const db=makeDatabase();
  try{
    stage(db,'Sessions','07:00-08:00 | Example | remove me');
    stage(db,'Sessions','08:00-09:00 | exercise | Example | other workout');
    stage(db,'Sessions','09:00-10:00 | exercise | Example | selected workout');
    stage(db,'Exercise Details','Test squat | [40x10] | note-json: "literal session: #3" | session : #3');
    let rows=readDirectDaily(db,today).sections.Sessions;
    assert.throws(()=>stage(db,'Sessions',null,rows[2].key),/Move or remove the linked Exercise Details/);
    stage(db,'Sessions',null,rows[0].key);
    assert.match(readDirectDaily(db,today).sections['Exercise Details'][0].text,/literal session: #3.*session : #2$/);

    const request={noteDate:today,todayDate:today,fileName:today,filePath:'@eh/days/'+today,nutritionThresholds:thresholds};
    const preview=readDailyEditorState(db,today,request).display.assessment.sessionResult.events;
    assert.equal(preview[0].exerciseDetails,undefined);
    assert.equal(preview[1].exerciseDetails[0].name,'Test squat');
    validateDailyDraft(db,today,today,thresholds);
    assert.deepEqual(queryRows(db,'SELECT s.start_time FROM session_exercises se JOIN sessions s ON s.id=se.session_id'),[{start_time:'09:00'}]);
  }finally{db.close();}
});

test('a snippet links exercises to its own session rows when the day already has sessions',()=>{
  const db=makeDatabase();
  try{
    stage(db,'Sessions','07:00-08:00 | exercise | Example | earlier workout');
    const snippets=[
      {section:'Exercise Details',lines:['Test squat | [40x10] | | session: #2','Test squat | [45x8]']},
      {section:'Sessions',lines:['08:00-09:00 | Example | meeting','09:00-10:00 | exercise | Example | snippet workout']},
    ];
    assert.throws(()=>saveDailySnippetBatch(db,today,today,[
      {...snippets[0],lines:['Test squat | [40x10] | | session: #3']},snippets[1],
    ]),/session row in this snippet/);
    assert.equal(readDirectDaily(db,today).sections.Sessions.length,1);
    assert.equal(saveDailySnippetBatch(db,today,today,snippets),4);
    assert.ok(readDirectDaily(db,today).sections['Exercise Details'].every(row=>row.text.endsWith('session: #3')));
    validateDailyDraft(db,today,today,thresholds);
    assert.deepEqual(queryRows(db,'SELECT s.start_time FROM session_exercises se JOIN sessions s ON s.id=se.session_id ORDER BY se.order_index'),
      [{start_time:'09:00'},{start_time:'09:00'}]);
  }finally{db.close();}
});

test('ordinary drafts preserve milestone notes and reject a lossy Markdown draft from an earlier version',()=>{
  const db=makeDatabase();
  try{
    writeDirectDaily(db,{date:today,today,section:'Sessions',line:'07:00-08:00 | Example | owner',thresholds});
    const [{id}]=queryRows(db,'SELECT id FROM sessions');
    db.run('INSERT INTO engagement_milestones(engagement_id,name,date,notes,session_id) VALUES(900,?, ?, ?, ?)',
      ['Milestone',today,'Keep this note',id]);
    assert.throws(()=>exportDirectDaily(db,today),/milestone details/);
    stage(db,'Transactions','-5 | Wallet | Example | unrelated edit');
    assert.equal(readDirectDaily(db,today).hasMarkdownDraft,false);
    validateDailyDraft(db,today,today,thresholds);
    assert.equal(count(db,'transactions'),1);
    assert.deepEqual(queryRows(db,'SELECT session_id,notes FROM engagement_milestones'),[{session_id:id,notes:'Keep this note'}]);

    const older=applyDailyRowEdit(minimalDailyForm(today),today,{section:'Sessions',line:'07:00-08:00 | Example | owner'});
    saveDailyMarkdownDraft(db,today,older);
    assert.throws(()=>validateDailyDraft(db,today,today,thresholds),/milestone details/);
    assert.equal(count(db,'transactions'),1);
    assert.deepEqual(queryRows(db,'SELECT session_id,notes FROM engagement_milestones'),[{session_id:id,notes:'Keep this note'}]);
  }finally{db.close();}
});

test('reviewed merge rejects ambiguous replacements and stale inputs without touching canonical rows',async()=>{
  const { persistenceVault }=await import('../../test-support/persistence-vault.mjs');
  const { LoggerService }=await import('./service.ts');
  const db=makeDatabase();
  for(const line of ['07:00-08:00 | Example | first','07:00-07:30 | Example | second'])
    writeDirectDaily(db,{date:today,today,section:'Sessions',line,thresholds});
  const original=db.export();
  db.close();
  const path='Journal/merge.md';
  const text=applyDailyRowEdit(minimalDailyForm(today),today,{
    section:'Sessions',line:'07:00-08:10 | Example | new notes',
  });
  const {app,state}=persistenceVault({original,filePath:path,text});
  const logger=new LoggerService(app,'test');
  const request={databasePath:'EH.db',noteDate:today,todayDate:today,fileName:'merge.md',filePath:path,sourceText:text,
    nutritionThresholds:thresholds,activeMarkdownOnly:true,replaceExisting:true};
  const reviewed=await logger.inspectDailyDraftImport(request);
  assert.equal(state.writes,0);
  assert.equal(reviewed.plan.rows[0].candidates.length,2);
  const input={...request,expectedDatabaseChecksum:reviewed.databaseChecksum};
  await assert.rejects(logger.importDailyFormDraft(input,{}),/Review the matching row/);
  const choice={'Sessions:1':reviewed.plan.rows[0].candidates[1].key};
  state.text=text+'\nChanged';
  await assert.rejects(logger.importDailyFormDraft(input,choice),/changed after review/);
  assert.deepEqual(state.bytes,original);
  state.text=text;
  await logger.importDailyFormDraft(input,choice);
  assert.equal(state.writes,1);
  assert.equal(state.text,text);
  const after=await logger.readDailyEditor('EH.db',today);
  assert.equal(after.validated,false);
  assert.equal(after.hasMarkdownDraft,true);
  assert.deepEqual(after.sections.Sessions.map(row=>row.text.split('|').at(-1).trim()),['first','new notes']);
  const canonical=new SQL.Database(state.bytes);
  try{
    assert.deepEqual(queryRows(canonical,'SELECT notes FROM sessions ORDER BY id').map(row=>row.notes),['first','second']);
    assert.equal(queryRows(canonical,'SELECT COUNT(*) AS n FROM commitment_results')[0].n,0);
  }finally{canonical.close();}
  await assert.rejects(logger.importDailyFormDraft(input,choice),/database changed after preview/);
  assert.equal(state.writes,1);
});

test('Validate Day evaluates the selected date, even today or a blank day; Save does not', async()=>{
  const { persistenceVault }=await import('../../test-support/persistence-vault.mjs');
  const { LoggerService }=await import('./service.ts');
  const db=makeDatabase();
  createCommitment(db,['Daily practice',yesterday+'..','Example','daily','sessions.duration >= 30m']);
  db.run('INSERT INTO daily_metrics(date) VALUES(?)',[yesterday]);
  const original=db.export();
  db.close();
  const {app,state}=persistenceVault({original,filePath:'unused.md',text:''});
  const logger=new LoggerService(app,'test');
  const edit={date:today,today,section:'Sessions',line:'07:00-08:00 | study | Example | Practice',thresholds};
  const get=()=>logger.readDailyEditor('EH.db',today);
  const outcomes=()=>{
    const stored=new SQL.Database(state.bytes);
    try{return queryRows(stored,'SELECT period_end,passed,evidence FROM commitment_results ORDER BY period_end');}
    finally{stored.close();}
  };
  await logger.saveDailyEntry('EH.db',(await get()).checksum,{...edit,line:' | study | Example | Incomplete'});
  assert.deepEqual(outcomes(),[]);
  const broken=await get();
  await assert.rejects(logger.validateDailyDay('EH.db',broken.checksum,today,today,thresholds),/invalid interval/);
  assert.deepEqual(outcomes(),[]);
  await logger.saveDailyEntry('EH.db',broken.checksum,{...edit,key:broken.sections.Sessions[0].key});
  await logger.validateDailyDay('EH.db',(await get()).checksum,today,today,thresholds);
  assert.deepEqual(outcomes().map(r=>[r.period_end,r.passed]),[[today,1]]);
  const empty=await logger.readDailyEditor('EH.db',tomorrow);
  await logger.validateDailyDay('EH.db',empty.checksum,tomorrow,tomorrow,thresholds);
  assert.deepEqual(outcomes().map(r=>[r.period_end,r.passed,JSON.parse(r.evidence).importedDays]),[[today,1,1],[tomorrow,0,1]]);
});

test('LoggerService saves direct drafts without a note, then guards whole Markdown apply and validation', async()=>{
  const { persistenceVault }=await import('../../test-support/persistence-vault.mjs');
  const { LoggerService }=await import('./service.ts');
  const db=makeDatabase();
  createCommitment(db,['Daily practice',today+'..','Example','daily','sessions.duration >= 30m']);
  const original=db.export();
  db.close();
  const path='Journal/fixture.md';
  const text=applyDailyRowEdit(minimalDailyForm(today),today,{
    section:'Sessions',line:'07:00-08:00 | | Example | from explicitly reviewed note',
  });
  const { app,state }=persistenceVault({original,filePath:path,text});
  const logger=new LoggerService(app,'test');
  const initial=await logger.readDailyEditor('EH.db',today);
  await logger.saveDailyEntry('EH.db',initial.checksum,{date:today,today,section:'Sessions',
    line:' | study | Unknown engagement | local draft',thresholds});
  assert.equal(state.writes,1);
  const local=await logger.readDailyEditor('EH.db',today);
  assert.match(local.sections.Sessions[0].text,/local draft/);
  await assert.rejects(logger.validateDailyDay('EH.db',local.checksum,today,today,thresholds),/Unknown engagement/);
  assert.equal(state.writes,1);
  const req={databasePath:'EH.db',noteDate:today,todayDate:today,fileName:'fixture.md',filePath:path,sourceText:text,
    nutritionThresholds:thresholds,activeMarkdownOnly:true,replaceExisting:true,validationDraft:true};
  const peek=await logger.inspectDaily(req);
  assert.equal(peek.ready,true,peek.errors.join('\n'));
  await assert.rejects(logger.applyDailyMarkdownDraft(req),/Review the Markdown preview/);
  state.text += '\nEdited after preview';
  await assert.rejects(logger.applyDailyMarkdownDraft({...req,expectedDatabaseChecksum:peek.databaseChecksum}),/changed after preview/);
  assert.equal(state.writes,1);
  state.text=text;
  await logger.applyDailyMarkdownDraft({...req,expectedDatabaseChecksum:peek.databaseChecksum});
  const applied=await logger.readDailyEditor('EH.db',today);
  assert.equal(applied.hasMarkdownDraft,true);
  assert.match(applied.sections.Sessions[0].text,/from explicitly reviewed note/);
  const bytesBeforeValidation=state.bytes.slice();
  assert.equal(state.backups.size,0);
  const outcome=await logger.validateDailyDay('EH.db',applied.checksum,today,today,thresholds);
  assert.equal(outcome.value.commitmentResults[0].passed,true);
  assert.equal(outcome.value.commitmentResults[0].period.end,today);
  assert.equal(state.writes,3);
  assert.deepEqual([...state.backups.values()], [bytesBeforeValidation]);
  const final=await logger.readDailyEditor('EH.db',today);
  assert.equal(final.validated,true);
  assert.equal(final.hasDrafts,false);
  assert.equal(final.sections.Sessions.length,1);
  assert.equal(final.sections.Sessions[0].draft,undefined);
});

test('MCP read, preview, targeted replace/delete, and stale revision conflict detection guard draft edits', async () => {
  const { persistenceVault } = await import('../../test-support/persistence-vault.mjs');
  const { LoggerService } = await import('./service.ts');
  const db = makeDatabase();
  const initialDraft = applyDailyRowEdit(
    applyDailyRowEdit(minimalDailyForm(today), today, { section: 'Sessions', line: '09:00-10:00 | study | Example | original slot' }),
    today,
    { section: 'Lunch', line: 'Missing Food | 200' },
  );
  saveDailyMarkdownDraft(db, today, initialDraft);
  const original = db.export();
  db.close();

  const { app, state } = persistenceVault({ original, filePath: 'unused.md', text: '' });
  const logger = new LoggerService(app, 'test');

  const firstRead = await logger.readMcpDailyDraft('EH.db', today, today, thresholds);
  assert.match(firstRead.markdown, /09:00-10:00 \| study \| Example/);
  assert.equal(firstRead.rows.length, 2);
  assert.equal(firstRead.issues.length, 1);
  assert.match(firstRead.issues[0].message, /Missing Food/);
  const sessionRef = firstRead.rows.find(r => r.section === 'Sessions').ref;
  const foodRef = firstRead.rows.find(r => r.section === 'Lunch').ref;

  // Moving a session time in raw markdown warns on preview without writing to DB.
  const movedMarkdown = firstRead.markdown.replace('09:00-10:00', '09:30-10:30');
  const warnPreview = await logger.previewMcpDailyDraft('EH.db', firstRead.revision, today, today, { markdown: movedMarkdown }, thresholds);
  assert.equal(warnPreview.preview, true);
  assert.equal(state.writes, 0, 'preview must not mutate database');
  assert.ok(warnPreview.warnings.some(w => w.includes('original slot')), 'preview warns when moving session time adds a second row');

  // Keep the old lines in the form while targeting them separately.
  const editedMarkdown = firstRead.markdown
    .replace('###### Transactions\nENTRIES:\n', '###### Transactions\nENTRIES:\n-25 | Wallet | Example | bus ticket\n');
  const cleanPreview = await logger.previewMcpDailyDraft('EH.db', firstRead.revision, today, today, {
    markdown: editedMarkdown,
    replace: [{ ref: sessionRef, line: '09:30-10:30 | study | Example | moved slot' }],
    delete: [{ ref: foodRef }],
  }, thresholds);
  assert.equal(cleanPreview.preview, true);
  assert.equal(state.writes, 0);
  assert.equal(cleanPreview.overridden, 1);
  assert.equal(cleanPreview.deleted, 1);
  assert.equal(cleanPreview.issues.length, 0);
  assert.equal(cleanPreview.rows.filter(r => r.section === 'Sessions').length, 1);
  assert.equal(cleanPreview.rows.filter(r => r.section === 'Transactions').length, 1);
  assert.equal(cleanPreview.rows.some(r => r.section === 'Lunch'), false);

  // Save with the reviewed revision writes once, deduplicating replaced row cleanly.
  const saved = await logger.saveMcpDailyDraft('EH.db', firstRead.revision, today, today, {
    markdown: editedMarkdown,
    replace: [{ ref: sessionRef, line: '09:30-10:30 | study | Example | moved slot' }],
    delete: [{ ref: foodRef }],
  }, thresholds);
  assert.equal(saved.preview, false);
  assert.equal(state.writes, 1);
  assert.notEqual(saved.revision, firstRead.revision);
  assert.equal(saved.issues.length, 0);
  assert.deepEqual(saved.rows.filter(r => r.section === 'Sessions').map(r => r.text), ['09:30-10:30 | study | Example | moved slot']);
  assert.deepEqual(saved.rows.filter(r => r.section === 'Transactions').map(r => r.text), ['-25 | Wallet | Example | bus ticket']);
  assert.equal(saved.rows.some(r => r.section === 'Lunch'), false);

  // Stale revision rejects without overwriting.
  await assert.rejects(
    logger.saveMcpDailyDraft('EH.db', firstRead.revision, today, today, { markdown: firstRead.markdown }, thresholds),
    /changed since reading the draft/,
  );
  assert.equal(state.writes, 1);
});

test('MCP revisions identify the date and database and hypothetical rows are never edit targets', async () => {
  const { persistenceVault } = await import('../../test-support/persistence-vault.mjs');
  const { TFile } = await import('../../test-support/obsidian-stub.mjs');
  const { LoggerService } = await import('./service.ts');
  const db = makeDatabase();
  for (const date of [today, tomorrow]) {
    let draft = minimalDailyForm(date);
    for (const line of ['08:00-09:00 | Example | first', '09:00-10:00 | Example | second']) {
      draft = applyDailyRowEdit(draft, date, { section: 'Sessions', line });
    }
    saveDailyMarkdownDraft(db, date, draft);
  }
  const original = db.export();
  db.close();
  const { app, state } = persistenceVault({ original, filePath: 'unused.md', text: '' });
  const lookup = app.vault.getAbstractFileByPath;
  const alternate = new TFile('Copy.db');
  app.vault.getAbstractFileByPath = path => path === alternate.path ? alternate : lookup(path);
  const logger = new LoggerService(app, 'test');
  const originalDraft = await logger.readMcpDailyDraft('EH.db', today, today, thresholds);
  const otherDate = await logger.readMcpDailyDraft('EH.db', tomorrow, today, thresholds);
  const otherDatabase = await logger.readMcpDailyDraft('Copy.db', today, today, thresholds);
  assert.equal(originalDraft.rows[0].ref, otherDate.rows[0].ref);
  assert.notEqual(originalDraft.revision, otherDate.revision);
  assert.notEqual(originalDraft.revision, otherDatabase.revision);
  assert.equal((await logger.readMcpDailyDraft('./EH.db', today, today, thresholds)).revision, originalDraft.revision);

  const input = { delete: [{ ref: originalDraft.rows[0].ref }] };
  await assert.rejects(logger.previewMcpDailyDraft('EH.db', originalDraft.revision, tomorrow, today, input, thresholds), /different date or database/);
  await assert.rejects(logger.saveMcpDailyDraft('Copy.db', originalDraft.revision, today, today, input, thresholds), /different date or database/);
  const preview = await logger.previewMcpDailyDraft('EH.db', originalDraft.revision, today, today, input, thresholds);
  assert.deepEqual(preview.rows, [{ section: 'Sessions', text: originalDraft.rows[1].text }]);
  assert.equal(preview.revision, originalDraft.revision);
  assert.equal(state.writes, 0);
});

test('MCP targets survive first draft creation and linked exercise removals run with session edits', async () => {
  const { persistenceVault } = await import('../../test-support/persistence-vault.mjs');
  const { LoggerService } = await import('./service.ts');
  const db = makeDatabase();
  for (const line of ['07:00-08:00 | Example | study', '08:00-09:00 | exercise | Example | remove', '09:00-10:00 | exercise | Example | keep']) {
    writeDirectDaily(db, { date: today, today, section: 'Sessions', line, thresholds });
  }
  for (const line of ['Test squat | [40x10] | removed workout | session: #2', 'Test squat | [50x10] | retained workout | session: #3']) {
    writeDirectDaily(db, { date: today, today, section: 'Exercise Details', line, thresholds });
  }
  const original = db.export();
  db.close();
  const { app, state } = persistenceVault({ original, filePath: 'unused.md', text: '' });
  const logger = new LoggerService(app, 'test');
  const before = await logger.readMcpDailyDraft('EH.db', today, today, thresholds);
  assert.equal(before.hasDrafts, false);
  const sessions = before.rows.filter(row => row.section === 'Sessions');
  const exercise = before.rows.find(row => row.section === 'Exercise Details' && row.text.includes('removed workout'));
  const input = {
    replace: [{ ref: sessions[0].ref, line: '07:30-08:15 | Example | retimed study' }],
    delete: [{ ref: sessions[1].ref }, { ref: exercise.ref }],
  };
  const preview = await logger.previewMcpDailyDraft('EH.db', before.revision, today, today, input, thresholds);
  assert.equal(preview.saved, 3);
  assert.deepEqual(preview.issues, []);
  assert.equal(state.writes, 0);
  const saved = await logger.saveMcpDailyDraft('EH.db', before.revision, today, today, input, thresholds);
  assert.equal(saved.deleted, 2);
  assert.equal(saved.overridden, 1);
  assert.equal(state.writes, 1);
  assert.deepEqual(saved.rows.map(({ section, text }) => ({ section, text })), preview.rows);
  assert.match(saved.rows.find(row => row.section === 'Exercise Details').text, /retained workout.*session: #2$/);
  const persisted = new SQL.Database(state.bytes);
  try {
    assert.equal(count(persisted, 'sessions'), 3, 'canonical rows are left for Validate Day');
    assert.equal(count(persisted, 'session_exercises'), 2);
  } finally { persisted.close(); }
});


test('bulk replacement preserves the precise incoming order and removes prior metrics and canonical rows only on validation',()=>{
  const db=makeDatabase();
  try{
    stage(db,'Sessions','07:00-08:00 | Example | original');
    stage(db,'Sessions','09:00-10:00 | Example | remove');
    stage(db,'Transactions','-5 | Wallet | Example | remove');
    validateDailyDraft(db,today,today,thresholds);
    const source=exportDirectDaily(db,today);
    let incoming=minimalDailyForm(today);
    incoming=applyDailyRowEdit(incoming,today,{section:'Sessions',line:'08:15-09:00 | Example | moved'});
    incoming=applyDailyRowEdit(incoming,today,{section:'Milestones',line:'Example | First chapter | pages | 20 | 08:15-09:00'});
    assert.throws(()=>saveBulkDailyDraft(db,incoming.replace(today,tomorrow),today,today,thresholds),/date changed/);
    assert.equal(exportDirectDaily(db,today),source);
    assert.equal(saveBulkDailyDraft(db,incoming,today,today,thresholds).saved,1);
    assert.equal(readDirectDaily(db,today).validated,false);
    assert.equal(count(db,'sessions'),2);
    assert.equal(count(db,'transactions'),1);
    assert.equal(readDirectDaily(db,today).sections.Transactions.length,0);
    assert.deepEqual(readDirectDaily(db,today).sections.Sessions.map(row=>row.text),['08:15-09:00 | Example | moved']);
    assert.equal(saveBulkDailyDraft(db,exportDirectDaily(db,today),today,today,thresholds).saved,0);
    validateDailyDraft(db,today,today,thresholds);
    assert.equal(count(db,'sessions'),1);
    assert.equal(count(db,'transactions'),0);
    assert.equal(count(db,'engagement_milestones'),1);
    assert.equal(count(db,'engagement_measurements'),1);
    assert.equal(readDirectDaily(db,today).sections.Milestones[0].text,'Example | First chapter | pages | 20 | 08:15-09:00');
  }finally{db.close();}
});

test('milestones can be added, edited, and deleted through normal draft entry API',()=>{
  const db=makeDatabase();
  try {
    stage(db,'Sessions','09:00-10:00 | Example | reading');
    stage(db,'Milestones','Example | First chapter | pages | 20 | 09:00-10:00');
    stage(db,'Milestones','Example | First chapter | questions | 5 | 09:00-10:00');
    assert.equal(count(db,'engagement_milestones'),0);
    const rows=readDirectDaily(db,today).sections.Milestones;
    stage(db,'Milestones','Example | First chapter | pages | 25 | 09:00-10:00',rows[0].key);
    stage(db,'Milestones',null,rows[1].key);
    assert.equal(readDirectDaily(db,today).sections.Milestones.length,1);
    validateDailyDraft(db,today,today,thresholds);
    assert.deepEqual(queryRows(db,'SELECT metric_name,metric_value FROM engagement_measurements'),[{metric_name:'pages',metric_value:'25'}]);
    assert.equal(readDirectDaily(db,today).sections.Milestones[0].text,'Example | First chapter | pages | 25 | 09:00-10:00');
    assert.equal(count(db,'engagement_milestones'),1);
  }finally{db.close();}
});


test('bulk replacement permits intentionally clearing the whole date and never changes other days',()=>{
  const db=makeDatabase();
  try {
    stage(db,'Sessions','07:00-08:00 | Example | remove');
    stage(db,'Sessions','08:00-09:00 | Example | keep elsewhere',undefined,yesterday);
    validateDailyDraft(db,today,today,thresholds);
    validateDailyDraft(db,yesterday,today,thresholds);
    const before=exportDirectDaily(db,yesterday);
    saveBulkDailyDraft(db,minimalDailyForm(today),today,today,thresholds);
    assert.equal(readDirectDaily(db,today).sections.Sessions.length,0);
    assert.equal(readDirectDaily(db,today).validated,false);
    assert.equal(count(db,'sessions'),2);
    validateDailyDraft(db,today,today,thresholds);
    assert.equal(count(db,'sessions'),1);
    assert.equal(exportDirectDaily(db,yesterday),before);
  }finally{db.close();}
});
