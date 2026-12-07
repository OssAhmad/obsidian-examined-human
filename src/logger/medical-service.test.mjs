import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { persistenceVault } from '../../test-support/persistence-vault.mjs';
import { createSchemaV1Database, SQL } from '../../test-support/database.mjs';
import { writeHealthCatalog, writeMedicalForm } from './medical.ts';
import { queryRows } from '../read-models/sql.ts';
const { LoggerService } = await import('./service.ts');

function harness(retention = 0) {
  const db=createSchemaV1Database();
  writeHealthCatalog(db,{ kind:'measurement',name:'Finding',unit:'',valueType:'text',aliases:[] });
  const sourceText='#### EH Medical Form\nreport: Example\nperformed:\nreported:\nsource:\n##### Measurements\nENTRIES:\nFinding | Old finding | Original notes\n##### Procedures\nENTRIES:\nnone\n#### END';
  const input={ sourceText,filePath:'Medical/example.md',sourceChecksum:'old',pluginVersion:'test' };
  writeMedicalForm(db,input);
  const original=db.export(); db.close();
  const { app, state } = persistenceVault({ original, filePath: input.filePath, text: sourceText.replace('Old finding', 'New finding') });
  const service = new LoggerService(app, 'test', () => retention);
  const request = { filePath: input.filePath, databasePath: 'EH.db', sourceText: state.text, replaceExisting: true };
  return { service, request, state, original };
}
test('medical service requires a reviewed checksum and serializes writes without backups',async()=>{
  const {service,state,original,request}=harness();
  await assert.rejects(service.importMedical(request),/Preview and confirm/);
  const preview=await service.inspectMedical(request);assert.deepEqual(state.bytes,original);
  const confirmed={...request,expectedDatabaseChecksum:preview.databaseChecksum};
  const results=await Promise.allSettled([service.importMedical(confirmed),service.importMedical(confirmed)]);
  assert.equal(results[0].status,'fulfilled'); assert.equal(results[1].status,'rejected');
  assert.equal(state.writes,1);assert.equal(state.backups.size,0);
  const db=new SQL.Database(state.bytes);try{assert.equal(queryRows(db,'SELECT value_text FROM measurements')[0].value_text,'New finding');}finally{db.close();}
});
test('medical service refuses changed notes, changed databases, and active WALs', async () => {
  for (const failure of ['note', 'database', 'wal']) {
    const { service, state, original, request } = harness();
    const preview = await service.inspectMedical(request);
    if (failure === 'note') state.text += 'edited';
    if (failure === 'database') {
      const db = new SQL.Database(state.bytes);
      db.run("UPDATE reports SET title='External edit'");
      state.bytes = db.export();
      db.close();
    }
    if (failure === 'wal') state.walSize = 100;
    const expected = failure === 'database' ? state.bytes.slice() : original;
    await assert.rejects(service.importMedical({ ...request, expectedDatabaseChecksum: preview.databaseChecksum }));
    assert.equal(state.writes, 0, failure);
    assert.deepEqual(state.bytes, expected, failure);
  }
});

test('Medical import preserves the file and existing Daily backups on uncertain writes', async () => {
  for (const failure of ['changed', 'unreadable', 'wal']) {
    const { service, state, original, request } = harness(1);
    const previousBackup = '.examined-human-backups/EH.before-daily-import-20260101000000000.db';
    state.backups.set(previousBackup, original);
    const preview = await service.inspectMedical(request);
    let persisted;
    let readsBeforeVerification;
    state.onWrite = () => {
      if (failure === 'changed') state.bytes = Uint8Array.of(1, 2, 3);
      if (failure === 'unreadable') state.failRead = true;
      if (failure === 'wal') {
        state.walSize = 100;
        readsBeforeVerification = state.reads;
      }
      persisted = state.bytes.slice();
    };
    await assert.rejects(service.importMedical({ ...request, expectedDatabaseChecksum: preview.databaseChecksum }),
      /write could not be verified/);
    assert.equal(state.writes, 1, failure);
    assert.deepEqual(state.bytes, persisted, failure);
    assert.deepEqual([...state.backups.keys()], [previousBackup], failure);
    assert.deepEqual(state.backups.get(previousBackup), original, failure);
    if (failure === 'wal') assert.equal(state.reads, readsBeforeVerification);
  }
});

