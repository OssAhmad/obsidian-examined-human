import assert from 'node:assert/strict';
import test from 'node:test';
import {createSchemaV1Database} from '../../test-support/database.mjs';
import {createCommitment,evaluateClosingCommitments} from '../commitments/domain.ts';
import {minimalDailyForm,applyDailyRowEdit} from '../logger/daily-row-edit.ts';
import {queryCommitmentPortfolio} from './commitment-progress.ts';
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
