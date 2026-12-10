import assert from 'node:assert/strict';
import test from 'node:test';
import {createSchemaV1Database,SQL} from '../../test-support/database.mjs';
import {createCommitment,evaluateClosingCommitments} from '../commitments/domain.ts';
import {minimalDailyForm,applyDailyRowEdit} from '../logger/daily-row-edit.ts';
import {queryCommitmentPortfolio} from './commitment-progress.ts';
import {querySessions} from './calendar.ts';
import {readDirectDaily,saveDailyDraft,saveDailyMarkdownDraft,projectDirectDailyDraft,validateDailyDraft} from '../logger/daily-direct.ts';
import {queryRows} from './sql.ts';
const today='2026-11-29', yesterday='2026-11-28';
test('portfolio only uses valid open-draft rows and leaves stored closing results unchanged',()=>{
  const db=createSchemaV1Database();
  try {
    db.run(`INSERT INTO engagements(id,name,type_id) SELECT 1,'Math',id FROM engagement_types WHERE code='course';`);
    createCommitment(db,['Daily math','2026-11-28..','Math','daily','sessions.duration >= 30m']);
    db.run('INSERT INTO imported_notes(note_date,file_name,file_path) VALUES(?,?,?)',[yesterday,yesterday+'.md',yesterday+'.md']);
    db.run("INSERT INTO sessions(engagement_id,date,start_time,end_time,duration_minutes) VALUES(1,?,'11:00','12:00',60)",[yesterday]);
    evaluateClosingCommitments(db,yesterday);
    db.run('DELETE FROM sessions');
    let note=applyDailyRowEdit(minimalDailyForm(today),today,{section:'Sessions',line:'09:00-09:45 | study | Math |'});
    note=applyDailyRowEdit(note,today,{section:'Sessions',line:'not a valid session'});
    const [record]=queryCommitmentPortfolio(db,yesterday,today,today,new Map([[today,note]]),'USD',true);
    assert.equal(record.outcomes[0].state,'passed');
    assert.equal(record.outcomes[0].progress,undefined);
    assert.equal(record.outcomes[1].state,'open');
    assert.equal(record.outcomes[1].progress?.evidence[0].value,45);
    assert.equal(record.outcomes[1].progress?.passed,true);
    assert.equal(record.outcomes[1].progress?.draft,true);
    assert.equal(record.heatmapOutcomes.length,2);
  }finally{db.close();}
});

test('SQLite session drafts replace rather than duplicate stored and legacy session evidence',()=>{
  const db=createSchemaV1Database();
  try{
    db.run("INSERT INTO engagements(id,name,type_id) SELECT 1,'Math',id FROM engagement_types WHERE code='course'");
    db.run("INSERT INTO daily_metrics(date) VALUES(?)",[today]);
    db.run("INSERT INTO sessions(id,engagement_id,date,start_time,end_time,duration_minutes) VALUES(5,1,?,'09:00','09:30',30)",[today]);
    const id=createCommitment(db,['Live study',today+'..','Math','daily','sessions.duration >= 60m']);
    const cap=createCommitment(db,['Session cap',today+'..','Math','daily','sessions.duration(session_type="study", scope=all) <= 55m']);
    const thresholds={mealCalorieLimitKcal:0,dailyCalorieLimitKcal:0,minimumProteinG:0};
    const save=(line,key,date=today)=>saveDailyDraft(db,{date,today,section:'Sessions',line,key,thresholds});
    const read=(id,pending)=>queryCommitmentPortfolio(db,today,today,today,pending,'USD',false,id)[0].outcomes[0].progress;
    assert.equal(read(id).evidence[0].value,30);
    save('09:00-10:00 | study | Math | edit','5');
    save('09:45-10:20 | study | Math | overlaps the edit');
    save('10:20-13:20 | study | Unknown engagement | bad row');
    save('12:00-13:00 | mystery | Math | invalid session type');
    save('10:20-13:20 | study | Math | future',undefined,'2026-11-30');
    db.run('PRAGMA query_only=ON');
    assert.equal(read(id).evidence[0].value,80);
    assert.equal(read(id).passed,true);
    assert.equal(read(id).draft,true);
    assert.equal(read(cap).evidence[0].value,80);
    assert.equal(read(cap).passed,false);
    assert.ok(read(id).evidence[0].sessions.every(row=>row.id.startsWith('draft:')));
    assert.equal(queryRows(db,'SELECT COUNT(*) AS n FROM commitment_results')[0].n,0);
    assert.deepEqual(queryRows(db,'SELECT duration_minutes FROM sessions').map(r=>r.duration_minutes),[30]);
    db.run('PRAGMA query_only=OFF');
    save(null,readDirectDaily(db,today).sections.Sessions[0].key);
    assert.equal(read(id).evidence[0].value,35);
    assert.equal(read(id).passed,false);
    assert.equal(read(id).draft,true);
    const form=line=>applyDailyRowEdit(minimalDailyForm(today),today,{section:'Sessions',line});
    saveDailyMarkdownDraft(db,today,form('11:00-12:15 | Math | imported as draft'));
    assert.equal(read(id,new Map([[today,form('13:00-14:00 | Math | older source')]])).evidence[0].value,75);
  }finally{db.close();}
});

