import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
import { persistenceVault } from '../../test-support/persistence-vault.mjs';
import { replacementDatabase } from '../../test-support/daily-reimport.mjs';
import { SQL } from '../../test-support/database.mjs';
const { LoggerService }=await import('../logger/service.ts');
const { DailyAssessmentView }=await import('./DailyAssessmentView.ts');
const { default: ExaminedHumanPlugin }=await import('../main.ts');
const { ExaminedHumanDatabase }=await import('../examined-human-database.ts');
const { Modal,Notice }=await import('../../test-support/obsidian-stub.mjs');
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
  const plugin={app,logger,settings:{databasePath:'EH.db',...thresholds},async refreshViews(){assert.fail('manual draft must not rebuild views');},async refreshDraftViews(change){assert.equal(change.date,date);assert.equal(change.section,'Commitments');assert.equal(change.commitmentId,id);assert.ok(typeof change.databaseChecksum==='string'&&change.databaseChecksum.length>0);}};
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

test('Daily Assessment animates check and uncheck in place for past, current and future SQLite drafts',async()=>{
  const today='2026-08-22';
  globalThis.window={requestAnimationFrame:fn=>fn(),setTimeout:()=>1,clearTimeout:()=>{}};
  globalThis.createEl=(tag,options)=>new TestElement(tag,options);
  globalThis.createSpan=options=>new TestElement('span',options);
  for(const date of ['2026-08-21',today,'2026-08-23']){
    Notice.messages=[];
    const db=replacementDatabase();
    const id=createCommitment(db,['Practice manually','2026-08-20..','Practice','daily','manual']);
    createCommitment(db,['Automatic study','2026-08-20..','Practice','daily','sessions.duration >= 20m']);
    const {app,state}=persistenceVault({original:db.export(),filePath:'unused.md',text:''});
    db.close();
    const originalAdapterRead=app.vault.adapter.readBinary;
    app.vault.adapter.readBinary=path=>path==='EH.db'?app.vault.readBinary():originalAdapterRead(path);
    const plugin=new ExaminedHumanPlugin(app);
    let reloads=0;
    Object.assign(plugin,{
      settings:{...plugin.settings,databasePath:'EH.db',sessionColors:{},dayColumnWidth:180,valuationReferenceUnit:'USD'},
      database:new ExaminedHumanDatabase(app),logger:new LoggerService(app,'test'),knownForms:()=>[],
      async refreshViews(){reloads++;},
    });
    const view=new DailyAssessmentView({app},plugin);
    app.workspace={getLeavesOfType:type=>type===view.getViewType()?[{view}]:[]};
    await view.setState({date});
    const root=view.contentEl;
    const find=cls=>root.querySelector('.'+cls);
    const button=find('eh-check-toggle'), row=find('eh-commitment-row'), timeline=find('examined-human-daily-report-layout');
    const selected=root.querySelectorAll('.examined-human-daily-date-button').find(el=>el.getAttribute('aria-current')==='date');
    assert.equal(button.getAttribute('aria-pressed'),'false');
    const automatic=find('eh-check-symbol');
    assert.ok(automatic,'automatic commitments are not clickable');
    const automaticSymbol=automatic.textContent;
    assert.notEqual(automaticSymbol,'○','automatic status must not use a manual checkbox');
    root.scrollTop=230;
    const toggle=async checked=>{
      let modal;
      button.click();
      if(date!==today){
        for(let i=0;i<100&&!Modal.opened;i++)await new Promise(resolve=>setTimeout(resolve,5));
        modal=Modal.opened;
        assert.ok(modal,date+': '+Notice.messages.join(' '));
        Modal.opened=null;
        if(checked)modal.contentEl.all().find(el=>el.getAttribute('aria-label')==='Confirmation time (HH:mm)').value='07:15';
        modal.contentEl.all().find(el=>el.tag==='button'&&el.textContent===(checked?'Save':'Delete entry')).click();
      }
      for(let i=0;i<100&&button.getAttribute('aria-pressed')!==String(checked);i++)await new Promise(resolve=>setTimeout(resolve,5));
      assert.equal(button.getAttribute('aria-pressed'),String(checked),date+': '+[...Notice.messages,modal?.contentEl.querySelector('.eh-inline-status')?.textContent,state.writes].join(' '));
      assert.match(button.className,/eh-check-animated/);
      assert.equal(find('eh-check-toggle'),button);
      assert.ok(root.contains(row));
      assert.equal(automatic.textContent,automaticSymbol);
      assert.equal(find('examined-human-daily-report-layout'),timeline);
      assert.equal(root.scrollTop,230);
      assert.equal(reloads,0);
      if(date>today)assert.equal(selected.className.includes('is-future-draft'),checked);
      const snapshot=new SQL.Database(state.bytes);
      try{
        assert.equal(queryRows(snapshot,'SELECT COUNT(*) AS n FROM commitment_confirmations')[0].n,0);
        assert.equal(queryRows(snapshot,'SELECT COUNT(*) AS n FROM commitment_results')[0].n,0);
      }finally{snapshot.close();}
      for(let i=0;i<10;i++)await new Promise(setImmediate);
    };
    Modal.opened=null;
    await toggle(true);
    assert.deepEqual((await plugin.logger.readDailyEditor('EH.db',date)).sections.Commitments.map(entry=>entry.text),['#'+id+' | '+(date===today?'00:00':'07:15')]);
    await toggle(false);
    assert.deepEqual((await plugin.logger.readDailyEditor('EH.db',date)).sections.Commitments,[]);
    await view.onClose();
  }
});
