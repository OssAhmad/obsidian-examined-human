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

test('non-checkable unfulfilled open commitments show red cross until passed; compound checks use filled circle',()=>{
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
  assert.equal(studyGlyph.textContent,'✕');
  assert.match(studyRow.className,/is-failed/);
  const studyPassed={...openUnfulfilled,progress:{evidence:[],passed:true,draft:true,manualDates:[]}};
  assert.equal(patchRenderedCommitments(root,[{...studyRecord,outcomes:[studyPassed]}]),1);
  assert.equal(studyGlyph.textContent,'✓');
  assert.match(studyRow.className,/is-passed/);

  const compoundRecord={id:11,name:'Check+Study',scopeNames:['Math'],color:'#223344',
    condition:{kind:'and',left:{kind:'manual'},right:{kind:'duration',compare:'>=',target:20}},outcomes:[openUnfulfilled]};
  renderOutcome(root,compoundRecord,openUnfulfilled,{manualDate:date,onManual:async()=>{}});
  const compoundRow=root.children[1];
  const compoundGlyph=compoundRow.all().find(e=>e.className.includes('eh-check-toggle'));
  assert.equal(compoundGlyph.textContent,'○');
  const checkedOnly={...openUnfulfilled,progress:{evidence:[{predicate:{kind:'manual'},value:1,passed:true},{predicate:{kind:'duration',compare:'>=',target:20},value:0,passed:false}],passed:false,draft:true,manualDates:[date]}};
  assert.equal(patchRenderedCommitments(root,[{...compoundRecord,outcomes:[checkedOnly]}]),1);
  assert.equal(compoundGlyph.textContent,'◉');
  assert.match(compoundRow.className,/is-open/);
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
