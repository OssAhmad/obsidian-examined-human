import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {TestElement} from '../../test-support/obsidian-dom.mjs';
const {renderOutcome,patchRenderedCommitments}=await import('./presentation.ts');

test('manual draft changes patch existing card and glyph without redrawing unrelated rows',()=>{
  const root=new TestElement(), date='2026-11-29';
  const outcome={start:date,end:date,state:'open',recorded:false,evidence:null,progress:{evidence:[],passed:false,draft:false,manualDates:[]}};
  const record={id:1,name:'Manual',scopeNames:[],color:'#223344',outcomes:[outcome]};
  const other={...record,id:2,name:'Unrelated'};
  renderOutcome(root,record,outcome,{manualDate:date,onManual:async()=>{}});
  renderOutcome(root,other,outcome,{manualDate:date,onManual:async()=>{}});
  const [row,unrelated]=root.children;
  const glyph=row.all().find(e=>e.className.includes('eh-check-toggle'));
  const previousWindow=globalThis.window;
  globalThis.window={setTimeout:()=>1,clearTimeout:()=>{}};
  try{
    const confirmed={...outcome,progress:{...outcome.progress,passed:true,draft:true,manualDates:[date]}};
    assert.equal(patchRenderedCommitments(root,[{...record,outcomes:[confirmed]}]),1);
    assert.equal(root.children[0],row);assert.equal(root.children[1],unrelated);
    assert.equal(row.all().find(e=>e.className.includes('eh-check-toggle')),glyph);
    assert.equal(glyph.textContent,'✓');assert.equal(glyph.attributes['aria-pressed'],'true');
    assert.match(glyph.className,/eh-check-animated/);assert.match(row.className,/is-passed/);assert.match(row.text(),/Draft/);
    assert.equal(patchRenderedCommitments(root,[record]),1);
    assert.equal(glyph.textContent,'○');assert.equal(glyph.attributes['aria-pressed'],'false');assert.doesNotMatch(row.className,/is-passed/);
    assert.equal(unrelated.all().find(e=>e.className.includes('eh-check-toggle')).textContent,'○');
  }finally{globalThis.window=previousWindow;}
});

test('open non-manual commitments show neutral open until partial progress turns blue, then green when passed and red only if failed',()=>{
  const root=new TestElement(), date='2026-11-29';
  const previousWindow=globalThis.window;
  globalThis.window={setTimeout:()=>1,clearTimeout:()=>{}};
  try{
  const openUnfulfilled={start:date,end:date,state:'open',recorded:false,evidence:null,progress:{evidence:[],passed:false,draft:false,manualDates:[]}};
  const studyRecord={id:10,name:'Study',scopeNames:['Math'],color:'#223344',
    condition:{kind:'duration',compare:'>=',target:20},outcomes:[openUnfulfilled]};
  renderOutcome(root,studyRecord,openUnfulfilled,{manualDate:date});
  const studyRow=root.children[0];
  const studyGlyph=studyRow.all().find(e=>e.className.includes('eh-check-symbol'));
  assert.equal(studyGlyph.textContent,'◌');
  assert.match(studyRow.className,/is-open/);
  assert.doesNotMatch(studyRow.className,/is-in-progress|is-failed/);
  const studyPartial={...openUnfulfilled,progress:{evidence:[{predicate:{kind:'duration',compare:'>=',target:20},value:15,passed:false}],passed:false,draft:true,manualDates:[]}};
  assert.equal(patchRenderedCommitments(root,[{...studyRecord,outcomes:[studyPartial]}]),1);
  assert.equal(studyGlyph.textContent,'◔');
  assert.match(studyRow.className,/is-open.*is-in-progress/);
  assert.match(studyRow.all().find(e=>e.className.includes('eh-commitment-progress')).className,/is-progress/);
  const studyPassed={...openUnfulfilled,progress:{evidence:[{predicate:{kind:'duration',compare:'>=',target:20},value:25,passed:true}],passed:true,draft:true,manualDates:[]}};
  assert.equal(patchRenderedCommitments(root,[{...studyRecord,outcomes:[studyPassed]}]),1);
  assert.equal(studyGlyph.textContent,'✓');
  assert.match(studyRow.className,/is-passed/);
  assert.doesNotMatch(studyRow.className,/is-in-progress/);

  const compoundRecord={id:11,name:'Check+Study',scopeNames:['Math'],color:'#223344',
    condition:{kind:'and',left:{kind:'manual'},right:{kind:'duration',compare:'>=',target:20}},outcomes:[openUnfulfilled]};
  renderOutcome(root,compoundRecord,openUnfulfilled,{manualDate:date,onManual:async()=>{}});
  const compoundRow=root.children[1];
  const compoundGlyph=compoundRow.all().find(e=>e.className.includes('eh-check-toggle'));
  assert.equal(compoundGlyph.textContent,'○');
  const checkedOnly={...openUnfulfilled,progress:{evidence:[{predicate:{kind:'manual'},value:1,passed:true},{predicate:{kind:'duration',compare:'>=',target:20},value:0,passed:false}],passed:false,draft:true,manualDates:[date]}};
  assert.equal(patchRenderedCommitments(root,[{...compoundRecord,outcomes:[checkedOnly]}]),1);
  assert.equal(compoundGlyph.textContent,'◉');
  assert.match(compoundRow.className,/is-open.*is-in-progress/);
  const bothDone={...openUnfulfilled,progress:{...checkedOnly.progress,passed:true}};
  assert.equal(patchRenderedCommitments(root,[{...compoundRecord,outcomes:[bothDone]}]),1);
  assert.equal(compoundGlyph.textContent,'✓');
  assert.match(compoundRow.className,/is-passed/);

  const closedFailed={start:'2026-11-28',end:'2026-11-28',state:'failed',recorded:false,evidence:null};
  renderOutcome(root,compoundRecord,closedFailed,{manualDate:date});
  const closedRow=root.children[2];
  assert.equal(closedRow.all().find(e=>e.className.includes('eh-check-symbol')).textContent,'✕');
  assert.match(closedRow.className,/is-failed/);
  }finally{globalThis.window=previousWindow;}
});