test('manual confirmation in the current draft resolves compound conditions without storing results',()=>{
  const db=createSchemaV1Database();
  try{
    db.run("INSERT INTO engagements(id,name,type_id) SELECT 1,'Math',id FROM engagement_types WHERE code='course'");
    const id=createCommitment(db,['Mixed','2026-11-29..','Math','daily','manual @ 09:00-11:00 AND sessions.duration >= 30m']);
    createCommitment(db,['Other','2026-11-29..','Math','daily','manual']);
    let note=applyDailyRowEdit(minimalDailyForm(today),today,{section:'Commitments',line:'#'+id+' | 09:30'});
    const progress=()=>queryCommitmentPortfolio(db,today,today,today,new Map([[today,note]]))[0].outcomes[0].progress;
    assert.equal(progress().passed,false);assert.deepEqual(progress().manualDates,[today]);
    note=applyDailyRowEdit(note,today,{section:'Sessions',line:'09:00-09:45 | study | Math |'});
    assert.equal(progress().passed,true);assert.equal(progress().draft,true);
    const targeted=queryCommitmentPortfolio(db,today,today,today,new Map([[today,note]]),'USD',false,id);
    assert.deepEqual(targeted.map(r=>r.id),[id]);assert.equal(targeted[0].outcomes[0].progress.passed,true);
    assert.equal(queryRows(db,'SELECT COUNT(*) AS n FROM commitment_results')[0].n,0);
    assert.equal(queryRows(db,'SELECT COUNT(*) AS n FROM commitment_confirmations')[0].n,0);
  }finally{db.close();}
});

test('open upper-bound commitments pass while below target and fail once crossed',()=>{
  const db=createSchemaV1Database();
  try{
    db.run(`
      INSERT INTO engagements(id,name,type_id) SELECT 1,'Dining',id FROM engagement_types WHERE code='leisure';
      INSERT INTO accounts(id,name,currency) VALUES(1,'Cash','USD');
      INSERT INTO foods(name,calories_kcal_per_100g,protein_g_per_100g,carbs_g_per_100g,fat_g_per_100g,salt_g_per_100g)
        VALUES('Oats',400,15,65,7,0);
    `);
    const calId=createCommitment(db,['Calorie cap','2026-11-29..','Dining','daily','nutrition.calories < 1800']);
    const spendId=createCommitment(db,['Cap dining','2026-11-29..','Dining','daily','transactions.outflow.USD <= 50']);
    let note=applyDailyRowEdit(minimalDailyForm(today),today,{section:'Breakfast',line:'Oats | 300'});
    note=applyDailyRowEdit(note,today,{section:'Transactions',line:'-30 | Cash | Dining | Lunch'});
    let portfolio=queryCommitmentPortfolio(db,today,today,today,new Map([[today,note]]),'USD');
    assert.equal(portfolio.find(r=>r.id===calId)?.outcomes[0].progress?.passed,true);
    assert.equal(portfolio.find(r=>r.id===spendId)?.outcomes[0].progress?.passed,true);

    note=applyDailyRowEdit(note,today,{section:'Lunch',line:'Oats | 200'});
    note=applyDailyRowEdit(note,today,{section:'Transactions',line:'-25 | Cash | Dining | Dinner'});
    portfolio=queryCommitmentPortfolio(db,today,today,today,new Map([[today,note]]),'USD');
    assert.equal(portfolio.find(r=>r.id===calId)?.outcomes[0].progress?.passed,false);
    assert.equal(portfolio.find(r=>r.id===spendId)?.outcomes[0].progress?.passed,false);
  }finally{db.close();}
});

