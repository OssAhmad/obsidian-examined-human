import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
const { InlineAnalysis } = await import('./inline-analysis.ts');
const { renderAnalysis } = await import('./render.ts');
const { parseAnalysis } = await import('./spec.ts');

test('inline SQL blocks render once, retain output on notification, refresh explicitly and dispose subscriptions', async () => {
  globalThis.window = { requestAnimationFrame: fn => fn() };
  const root = new TestElement();
  let refresh, changed, calls = 0, releases = 0;
  const plugin = {
    settings: {databasePath:'test.db', firstDayOfWeek:1},
    watchSourceUpdates(callback, paths) {
      assert.equal(paths(), null, 'analysis never subscribes to draft notes');
      changed=callback; return ()=>releases++;
    },
    registerInlineRefresh(callback) { refresh=callback; return ()=>releases++; },
    refreshViews: async()=>refresh(),
  };
  const client = { query: async()=>({columns:['total'],rows:[[++calls]],truncated:false}) };
  const block = new InlineAnalysis(root, plugin, 'render: metric\n---\nSELECT 1', client);
  block.onload();
  await Promise.resolve(); await Promise.resolve();
  assert.equal(calls,1);
  const heading=root.all().find(el=>el.tag==='h3');
  const content=root.all().find(el=>el.className==='eh-inline-content');
  assert.match(content.text(),/total\n1/);
  content.scrollTop=80;
  const card=content.children[0];
  changed('Database changed');
  assert.equal(calls,1); assert.equal(content.children[0],card);
  assert.match(root.text(),/Database changed/);
  await plugin.refreshViews();
  assert.equal(calls,2); assert.equal(root.all().find(el=>el.tag==='h3'),heading);
  assert.match(content.text(),/total\n2/);
  assert.equal(content.scrollTop,80);
  block.onunload(); assert.equal(releases,2);
});

test('commitment cards and table rows render the configured color accents',()=>{
  const result={columns:['name','status'],rows:[['Example A','Passed'],['Example B','Failed'],['Example C','Open']],truncated:false};
  const root=new TestElement();
  const options=parseAnalysis('render: commitments\ncolors:\n  Passed: "#119955"\n---\nSELECT 1','2026-11-29');
  renderAnalysis(root,result,options);
  const cards=root.children[0].children;
  assert.match(cards[0].className,/eh-analysis-colored-card/);
  assert.match(cards[1].className,/eh-analysis-colored-card/);
  assert.doesNotMatch(cards[2].className,/eh-analysis-colored-card/);
  const table=new TestElement();
  renderAnalysis(table,result,{...options,render:'table',status:'status'});
  const rows=table.all().filter(el=>el.tag==='tr');
  assert.match(rows[1].className,/eh-analysis-colored-row/);
  assert.doesNotMatch(rows[2].className,/eh-analysis-colored-row/);
});
