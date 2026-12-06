import assert from 'node:assert/strict';
import { TFile, TFolder } from './obsidian-stub.mjs';

export function persistenceVault({ original, filePath, text }) {
  const source = new TFile(filePath);
  const folders = new Set();
  const backups = new Map();
  let database = original ? new TFile('EH.db') : null;
  const state = {
    bytes: original?.slice(), text, backups, writes: 0, reads: 0, trashes: 0, walSize: 0,
    onBackup: null, onWrite: null, failBackup: false, truncateBackup: false, failRead: false,
  };
  const persist = async bytes => {
    state.bytes = new Uint8Array(bytes).slice();
    state.writes++;
    await state.onWrite?.();
  };
  const app = {
    vault: {
      getAbstractFileByPath(path) {
        if (path === database?.path) return database;
        if (path === source.path) return source;
        return folders.has(path) ? new TFolder(path) : null;
      },
      async read() { return state.text; },
      async readBinary() {
        state.reads++;
        if (state.failRead) throw new Error('simulated unavailable main file');
        return state.bytes.slice().buffer;
      },
      async modifyBinary(_file, bytes) { await persist(bytes); },
      async createBinary(path, bytes) {
        database = new TFile(path);
        await persist(bytes);
        return database;
      },
      async createFolder(path) { folders.add(path); },
      adapter: {
        async stat(path) {
          if (path.endsWith('-wal')) return state.walSize ? { type: 'file', size: state.walSize } : null;
          if (backups.has(path)) return { type: 'file', size: backups.get(path).length };
          return folders.has(path) ? { type: 'folder' } : null;
        },
        async exists(path) { return path === database?.path || backups.has(path) || folders.has(path); },
        async readBinary(path) { return backups.get(path).slice().buffer; },
        async writeBinary(path, bytes) {
          if (state.failBackup) throw new Error('simulated backup failure');
          backups.set(path, new Uint8Array(bytes).slice(0, state.truncateBackup ? 2 : undefined));
          await state.onBackup?.();
        },
        async list(path) { return { files: [...backups.keys()].filter(file => file.startsWith(path + '/')) }; },
        async remove(path) { backups.delete(path); },
      },
    },
    fileManager: { async trashFile() { state.trashes++; database = null; } },
  };
  return { app, state };
}

export async function assertSafeWriteFailures(setup, preview, write) {
  for (const failure of ['changed', 'unreadable', 'wal', 'backup']) {
    const { service, request, state, original } = setup(1);
    const previousBackup = '.examined-human-backups/EH.before-daily-import-20260101000000000.db';
    state.backups.set(previousBackup, original.slice());
    const { databaseChecksum } = await preview(service, request);
    let persisted;
    let readsBeforeVerification;
    state.truncateBackup = failure === 'backup';
    state.onWrite = () => {
      if (failure === 'changed') state.bytes = Uint8Array.of(1, 2, 3);
      if (failure === 'unreadable') state.failRead = true;
      if (failure === 'wal') {
        state.walSize = 100;
        readsBeforeVerification = state.reads;
      }
      persisted = state.bytes.slice();
    };
    await assert.rejects(write(service, { ...request, expectedDatabaseChecksum: databaseChecksum }),
      failure === 'backup' ? /backup failed verification/ : /write could not be verified.*Verified backup/);
    assert.equal(state.writes, failure === 'backup' ? 0 : 1, failure);
    assert.deepEqual(state.bytes, persisted ?? original, failure);
    assert.deepEqual(state.backups.get(previousBackup), original, failure);
    assert.equal(state.backups.size, 2, failure);
    if (failure === 'wal') assert.equal(state.reads, readsBeforeVerification);
  }
}