test('native finance and workout rules use valid saved drafts before validation, with or without a Markdown form',()=>{
  const db=createSchemaV1Database();
  const tomorrow='2026-11-30';
  const thresholds={mealCalorieLimitKcal:0,dailyCalorieLimitKcal:0,minimumProteinG:0};
  try {
    db.run(`INSERT INTO engagements(id,name,type_id) SELECT 1,'Gym',MIN(id) FROM engagement_types;
      INSERT INTO engagements(id,name,type_id) SELECT 2,'Outside scope',MIN(id) FROM engagement_types;
      INSERT INTO accounts(id,name,currency) VALUES(1,'Cash','USD');
      INSERT INTO exercises(id,name,category) VALUES(1,'Squat','strength'),(2,'Run','endurance');
      INSERT INTO exercise_aliases(exercise_id,alias) VALUES(1,'Barbell squat');`);
    const rules=['transactions.outflow.USD <= 50','transactions.inflow.USD >= 80','transactions.net.USD >= 0',
      'exercise.reps("Barbell squat") >= 15','exercise.sets <= 3','exercise.duration >= 6',
      'exercise.distance >= 2','exercise.volume >= 250'];
    const ids=rules.map((rule,i)=>createCommitment(db,['Goal '+i,today+'..','Gym','daily',rule]));
    const stage=(section,line,key,date=today)=>saveDailyDraft(db,{date,today,section,line,key,thresholds});
    const rows=[
      ['Sessions','09:00-10:00 | exercise | Gym |'],
      ['Sessions','10:00-11:00 | exercise | Outside scope |'],
      ['Exercise Details','Squat | [20x8@60s, 20x7] | | session: #1'],
      ['Exercise Details','Run | [5min, 2km] | | session: #1'],
      ['Exercise Details','Squat | [100x500] | | session: #2'],
      ['Transactions','-50 | Cash | Gym | Access'],
      ['Transactions','80 | Cash | Gym | Refund'],
      ['Transactions','-999 | Cash | Outside scope | Outside'],
    ];
    for(const [section,line] of rows)stage(section,line);
    stage('Transactions','-1000 | Missing | Gym | Invalid');
    stage('Exercise Details','Squat | [20x500] | | session: #99');
    stage('Transactions','-1000 | Cash | Gym | Future',undefined,tomorrow);
    const read=()=>queryCommitmentPortfolio(db,today,today,today,new Map(),'USD',false,undefined,undefined,
      {openProjection:()=>new SQL.Database(db.export()),thresholds,sleepBoundary:21});
    const expect=(values,passes)=>{
      const result=read();
      ids.forEach((id,i)=>{
        const {progress}=result.find(r=>r.id===id).outcomes[0];
        assert.equal(progress.evidence[0].value,values[i],rules[i]);
        assert.equal(progress.passed,passes[i],rules[i]);
        assert.equal(progress.draft,true,rules[i]);
      });
    };
    const scratch=new SQL.Database(db.export());
    try {
      const issues=projectDirectDailyDraft(scratch,today,today,thresholds);
      assert.equal(issues.length,2,JSON.stringify(issues));
      assert.equal(queryRows(scratch,'SELECT COUNT(*) n FROM exercise_sets')[0].n,4);
    } finally { scratch.close(); }
    expect([50,80,30,15,3,6,2,300],rules.map(()=>true));
    let ctx=readDirectDaily(db,today);
    stage('Transactions','-100 | Cash | Gym | Access',ctx.sections.Transactions[0].key);
    stage('Exercise Details','Squat | [20x2@60s, 20x7, BWx1] | | session: #1',ctx.sections['Exercise Details'][0].key);
    expect([100,80,-20,10,4,6,2,180],[false,true,false,false,false,true,true,false]);
    assert.equal(queryRows(db,'SELECT COUNT(*) n FROM transactions')[0].n,0);
    assert.equal(queryRows(db,'SELECT COUNT(*) n FROM exercise_sets')[0].n,0);
    assert.equal(queryRows(db,'SELECT COUNT(*) n FROM commitment_results')[0].n,0);
    ctx=readDirectDaily(db,today);
    stage('Transactions',null,ctx.sections.Transactions[3].key);
    stage('Exercise Details',null,ctx.sections['Exercise Details'][3].key);
    validateDailyDraft(db,today,today,thresholds);
    const closed=evaluateClosingCommitments(db,today);
    assert.deepEqual(ids.map(id=>closed.find(r=>r.commitmentId===id).evidence[0].value),[100,80,-20,10,4,6,2,180]);
    let form=minimalDailyForm(today);
    for(const [section,line] of rows)form=applyDailyRowEdit(form,today,{section,line});
    form=applyDailyRowEdit(form,today,{section:'Transactions',line:'-1000 | Missing | Gym | Invalid'});
    saveDailyMarkdownDraft(db,today,form);
    expect([50,80,30,15,3,6,2,300],rules.map(()=>true));
  } finally {db.close();}
});

