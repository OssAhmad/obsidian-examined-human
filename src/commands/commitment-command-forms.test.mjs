import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database } from '../../test-support/database.mjs';
import { splitAdminFields, formatNamedCommand } from '../forms/command-fields.ts';
import { applyAdminEvents } from '../logger/admin/command-handlers.ts';
import { queryCommandCatalog } from '../read-models/command-catalog.ts';
const { buildCommitmentCommand } = await import('./CommitmentCommandForms.ts');

test('Command Center command builders cover all commitment lifecycle operations and supported creation options', () => {
  const db = createSchemaV1Database();
  try {
    const execute = raw => {
      const [command, ...args] = splitAdminFields(raw);
      const errors = [];
      applyAdminEvents(db, [{ command, args, raw }], '2026-01-01', errors);
      assert.deepEqual(errors, []);
    };
    execute(formatNamedCommand('ENGAGEMENT_CREATE', 'Math', new Map([['type', 'course'], ['status', 'active'], ['color', '#abcdef'], ['emoji', '📐'], ['linked_note_path', 'Math.md']])));
    const common = { lifetime: '2026-01-02..', scope: 'recursive(Math)', schedule: 'daily', condition: 'sessions.duration >= 20m',
      week_start: 'Sat', planned_start: '09:00', planned_end: '10:00', color: '#abcdef', emoji: '📐', notes: 'review | practice', streak_enabled: 'false' };
    execute(buildCommitmentCommand('create', { ...common, name: 'Daily math' }));
    const old = queryCommandCatalog(db).commitmentDefinitions[0];
    assert.equal(old.name, 'Daily math');
    assert.equal(old.streakEnabled, false);
    assert.equal(old.notes, 'review | practice');
    assert.equal(old.weekStart, 6);
    execute(buildCommitmentCommand('update', { notes: 'Updated | note', color: 'null' }, old.id));
    const afterUpdate = queryCommandCatalog(db).commitmentDefinitions[0];
    assert.equal(afterUpdate.color, null);
    assert.equal(afterUpdate.notes, 'Updated | note');
    assert.deepEqual(afterUpdate.condition, old.condition);
    execute(buildCommitmentCommand('supersede', { ...common, name: 'Weekly math', lifetime: '2026-02-01..', schedule: 'weekly', inherit: 'true' }, old.id));
    const afterSuccessor = queryCommandCatalog(db).commitmentDefinitions;
    assert.equal(afterSuccessor[0].successor, afterSuccessor[1].id);
    execute(buildCommitmentCommand('discontinue', { date: '2026-03-01' }, afterSuccessor[1].id));
    assert.equal(queryCommandCatalog(db).commitmentDefinitions[1].discontinued, '2026-03-01');
    assert.equal(queryCommandCatalog(db).engagements[0].linkedNotePath, 'Math.md');
    assert.throws(() => buildCommitmentCommand('update', {}, old.id), /at least one/);
  } finally { db.close(); }
});
