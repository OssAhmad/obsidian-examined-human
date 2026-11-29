import assert from 'node:assert/strict';
import test from 'node:test';
import {createSchemaV1Database} from '../../test-support/database.mjs';
import {createCommitment,evaluateClosingCommitments} from '../commitments/domain.ts';
import {minimalDailyForm,applyDailyRowEdit} from '../logger/daily-row-edit.ts';
import {queryCommitmentPortfolio} from './commitment-progress.ts';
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
