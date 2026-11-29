import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database } from '../../test-support/database.mjs';
import { parseAnalysis, resolveDateRange } from './spec.ts';
import { runAnalysisQuery } from './query.ts';
import { categoricalData, hierarchyData, matrixData, metricColumns } from './data-model.ts';
import { colorKeys, mappedColor, rowColorResolver, hexAlpha } from './appearance.ts';

const today = '2026-11-29';
const spec = (source) => parseAnalysis(source, today, 6);
test('raw SQL and YAML options, civil date presets, and bound scalar parameters', () => {
  assert.equal(spec('SELECT 1').render,'table');
  assert.deepEqual(resolveDateRange('this-week', today, 6), {from:'2026-11-28',to:'2026-12-04'});
  assert.deepEqual(resolveDateRange('last-month', '2024-03-01'), {from:'2024-02-01',to:'2024-02-29'});
  assert.deepEqual(resolveDateRange('past-7-days', today), {from:'2026-11-23',to:today});
  const input = spec('render: bar\nrange: this-week\nparams:\n  name: Mathematics\n---\nSELECT :name, :from, :to;');
  assert.deepEqual(input.params,{':today':today, ':from':'2026-11-28', ':to':'2026-12-04', ':name':'Mathematics'});
  assert.throws(()=>spec('render: bar\nunknown: true\n---\nSELECT 1'),/Unknown analysis option/);
  assert.throws(()=>spec('range: today\nfrom: 2026-11-29\n---\nSELECT 1'),/not both/);
  assert.throws(()=>spec('render: bar\nparams:\n  today: wrong\n---\nSELECT 1'),/reserved/);
});
test('real SQLite executes joins, CTEs, window functions, schema introspection and parameters without mutation', () => {
  const db=createSchemaV1Database();
  try {
    db.run("INSERT INTO engagements(name,type_id) SELECT 'Math',id FROM engagement_types WHERE code='course'");
    db.run("INSERT INTO sessions(engagement_id,date,duration_minutes) VALUES(1,'2026-11-28',30),(1,'2026-11-29',90)");
    const before=db.export();
    const result=runAnalysisQuery(db,spec("range: this-week\n---\nWITH hours AS (SELECT date, SUM(duration_minutes) AS minutes FROM sessions WHERE date BETWEEN :from AND :to GROUP BY date) SELECT date, minutes, SUM(minutes) OVER (ORDER BY date) AS total FROM hours ORDER BY date;"));
    assert.deepEqual(result.rows,[['2026-11-28',30,30],['2026-11-29',90,120]]);
    assert.deepEqual(runAnalysisQuery(db,spec("SELECT name FROM engagements WHERE id=1 -- trailing comment")).rows,[['Math']]);
    assert.deepEqual(runAnalysisQuery(db,spec("SELECT ';' AS punctuation; -- comment")).rows,[[';']]);
    assert.ok(runAnalysisQuery(db,spec("SELECT name FROM pragma_table_info('sessions')")).rows.some(([name])=>name==='duration_minutes'));
    assert.throws(()=>runAnalysisQuery(db,spec("DELETE FROM sessions")),/read-only/);
    assert.throws(()=>runAnalysisQuery(db,spec('SELECT 1; SELECT 2')),/read-only/);
    assert.throws(()=>db.run("DELETE FROM sessions"),/readonly/i);
    assert.deepEqual(db.export(),before);
  } finally {db.close();}
});
test('query results have bounded rows and cells', () => {
  const db=createSchemaV1Database();
  try {
    const r=runAnalysisQuery(db,spec('WITH RECURSIVE nums(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM nums WHERE n<6000) SELECT n FROM nums'));
    assert.equal(r.rows.length,5000);assert.equal(r.truncated,true);
    assert.throws(()=>runAnalysisQuery(db,spec("SELECT printf('%*s',100001,'x')")),/text limit/);
  } finally {db.close();}
});
test('render models preserve nulls, distinguish series, and validate chart, heatmap and hierarchy structure',()=> {
  const r={columns:['day','minutes','kind'],rows:[['Mon',30,'work'],['Tue',null,'work'],['Mon',60,'study']],truncated:false};
  assert.deepEqual(categoricalData(r,spec('render: stacked\nx: day\ny: minutes\nseries: kind\n---\nSELECT 1')), {
    categories:['Mon','Tue'],series:[{label:'work',values:[30,null]},{label:'study',values:[60,null]}]
  });
  const matrix={columns:['x','y','v'],rows:[['A','B',5],['C','B',null]],truncated:false};
  assert.deepEqual(matrixData(matrix,spec('render: heatmap\n---\nSELECT 1')).points,[{x:0,y:0,value:5},{x:1,y:0,value:null}]);
  const tree={columns:['id','parent_id','name'],rows:[[1,null,'Math'],[2,1,'Algebra']],truncated:false};
  assert.deepEqual(hierarchyData(tree,spec('render: tree\n---\nSELECT 1')).edges,[{source:'1',target:'2'}]);
  assert.throws(()=>hierarchyData({...tree,rows:[[1,2,'A'],[2,1,'B']]},spec('render: tree\n---\nSELECT 1')),/cycle/);
});

test('metric cards infer an unambiguous text label and numeric value, but explicit roles win',()=>{
  const pair={columns:['label','minutes'],rows:[['Logged work',539]],truncated:false};
  assert.deepEqual(metricColumns(pair,{}),{label:0,value:1});
  assert.deepEqual(metricColumns({...pair,rows:[['No records',null]]},{}),{label:0,value:1});
  assert.deepEqual(metricColumns(pair,{value:'label'}),{label:null,value:0});
  assert.deepEqual(metricColumns({columns:['minutes','label'],rows:[[539,'Logged work']],truncated:false},{label:'label'}),{label:1,value:0});
  assert.deepEqual(metricColumns({columns:['first','second'],rows:[[42,99]],truncated:false},{}),{label:null,value:0});
});

test('inline presentation colors are checked hex values, with SQL row color overriding label mappings and defaults',()=>{
  const options=spec('render: commitments\nlabel: name\nstatus: status\ncolor: "#123456"\nbackground: "#202A36"\ntext_color: "#E6EDF3"\ncolor_column: tint\ncolors:\n  passed: "#22C55E"\n  Failed: "#EF4444"\n---\nSELECT 1');
  const result={columns:['name','status','tint'],rows:[['A','Passed',null],['B','Failed','#ABCDEF'],['C','Open',null]],truncated:false};
  const resolver=rowColorResolver(result,options);
  assert.deepEqual(result.rows.map(row=>resolver(row,colorKeys(row,result,options))),['#22C55E','#ABCDEF','#123456']);
  assert.equal(mappedColor(options,['FAILED']),'#EF4444');
  assert.equal(options.background,'#202A36');assert.equal(options.text_color,'#E6EDF3');
  assert.equal(hexAlpha('#123456',0.5),'rgba(18,52,86,0.5)');
  assert.throws(()=>spec('color: red\n---\nSELECT 1'),/quoted #RRGGBB/);
  assert.throws(()=>spec('colors:\n  passed: "url(bad)"\n---\nSELECT 1'),/quoted #RRGGBB/);
  assert.throws(()=>rowColorResolver({...result,rows:[['A','Passed','red']]},options),/quoted #RRGGBB/);
  assert.throws(()=>rowColorResolver(result,{...options,color_column:'unknown'}),/valid color column/i);
});
