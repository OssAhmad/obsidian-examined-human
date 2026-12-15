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
  let selected='',folder='',upload='',source='',file='',digest='';
  const state=()=>({name:selected,folder,lock:false,files:file?[selected]:[]});
  pair.port1.onmessage=({data})=>{
    const m=JSON.parse(data);
    let value=true;
    switch(m.action) {
      case 'state':value=state();break;
      case 'folder':folder='Documents/EH';value=state();break;
      case 'note':source=btoa(unescape(encodeURIComponent(note)));value={length:atob(source).length,path:'Example.md'};break;
      case 'begin':upload='';break;
      case 'chunk':upload+=m.data;break;
      case 'save':
        if(m.expected!==digest)throw Error('Stale save');
        digest=m.checksum;file=upload;selected=m.name;
        value={backup:m.dailyBackup?'backup.db':'',warning:''};break;
      case 'open':source=file;value={length:atob(file).length,stamp:digest};break;
      case 'hash':case 'fingerprint':value=digest;break;
      case 'part':value=btoa(atob(source).slice(m.offset,m.offset+196608));break;
      case 'remember':case 'close':break;
      default:throw Error('Unexpected request '+m.action);
    }
    pair.port1.postMessage(JSON.stringify({id:m.id,value}));
  };
  window.addEventListener('load',()=>window.postMessage('eh','*',[pair.port2]));
},replacementNote('2026-03-02'));
const click=(text,root=page)=>root.getByRole('button',{name:text,exact:true}).last().click();
const sheet=page.locator('.sheet').last();
const tab=text=>click(text,page.locator('nav'));
const see=text=>page.getByText(text,{exact:true}).first().waitFor();
const fit=async()=>{
  const overflow=await page.evaluate(()=>[...document.querySelectorAll('main, .sheet, nav, header')].some(n=>n.scrollWidth>n.clientWidth+1));
  assert.equal(overflow,false,'horizontal overflow');
};
try{
  await page.goto(origin+'index.html');
  await see('Choose a folder');await screen('welcome');
  await click('Choose a folder');await click('Create database');await click('Create in this folder');
  await see('Recorded today · 0 sessions');await screen('home');await fit();
  await page.getByText('Set up an engagement').click();
  await click('New engagement');await sheet.getByLabel('Name',{exact:true}).fill('Practice');
  await click('Review changes');await click('Save changes');await click('Other writers are paused');
  await see('Practice');
  await page.getByText('Batch commands and taxonomy').click();
  await page.locator('textarea').fill('COMMITMENT_CREATE | Sample rule | 2025-01-01.. | Practice | daily | sql("SELECT 1")');
  await click('Review commands');await click('Save changes');await see('Practice');
  await tab('Daily');await see('Daily metrics');
  await page.locator('section').filter({has:page.getByText('Sessions',{exact:true})}).getByRole('button',{name:'Add',exact:true}).click();
  await sheet.getByLabel('From',{exact:true}).fill('09:00');
  await sheet.getByLabel('Until',{exact:true}).fill('10:30');
  await sheet.getByLabel('Engagement',{exact:true}).fill('Practice');
  await sheet.getByLabel('Notes',{exact:true}).fill('<b>literal</b>');
  await screen('entry');
  await click('Save to draft');await see('Working draft');await see('Validate day');await screen('daily');
  await click('Validate day');await click('Validate');await see('Day validated');
  assert.doesNotMatch(await sheet.innerText(),/no decision/);
  await click('Done');await see('Validated');
  await tab('Home');await see('01:30');await screen('recorded');
  await tab('Calendar');await see('Week view');await screen('calendar');await page.locator('.segment').first().click();
  await see('<b>literal</b>');await click('Close',sheet);
  for(const [name,heading] of [['Nutrition','Daily averages'],['Finance','Period flow'],['Exercise','Training'],['Medical','Daily observations'],['Engagements','Milestones'],['Commitments','Open today’s checkoffs']]){
    await tab('Reports');await page.getByText(name,{exact:true}).click();await see(heading);await fit();
    if(name==='Commitments'){
      await page.getByText('Sample rule').click();
      await page.locator('summary').filter({hasText:'Periods'}).click();await see('passed');
    }
    if(name==='Nutrition')await screen('nutrition');
  }
  await tab('More');await page.getByText('Import Markdown').click();await page.getByText('Daily Form',{exact:true}).click();
  await see('Merge · 2026-03-02');await click('Close',sheet);
  await tab('Daily');await click('Edit');await sheet.getByLabel('Mood').fill('3');await click('Save metrics');
  await see('Working draft');await click('Validate day');
  assert.equal(await sheet.getByRole('button',{name:'Replace day'}).isDisabled(),true);
  await click('Cancel');
  await tab('More');await page.getByText('Settings',{exact:true}).click();await see('Appearance');await fit();
  await click('Close database');await see('Reopen database');
  assert.equal(await page.getByText('Practice',{exact:true}).count(),0);
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
  console.log('Offline Chromium smoke passed: create, catalog review, draft, validation, calendar, six reports, Markdown preview and close.');
} catch(e) {
  console.error(errors,requests,await page.locator('body').innerText());await screen('failure');throw e;
} finally {await browser.close();}
