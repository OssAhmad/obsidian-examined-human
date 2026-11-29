import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSidebarConfiguration} from './config.ts';
test('default sidebar preserves foldable activity/navigation and lifetime last',()=>{
  const sections=parseSidebarConfiguration('','2026-11-29',6);
  assert.deepEqual(sections.map(s=>s.id),['today','week','dashboards','life']);
  assert.ok(sections.slice(0,3).every(s=>s.collapsed&&!s.bare));
  assert.ok(sections[3].bare);
});
test('custom sidebar supports bounded historical and future ranges, raw SQL, and rejects invalid configurations',()=>{
  const config=`version: 1
sections:
  - id: custom
    title: Custom
    blocks:
      - type: commitments
        range: 2026-11-20..2026-11-24
        engagement: Math
        recursive: false
      - type: analysis
        render: metric
        sql: SELECT 1 AS value
`;
  const [section]=parseSidebarConfiguration(config,'2026-11-29',6);
  assert.equal(section.blocks[0].activeOnly,false);
  assert.equal(section.blocks[0].recursive,false);
  assert.equal(section.blocks[1].spec.sql,'SELECT 1 AS value');
  assert.throws(()=>parseSidebarConfiguration(config.replace('commitments','bad'),'2026-11-29',6),/Unknown sidebar block/);
});
