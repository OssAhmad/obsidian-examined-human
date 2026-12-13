import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
import { Modal } from '../../test-support/obsidian-stub.mjs';
import { createSchemaV1Database } from '../../test-support/database.mjs';
import { splitAdminFields, formatNamedCommand } from '../forms/command-fields.ts';
import { applyAdminEvents } from '../logger/admin/command-handlers.ts';
import { parseCondition, formatConditionSyntax, describeConditionPlain } from '../commitments/conditions.ts';
import { queryCommandCatalog } from '../read-models/command-catalog.ts';
import {
  buildCommitmentCommand,
  extractConditionClauses,
  serializeClauseDraft,
} from './commitment-command.ts';
const { renderCommitmentCommands } = await import('./CommitmentCommandForms.ts');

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

test('Commitment Command Center renders readable rules, Set update/Discontinuation/Set succession, color picker, and clause builder', async () => {
  const compound = parseCondition('nutrition.calories < 1850 AND nutrition.protein > 65');
  assert.equal(formatConditionSyntax(compound), 'nutrition.calories < 1850 AND nutrition.protein > 65');
  assert.match(describeConditionPlain(compound), /Calories < 1850 kcal AND Protein > 65 g/);
  const extracted = extractConditionClauses(compound);
  assert.equal(extracted?.operator, 'and');
  assert.equal(extracted?.clauses.length, 2);
  assert.equal(serializeClauseDraft(extracted.clauses[0]), 'nutrition.calories < 1850');

  const db = createSchemaV1Database();
  const prevCreateEl = globalThis.createEl;
  const prevCreateSpan = globalThis.createSpan;
  globalThis.createEl = (tag, options) => new TestElement(tag, options);
  globalThis.createSpan = (options) => new TestElement('span', options);
  try {
    const run = raw => {
      const [command, ...args] = splitAdminFields(raw);
      const errors = [];
      applyAdminEvents(db, [{ command, args, raw }], '2026-01-01', errors);
      assert.deepEqual(errors, []);
    };
    run(formatNamedCommand('ENGAGEMENT_CREATE', 'Nutrition and Dietary Practices', new Map([['type', 'course'], ['status', 'active']])));
    run(buildCommitmentCommand('create', {
      name: 'Diet',
      lifetime: '2026-01-01..',
      scope: 'Nutrition and Dietary Practices',
      schedule: 'daily',
      condition: 'nutrition.calories < 1850 AND nutrition.protein > 65',
      emoji: '🥗',
    }));
    const catalog = queryCommandCatalog(db);
    const host = new TestElement();
    const plugin = { app: {}, settings: { firstDayOfWeek: 6 } };
    renderCommitmentCommands(host, plugin, catalog, async () => {});

    const text = host.text();
    assert.ok(!text.includes('{"kind":'), 'commitment cards never display raw JSON AST');
    assert.match(text, /Calories < 1850 kcal AND Protein > 65 g/);
    const buttons = host.all().filter(el => el.tag === 'button').map(el => el.textContent);
    assert.ok(buttons.includes('Set update'));
    assert.ok(buttons.includes('Discontinuation'));
    assert.ok(buttons.includes('Set succession'));

    // Open Set update on an active commitment: locked rules show readable summary + Switch to Set succession, plus HEX color picker.
    const updateBtn = host.all().find(el => el.tag === 'button' && el.textContent === 'Set update');
    updateBtn.trigger('click');
    const updateModal = Modal.opened;
    assert.ok(updateModal);
    assert.match(updateModal.contentEl.text(), /Active rules locked/);
    const colorPicker = updateModal.contentEl.all().find(el => el.tag === 'input' && el.type === 'color');
    assert.ok(colorPicker, 'HEX color picker input exists in Set update modal');
    const switchBtn = updateModal.contentEl.all().find(el => el.tag === 'button' && el.textContent === 'Switch to Set succession');
    assert.ok(switchBtn);
    switchBtn.trigger('click');

    const succModal = Modal.opened;
    assert.match(succModal.contentEl.text(), /Set succession · Diet/);
    assert.match(succModal.contentEl.text(), /Calories < 1850 kcal AND Protein > 65 g/);
    assert.ok(!succModal.contentEl.text().includes('{"kind":'), 'Set succession condition editor prefills readable DSL rather than JSON');
    succModal.close();
  } finally {
    globalThis.createEl = prevCreateEl;
    globalThis.createSpan = prevCreateSpan;
    db.close();
  }
});

test('EH-0155: graphical condition model round-trips typed and global evidence', () => {
  const text = 'sessions.duration(session_type="study", scope=all) < 35m @ 09:00-10:00';
  const condition = parseCondition(text);
  assert.equal(serializeClauseDraft(extractConditionClauses(condition).clauses[0]), text);
  assert.equal(formatConditionSyntax(condition), text);
  assert.match(describeConditionPlain(condition), /of type "study" across all engagements/);
  assert.throws(() => parseCondition('sessions.duration(scope=elsewhere) < 35m'), /scope must be linked or all/);
  assert.throws(() => parseCondition('sessions.duration(session_type="study", session_type="work") < 35m'), /Duplicate field/);
  assert.throws(() => parseCondition('sessions.duration(engagement_type="course") < 35m'), /Unknown session predicate option/);
  const compound = 'manual AND (sessions.distinct_days(session_type="study") >= 2 OR sessions.count(session_type="a,) and b", scope=all) >= 3)';
  assert.deepEqual(parseCondition(formatConditionSyntax(parseCondition(compound))), parseCondition(compound));
});

test('exercise metrics and a quoted exercise name round-trip in the rule builder', () => {
  for (const text of ['exercise.reps("Squat AND Press") >= 30', 'exercise.sets <= 5', 'exercise.duration >= 1.5',
    'exercise.distance >= 6', 'exercise.volume > 0']) {
    const condition = parseCondition(text);
    assert.equal(formatConditionSyntax(condition), text);
    assert.equal(serializeClauseDraft(extractConditionClauses(condition).clauses[0]), text);
  }
  assert.throws(() => parseCondition('exercise.reps >= 0.5'), /whole-number/);
});

test('weekly graphical commands preserve fixed slots through create, edit, and succession', () => {
  const values = { name: 'Weekly math', lifetime: '2026-01-02..', scope: 'Math', schedule: 'weekly',
    condition: 'sessions.duration >= 12h', fixed_slots: 'Mon 09:00-10:00, Wed 14:00-15:00' };
  const creation = splitAdminFields(buildCommitmentCommand('create', values));
  assert.equal(creation.at(-1), 'fixed_slots="Mon 09:00-10:00, Wed 14:00-15:00"');
  assert.match(buildCommitmentCommand('supersede', { ...values, inherit: 'true' }, 1), /fixed_slots=.*Mon 09:00-10:00/);
  assert.match(buildCommitmentCommand('update', { fixed_slots: 'null' }, 1), /fixed_slots=null/);
  assert.throws(() => buildCommitmentCommand('create', { ...values, schedule: 'daily' }), /weekly linked session-duration rule/);
});
