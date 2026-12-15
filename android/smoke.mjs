// Run after web-build.mjs. Only the device file picker/IO is simulated.
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { strict as assert } from 'node:assert';
import { fileURLToPath } from 'node:url';
import { replacementNote } from '../test-support/daily-reimport.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.EH_PLAYWRIGHT||'playwright-core');
const browser=await chromium.launch({executablePath:process.env.EH_CHROMIUM,headless:true});
const errors=[],requests=[];
const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
page.setDefaultTimeout(5000);
const screen=tag=>page.screenshot({path:fileURLToPath(new URL('./build/'+tag+'.png',import.meta.url))});
page.on('pageerror',err=>errors.push(String(err)));
page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
const origin='https://appassets.androidplatform.net/';
await page.context().route('**/*',async route=>{
  const url=route.request().url();
  if(!url.startsWith(origin)){requests.push(url);return route.abort();}
  const name=url.slice(origin.length);
  if(!['app.js','worker.js','index.html','app.css','notices.txt'].includes(name))return route.abort();
  return route.fulfill({path:fileURLToPath(new URL('./build/assets/'+name,import.meta.url))});
});
await page.addInitScript(note=>{
  const pair=new MessageChannel();
  const saved=JSON.parse(localStorage.getItem('eh.mock.files')??'{}');
  let selected=saved.selected??'',folder=saved.folder??'',upload='',source='';
  const files=saved.files??{};
  const persistMock=()=>localStorage.setItem('eh.mock.files',JSON.stringify({selected,folder,files}));
  const state=()=>({name:selected,folder,lock:false,files:Object.keys(files)});
  pair.port1.onmessage=({data})=>{
    const m=JSON.parse(data);
    let value=true;
    switch(m.action) {
      case 'state':value=state();break;
      case 'folder':folder='Documents/EH';persistMock();value=state();break;
      case 'note':source=btoa(unescape(encodeURIComponent(note)));value={length:atob(source).length,path:'Example.md'};break;
      case 'begin':upload='';break;
      case 'chunk':upload+=m.data;break;
      case 'save':
        if(m.expected!==(files[m.name]?.digest??''))throw Error('Stale save');
        files[m.name]={digest:m.checksum,data:upload};persistMock();
        value={backup:m.dailyBackup?'backup.db':'',warning:''};break;
      case 'open':source=files[m.name].data;value={length:atob(source).length,stamp:files[m.name].digest};break;
      case 'hash':case 'fingerprint':value=files[m.name].digest;break;
      case 'part':value=btoa(atob(source).slice(m.offset,m.offset+196608));break;
      case 'remember':selected=m.name;persistMock();break;
      case 'forget':selected=folder='';persistMock();value=state();break;
      case 'close':break;
      default:throw Error('Unexpected request '+m.action);
    }
    pair.port1.postMessage(JSON.stringify({id:m.id,value}));
  };
  window.addEventListener('load',()=>window.postMessage('eh','*',[pair.port2]));
},replacementNote('2026-03-02'));
const click=(text,root=page)=>root.getByRole('button',{name:text,exact:true}).last().click();
const sheet=page.locator('.sheet').last();
const drawer=page.getByRole('dialog',{name:'Examined Human sidebar'});
const openSidebar=async()=>{
  await click('Open EH sidebar');
  await drawer.waitFor();
};
const tab=async text=>{
  await openSidebar();
  if(!['Overview','Settings','Import Markdown','All dashboards'].includes(text)){
    const navigation=drawer.locator('details').filter({has:page.locator('summary').filter({hasText:/^Dashboards$/})});
    if(await navigation.getAttribute('open')===null)await navigation.locator('summary').click();
    await click(text,navigation);
  } else await click(text,drawer);
  await drawer.waitFor({state:'hidden'});
};
const see=text=>page.getByText(text,{exact:true}).first().waitFor();
const fit=async()=>{
  const overflow=await page.evaluate(()=>[...document.querySelectorAll('main, .sheet, header, #eh-drawer[open]')].some(n=>n.scrollWidth>n.clientWidth+1));
  assert.equal(overflow,false,'horizontal overflow');
};
try{
  await page.goto(origin+'index.html');
  await see('Choose a folder');
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--text-accent').trim()),'#ff8c9c');
  await screen('welcome');
  await click('Choose a folder');await click('Create database');await click('Create in this folder');
  await page.getByRole('heading',{name:'Daily Assessment',exact:true}).waitFor();
  await see('Daily metrics');
  const currentDate=await page.evaluate(()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');});
  assert.equal(await page.getByLabel('Selected date').inputValue(),currentDate);
  await openSidebar();await see('This day so far');await see('This week so far');await fit();await screen('sidebar');
  await click('Close sidebar',drawer);await drawer.waitFor({state:'hidden'});
  await tab('Command Center');
  const commandTabs=page.locator('.examined-human-command-tabs');
  const selectEngagements=()=>commandTabs.getByRole('button',{name:/^Engagements/}).click();
  await selectEngagements();
  await click('New engagement');await sheet.getByLabel('Name',{exact:true}).fill('Practice');
  await click('Review changes');await click('Save changes');
  assert.equal(await page.getByText('Other writers are paused',{exact:true}).count(),0);
  await selectEngagements();await see('Practice');
  await click('Batch',commandTabs);
  await page.getByLabel('Batch commands',{exact:true}).fill('COMMITMENT_CREATE | Sample rule | 2025-01-01.. | Practice | daily | sql("SELECT 1")');
  await click('Review batch');await click('Save changes');await selectEngagements();await see('Practice');
  await tab('Daily Assessment');await see('Daily metrics');
  await page.getByRole('button',{name:'Add session',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Add rows',exact:true}).count(),0);
  await sheet.getByLabel('From',{exact:true}).fill('09:00');
  await sheet.getByLabel('Until',{exact:true}).fill('10:30');
  await sheet.getByLabel('Engagement',{exact:true}).fill('Practice');
  await sheet.getByLabel('Session type',{exact:true}).fill('exercise');
  await sheet.getByLabel('Notes',{exact:true}).fill('<b>literal</b>');
  await screen('entry');
  await click('Save to draft');await see(/Working draft/);await see('Validate Day');await screen('daily');
  for(const name of ['Push-up','Standing Calf Raise']){
    await click('Add exercise');
    await sheet.getByLabel('Exercise',{exact:true}).fill(name);
    await sheet.getByLabel('Reps',{exact:true}).fill('10');
    await sheet.getByLabel('Set note',{exact:true}).fill('A | B');
    await click('＋ Set',sheet);
    await sheet.getByLabel('Reps',{exact:true}).last().fill('8');
    await sheet.getByLabel('Workout session').selectOption('1');
    await click('Save to draft');
    await sheet.waitFor({state:'hidden'});
    await see(/Working draft/);
  }
  await click('Validate Day');await click('Validate');await see('Day validated');
  assert.doesNotMatch(await sheet.innerText(),/no decision/);
  await click('Done');await see(/Validated/);
  await tab('Overview');await see('01:30');await screen('recorded');
  await tab('Calendar');await see('Calendar timeline');await screen('calendar');
  const pan=page.locator('.eh-android-calendar');
  const dates=()=>pan.locator('.examined-human-day-column[data-date]').evaluateAll(nodes=>nodes.map(node=>node.dataset.date));
  const initial=await dates();assert.equal(initial.length,21);
  const x=day=>pan.locator(`.examined-human-day-column[data-date="${day}"]`).evaluate(node=>node.getBoundingClientRect().left);
  const prevX=await pan.evaluate((node,day)=>{node.scrollLeft=0;return node.querySelector(`[data-date="${day}"].examined-human-day-column`).getBoundingClientRect().left},initial[0]);
  await page.waitForFunction(old=>document.querySelector('.eh-android-calendar .examined-human-day-column')?.dataset.date<old,initial[0]);
  assert.ok(Math.abs((await x(initial[0]))-prevX)<3,'backward shift preserves the visible date');
  const earlier=await dates();assert.equal(earlier.length,21);
  for(let i=0;i<2;i++){
    const before=(await dates()).at(-1);
    await pan.evaluate(node=>{node.scrollLeft=node.scrollWidth});
    await page.waitForFunction(old=>Array.from(document.querySelectorAll('.eh-android-calendar .examined-human-day-column')).at(-1)?.dataset.date>old,before);
  }
  assert.ok((await dates()).at(-1)>initial.at(-1));
  await click('Today');
  await page.locator('.eh-android-calendar .examined-human-event').first().click();
  await see('<b>literal</b>');await click('Close',sheet);
  for(const [name,heading] of [['Nutrition','Recent nutrition days'],['Finance','Recent transactions'],['Exercise','My Muscles Today'],['Medical',/Daily observations ·/],['Engagements','Milestones'],['Commitments',/Open today.s checkoffs/]]){
    await tab(name);await see(heading);await fit();
    await page.setViewportSize({width:320,height:740});
    await fit();
    await page.setViewportSize({width:390,height:844});
    if(name==='Exercise'){
      const ranges=page.getByLabel('Date range',{exact:true});
      assert.equal(await ranges.inputValue(),'past-14-days');
      await ranges.selectOption('past-n');
      await sheet.getByLabel('Past days').fill('45');
      await click('Apply',sheet);
      await see('My Muscles Today');
      assert.equal(await ranges.inputValue(),'past-45-days');
      const figures=page.locator('.eh-exercise-muscle-figures');
      await figures.scrollIntoViewIfNeeded();
      await screen('exercise');
      for(const width of [320,390,720]){
        await page.setViewportSize({width,height:844});
        await fit();
        const sizes=await figures.locator('svg').evaluateAll(nodes=>nodes.map(node=>{
          const {width,height}=node.getBoundingClientRect();
          return [Math.round(width),Math.round(height)];
        }));
        assert.equal(sizes.length,2);
        assert.ok(sizes.every(([w,h])=>w>=120 && h>=255),'muscle maps must fill the card at '+width+'px, saw '+JSON.stringify(sizes));
        assert.ok(await figures.locator('svg').evaluateAll(nodes=>nodes.every(node=>{
          const box=node.getBBox(),view=node.viewBox.baseVal;
          return box.x>=view.x && box.y>=view.y && box.x+box.width<=view.x+view.width && box.y+box.height<=view.y+view.height;
        })),'the entire drawing fits its view box');
        const nav=page.getByRole('navigation',{name:'Workouts'});
        const ratio=await nav.evaluate(n=>n.querySelector('button').clientWidth/n.clientWidth);
        assert.ok(ratio>.9,'workout buttons use the full navigation width');
      }
      await page.setViewportSize({width:390,height:844});
      await click('Front');
      assert.equal(await figures.locator('svg:visible').count(),1);
      assert.ok((await figures.locator('svg:visible').boundingBox()).height>600);
      const chest=figures.locator('[data-muscle-group="chest"] path').first();
      await chest.tap();
      await see('Chest');
      await figures.evaluate(node=>node.closest('.eh-exercise-muscle-card').scrollIntoView());
      await screen('exercise-front');
      await click('Back');
      await figures.getByRole('group',{name:'Back muscle map'}).waitFor();
      await click('Both');
      assert.equal(await figures.locator('svg:visible').count(),2);
      await click('Edit muscle mappings');
      await sheet.getByLabel('Exercise',{exact:true}).selectOption({label:'Push-up'});
      await sheet.getByRole('heading',{name:'Push-up'}).waitFor();
      await click('Close',sheet);
      await page.getByRole('navigation',{name:'Workouts'}).getByRole('button',{name:/Practice/}).click();
      const filter=page.getByLabel('Show muscle workload for');
      await filter.selectOption({label:'Standing Calf Raise'});
      await see('Muscles targeted: Calves');
      await figures.scrollIntoViewIfNeeded();
      await screen('exercise-filter');
      const calf=page.locator('.eh-exercise-set-group').filter({hasText:'Standing Calf Raise'});
      await click('Edit muscle mappings',calf);
      await sheet.getByRole('heading',{name:'Standing Calf Raise'}).waitFor();
      assert.equal(await sheet.getByLabel('Muscle group').inputValue(),'Calves');
      await sheet.getByLabel('Muscle group').fill('Quadriceps');
      await sheet.getByLabel('Role').selectOption('stabilizer');
      await click('Save custom mapping');await click('Save',sheet);
      await see('Muscles targeted: Quadriceps');
      await see('Stabilizer · Quadriceps');
      await click('Edit muscle mappings',calf);
      assert.equal(await sheet.getByLabel('Role').inputValue(),'stabilizer');
      await click('Use bundled defaults');await click('Save',sheet);
      await see('Muscles targeted: Calves');
      await click('Refresh database');
      await see('Muscles targeted: Calves');
      await filter.selectOption({label:'Push-up'});
      await page.getByText(/^Muscles targeted: .*Pectorals/).waitFor();
      await click('Add workout');
      assert.equal(await sheet.getByLabel('Session type').inputValue(),'exercise');
      await click('Close',sheet);
      await click('Edit workout');
      assert.equal(await sheet.getByLabel('From').inputValue(),'09:00');
      assert.equal(await sheet.getByLabel('Notes').inputValue(),'<b>literal</b>');
      await click('Close',sheet);
      await click('Add exercise');
      assert.equal(await sheet.getByLabel('Workout session').inputValue(),'1');
      await sheet.getByLabel('Set type').selectOption('endurance');
      assert.equal(await sheet.getByLabel('Reps').isVisible(),false);
      await sheet.getByLabel('Distance (km)').waitFor();
      await click('Close',sheet);
      await click('Edit sets',calf);
      assert.equal(await sheet.getByLabel('Exercise',{exact:true}).inputValue(),'Standing Calf Raise');
      assert.equal(await sheet.getByLabel('Set note').first().inputValue(),'A | B');
      await sheet.getByLabel('Reps').last().fill('9');
      await screen('exercise-editor');
      const rawMode=sheet.getByLabel('Edit raw Markdown row instead');
      const rawRow=sheet.getByLabel('Raw row',{exact:true});
      await sheet.getByLabel('Reps').first().fill('');
      await rawMode.check();
      await see(/The fields could not be converted/);
      assert.match(await rawRow.inputValue(),/BWx8/);
      await rawMode.uncheck();
      await sheet.getByLabel('Reps').first().fill('10');
      await rawMode.check();
      const structured=await rawRow.inputValue();
      assert.match(structured,/BWx9/);
      await rawRow.fill(structured.replace('BWx9','BWx10'));
      await rawMode.click();
      assert.equal(await rawMode.isChecked(),true);
      await see('Save or undo your raw Markdown changes before switching back to fields.');
      await rawRow.fill(structured);
      await rawMode.uncheck();
      assert.equal(await sheet.getByLabel('Reps').last().inputValue(),'9');
      await rawMode.check();
      await click('Save change',sheet);await sheet.waitFor({state:'hidden'});
      await click('Edit sets',calf);
      await sheet.getByRole('button',{name:/Standing Calf Raise.*BWx9/}).click();
      assert.equal(await sheet.getByLabel('Reps').last().inputValue(),'9');
      await click('Close',sheet);
      await click('Close',sheet);
      await fit();
    }
    if(name==='Commitments'){
      await page.getByText('Sample rule',{exact:true}).first().waitFor();
      const portfolio=page.locator('.eh-portfolio-card').filter({hasText:'Sample rule'}).first();
      const summary=portfolio.locator(':scope > summary');if(await summary.count())await summary.click();
      const evidence=portfolio.locator('summary').filter({hasText:/^Evidence$/});if(await evidence.count())await evidence.click();
    }
    if(name==='Nutrition'){
      await screen('nutrition');
      await page.getByLabel('food entry type').first().selectOption('Snacks');
      await click('Add food');await see('Add snacks');await click('Close',sheet);
      await click('Edit food',page.locator('.examined-human-domain-toolbar-controls'));await see('Edit Snacks');await click('Close',sheet);
    }
    if(name==='Finance'){
      await click('Add transaction');await sheet.getByLabel('Account').waitFor();
      await click('Close',sheet);
    }
    if(name==='Medical'){
      assert.equal(await page.getByLabel('Date range',{exact:true}).inputValue(),'all-time');
      await page.getByLabel('daily observation entry type').selectOption('Symptoms');
      await click('Add daily observation');await sheet.getByLabel('Symptoms').waitFor();
      await click('Close',sheet);
    }
  }
  await tab('Exercise');await see('My Muscles Today');
  assert.equal(await page.getByLabel('Date range',{exact:true}).inputValue(),'past-45-days');
  await tab('Import Markdown');await page.getByText('Daily Form',{exact:true}).click();
  await see('Merge · 2026-03-02');await click('Close',sheet);
  await tab('Daily Assessment');await page.getByRole('button',{name:'Edit daily metrics'}).click();await sheet.getByLabel('Mood').fill('3');await click('Save metrics');
  await see(/Working draft/);await click('Validate Day');
  assert.equal(await sheet.getByRole('button',{name:'Replace day'}).isDisabled(),true);
  await click('Cancel');
  await tab('Settings');await see('Appearance');await fit();
  const yaml=page.getByLabel('Sidebar YAML'),defaults=await yaml.inputValue();
  await yaml.fill('version: 2');await click('Validate / Preview');await page.getByText(/Use version: 1/).waitFor();
  await click('Save preferences');
  assert.equal(await page.getByText('Preferences saved',{exact:true}).count(),0);
  await page.getByLabel('Theme',{exact:true}).selectOption('light');
  await yaml.fill(defaults.replace('This day so far','Today, my way'));
  await click('Validate / Preview');await see('Valid configuration.');await click('Save preferences');
  assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--text-accent').trim()),'#a91f33');
  await openSidebar();await drawer.getByText('Today, my way',{exact:true}).waitFor();
  await click('Close sidebar',drawer);await drawer.waitFor({state:'hidden'});
  await click('Change folder');await page.getByText('Appearance',{exact:true}).waitFor();
  await click('Change database');await sheet.getByRole('button',{name:/EH\.db.*Current database/i}).waitFor();
  await click('Create database',sheet);await sheet.getByLabel('File name').fill('Second.db');await click('Create in this folder',sheet);
  await see('Daily metrics');
  await tab('Settings');await click('Change database');await sheet.getByRole('button',{name:/Second\.db.*Current database/i}).waitFor();
  await sheet.getByRole('button',{name:/^EH\.db.*Open this database/i}).click();
  await see('Daily metrics');
  await page.reload();
  await see('Daily metrics');
  assert.equal(await page.getByRole('button',{name:'Choose a folder'}).count(),0);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('eh.mock.files')).selected),'EH.db');
  await page.getByRole('heading',{name:'Daily Assessment',exact:true}).waitFor();
  assert.equal(await page.getByLabel('Selected date').inputValue(),currentDate);
  assert.equal(await page.locator('html').getAttribute('data-theme'),'light');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--text-accent').trim()),'#a91f33');
  await openSidebar();await drawer.getByText('Today, my way',{exact:true}).waitFor();
  assert.notEqual(await drawer.locator('summary').filter({hasText:/^Dashboards$/}).locator('..').getAttribute('open'),null,'drawer restores the previously expanded dashboard section');
  await click('Close sidebar',drawer);
  await tab('Exercise');
  await page.locator('.eh-exercise-muscle-figures').scrollIntoViewIfNeeded();
  await fit();await screen('exercise-light');
  await tab('Settings');await click('Close database');
  await page.getByRole('button',{name:/^EH\.db.*Reopen database/i}).click();
  await see('Daily metrics');
  await tab('Settings');await click('Forget folder');await click('Forget folder',sheet);
  await see('Choose a folder');await page.reload();await see('Choose a folder');
  const forgotten=await page.evaluate(()=>JSON.parse(localStorage.getItem('eh.mock.files')));
  assert.equal(forgotten.selected+forgotten.folder,'');
  assert.ok(forgotten.files['EH.db']&&forgotten.files['Second.db']);
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
  console.log('Offline Chromium smoke passed: reopen, sidebar, draft, validation, Calendar, six dashboards, exercise filters, sets and mappings, Markdown preview and Forget.');
} catch(e) {
  console.error(errors,requests,await page.locator('body').innerText());await screen('failure');throw e;
} finally {await browser.close();}
