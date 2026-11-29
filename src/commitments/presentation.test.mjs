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