test('EH-0155: typed global duration matches draft and import with overlap, clipping and canonical receipts', async () => {
  const { writeHistoricalDailyNote, inspectDailyNote } = await import('../logger/daily-note.ts');
  const { replacementInput } = await import('../../test-support/daily-reimport.mjs');
  const db = createSchemaV1Database();
  try {
    db.run("INSERT INTO session_types(code,label) VALUES('kos gav','Distraction')");
    db.run("INSERT INTO engagements(id,name,type_id) SELECT 1,'Examined Leisure',id FROM engagement_types WHERE code='leisure'");
    db.run("INSERT INTO engagements(id,name,type_id,parent_id) SELECT 2,'Child',id,1 FROM engagement_types WHERE code='leisure'");
    db.run("INSERT INTO engagements(id,name,type_id) SELECT 3,'Outside',id FROM engagement_types WHERE code='leisure'");
    const range = today + '..';
    const create = (name, scope, rule) => createCommitment(db, [name, range, scope, 'daily', rule]);
    const global = create('Global cap', 'Examined Leisure', 'sessions.duration(session_type="KOS GAV", scope=all) < 35m @ 09:00-10:00');
    const linked = create('Linked count', 'recursive(Examined Leisure)', 'sessions.count(session_type="kos gav", scope=linked) = 1');
    assert.throws(() => create('Typo', 'Examined Leisure', 'sessions.duration(session_type="kos guy") < 35m'), /Unknown or inactive session type/);
    const pending = new Map();
    const getDraft = id => queryCommitmentPortfolio(db, today, today, today, pending, 'USD', false, id)[0].outcomes[0].progress;
    assert.equal(getDraft(global).passed, false, 'no reviewed note or import is not evidence of staying under the cap');
    let note = minimalDailyForm(today);
    for (const line of [
      '08:55-09:20 | kos gav | Child |',
      '09:15-09:35 | kos gav | Outside |',
      '09:35-09:55 | Outside | typeless',
      '09:35-09:55 | study | Child | another type',
    ]) note = applyDailyRowEdit(note, today, { section: 'Sessions', line });
    pending.set(today, note);
    const draftGlobal = getDraft(global);
    assert.equal(draftGlobal.evidence[0].value, 35);
    assert.equal(draftGlobal.passed, false);
    assert.equal(draftGlobal.draft, true);
    assert.deepEqual(draftGlobal.evidence[0].contributions, { 2: 20, 3: 20 });
    const draftLinked = getDraft(linked);
    assert.equal(draftLinked.evidence[0].value, 1);
    assert.equal(draftLinked.passed, true);
    const input = { ...replacementInput(today), todayDate: '2026-11-30', sourceText: note };
    const preview = inspectDailyNote(db, input);
    assert.equal(preview.ready, true, preview.errors.join('\n'));
    const { commitmentResults } = writeHistoricalDailyNote(db, input);
    for (const [id, draft] of [[global, draftGlobal], [linked, draftLinked]]) {
      const result = commitmentResults.find(item => item.commitmentId === id);
      assert.equal(result.passed, draft.passed);
      const removeSourceIds = rows => rows.map(item=>({...item, sessions:item.sessions.map(({id,...row})=>row)}));
      assert.deepEqual(removeSourceIds(result.evidence), removeSourceIds(draft.evidence));
      assert.ok(draft.evidence[0].sessions.every(row=>row.id.startsWith('pending:')));
      assert.ok(result.evidence[0].sessions.every(row=>row.id.startsWith('stored:')));
    }
    const before = queryRows(db, 'SELECT passed, evidence FROM commitment_results WHERE commitment_id = ?', [global]);
    db.run("UPDATE session_types SET is_active=0 WHERE code='kos gav'");
    assert.throws(() => create('Inactive', 'Examined Leisure', 'sessions.duration(session_type="kos gav") < 35m'), /Unknown or inactive session type/);
    pending.set(today, minimalDailyForm(today));
    const [closed] = queryCommitmentPortfolio(db, today, today, '2026-11-30', pending, 'USD', false, global);
    assert.equal(closed.outcomes[0].state, 'failed');
    assert.equal(closed.outcomes[0].progress, undefined);
    assert.deepEqual(queryRows(db, 'SELECT passed, evidence FROM commitment_results WHERE commitment_id = ?', [global]), before);
  } finally { db.close(); }
});