test('existing review database upgrades to single-owner schema only after checksum confirmation', async () => {
  const { service, state } = harness();
  const db = createSchemaV1Database();
  db.run('DELETE FROM schema_migrations WHERE version=7; CREATE TABLE people(id INTEGER PRIMARY KEY, name TEXT NOT NULL); ALTER TABLE reports ADD COLUMN person_id INTEGER REFERENCES people(id);');
  state.bytes = db.export(); db.close();
  const original = state.bytes.slice();
  const preview = await service.inspectSchemaV1Upgrade('EH.db');
  assert.equal(preview.needed, true);
  assert.deepEqual(state.bytes, original);
  await assert.rejects(service.upgradeToOfficialSchemaV1('EH.db', 'stale checksum'), /changed after preview/);
  await service.upgradeToOfficialSchemaV1('EH.db', preview.databaseChecksum);
  assert.equal(state.backups.size, 0);
  assert.equal(state.writes, 1);
  const updated = new SQL.Database(state.bytes);
  try {
    assert.equal(queryRows(updated, 'PRAGMA table_info(reports)').some(row => row.name === 'person_id'), false);
    assert.deepEqual(queryRows(updated, "SELECT name FROM sqlite_master WHERE name='people'"), []);
    assert.deepEqual(queryRows(updated, 'PRAGMA foreign_key_check'), []);
  } finally { updated.close(); }
  assert.equal((await service.inspectSchemaV1Upgrade('EH.db')).needed, false);
});

test('unified schema update handles the legacy table-level person foreign key and preserves linked results and report sequence', async () => {
  const { service, state } = harness();
  const db = new SQL.Database(state.bytes);
  db.run(`PRAGMA foreign_keys=OFF;
    DELETE FROM schema_migrations WHERE version=7;
    CREATE TABLE people(id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    INSERT INTO people VALUES(1, 'Fictional owner');
    CREATE TABLE reports_legacy (
      id INTEGER PRIMARY KEY AUTOINCREMENT, person_id INTEGER NOT NULL,
      report_timestamp TEXT NOT NULL, report_type TEXT NOT NULL, provider TEXT,
      title TEXT, relative_path TEXT NOT NULL, FOREIGN KEY(person_id) REFERENCES people(id));
    INSERT INTO reports_legacy SELECT id,1,report_timestamp,report_type,provider,title,relative_path FROM reports;
    DROP TABLE reports;
    ALTER TABLE reports_legacy RENAME TO reports;
    CREATE INDEX custom_report_provider ON reports(provider);
    INSERT INTO reports(id,person_id,report_timestamp,report_type,relative_path) VALUES(44,1,'','lab','');
    DELETE FROM reports WHERE id=44;`);
  const measurements = queryRows(db, 'SELECT * FROM measurements');
  const receipts = queryRows(db, 'SELECT * FROM medical_report_imports');
  state.bytes = db.export(); db.close();
  const original = state.bytes.slice();
  const preview = await service.inspectSchemaV1Upgrade('EH.db');
  assert.equal(preview.needsMedicalFoundation, false);
  assert.equal(preview.needsSingleOwnerMedical, true);
  assert.deepEqual(state.bytes, original);
  await assert.rejects(service.upgradeToOfficialSchemaV1('EH.db', 'stale'), /changed after preview/);
  await service.upgradeToOfficialSchemaV1('EH.db', preview.databaseChecksum);
  assert.equal(state.writes, 1);
  assert.equal(state.backups.size, 0);
  const updated = new SQL.Database(state.bytes);
  try {
    assert.deepEqual(queryRows(updated, 'SELECT * FROM measurements'), measurements);
    assert.deepEqual(queryRows(updated, 'SELECT * FROM medical_report_imports'), receipts);
    assert.equal(queryRows(updated, "SELECT name FROM sqlite_master WHERE name='custom_report_provider'").length, 1);
    assert.deepEqual(queryRows(updated, 'PRAGMA foreign_key_check'), []);
    updated.run("INSERT INTO reports(report_timestamp,report_type,relative_path) VALUES('','lab','')");
    assert.equal(queryRows(updated, 'SELECT MAX(id) AS id FROM reports')[0].id, 45);
  } finally { updated.close(); }
  assert.equal((await service.inspectSchemaV1Upgrade('EH.db')).needed, false);
  const writes = state.writes;
  await assert.rejects(service.upgradeToOfficialSchemaV1('EH.db', (await service.inspectSchemaV1Upgrade('EH.db')).databaseChecksum), /Already updated/);
  assert.equal(state.writes, writes);
});
