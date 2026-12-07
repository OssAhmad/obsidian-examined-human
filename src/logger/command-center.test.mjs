import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database, SQL } from '../../test-support/database.mjs';
import { persistenceVault } from '../../test-support/persistence-vault.mjs';
import { queryRows } from '../read-models/sql.ts';
const { LoggerService } = await import('./service.ts');

function fixture() {
  const db = createSchemaV1Database();
  const original = db.export();
  db.close();
  const { app, state } = persistenceVault({ original, filePath: 'Daily.md', text: 'untouched' });
  return { logger: new LoggerService(app, 'test', () => 1, () => 6), original, state };
}

const day = '2026-12-07';
const commands = [
  'ENGAGEMENT_CREATE | Practice | type=practice',
  'COMMITMENT_CREATE | Practice weekly | 2026-12-10.. | Practice | weekly | manual',
  'MEDICATION_CREATE | Example | tablet | []',
];

test('confirmed Command Center batch writes catalog rows without creating or pruning backups', async () => {
  const { logger, original, state } = fixture();
  const prior = ['20260101000000000', '20260102000000000'].map(date => '.examined-human-backups/EH.before-daily-import-' + date + '.db');
  for (const path of prior) state.backups.set(path, original.slice());
  state.failBackup = true;
  const preview = await logger.previewAdminCommands('./EH.db', commands, day);
  assert.equal(preview.databasePath, 'EH.db');
  assert.equal(state.writes, 0);
  assert.deepEqual(state.bytes, original);
  assert.deepEqual([...state.backups.keys()], prior);

  const result = await logger.applyConfirmedAdminCommands(preview);
  assert.equal(result.backupPath, null);
  assert.equal(result.backupsPruned, 0);
  assert.deepEqual([...state.backups.keys()], prior);
  for (const path of prior) assert.deepEqual(state.backups.get(path), original);
  assert.equal(state.writes, 1);
  assert.equal(state.text, 'untouched');
  const db = new SQL.Database(state.bytes);
  try {
    assert.equal(queryRows(db, 'SELECT start_date FROM engagements')[0].start_date, day);
    assert.deepEqual(queryRows(db, 'SELECT start_date, week_start FROM commitments'), [
      { start_date: '2026-12-10', week_start: 6 },
    ]);
    assert.equal(queryRows(db, 'SELECT name FROM medications')[0].name, 'Example');
    assert.deepEqual(queryRows(db, 'SELECT * FROM imported_notes'), []);
  } finally { db.close(); }
  await assert.rejects(logger.applyConfirmedAdminCommands(preview), /changed after preview/);
  assert.equal(state.writes, 1);
});

test('Command Center rejects invalid later commands and WAL conflicts before saving', async () => {
  const { logger, state, original } = fixture();
  await assert.rejects(logger.previewAdminCommands('EH.db', [commands[0], 'BOGUS'], day), /Command 2.*Unknown/);
  const preview = await logger.previewAdminCommands('EH.db', commands, day);
  await assert.rejects(logger.applyConfirmedAdminCommands({ ...preview, commands: [...commands, 'BOGUS'] }), /Command 4.*Unknown/);
  state.walSize = 100;
  await assert.rejects(logger.applyConfirmedAdminCommands(preview), /WAL/);
  assert.equal(state.writes, 0);
  assert.equal(state.backups.size, 0);
  assert.deepEqual(state.bytes, original);
});


test('Command Center confirms directly with a database preview and without a Daily Note picker', async () => {
  const { Modal } = await import('../../test-support/obsidian-stub.mjs');
  const { applyAdminCommands } = await import('../commands/command-staging.ts');
  const { logger, state } = fixture();
  const plugin = { app: {}, settings: { databasePath: 'EH.db' }, logger };
  for (const accept of [false, true]) {
    Modal.opened = null;
    const pending = applyAdminCommands({ plugin, commands });
    for (let attempt = 0; !Modal.opened && attempt < 50; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    const modal = Modal.opened;
    assert.ok(modal);
    assert.match(modal.contentEl.text(), /Apply Command Center changes/);
    assert.equal(state.writes, 0);
    if (accept) modal.contentEl.all().find(el => el.tag === 'button' && el.textContent === 'Apply to database').trigger('click');
    else modal.close();
    assert.equal(await pending, accept);
    assert.equal(state.writes, Number(accept));
    assert.equal(state.text, 'untouched');
  }
});
