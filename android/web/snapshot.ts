import type { Database } from 'sql.js';
import { getSqlJs } from '../../src/sql-runtime.ts';
import { sha256Bytes } from '../../src/logger/checksum.ts';
import { inspectDatabase } from '../../src/read-models/database-inspection.ts';
import type { LoggerStorage } from '../../src/logger/logger-service.ts';
import type { DatabaseMutationOptions } from '../../src/logger/persistence/vault-database.ts';
import { runDatabaseTransaction, verifyDatabaseIntegrity } from '../../src/logger/persistence/sqlite-transaction.ts';

export const MAX_BYTES = 64 * 1024 * 1024;

export interface Stage {
  bytes: Uint8Array;
  name: string;
  expected: string;
  checksum: string;
  dailyBackup: boolean;
  noteHash?: string;
}

function checkHeader(bytes: Uint8Array) {
  if (bytes.length > MAX_BYTES) throw new Error('This edition opens files up to 64 MiB.');
  if (bytes.length < 100 || new TextDecoder().decode(bytes.subarray(0, 16)) !== 'SQLite format 3\0') {
    throw new Error('Choose an unencrypted Examined Human SQLite database.');
  }
}

/** One read-only connection for reports, disposable copies for previews and transactions.
 * A stage is never promoted here. Android must verify and reopen the saved file first. */
export class Snapshot implements LoggerStorage {
  stage?: Stage;
  private constructor(
    readonly name: string, private readonly bytes: Uint8Array, readonly checksum: string,
    readonly reader: Database,
  ) {}

  static async load(name: string, bytes: Uint8Array) {
    checkHeader(bytes);
    const SQL = await getSqlJs();
    const db = new SQL.Database(bytes);
    try {
      db.run('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
      const profile = inspectDatabase(db);
      return { snapshot: new Snapshot(name, bytes, await sha256Bytes(bytes), db), profile };
    } catch (error) {
      db.close();
      throw error;
    }
  }

  static async empty(name: string) {
    const SQL = await getSqlJs();
    return new Snapshot(name, new Uint8Array(), '', new SQL.Database());
  }

  async create(path: string, initialize: (db: Database) => void) {
    if (this.checksum || this.name !== path || !/^[^/\\]+\.db$/i.test(path)) throw new Error('Choose a new .db file name.');
    initialize(this.reader);
    await this.stageDatabase(this.reader, false);
    return { databasePath: path, byteLength: this.stage!.bytes.length, schemaVersion: 1 as const };
  }

  async inspect<T>(path: string, operation: (db: Database, checksum: string) => T | Promise<T>) {
    if (!this.checksum || this.name !== path) throw new Error('Reopen the selected database.');
    const SQL = await getSqlJs();
    const db = new SQL.Database(this.bytes);
    try {
      db.run('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON');
      return await operation(db, this.checksum);
    } finally { db.close(); }
  }

  readAnalysisBytes(): Uint8Array { return this.bytes.slice(); }

  async projectionFactory() {
    const SQL = await getSqlJs();
    return () => {
      const disposable = new SQL.Database(this.bytes);
      disposable.run('PRAGMA trusted_schema=OFF');
      return disposable;
    };
  }

  async mutate<T>(path: string, operation: (db: Database) => T, options: DatabaseMutationOptions<T> = {}) {
    const expected = options.expectedDatabaseChecksum;
    if (!expected || (typeof expected === 'string' ? expected !== this.checksum : !await expected(this.checksum))) {
      throw new Error(options.staleMessage ?? 'The reviewed database changed. Refresh and review again.');
    }
    return this.inspect(path, async db => {
      let persist = true;
      const value = runDatabaseTransaction(db, operation, options.enforceForeignKeys, result =>
        persist = options.shouldPersist?.(result) ?? true);
      if (persist) {
        await options.afterTransaction?.(db, value);
        await options.beforePersist?.();
        await this.stageDatabase(db, !!options.createDailyBackup);
      }
      return { value, databasePath: path, databaseChecksum: this.stage?.checksum ?? this.checksum,
        backupPath: null, backupsPruned: 0, backupRetentionWarning: null };
    });
  }

  private async stageDatabase(db: Database, dailyBackup: boolean) {
    verifyDatabaseIntegrity(db);
    const bytes = db.export();
    checkHeader(bytes);
    const SQL = await getSqlJs();
    const verification = new SQL.Database(bytes);
    try {
      verification.run('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
      inspectDatabase(verification);
      verifyDatabaseIntegrity(verification);
    } finally { verification.close(); }
    this.stage = { name: this.name, bytes, checksum: await sha256Bytes(bytes), expected: this.checksum, dailyBackup };
  }
}
