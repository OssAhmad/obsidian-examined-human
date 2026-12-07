import assert from 'node:assert/strict';
import test from 'node:test';
import {
  backupDirectoryForDatabase,
  ensureStorageFolder,
  pluginBackupRetentionPlan,
} from './backup-storage.ts';

test('an unindexed hidden backup folder is accepted when it exists in storage', async () => {
  const created = [];
  await ensureStorageFolder({
    indexedType: () => null,
    persistedType: async (path) => path === 'data/.examined-human-backups' ? 'folder' : null,
    createFolder: async (path) => { created.push(path); },
  }, 'data/.examined-human-backups');
  assert.deepEqual(created, ['data']);
});

test('a folder-created race is accepted after persisted-state verification', async () => {
  let created = false;
  await ensureStorageFolder({
    indexedType: () => null,
    persistedType: async () => created ? 'folder' : null,
    createFolder: async () => {
      created = true;
      throw new Error('Folder already exists.');
    },
  }, '.examined-human-backups');
  assert.equal(created, true);
});

test('a persisted file still blocks backup folder creation', async () => {
  await assert.rejects(() => ensureStorageFolder({
    indexedType: () => null,
    persistedType: async () => 'file',
    createFolder: async () => undefined,
  }, '.examined-human-backups'), /file blocks backup folder creation/);
});

test('backup retention keeps the requested newest Daily import backups and leaves legacy backups alone', () => {
  const directory = 'data/.examined-human-backups';
  const files = [
    `${directory}/EH.before-daily-import-20260822111140323.db`,
    `${directory}/EH.before-meals-20260822111240323.db`,
    `${directory}/EH.before-planning-sync-20260822111340323.db`,
    `${directory}/EH.before-weekly-import-20260822111440323.db`,
    `${directory}/EH.before-daily-import-20260822111540323.db`,
    `${directory}/EH.before-daily-import-20260822111640323.db`,
  ];
  assert.equal(backupDirectoryForDatabase('data/EH.db'), directory);
  assert.deepEqual(pluginBackupRetentionPlan('data/EH.db', files, 5), []);
  assert.deepEqual(pluginBackupRetentionPlan('data/EH.db', files, 2), [files[0]]);
  assert.deepEqual(pluginBackupRetentionPlan('data/EH.db', files, 0), []);
});

test('backup retention ignores unrelated files and protects the backup created by the current write', () => {
  const directory = 'data/.examined-human-backups';
  const protectedPath = `${directory}/EH.before-daily-import-20200101000000000.db`;
  const files = [
    protectedPath,
    `${directory}/EH.before-daily-import-20260822111540323.db`,
    `${directory}/EH.before-daily-import-20260822111640323.db`,
    `${directory}/Other.before-daily-import-20260822111740323.db`,
    `${directory}/EH.manual-copy.db`,
    `${directory}/EH.before-user-copy-20260101000000000.db`,
    `${directory}/nested/EH.before-daily-import-20260822111840323.db`,
  ];
  assert.deepEqual(pluginBackupRetentionPlan('data/EH.db', files, 2, protectedPath), [files[1]]);
});
