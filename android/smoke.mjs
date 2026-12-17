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
  if(!['app.js','worker.js','analysis.js','index.html','app.css','notices.txt'].includes(name))return route.abort();
  return route.fulfill({path:fileURLToPath(new URL('./build/assets/'+name,import.meta.url))});
});
await page.addInitScript(note=>{
  const pair=new MessageChannel();
  const saved=JSON.parse(localStorage.getItem('eh.mock.files')??'{}');
  let selected=saved.selected??'',folder=saved.folder??'',upload='',source='';
  const files=saved.files??{},coachSaved=saved.coach??{},privacy=saved.privacy??{secure:false,hideNames:false};
  const persistMock=()=>localStorage.setItem('eh.mock.files',JSON.stringify({selected,folder,files,coach:coachSaved,privacy}));
  const state=()=>({name:selected,folder,lock:false,secure:privacy.secure,hideNames:privacy.hideNames,files:Object.keys(files)});
  // Mirrors CoachHost.kt: the host owns coach choice and nudge settings, merged over its defaults.
  const nudgeDefaults={enabled:false,voice:'rotate',maxPerDay:1,quiet:{start:'22:00',end:'08:00'},
    evening:{on:true,time:'20:30',days:[0,1,2,3,4,5,6],guard:['examined']},rescue:{on:false,time:'09:30'},weekly:{on:false,day:0,time:'18:00'}};
  const coach=()=>({coach:coachSaved.coach??'marcus',nudges:{...nudgeDefaults,...coachSaved.nudges},
    status:{paused:false,ignored:0,permission:'granted',lastNudge:null}});
  // agent: the coach's provider, scripted by the test. notes: Markdown notes saved next to the database.
  window.__eh={snapshots:[],previews:[],agent:{keys:{},replies:[],requests:[]},notes:[]};
  // Android serves offered bytes once at transfer/<token>; the mock answers the page's fetch the same way.
  const offered=new Map();
  const offer=text=>{const token=String(Math.random()).slice(2);offered.set(token,text);return token;};
  const fetchPage=window.fetch.bind(window);
  window.fetch=async(input,init)=>{
    const url=String(input instanceof Request?input.url:input);
    const token=/\/transfer\/([^/?#]+)$/.exec(new URL(url,location.href).pathname)?.[1];
    if(!token)return fetchPage(input,init);
    const text=offered.get(token);offered.delete(token);
    if(text===undefined)return new Response('',{status:404});
    return new Response(Uint8Array.from(text,c=>c.charCodeAt(0)));
  };
  pair.port1.onmessage=({data})=>{
    // Save chunks arrive as raw Base64 strings, in order, without replies.
    if(data.startsWith('chunk:')){upload+=atob(data.slice(6));return;}
    const m=JSON.parse(data);
    let value=true;
    try{switch(m.action) {
      case 'state':value=state();break;
      case 'folder':folder='Documents/EH';persistMock();value=state();break;
      case 'note':source=btoa(unescape(encodeURIComponent(note)));value={length:atob(source).length,path:'Example.md',token:offer(atob(source))};break;
      case 'begin':upload='';break;
      case 'save':
        if(window.__eh.failSave){window.__eh.failSave=false;throw Error('Simulated storage failure');}
        if(m.expected!==(files[m.name]?.digest??''))throw Error('Stale save');
        if(upload.length!==m.length&&m.length!==undefined)throw Error('Incomplete save.');
        files[m.name]={digest:m.checksum,data:btoa(upload)};persistMock();
        value={backup:m.dailyBackup?'backup.db':'',warning:'',stamp:m.checksum};break;
      case 'open':source=files[m.name].data;value={length:atob(source).length,stamp:files[m.name].digest,token:offer(atob(source))};break;
      case 'hash':case 'fingerprint':value=files[m.name].digest;break;
      case 'part':value=btoa(atob(source).slice(m.offset,m.offset+196608));break;
      case 'remember':selected=m.name;persistMock();break;
      case 'forget':selected=folder='';persistMock();value=state();break;
      case 'close':break;
      case 'secure':privacy.secure=!privacy.secure;persistMock();value=privacy.secure;break;
      case 'hide-names':privacy.hideNames=!privacy.hideNames;persistMock();value=privacy.hideNames;break;
      case 'coach':case 'coach-permission':value=coach();break;
      case 'coach-launch':value=null;break;
      case 'coach-set':
        if(m.coach)coachSaved.coach=m.coach;
        if(m.nudges)coachSaved.nudges=m.nudges;
        persistMock();value=coach();break;
      case 'coach-snapshot':
        if(m.snapshot?.version!==1||!Array.isArray(m.snapshot.validated))throw Error('Unsupported snapshot.');
        window.__eh.snapshots.push(m.snapshot);break;
      case 'coach-test':window.__eh.previews.push(m.kind);break;
      // Mirrors CoachAgent.kt: keys stay native, and the page learns only which addresses have one.
      case 'agent-state':value={keys:window.__eh.agent.keys};break;
      case 'agent-key':window.__eh.agent.keys[m.baseUrl]='test';value={keys:window.__eh.agent.keys};break;
      case 'agent-forget':
        if(m.baseUrl)delete window.__eh.agent.keys[m.baseUrl];else window.__eh.agent.keys={};
        value={keys:window.__eh.agent.keys};break;
      case 'agent-cancel':break;
      case 'agent-send':{
        // Each scripted reply is a list of SSE payloads, streamed by number before the final status.
        const agent=window.__eh.agent;
        agent.requests.push({url:m.url,dialect:m.dialect,sse:m.sse,body:JSON.parse(m.body)});
        const reply=agent.replies.shift();
        if(!reply){value={status:500,body:'No scripted reply.'};break;}
        for(const data of reply)pair.port1.postMessage(JSON.stringify({stream:m.stream,data}));
        value={status:200};break;
      }
      case 'note-save':
        if(window.__eh.notes.some(note=>note.fileName===m.fileName))throw Error('A file with that name already exists.');
        window.__eh.notes.push({fileName:m.fileName,text:m.text});value={name:m.fileName+'.md'};break;
      default:throw Error('Unexpected request '+m.action);
    }}catch(error){pair.port1.postMessage(JSON.stringify({id:m.id,error:error.message}));return;}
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
// Dashboards offer quick range chips (aria-pressed) plus a list for every other range.
const moreRanges=()=>page.getByLabel('More date ranges',{exact:true});
const rangeChip=name=>page.getByRole('group',{name:'Date range'}).getByRole('button',{name,exact:true,pressed:true}).waitFor();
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
  // A new database opens on today's Daily Assessment. The coach waits in the corner.
  const home=()=>page.getByRole('heading',{name:'Daily Assessment',exact:true}).waitFor();
  await home();await see('Daily metrics');
  const fab=name=>page.getByRole('button',{name:'A thought from '+name,exact:true});
  await fab('Marcus').click();
  const thought=page.getByRole('dialog',{name:'Marcus Aurelius'});
  await thought.waitFor();
  await page.waitForFunction(()=>(document.querySelector('.coach-pop-line')?.getAttribute('aria-label')??'').length>20);
  const first=await page.locator('.coach-pop-line').getAttribute('aria-label');
  await click('Another thought',thought);
  await page.waitForFunction(text=>document.querySelector('.coach-pop-line')?.getAttribute('aria-label')!==text,first);
  await fit();await screen('coach-thought');
  await click('Streaks and guides',thought);
  await page.getByRole('heading',{name:'Practice',exact:true}).waitFor();
  assert.equal(await fab('Marcus').isVisible(),false,'the floating coach hides on Practice');
  await see('Your coach');await fit();await screen('practice');
  await page.getByRole('button',{name:'Ask Marcus for another thought'}).waitFor();
  await click('Seneca, The Statesman');await page.getByRole('button',{name:'Seneca, The Statesman',pressed:true}).waitFor();
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('eh.mock.files')).coach.coach),'seneca');
  await click('Examine today');
  await home();await see('Daily metrics');
  await fab('Seneca').waitFor();
  const currentDate=await page.evaluate(()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');});
  assert.equal(await page.getByLabel('Selected date').inputValue(),currentDate);
  // Daily's week strip: seven days, the open one marked; arrows move a week and Today comes back.
  const strip=page.locator('.day-strip');
  assert.equal(await strip.locator('.ds-day').count(),7);
  assert.equal(await strip.locator('.ds-day[aria-current=date]').count(),1);
  await strip.getByRole('button',{name:'Previous week',exact:true}).click();
  await page.waitForFunction(day=>document.querySelector('[aria-label="Selected date"]')?.value<day,currentDate);
  await screen('daily-week');
  await page.locator('.day-strip').getByRole('button',{name:'Today',exact:true}).click();
  await page.waitForFunction(day=>document.querySelector('[aria-label="Selected date"]')?.value===day,currentDate);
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
  // The coach. Plain navigation runs on the device; logging asks for a key in Settings, then saves to the
  // day in focus through the draft writer, with Undo. The provider is scripted: one tool call per message.
  const yesterday=await page.evaluate(()=>{const d=new Date();d.setDate(d.getDate()-1);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');});
  const coachPop=page.locator('#coach-pop');
  const say=async text=>{
    if(await fab('Seneca').getAttribute('aria-expanded')!=='true')await fab('Seneca').click();
    await coachPop.getByLabel('Message the coach',{exact:true}).fill(text);
    await coachPop.getByRole('button',{name:'Send',exact:true}).click();
  };
  const sent=()=>page.evaluate(()=>window.__eh.agent.requests);
  const shownDay=day=>page.waitForFunction(value=>document.querySelector('[aria-label="Selected date"]')?.value===value,day);
  await say('open daily for yesterday');
  await page.getByRole('heading',{name:'Daily Assessment',exact:true}).waitFor();await shownDay(yesterday);
  await say('practice 7 to 8, read chapter 3');
  await coachPop.locator('.coach-error').getByText(/Settings → Coach/).waitFor();
  assert.equal((await sent()).length,0,'without a key nothing is sent');
  await click('Open Settings',coachPop);
  await click('Add API key');await see('On · Key for api.deepseek.com ends in test.');await fit();await screen('coach-settings');
  await say('open daily for yesterday');await shownDay(yesterday);
  const toolCall=(name,args)=>[
    JSON.stringify({choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,id:'call_1',type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]}),
    JSON.stringify({choices:[{index:0,delta:{},finish_reason:'tool_calls'}],usage:{prompt_tokens:1200,completion_tokens:40}}),'[DONE]'];
  await page.evaluate(reply=>window.__eh.agent.replies.push(reply),toolCall('log_session',{engagement:'practice',start:'7',end:'8',notes:'read chapter 3'}));
  await say('practice 7 to 8, read chapter 3');
  const savedBlock=coachPop.locator('.coach-saved').last();
  await savedBlock.waitFor();
  assert.match(await savedBlock.innerText(),/Practice/);
  const [coachRequest,...more]=await sent();
  assert.equal(more.length,0,'a reply whose saves all succeeded needs no second model call');
  assert.equal(coachRequest.url,'https://api.deepseek.com/chat/completions');
  assert.ok(coachRequest.body.tools.some(tool=>tool.function.name==='log_session'));
  assert.ok(coachRequest.body.messages.some(message=>message.role==='user'&&String(message.content).includes('practice 7 to 8')));
  await page.waitForFunction(()=>document.querySelector('#shell main')?.textContent.includes('read chapter 3'));
  await fit();await screen('coach-saved');
  await click('Undo',savedBlock);
  await coachPop.locator('.coach-saved.is-undone').waitFor();
  await page.waitForFunction(()=>!document.querySelector('#shell main')?.textContent.includes('read chapter 3'));
  assert.equal((await sent()).length,1,'Undo needs no model call');
  // Opening a screen folds the panel away.
  await say('open daily for today');await shownDay(currentDate);await coachPop.waitFor({state:'hidden'});
  await tab('Daily Assessment');await see('Daily metrics');
  assert.equal(await page.getByLabel('Selected date').inputValue(),currentDate);
  await page.getByRole('button',{name:'Add session',exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'Add rows',exact:true}).count(),0);
  await sheet.getByLabel('From',{exact:true}).fill('09:00');
  await sheet.getByLabel('Until',{exact:true}).fill('10:30');
  // Catalog names come from an inline picker under the field, not a floating datalist.
  const engagement=sheet.getByLabel('Engagement',{exact:true});
  await engagement.fill('rac');
  const picks=sheet.getByRole('listbox');
  await picks.getByRole('option',{name:'Practice'}).waitFor();
  assert.equal(await picks.locator('b').first().innerText(),'rac');
  assert.equal(await page.locator('datalist').count(),0);
  await screen('picker');
  await picks.getByRole('option',{name:'Practice'}).click();
  assert.equal(await engagement.inputValue(),'Practice');
  assert.equal(await engagement.getAttribute('aria-expanded'),'false');
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Session type','choosing moves on to the next empty field');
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
  // A failed background save returns to the saved state and names what was not saved.
  // Settled: the redraw is done (a held frame clears aria-busy) and its queued save has finished.
  await page.waitForFunction(()=>!document.querySelector('#shell main [aria-busy=true]')&&document.getElementById('toast')?.dataset.state!=='busy');
  const before=await page.evaluate(()=>JSON.parse(localStorage.getItem('eh.mock.files')).files);
  await page.evaluate(()=>{window.__eh.failSave=true;});
  await page.getByRole('button',{name:'Edit daily metrics'}).click();
  await sheet.getByLabel('Mood').fill('4');
  await click('Save metrics');
  await page.getByRole('dialog',{name:'Change not saved'}).waitFor();
  await see('Simulated storage failure');await see(/Daily metrics · mood: 4/);
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('eh.mock.files')).files),before);
  await click('Done');
  await click('Validate Day');await click('Validate');await see('Day validated');
  assert.doesNotMatch(await sheet.innerText(),/no decision|mood/i);
  await click('Done');await see(/Validated/);
  await tab('Overview');await see('01:30');await screen('recorded');
  // Custom dashboards: pasted eh-analysis code renders with the plugin's renderer and saves as a note.
  await tab('All dashboards');await page.getByRole('button',{name:/^Custom dashboards/}).click();
  await see('Nothing to show yet.');
  await page.getByLabel('Dashboard code',{exact:true}).fill(['render: table','title: Minutes by engagement','---',
    'SELECT e.name AS engagement, SUM(s.duration_minutes) AS minutes FROM sessions s JOIN engagements e ON e.id = s.engagement_id GROUP BY e.name'].join('\n'));
  await click('Show dashboard');
  const customBlock=page.locator('.eh-custom-block');
  await customBlock.getByText('Minutes by engagement',{exact:true}).waitFor();
  await customBlock.getByText('Practice',{exact:true}).waitFor();
  await fit();await screen('custom-dashboard');
  await click('Save as note…');await click('Save next to the database',sheet);
  await see(/Saved EH Dashboard .*\.md next to the database/);
  const [note]=await page.evaluate(()=>window.__eh.notes);
  assert.match(note.text,/^```eh-analysis\nrender: table\n[\s\S]*\n```\n$/);
  await tab('Calendar');
  const pan=page.locator('.eh-cal');
  await pan.locator('.examined-human-day-column').first().waitFor();
  await page.waitForTimeout(250);
  // One scroller fills the screen under the app bar: day names stay on top and the hour column is slim.
  const layout=await page.evaluate(()=>{
    const cal=document.querySelector('.eh-cal'),main=document.querySelector('main');
    const header=cal.querySelector('.examined-human-day-header'),gutter=cal.querySelector('.examined-human-hour-gutter');
    cal.scrollTop+=200;
    return {fills:Math.abs(cal.getBoundingClientRect().height-main.clientHeight)<2,mainScrolls:main.scrollHeight>main.clientHeight+1,
      sticky:getComputedStyle(header).position,gutter:gutter.getBoundingClientRect().width,
      headerTop:Math.round(header.getBoundingClientRect().top-cal.getBoundingClientRect().top)};
  });
  assert.deepEqual(layout,{fills:true,mainScrolls:false,sticky:'sticky',gutter:32,headerTop:0});
  assert.equal(await page.locator('.day-strip').count(),0,'the calendar keeps its date controls in the app bar');
  await screen('calendar');
  const titleButton=page.locator('header button.eh-cal-title');
  assert.match(await titleButton.innerText(),/^[A-Z][a-z]+/);
  // Three days fit the screen; the sheet switches to one day and back.
  const visibleDays=()=>pan.evaluate(cal=>{const w=cal.querySelector('.examined-human-day-column').getBoundingClientRect().width;return Math.round((cal.clientWidth-32)/w);});
  assert.equal(await visibleDays(),3);
  await titleButton.click();await sheet.getByRole('group',{name:'Days on screen'}).waitFor();
  await screen('calendar-sheet');
  await click('Day',sheet);await page.waitForFunction(()=>document.querySelector('.eh-cal')?.classList.contains('days-1'));
  assert.equal(await visibleDays(),1);
  await titleButton.click();await click('3 days',sheet);await page.waitForFunction(()=>document.querySelector('.eh-cal')?.classList.contains('days-3'));
  // Tapping an empty hour opens the session form at that time.
  const slot=await pan.evaluate(cal=>{
    const column=cal.querySelectorAll('.examined-human-day-column')[Math.round(cal.scrollLeft/cal.querySelector('.examined-human-day-column').getBoundingClientRect().width)+1];
    cal.scrollTop=14*60*0.78-120;
    const box=column.getBoundingClientRect();
    return {x:box.left+box.width/2,y:box.top+14*60*0.78+0.78*20};
  });
  await page.mouse.click(slot.x,slot.y);
  await sheet.getByLabel('From',{exact:true}).waitFor();
  assert.equal(await sheet.getByLabel('From',{exact:true}).inputValue(),'14:15');
  assert.equal(await sheet.getByLabel('Until',{exact:true}).inputValue(),'15:15');
  await click('Close',sheet);
  const dates=()=>pan.locator('.examined-human-day-column[data-date]').evaluateAll(nodes=>nodes.map(node=>node.dataset.date));
  const initial=await dates();assert.equal(initial.length,21);
  const x=day=>pan.locator(`.examined-human-day-column[data-date="${day}"]`).evaluate(node=>node.getBoundingClientRect().left);
  const prevX=await pan.evaluate((node,day)=>{node.scrollLeft=0;return node.querySelector(`[data-date="${day}"].examined-human-day-column`).getBoundingClientRect().left},initial[0]);
  await page.waitForFunction(old=>document.querySelector('.eh-cal .examined-human-day-column')?.dataset.date<old,initial[0]);
  assert.ok(Math.abs((await x(initial[0]))-prevX)<3,'backward shift preserves the visible date');
  const earlier=await dates();assert.equal(earlier.length,21);
  for(let i=0;i<2;i++){
    const before=(await dates()).at(-1);
    await pan.evaluate(node=>{node.scrollLeft=node.scrollWidth});
    await page.waitForFunction(old=>Array.from(document.querySelectorAll('.eh-cal .examined-human-day-column')).at(-1)?.dataset.date>old,before);
  }
  assert.ok((await dates()).at(-1)>initial.at(-1));
  await page.getByRole('button',{name:'Go to today',exact:true}).click();
  await page.waitForFunction(()=>{const cal=document.querySelector('.eh-cal');const today=cal?.querySelector('.examined-human-day-column--today');
    if(!today)return false;const x=today.getBoundingClientRect().left-cal.getBoundingClientRect().left;return x>=32&&x<cal.clientWidth;});
  await page.locator('.eh-cal .examined-human-event').first().click();
  await see('<b>literal</b>');await click('Close',sheet);
  for(const [name,heading] of [['Nutrition','Recent nutrition days'],['Finance','Recent transactions'],['Exercise','My Muscles Today'],['Medical',/Daily observations ·/],['Engagements','Milestones'],['Commitments',/Open today.s checkoffs/]]){
    await tab(name);await see(heading);await fit();
    await page.setViewportSize({width:320,height:740});
    await fit();
    await page.setViewportSize({width:390,height:844});
    if(name==='Exercise'){
      await rangeChip('Past 14 days');
      await moreRanges().selectOption('past-n');
      await sheet.getByLabel('Past days').fill('45');
      await click('Apply',sheet);
      await see('My Muscles Today');
      assert.equal(await moreRanges().inputValue(),'past-45-days');
      await page.getByRole('button',{name:'Past 30 days',exact:true}).click();
      await rangeChip('Past 30 days');assert.equal(await moreRanges().inputValue(),'more');
      await moreRanges().selectOption('past-n');await sheet.getByLabel('Past days').fill('45');await click('Apply',sheet);
      await see('My Muscles Today');assert.equal(await moreRanges().inputValue(),'past-45-days');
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
      await rangeChip('All time');
      await page.getByLabel('daily observation entry type').selectOption('Symptoms');
      await click('Add daily observation');await sheet.getByLabel('Symptoms').waitFor();
      await click('Close',sheet);
    }
  }
  await tab('Exercise');await see('My Muscles Today');
  assert.equal(await moreRanges().inputValue(),'past-45-days');
  await tab('Import Markdown');await page.getByText('Daily Form',{exact:true}).click();
  await see('Merge · 2026-03-02');await click('Close',sheet);
  await tab('Daily Assessment');await page.getByRole('button',{name:'Edit daily metrics'}).click();await sheet.getByLabel('Mood').fill('3');await click('Save metrics');
  await see(/Working draft/);await click('Validate Day');
  assert.equal(await sheet.getByRole('button',{name:'Replace day'}).isDisabled(),true);
  await click('Cancel');
  await tab('Settings');await see('Appearance');await fit();
  // Privacy options are opt-in: both start off and switch either way immediately.
  for(const name of ['Block screenshots','Hide names outside the app']){
    const option=state=>page.getByRole('button',{name:new RegExp('^'+name+'.*'+state)});
    await option('Off').waitFor();await option('Off').click();await option('On').waitFor();
    await option('On').click();await option('Off').waitFor();
  }
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('eh.mock.files')).privacy),{secure:false,hideNames:false});
  // Nudges are reachable from Settings too, and start off.
  await page.getByRole('button',{name:/^Nudges.*Off\. Nothing will ping you/}).click();
  const nudgeSheet=page.getByRole('dialog',{name:'Nudges'});await nudgeSheet.getByText('Allow nudges').waitFor();
  await nudgeSheet.getByRole('button',{name:'Close'}).click();await nudgeSheet.waitFor({state:'detached'});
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
  await home();
  await tab('Settings');await click('Change database');await sheet.getByRole('button',{name:/Second\.db.*Current database/i}).waitFor();
  await sheet.getByRole('button',{name:/^EH\.db.*Open this database/i}).click();
  await home();
  await page.reload();
  await home();await fab('Seneca').waitFor();
  assert.equal(await page.getByRole('button',{name:'Choose a folder'}).count(),0);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('eh.mock.files')).selected),'EH.db');
  await page.waitForFunction(()=>window.__eh.snapshots.length>0);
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
  await home();
  await tab('Settings');await page.getByRole('button',{name:/^Block screenshots.*Off/}).click();
  await page.getByRole('button',{name:/^Block screenshots.*On/}).waitFor();
  await click('Forget folder');await click('Forget folder',sheet);
  await see('Choose a folder');
  // With no database open, a person can still allow screenshots again.
  await page.getByRole('button',{name:/^Block screenshots.*Tap to allow/}).click();
  await page.getByRole('button',{name:/^Block screenshots/}).waitFor({state:'detached'});
  await page.reload();await see('Choose a folder');
  const forgotten=await page.evaluate(()=>JSON.parse(localStorage.getItem('eh.mock.files')));
  assert.equal(forgotten.selected+forgotten.folder,'');
  assert.ok(forgotten.files['EH.db']&&forgotten.files['Second.db']);
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
  console.log('Offline Chromium smoke passed: reopen, sidebar, the coach (local commands, key setup, a scripted save and Undo), draft, validation, Calendar, six dashboards, Custom dashboards, exercise filters, sets and mappings, Markdown preview and Forget.');
} catch(e) {
  console.error(errors,requests,await page.locator('body').innerText());await screen('failure');throw e;
} finally {await browser.close();}