test('EH-0155: a missing imported day cannot make a weekly upper bound pass', () => {
  const db = createSchemaV1Database();
  try {
    db.run("INSERT INTO engagements(id,name,type_id) SELECT 1,'Study',id FROM engagement_types WHERE code='course'");
    const id = createCommitment(db, ['Weekly type cap', '2026-11-23..', 'Study', 'weekly', 'sessions.duration(session_type="study", scope=all) < 35m']);
    db.run('INSERT INTO imported_notes(note_date,file_name,file_path) VALUES(?,?,?)', [today, today+'.md', today+'.md']);
    const result = evaluateClosingCommitments(db,today).find(item => item.commitmentId === id);
    assert.equal(result.evidence[0].value, 0);
    assert.equal(result.passed, false);
    assert.equal(result.importedDays, 1);
  } finally { db.close(); }
});

test('a valid milestone row in a saved Markdown form counts even before other invalid rows are fixed',()=>{
  const db=createSchemaV1Database();
  try{
    db.run("INSERT INTO engagements(id,name,type_id) SELECT 1,'Math',id FROM engagement_types WHERE code='course'");
    const id=createCommitment(db,['Milestone',today+'..','Math','daily','milestones.exists("First chapter")']);
    let note=applyDailyRowEdit(minimalDailyForm(today),today,{section:'Sessions',line:'09:00-10:00 | Math | Chapter'});
    note=note.replace('##### Milestones\nENTRIES:',[
      '##### Milestones','ENTRIES:','Math | First chapter | pages | 20 | 09:00-10:00',
      'Math | First chapter | pages | 20 | 12:00-13:00',
    ].join('\n'));
    saveDailyMarkdownDraft(db,today,note);
    const [record]=queryCommitmentPortfolio(db,today,today,today,undefined,'USD',false,id);
    assert.deepEqual(record.outcomes[0].progress.evidence.map(e=>e.value),[1]);
    assert.equal(record.outcomes[0].progress.passed,true);
    assert.equal(record.outcomes[0].progress.draft,true);
    assert.equal(queryRows(db,'SELECT COUNT(*) AS n FROM engagement_milestones')[0].n,0);
  }finally{db.close();}
});

