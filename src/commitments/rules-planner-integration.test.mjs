import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database } from '../../test-support/database.mjs';
import { splitAdminFields } from '../logger/admin/named-fields.ts';
import { applyAdminEvents } from '../logger/admin/command-handlers.ts';
import { queryCommitmentOccurrences } from '../read-models/commitment-occurrences.ts';
import { evaluateClosingCommitments } from './evaluation.ts';
import { projectCommitments } from './projection.ts';

test('batch-defined fixed plans and global session evidence coexist without counting plans as facts', () => {
  const db = createSchemaV1Database();
  try {
    db.run(`INSERT INTO engagements (name,type_id) SELECT 'Linear Algebra',id FROM engagement_types WHERE code='course';
      INSERT INTO engagements (name,type_id) SELECT 'Other Course',id FROM engagement_types WHERE code='course';`);
    const from = '2026-12-07', through = '2026-12-13';
    const commands = [
      'SESSION_TYPE_ADD | distraction | Distraction',
      'COMMITMENT_CREATE | Math target | 2026-12-07.. | Linear Algebra | weekly | sessions.duration >= 12h | fixed_slots=Mon 09:00-10:00, Wed 09:00-10:00, Fri 09:00-10:00',
      'COMMITMENT_CREATE | Global cap | 2026-12-07.. | Linear Algebra | daily | sessions.duration(session_type="distraction", scope=all) < 35m',
      'COMMITMENT_CREATE | Typed floor | 2026-12-07.. | Linear Algebra | daily | sessions.duration(session_type="distraction") >= 1h',
    ].map(raw => {
      const [command, ...args] = splitAdminFields(raw);
      return { raw, command, args };
    });
    const errors = [];
    applyAdminEvents(db, commands, from, errors, 1);
    assert.deepEqual(errors, []);
    const defs = queryCommitmentOccurrences(db, from, through, from);
    const plan = projectCommitments(defs, [{id:1,name:'Linear Algebra',type:'course'}, {id:2,name:'Other Course',type:'course'}], [], {
      from, through, today:from, now:8*60, earliest:8*60, latest:18*60,
    });
    assert.ok(plan.events.length > 3);
    assert.ok(plan.events.every(event => event.title === 'Math target' && event.planningSource === 'commitment'));
    assert.equal(plan.events.reduce((sum, event) => sum + event.durationMinutes, 0), 720);
    for (const date of ['2026-12-07','2026-12-09','2026-12-11']) {
      assert.ok(plan.events.some(event => event.date === date && event.startMinutes === 540 && event.endMinutes === 600));
    }
    assert.equal(db.exec('SELECT COUNT(*) FROM sessions')[0].values[0][0], 0);
    db.run("INSERT INTO imported_notes(note_date,file_name,file_path) VALUES (?,'test.md','test.md')", [through]);
    db.run(`INSERT INTO sessions(engagement_id,session_type_id,date,start_time,end_time,duration_minutes)
      SELECT 2,id,?,'09:00','09:40',40 FROM session_types WHERE code='distraction'`, [through]);
    const results = new Map(evaluateClosingCommitments(db, through).map(result => [result.name, result]));
    assert.equal(results.get('Math target').evidence[0].value, 0);
    assert.equal(results.get('Global cap').evidence[0].value, 40);
    assert.equal(results.get('Global cap').passed, false);
    assert.equal(results.get('Typed floor').evidence[0].value, 0);
  } finally {
    db.close();
  }
});
