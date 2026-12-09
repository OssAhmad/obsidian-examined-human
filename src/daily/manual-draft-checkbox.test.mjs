import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
import { persistenceVault } from '../../test-support/persistence-vault.mjs';
import { replacementDatabase } from '../../test-support/daily-reimport.mjs';
import { SQL } from '../../test-support/database.mjs';
const { LoggerService }=await import('../logger/service.ts');
import { createCommitment } from '../commitments/definitions.ts';
const { renderOutcome }=await import('../commitments/presentation.ts');
const { recordManualConfirmation }=await import('../daily/daily-entry-ui.ts');
import { queryCommitmentPortfolio } from '../read-models/commitment-progress.ts';
import { queryRows } from '../read-models/sql.ts';

test('manual checkbox saves, displays after reopen, toggles, and records the result only on Validate Day',async()=>{
  const date='2026-08-22';
  const db=replacementDatabase();
  const id=createCommitment(db,['Practice manually',date+'..','Practice','daily','manual']);
  const original=db.export();
  db.close();
  const {app,state}=persistenceVault({original,filePath:'unused.md',text:''});
  const logger=new LoggerService(app,'test');
  const thresholds={mealCalorieLimitKcal:0,dailyCalorieLimitKcal:0,minimumProteinG:0};
  const plugin={app,logger,settings:{databasePath:'EH.db',...thresholds},async refreshViews(){}};
  const read=fn=>{
    const snapshot=new SQL.Database(state.bytes);
    try{return fn(snapshot);}finally{snapshot.close();}
  };
  const rendered=()=>{
    const [record]=read(snapshot=>queryCommitmentPortfolio(snapshot,date,date,date));
    const root=new TestElement();
    let pending;
    renderOutcome(root,record,record.outcomes[0],{manualDate:date,
      onManual:()=>{pending=recordManualConfirmation(plugin,date,id,record.name,undefined,undefined,record.condition);return pending;}});
    const button=root.all().find(el=>el.className.includes('eh-check-toggle'));
    return {checked:button.getAttribute('aria-pressed'),outcome:record.outcomes[0],async click(){button.click();await pending;}};
  };
  const count=table=>read(snapshot=>queryRows(snapshot,'SELECT COUNT(*) AS n FROM '+table)[0].n);
  assert.equal(rendered().checked,'false');
  await rendered().click();
  assert.equal(rendered().checked,'true');
  assert.equal(rendered().outcome.progress.draft,true);
  assert.deepEqual((await logger.readDailyEditor('EH.db',date)).sections.Commitments.map(row=>row.text),['#'+id+' | 00:00']);
  assert.equal(count('commitment_confirmations'),0);
  assert.equal(count('commitment_results'),0);
  await rendered().click();
  assert.equal(rendered().checked,'false');
  assert.deepEqual((await logger.readDailyEditor('EH.db',date)).sections.Commitments,[]);
  await rendered().click();
  const draft=await logger.readDailyEditor('EH.db',date);
  await logger.validateDailyDay('EH.db',draft.checksum,date,date,thresholds);
  assert.equal(count('commitment_confirmations'),1);
  assert.equal(count('commitment_results'),1);
  assert.equal(rendered().outcome.state,'passed');
});
