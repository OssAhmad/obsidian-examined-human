import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
import { persistenceVault } from '../../test-support/persistence-vault.mjs';
import { replacementDatabase } from '../../test-support/daily-reimport.mjs';
import { SQL } from '../../test-support/database.mjs';
import { createCommitment } from '../commitments/definitions.ts';
import { queryRows } from '../read-models/sql.ts';
import { Modal, Notice, moment } from '../../test-support/obsidian-stub.mjs';
const { DailyAssessmentView }=await import('./DailyAssessmentView.ts');
const { DashboardSidebarView }=await import('../sidebar/DashboardSidebarView.ts');
const { DailyLogModal }=await import('./DailyLogModal.ts');
const { ExaminedHumanDatabase }=await import('../examined-human-database.ts');
const { LoggerService }=await import('../logger/service.ts');
const { default: ExaminedHumanPlugin }=await import('../main.ts');

async function awaitUi(predicate,message){
  for(let i=0;i<200;i++){
    if(predicate())return;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.fail(message+': '+Notice.messages.join(' '));
}

test('session, food and checkoff saves animate live on the sidebar and Daily reports before Validate Day',async()=>{
  globalThis.window={requestAnimationFrame:fn=>fn(),setTimeout:()=>1,clearTimeout:()=>{}};
  globalThis.createEl=(tag,options)=>new TestElement(tag,options);
  globalThis.createSpan=options=>new TestElement('span',options);
  Notice.messages=[];
  Modal.opened=null;
  const date=moment().format('YYYY-MM-DD');
  const db=replacementDatabase();
  createCommitment(db,['Live practice',date+'..','Practice','daily','sessions.duration >= 30m']);
  createCommitment(db,['Live nutrition',date+'..','Practice','daily','nutrition.protein >= 10']);
  createCommitment(db,['Manual check',date+'..','Practice','daily','manual']);
  createCommitment(db,['Other check',date+'..','Practice','daily','manual']);
  db.run("INSERT INTO foods(name,calories_kcal_per_100g,protein_g_per_100g,carbs_g_per_100g,fat_g_per_100g,salt_g_per_100g) VALUES('Oats',370,12,70,6,0)");
  const {app,state}=persistenceVault({original:db.export(),filePath:'unused.md',text:''});
  db.close();
  const adapterRead=app.vault.adapter.readBinary;
  app.vault.adapter.readBinary=path=>path==='EH.db'?app.vault.readBinary():adapterRead(path);
  const plugin=new ExaminedHumanPlugin(app);
  Object.assign(plugin,{settings:{...plugin.settings,databasePath:'EH.db'},database:new ExaminedHumanDatabase(app),
    logger:new LoggerService(app,'test'),knownForms:()=>[]});
  const view=new DailyAssessmentView({app},plugin);
  const sidebar=new DashboardSidebarView({app},plugin);
  sidebar.registerEvent=()=>{};
  plugin.settings.sidebarConfiguration='version: 1\nsections:\n  - id: today\n    title: Today\n    collapsed: false\n    blocks:\n      - type: commitments\n        range: today\n';
  app.workspace={on:()=>({}),getMostRecentLeaf:()=>null,getLeavesOfType:type=>
    [view,sidebar].filter(item=>item.getViewType()===type).map(item=>({view:item}))};
  const row=(host=view,name='Live practice')=>host.contentEl.querySelectorAll('.eh-commitment-row').find(el=>el.text().includes(name));
  const count=table=>{
    const snapshot=new SQL.Database(state.bytes);
    try{return queryRows(snapshot,'SELECT COUNT(*) AS n FROM '+table)[0].n;}
    finally{snapshot.close();}
  };
  await view.setState({date});
  await sidebar.onOpen();
  const dailyLog=new DailyLogModal(app,plugin,date);
  dailyLog.open(); await dailyLog.refresh();
  plugin.dailyLogModal=dailyLog;
  const refreshLog=dailyLog.refresh.bind(dailyLog);
  let logReads=0;
  dailyLog.refresh=(...args)=>{logReads++;return refreshLog(...args);};
  Modal.opened=null;
  for(const host of [view,sidebar,dailyLog])assert.match(row(host).className,/is-open/);
  dailyLog.contentEl.all().find(el=>el.getAttribute('aria-label')==='Add session').click();
  await awaitUi(()=>Modal.opened,'Session editor did not open');
  const modal=Modal.opened;
  const field=label=>modal.contentEl.all().find(el=>el.getAttribute('aria-label')===label);
  field('Start (HH:mm)').value='09:00';
  field('End (HH:mm)').value='09:45';
  field('Engagement').value='Practice';
  modal.contentEl.all().find(el=>el.tag==='button'&&el.textContent==='Save').click();
  await awaitUi(()=>[view,sidebar,dailyLog].every(host=>row(host)?.querySelector('.eh-check-animated')),'Saved session did not animate across the daily report and sidebar');
  for(const host of [view,sidebar,dailyLog]){
    assert.match(row(host).className,/is-passed/);
    assert.match(row(host).text(),/00:45 \/ 00:30/);
    assert.match(row(host).text(),/Draft/);
  }
  await plugin.refreshDraftViews({date:moment().subtract(1,'day').format('YYYY-MM-DD'),section:'Sessions'});
  assert.equal(logReads,1,'saving from the log reloads it once, and unrelated dates leave it alone');
  view.contentEl.all().find(el=>el.tag==='button'&&el.textContent.includes('Breakfast')).click();
  await awaitUi(()=>Modal.opened!==modal,'Food editor did not open');
  const food=Modal.opened;
  food.contentEl.all().find(el=>el.getAttribute('aria-label')==='Food').value='Oats';
  food.contentEl.all().find(el=>el.getAttribute('aria-label')==='Amount (g)').value='100';
  food.contentEl.all().find(el=>el.tag==='button'&&el.textContent==='Save').click();
  await awaitUi(()=>[view,sidebar,dailyLog].every(host=>row(host,'Live nutrition')?.querySelector('.eh-check-animated')),'Saved food did not animate across the daily report and sidebar');
  for(const host of [view,sidebar,dailyLog]){
    assert.match(row(host,'Live nutrition').className,/is-passed/);
    assert.match(row(host,'Live nutrition').text(),/12 \/ 10 g/);
  }
  const sidebarButton=row(sidebar,'Manual check').querySelector('.eh-check-toggle');
  const dailyButton=row(view,'Manual check').querySelector('.eh-check-toggle');
  const logButton=row(dailyLog,'Manual check').querySelector('.eh-check-toggle');
  const otherLogButton=row(dailyLog,'Other check').querySelector('.eh-check-toggle');
  otherLogButton.click();
  await awaitUi(()=>otherLogButton.getAttribute('aria-pressed')==='true','First check did not update the log');
  sidebarButton.click();
  await awaitUi(()=>[sidebarButton,dailyButton,logButton].every(el=>el.getAttribute('aria-pressed')==='true'),'Manual check did not update all visible reports');
  for(const [host,button] of [[sidebar,sidebarButton],[view,dailyButton],[dailyLog,logButton]]){
    assert.equal(row(host,'Manual check').querySelector('.eh-check-toggle'),button);
    assert.match(button.className,/eh-check-animated/);
    assert.match(row(host,'Manual check').text(),/Draft/);
  }
  assert.match(dailyLog.contentEl.querySelector('.eh-daily-draft-confirmations').text(),/Other check/);
  assert.equal(count('sessions'),0);
  assert.equal(count('commitment_results'),0);
  dailyLog.contentEl.all().find(el=>el.tag==='button'&&el.textContent==='Validate Day').click();
  await awaitUi(()=>Notice.messages.includes('Day validated.'),'Validate Day did not finish');
  assert.equal(count('sessions'),1);
  assert.equal(count('commitment_results'),4);
  assert.equal(count('commitment_confirmations'),2);
  assert.equal(count('daily_meals'),1);
  const editor=await plugin.logger.readDailyEditor('EH.db',date);
  await plugin.logger.saveDailyEntry('EH.db',editor.checksum,{date,today:date,section:'Sessions',
    key:editor.sections.Sessions[0].key,line:'09:00-09:10 | Practice | corrected',
    thresholds:{mealCalorieLimitKcal:0,dailyCalorieLimitKcal:0,minimumProteinG:0}});
  await plugin.refreshViews();
  for(const host of [view,sidebar,dailyLog]){
    assert.match(row(host).className,/is-open.*is-in-progress/);
    assert.match(row(host).text(),/00:10 \/ 00:30/);
    assert.match(row(host).text(),/Draft/);
    assert.match(row(host).querySelector('.eh-commitment-progress').className,/is-progress/);
  }
  assert.equal(count('commitment_results'),4,'a reopened draft does not overwrite prior official results');
  dailyLog.close();
  await sidebar.onClose();
  await view.onClose();
});

test('Sidebar activity block and Calendar DailyLogModal both expose adding-to-draft controls for a DB day', async () => {
  globalThis.window = { requestAnimationFrame: fn => fn(), setTimeout: () => 1, clearTimeout: () => {} };
  globalThis.createEl = (tag, options) => new TestElement(tag, options);
  globalThis.createSpan = options => new TestElement('span', options);
  const date = moment().format('YYYY-MM-DD');
  const db = replacementDatabase();
  const { app } = persistenceVault({ original: db.export(), filePath: 'unused.md', text: '' });
  db.close();
  const adapterRead = app.vault.adapter.readBinary;
  app.vault.adapter.readBinary = path => path === 'EH.db' ? app.vault.readBinary() : adapterRead(path);
  app.workspace = { on: () => ({}), getMostRecentLeaf: () => null };
  const plugin = new ExaminedHumanPlugin(app);
  const openedLogs = [];
  Object.assign(plugin, {
    settings: { ...plugin.settings, databasePath: 'EH.db' },
    database: new ExaminedHumanDatabase(app),
    logger: new LoggerService(app, 'test'),
    knownForms: () => [],
    openDailyLog: async (d) => { openedLogs.push(d); },
  });
  const sidebar = new DashboardSidebarView({ app }, plugin);
  sidebar.registerEvent = () => {};
  plugin.settings.sidebarConfiguration = 'version: 1\nsections:\n  - id: today\n    title: Today\n    collapsed: false\n    blocks:\n      - type: activity\n        range: today\n';
  await sidebar.onOpen();
  const draftBtn = sidebar.contentEl.all().find(el => el.tag === 'button' && el.textContent.includes("Add to today's draft"));
  assert.ok(draftBtn, 'Sidebar activity block must expose Add to today draft control');
  draftBtn.click();
  assert.deepEqual(openedLogs, [date]);

  const modal = new DailyLogModal(app, plugin, date);
  modal.open();
  await modal.refresh();
  const buttons = modal.contentEl.all().filter(el => el.tag === 'button');
  const buttonLabels = buttons.flatMap(el => [el.textContent, el.getAttribute('aria-label')].filter(Boolean));
  for (const required of ['Validate Day', 'Add Snippet', 'Bulk Edit', 'Add session']) {
    assert.ok(buttonLabels.includes(required), `DailyLogModal must expose ${required}`);
  }
  assert.ok(!buttonLabels.includes('Create Daily Form'), 'obsolete Create Daily Form button must not appear');
  modal.close();
  await sidebar.onClose();
});