test('EH-0103 labels Diet metrics and draws distinct Calories limit and Protein progress bars', () => {
  const root = new TestElement(), date = '2026-11-29';
  const evidence = [
    { predicate: { kind:'fact', field:'nutrition.calories', compare:'<', target:2000 }, value:1000, passed:true },
    { predicate: { kind:'fact', field:'nutrition.protein', compare:'>=', target:100 }, value:75, passed:false },
  ];
  const outcome = { start:date, end:date, state:'open', recorded:false, evidence:null, progress:{ evidence, passed:false, draft:true } };
  renderOutcome(root, { id:1, name:'Diet', scopeNames:[], outcomes:[outcome] }, outcome, { compact:true });
  assert.match(root.text(), /Calories/);
  assert.match(root.text(), /Protein/);
  assert.doesNotMatch(root.text(), /nutrition\./);
  const bars = root.all().filter(e => e.className.includes('eh-commitment-progress-fill'));
  assert.equal(bars.length, 2);
  assert.equal(bars[0].style.width, '50%');
  assert.equal(bars[1].style.width, '75%');
  assert.ok(root.all().some(e => e.className.includes('eh-calorie-limit-progress')));
});

test('finance and exercise bars show the result of each numeric rule including zero and negative targets', () => {
  const date = '2026-11-29';
  const evidence = [
    {predicate:{kind:'exercise',metric:'reps',exercise:'Squat',compare:'>=',target:20},value:12,passed:false},
    {predicate:{kind:'exercise',metric:'sets',compare:'>=',target:4},value:4,passed:true},
    {predicate:{kind:'money',direction:'outflow',currency:'USD',compare:'<=',target:100},value:100,passed:true},
    {predicate:{kind:'money',direction:'outflow',currency:'USD',compare:'<=',target:100},value:120,passed:false},
    {predicate:{kind:'money',direction:'outflow',currency:'USD',compare:'<=',target:0},value:0,passed:true},
    {predicate:{kind:'money',direction:'net',currency:'USD',compare:'>=',target:-50},value:-80,passed:false},
  ];
  for (const compact of [false,true]) {
    const root = new TestElement();
    const outcome = { start:date, end:date,state:'open',recorded:false,evidence:null,progress:{evidence,passed:false,draft:true} };
    renderOutcome(root, {id:1,name:'Draft goals',scopeNames:[],outcomes:[outcome]}, outcome, {compact});
    assert.match(root.text(), /Squat/);
    const tracks = root.all().filter(e => e.className.split(' ').includes('eh-commitment-progress'));
    assert.equal(tracks.length, 6);
    assert.deepEqual(tracks.map(e => e.children[0].style.width), ['60%','100%','100%','100%','100%','100%']);
    assert.deepEqual(tracks.map(e => e.className.split(' ').pop()), ['is-progress','is-met','is-met','is-unmet','is-met','is-pending']);
    assert.match(root.text(), /Draft/);
  }
});

test('EH-0103 occurrence breakdown does not add overlapping time or double count shared servings', async () => {
  const { renderOccurrenceBreakdown } = await import('./evidence-presentation.ts');
  const root = new TestElement(), date = '2026-11-29';
  const base = { date, engagementId:1, engagementName:'Parent', start:480, end:540, includedStart:480, includedEnd:540, sessionType:null };
  const shared = { ...base, id:'stored:1' };
  const child = { ...base, id:'stored:2', engagementId:2, engagementName:'Child', start:510, end:570, includedStart:510, includedEnd:570 };
  const oats = { id:'stored:10', food:'Oats', date, grams:100, meal:'breakfast' };
  renderOccurrenceBreakdown(root, [
    { predicate:{kind:'duration',compare:'>=',target:60},value:90,passed:true,sessions:[shared,child] },
    { predicate:{kind:'duration',compare:'<=',target:120},value:60,passed:true,sessions:[shared] },
    { predicate:{kind:'fact',field:'nutrition.calories',compare:'<',target:450},value:400,passed:true,servings:[{...oats,value:400}] },
    { predicate:{kind:'fact',field:'nutrition.calories',compare:'>',target:350},value:400,passed:true,servings:[{...oats,value:400}] },
    { predicate:{kind:'fact',field:'nutrition.protein',compare:'>',target:10},value:15,passed:true,servings:[{...oats,value:15}] },
  ]);
  assert.match(root.text(), /Engagement times overlap/);
  assert.match(root.text(), /Oats.*Calories: 400 kcal.*Protein: 15 g/);
  assert.doesNotMatch(root.text(), /800 kcal/);
  for (const foldout of root.all().filter(e => e.tag==='details')) { foldout.open=true; foldout.trigger('toggle'); }
  assert.equal(root.all().filter(e => e.tag==='li').length, 3);
  assert.match(root.text(), /breakfast.*100 g.*Calories: 400 kcal.*Protein: 15 g/);
});
