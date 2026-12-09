import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database } from '../../test-support/database.mjs';
import { queryRows } from '../read-models/sql.ts';
import { readDirectDaily, writeDirectDaily, writeDirectDailyMetrics, exportDirectDaily } from './daily-direct.ts';

const date='2026-01-02';
const thresholds={mealCalorieLimitKcal:0,dailyCalorieLimitKcal:0,minimumProteinG:0};
function fixture(run){
  const db=createSchemaV1Database();
  try{
    db.run(`INSERT INTO engagements(id,name,type_id,status_id) SELECT 900,'Example',(SELECT MIN(id) FROM engagement_types),(SELECT MIN(id) FROM engagement_statuses);
      INSERT INTO accounts(id,name,currency) VALUES(900,'Wallet','USD');
      INSERT INTO foods(id,name,calories_kcal_per_100g,protein_g_per_100g,carbs_g_per_100g,fat_g_per_100g,salt_g_per_100g)
         VALUES(900,'Test apple',50,1,13,0,0);
      INSERT INTO exercises(id,name,category) VALUES(900,'Test squat','strength');`);
    return run(db,(section,line,key)=>writeDirectDaily(db,{date,today:date,section,line,key,thresholds}));
  }finally{db.close();}
}

test('direct saves, scoped edits, and deletes need no source note',()=>fixture((db,save)=>{
  save('Sessions','07:00-08:00 | exercise | Example | Lift');
  save('Transactions','-5 | Wallet | Example | First');
  save('Transactions','-7 | Wallet | Example | Other');
  save('Breakfast','Test apple | 100');
  const before=readDirectDaily(db,date);
  assert.equal(before.sections.Transactions.length,2);
  assert.equal(before.sections.Breakfast.length,1);
  assert.throws(()=>save('Transactions',null,'9999'),/no longer available/);
  save('Transactions','-6 | Wallet | Example | Revised',before.sections.Transactions[0].key);
  save('Exercise Details','Test squat | [40x10] | note-json: "Lift well" | session: #1 | set-notes: ["strict"]');
  assert.throws(()=>save('Sessions',null,before.sections.Sessions[0].key),/workout details/);
  writeDirectDailyMetrics(db,date,date,{mood:'8',energy:'',stress:'',weight_kg:'',notes:'Good day'});
  const exportText=exportDirectDaily(db,date);
  for(const item of ['-6 | Wallet | Example | Revised','Test apple','Lift well','strict','mood: 8','Good day'])assert.ok(exportText.includes(item),item);
  assert.equal(queryRows(db,'SELECT count(*) AS n FROM note_sources')[0].n,0);
  assert.equal(queryRows(db,'SELECT count(*) AS n FROM imported_notes')[0].n,0);
  save('Transactions',null,before.sections.Transactions[0].key);
  assert.equal(readDirectDaily(db,date).sections.Transactions[0].key,before.sections.Transactions[1].key);
}));

test('future dates cannot be written through direct actual entry editor',()=>fixture(db=>{
  assert.throws(()=>writeDirectDaily(db,{date:'2026-01-03',today:date,section:'Sessions',line:'07:00-08:00 | Example | test',thresholds}),/earlier date/);
}));
