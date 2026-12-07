import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertSafeWriteFailures, persistenceVault } from '../../test-support/persistence-vault.mjs';
import { replacementDatabase, replacementInput } from '../../test-support/daily-reimport.mjs';
import { SQL } from '../../test-support/database.mjs';
import { writeHistoricalDailyNote } from './daily-note.ts';
import { queryRows } from '../read-models/sql.ts';

const { LoggerService } = await import('./service.ts');

function harness(retention = 0) {
  const db = replacementDatabase();
  const input = replacementInput();
  writeHistoricalDailyNote(db, input);
  const original = db.export();
  db.close();
  const { app, state } = persistenceVault({ original, filePath: input.filePath, text: input.sourceText.replace('original workout', 'replacement workout') });
  const service = new LoggerService(app, 'test', () => retention);
  const request = { ...input, databasePath: 'EH.db', sourceText: state.text, replaceExisting: true };
  return { service, request, state, original };
}

test('guarded replacement requires a reviewed snapshot, backs up exact old bytes, and serializes duplicate attempts', async () => {
  const { service, request, state, original } = harness();
  await assert.rejects(service.importHistoricalDaily(request), /Preview and confirm/);
  assert.equal(state.writes, 0);
  const preview = await service.inspectDaily(request);
  assert.equal(preview.ready, true, preview.errors.join('\n'));
  assert.equal(preview.replacement.records.sessions, 2);
  assert.deepEqual(state.bytes, original);
  const confirmed = { ...request, expectedDatabaseChecksum: preview.databaseChecksum };
  const results = await Promise.allSettled([service.importHistoricalDaily(confirmed), service.importHistoricalDaily(confirmed)]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[0].value.replaced, true);
  assert.equal(results[1].status, 'rejected');
  assert.match(results[1].reason.message, /database changed after preview/);
  assert.equal(state.writes, 1);
  assert.equal(state.backups.size, 1);
  assert.deepEqual([...state.backups.values()][0], original);
  const db = new SQL.Database(state.bytes);
  try {
    assert.equal(queryRows(db, 'SELECT * FROM sessions').length, 2);
    assert.equal(queryRows(db, 'SELECT * FROM transactions').length, 1);
    assert.equal(queryRows(db, 'SELECT * FROM imported_notes').length, 1);
    assert.equal(queryRows(db, "SELECT notes FROM sessions WHERE start_time = '07:00'")[0].notes, 'replacement workout');
  } finally { db.close(); }
});

test('database edits, note edits, WAL, and backup failure all refuse replacement without writing', async () => {
  for (const failure of ['database', 'source', 'wal', 'backup', 'source-during-backup', 'database-during-backup', 'wal-during-backup']) {
    const { service, request, state, original } = harness();
    const preview = await service.inspectDaily(request);
    let expected = original;
    const editDatabase = () => {
      const db = new SQL.Database(state.bytes);
      db.run("UPDATE daily_metrics SET notes = 'external change'");
      state.bytes = db.export();
      expected = state.bytes.slice();
      db.close();
    };
    if (failure === 'database') editDatabase();
    if (failure === 'source') state.text += '\nchanged';
    if (failure === 'wal') state.walSize = 100;
    if (failure === 'backup') state.failBackup = true;
    if (failure === 'source-during-backup') state.onBackup = () => { state.text += '\nchanged'; };
    if (failure === 'database-during-backup') state.onBackup = editDatabase;
    if (failure === 'wal-during-backup') state.onBackup = () => { state.walSize = 100; };
    await assert.rejects(service.importHistoricalDaily({ ...request, expectedDatabaseChecksum: preview.databaseChecksum }));
    assert.equal(state.writes, 0, failure);
    assert.deepEqual(state.bytes, expected, failure);
  }
});

test('Daily import preserves the file on uncertain writes and blocks unsound backups', async () => {
  await assertSafeWriteFailures(harness, (service, request) => service.inspectDaily(request),
    (service, request) => service.importHistoricalDaily(request));
});

test('unverified creation leaves the file in place, including when a WAL appears', async () => {
  for (const failure of ['changed', 'unreadable', 'wal']) {
    const { app, state } = persistenceVault({ filePath: 'Journal/example.md' });
    const service = new LoggerService(app, 'test');
    let afterWrite;
    state.onWrite = () => {
      if (failure === 'changed') state.bytes = Uint8Array.of(1, 2, 3);
      if (failure === 'unreadable') state.failRead = true;
      if (failure === 'wal') state.walSize = 100;
      afterWrite = state.bytes.slice();
    };
    await assert.rejects(service.createDatabase('EH.db'), /creation could not be verified/);
    assert.equal(state.writes, 1);
    assert.equal(state.trashes, 0);
    assert.deepEqual(state.bytes, afterWrite);
    if (failure === 'wal') assert.equal(state.reads, 0);
  }
});


test('only Daily backups consume the Daily import retention allowance', async () => {
  const { service, request, state, original } = harness(1);
  const oldDaily = '.examined-human-backups/EH.before-daily-import-20260101000000000.db';
  const legacy = '.examined-human-backups/EH.before-command-center-20260102000000000.db';
  state.backups.set(oldDaily, original.slice());
  state.backups.set(legacy, original.slice());
  const preview = await service.inspectDaily(request);
  const result = await service.importHistoricalDaily({ ...request, expectedDatabaseChecksum: preview.databaseChecksum });
  assert.equal(result.backupsPruned, 1);
  assert.deepEqual([...state.backups.keys()], [legacy, result.backupPath]);
  assert.deepEqual(state.backups.get(result.backupPath), original);
});
