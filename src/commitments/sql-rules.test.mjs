import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database } from '../../test-support/database.mjs';
import { runAnalysisQuery } from '../analytics/query.ts';
import { queryRows } from '../read-models/sql.ts';
import { formatConditionSyntax, parseCondition } from './conditions.ts';
import { createCommitment, evaluateClosingCommitments } from './domain.ts';
import { runSqlRuleBatch } from './sql-rules.ts';

const date = '2026-12-06';
const q = sql => ({ sql, date });

test('Advanced SQL round-trips multiline queries through the command grammar and is standalone', () => {
  const predicate = { kind: 'sql', sql: `SELECT CASE WHEN ('a' || 'b') = 'ab' THEN 1 ELSE 0 END
-- deliberate comment` };
  const formatted = formatConditionSyntax(predicate);
  assert(!formatted.includes('|'));
  assert(!formatted.includes('\n'));
  assert.deepEqual(parseCondition(formatted), predicate);
  assert.throws(() => parseCondition(formatted + ' AND manual'), /whole condition/);
  assert.throws(() => parseCondition('sql("UPDATE engagements SET name = 0")'), /read-only/);
});

test('Advanced SQL binds the selected date, reads other engagements, and distinguishes outcomes', async () => {
  const db = createSchemaV1Database();
  try {
    db.run(`INSERT INTO engagements(name,type_id) SELECT 'Filed here',id FROM engagement_types WHERE code='course';
            INSERT INTO engagements(name,type_id) SELECT 'Actual evidence',id FROM engagement_types WHERE code='course';
            INSERT INTO sessions(engagement_id,date,start_time,end_time,duration_minutes)
              SELECT id,'2026-12-06','08:00','09:00',60 FROM engagements WHERE name='Actual evidence';`);
    const rules = [
      "SELECT SUM(duration_minutes) >= 60 FROM sessions WHERE date BETWEEN date(:evaluation_date, '-6 days') AND :evaluation_date",
      'SELECT 0',
      'SELECT NULL',
      'SELECT 1 WHERE 0',
      'SELECT 2',
      'SELECT 1, 0',
      'SELECT 1 UNION ALL SELECT 1',
      'SELECT 1 FROM missing_data',
      'SELECT 1; SELECT 0',
    ].map(q);
    let invalidated = 0;
    const replies = await runSqlRuleBatch({
      async query(_path, query) { return runAnalysisQuery(db, query); },
      invalidate() { invalidated++; },
    }, rules);
    assert.deepEqual(replies.map(result => result.status), ['pass', 'fail', 'no-data', 'no-data', 'invalid', 'invalid', 'invalid', 'error', 'error']);
    assert.equal(invalidated, 1);
    assert.equal(queryRows(db, 'SELECT name FROM engagements').length, 2);
    assert.throws(() => db.run("UPDATE engagements SET name='changed'"), /readonly database/);
  } finally { db.close(); }
});

test('Late query results are discarded, a terminated worker can restart, and exhausted batch work is not started', async () => {
  let clock = 0, calls = 0, invalidations = 0;
  const replies = await runSqlRuleBatch({
    async query() {
      calls++;
      clock += calls === 1 ? 2_001 : 1_999;
      return { columns: ['value'], rows: [[1]], truncated: false };
    },
    invalidate() { invalidations++; },
  }, Array.from({ length: 7 }, () => q('SELECT 1')), () => clock);
  assert.deepEqual(replies.map(result => result.status), ['timeout', 'pass', 'pass', 'pass', 'pass', 'timeout', 'timeout']);
  assert.equal(calls, 6);
  assert.equal(invalidations, 3);
});

test('Only valid worker decisions persist on closing import; replacement can become unevaluated', () => {
  const db = createSchemaV1Database();
  try {
    db.run("INSERT INTO engagements(name,type_id) SELECT 'Filed',id FROM engagement_types WHERE code='course'");
    const id = createCommitment(db, ['SQL commitment', date + '..', 'Filed', 'daily', 'sql("SELECT 1")'], 1);
    assert.deepEqual(evaluateClosingCommitments(db, date), []);
    const store = status => evaluateClosingCommitments(db, date, 'USD', new Map([[id, { status }]]));
    assert.equal(store('pass')[0].passed, true);
    assert.equal(store('fail')[0].passed, false);
    assert.equal(queryRows(db, 'SELECT passed FROM commitment_results')[0].passed, 0);
    assert.deepEqual(store('no-data'), []);
    assert.deepEqual(store('invalid'), []);
    assert.deepEqual(store('timeout'), []);
    assert.deepEqual(queryRows(db, 'SELECT passed FROM commitment_results'), []);
  } finally { db.close(); }
});