test('EH-0103 stores the exact serving contributions at close and does not reread edited meal rows', async () => {
  const { writeHistoricalDailyNote } = await import('../logger/daily-note.ts');
  const { replacementInput } = await import('../../test-support/daily-reimport.mjs');
  const db = createSchemaV1Database();
  try {
    db.run("INSERT INTO engagements(id,name,type_id) SELECT 1,'Diet',id FROM engagement_types WHERE code='leisure'");
    db.run("INSERT INTO foods(name,calories_kcal_per_100g,protein_g_per_100g,carbs_g_per_100g,fat_g_per_100g,salt_g_per_100g) VALUES('Oats',400,15,65,7,0)");
    const id = createCommitment(db, ['Diet', today+'..', 'Diet', 'daily', 'nutrition.calories < 1800 AND nutrition.protein >= 30']);
    const note = applyDailyRowEdit(minimalDailyForm(today),today,{section:'Breakfast',line:'Oats | 200'});
    const draft = queryCommitmentPortfolio(db,today,today,today,new Map([[today,note]]),'USD',false,id)[0].outcomes[0].progress;
    assert.deepEqual(draft.evidence.map(e=>e.servings.map(r=>[r.food,r.meal,r.grams,r.value])), [[['Oats','breakfast',200,800]],[['Oats','breakfast',200,30]]]);
    const input = { ...replacementInput(today), todayDate:'2026-11-30', sourceText:note };
    const saved = writeHistoricalDailyNote(db,input).commitmentResults.find(r=>r.commitmentId===id);
    assert.deepEqual(saved.evidence.map(e=>e.servings.map(r=>[r.food,r.meal,r.grams,r.value])), [[['Oats','breakfast',200,800]],[['Oats','breakfast',200,30]]]);
    db.run("UPDATE daily_meals SET calories=0,protein_g=0");
    const result = queryCommitmentPortfolio(db,today,today,'2026-11-30',new Map(),'USD',false,id)[0].outcomes[0];
    assert.equal(result.state,'passed');
    assert.equal(result.progress,undefined);
    assert.deepEqual(result.evidence.predicates, saved.evidence);
  } finally { db.close(); }
});

test('Calendar and Commitment progress read unified Markdown drafts across reopened past, today, and future days', () => {
  const future = '2026-11-30';
  const db = createSchemaV1Database();
  const thresholds = { mealCalorieLimitKcal: 0, dailyCalorieLimitKcal: 0, minimumProteinG: 0 };
  try {
    db.run("INSERT INTO engagements(id,name,type_id) SELECT 1,'Math',id FROM engagement_types WHERE code='course'");
    const id = createCommitment(db, ['Daily study', yesterday + '..', 'Math', 'daily', 'sessions.duration >= 30m']);
    saveDailyDraft(db, { date: yesterday, today, section: 'Sessions', line: '08:00-08:45 | study | Math | Yesterday draft', thresholds });
    validateDailyDraft(db, yesterday, today, thresholds);
    assert.equal(queryCommitmentPortfolio(db, yesterday, today, today, undefined, 'USD', false, id)[0].outcomes[0].state, 'passed');

    const yKey = readDirectDaily(db, yesterday).sections.Sessions[0].key;
    saveDailyDraft(db, { date: yesterday, today, section: 'Sessions', key: yKey, line: '08:00-08:15 | study | Math | Shortened draft', thresholds });
    saveDailyDraft(db, { date: today, today, section: 'Sessions', line: '09:00-09:40 | study | Math | Today draft', thresholds });
    saveDailyDraft(db, { date: future, today, section: 'Sessions', line: '10:00-11:00 | study | Math | Future draft', thresholds });

    assert.equal(queryRows(db, 'SELECT COUNT(*) AS n FROM eh_daily_draft_rows')[0].n, 0, 'all drafts store as Markdown in eh_daily_review');

    const cal = querySessions(db, yesterday, future, today, true);
    assert.deepEqual(cal.events.map(e => [e.date, e.notes, Boolean(e.pendingReview)]), [
      [yesterday, 'Shortened draft', true],
      [today, 'Today draft', true],
      [future, 'Future draft', true],
    ]);
    assert.equal(cal.issues.length, 0);

    const portfolio = queryCommitmentPortfolio(db, yesterday, today, today, undefined, 'USD', false, id)[0];
    assert.equal(portfolio.outcomes[0].state, 'open');
    assert.equal(portfolio.outcomes[0].progress?.evidence[0].value, 15);
    assert.equal(portfolio.outcomes[0].progress?.passed, false);
    assert.equal(portfolio.outcomes[0].progress?.draft, true);
    assert.equal(portfolio.outcomes[1].state, 'open');
    assert.equal(portfolio.outcomes[1].progress?.evidence[0].value, 40);
    assert.equal(portfolio.outcomes[1].progress?.passed, true);
    assert.equal(portfolio.outcomes[1].progress?.draft, true);
  } finally {
    db.close();
  }
});
