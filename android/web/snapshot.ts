import type { Database } from 'sql.js';
import { getSqlJs } from '../../src/sql-runtime.ts';
import { sha256Bytes } from '../../src/logger/checksum.ts';
import { inspectDatabase, type DatabaseInspection } from '../../src/read-models/database-inspection.ts';
import type { LoggerStorage } from '../../src/logger/logger-service.ts';
import type { DatabaseMutationOptions } from '../../src/logger/persistence/vault-database.ts';
import { runDatabaseTransaction, verifyDatabaseIntegrity } from '../../src/logger/persistence/sqlite-transaction.ts';

export const MAX_BYTES = 64 * 1024 * 1024;

/** Milliseconds spent in each phase of the latest edit; returned with the stage for opt-in profiling. */
export const phases: Record<string, number> = {};
function lap<T>(name: string, run: () => T): T {
  const start = performance.now();
  try { return run(); } finally { phases[name] = (phases[name] ?? 0) + performance.now() - start; }
}

export interface Stage {
  bytes: Uint8Array;
  name: string;
  expected: string;
  checksum: string;
  dailyBackup: boolean;
  noteHash?: string;
}
/** What the page sends to Android: the stage as Base64 chunks, encoded here off the main thread. */
export type Upload = Omit<Stage, 'bytes'> & { length: number; chunks: string[] };
// 2 MiB of Base64 per message. A multiple of 4 characters, so every chunk decodes on its own.
const CHUNK = 2 * 1024 * 1024;
type NativeBase64 = Uint8Array & { toBase64?: () => string };
type SyncReader = new () => { readAsDataURL(blob: Blob): string };
/** Native encoders first: Uint8Array.toBase64, then FileReaderSync; both are far faster than a JS loop. */
export function base64(bytes: Uint8Array): string {
  const native = (bytes as NativeBase64).toBase64;
  if (typeof native === 'function') return native.call(bytes);
  const Reader = (globalThis as { FileReaderSync?: SyncReader }).FileReaderSync;
  if (Reader) {
    const url = new Reader().readAsDataURL(new Blob([bytes as Uint8Array<ArrayBuffer>]));
    return url.slice(url.indexOf(',') + 1);
  }
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
export function toUpload({ bytes, ...metadata }: Stage): Upload {
  const text = base64(bytes);
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += CHUNK) chunks.push(text.slice(i, i + CHUNK));
  return { ...metadata, length: bytes.length, chunks };
}

function checkHeader(bytes: Uint8Array) {
  if (bytes.length > MAX_BYTES) throw new Error('This edition opens files up to 64 MiB.');
  if (bytes.length < 100 || new TextDecoder().decode(bytes.subarray(0, 16)) !== 'SQLite format 3\0') {
    throw new Error('Choose an unencrypted Examined Human SQLite database.');
  }
}

interface State { checksum: string; bytes: Uint8Array }

/** One read-only connection for reports, disposable copies for previews and transactions.
 * A stage becomes the snapshot through promote(): after Android has saved it, read it back and matched
 * its SHA-256 to the stage checksum, or speculatively for ordinary draft edits. Speculative states stay
 * in `unconfirmed` until Android confirms each save; rollback() returns to the last confirmed bytes. */
export class Snapshot implements LoggerStorage {
  stage?: Stage;
  /** The staged bytes, already parsed, inspected and integrity-checked as a read-only connection. */
  private staged?: { db: Database; profile: DatabaseInspection };
  /** The last state Android confirmed, kept while later states wait for their saves. */
  private confirmed?: State;
  private unconfirmed: Stage[] = [];
  private constructor(
    readonly name: string, private bytes: Uint8Array, private current: string,
    private connection: Database,
  ) {}

  get checksum() { return this.current; }
  get reader() { return this.connection; }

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
    const db = lap('copy', () => new SQL.Database(this.bytes));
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
      const value = lap('transaction', () => runDatabaseTransaction(db, operation, options.enforceForeignKeys, result =>
        persist = options.shouldPersist?.(result) ?? true));
      if (persist) {
        await options.afterTransaction?.(db, value);
        await options.beforePersist?.();
        await this.stageDatabase(db, !!options.createDailyBackup);
      }
      return { value, databasePath: path, databaseChecksum: this.stage?.checksum ?? this.checksum,
        backupPath: null, backupsPruned: 0, backupRetentionWarning: null };
    });
  }

  /** Adopts the stage: saved and verified by Android, or speculative until confirm(). */
  promote(checksum: string, speculative = false) {
    const stage = this.stage, staged = this.staged;
    if (!stage || !staged || stage.checksum !== checksum) throw new Error('Reopen the database.');
    if (speculative) {
      if (!this.unconfirmed.length) this.confirmed = { checksum: this.current, bytes: this.bytes };
      this.unconfirmed.push(stage);
    } else if (this.unconfirmed.length) throw new Error('Wait until your changes finish saving.');
    this.connection.close();
    this.connection = staged.db;
    this.bytes = stage.bytes;
    this.current = stage.checksum;
    this.stage = this.staged = undefined;
    return staged.profile;
  }

  /** Drops an unsaved stage; the snapshot keeps its current bytes. */
  discard() {
    this.staged?.db.close();
    this.stage = this.staged = undefined;
  }

  /** The upload for a speculative state, encoded only when its turn to save comes. */
  upload(checksum: string): Upload {
    const stage = this.unconfirmed.find(state => state.checksum === checksum);
    if (!stage) throw new Error('This change is no longer waiting to be saved. Refresh and review it again.');
    return toUpload(stage);
  }

  /** Android saved `checksum`: that state and every earlier one are now on disk. */
  confirm(checksum: string) {
    const index = this.unconfirmed.findIndex(state => state.checksum === checksum);
    if (index < 0) throw new Error('Reopen the database.');
    this.confirmed = this.unconfirmed[index];
    this.unconfirmed = this.unconfirmed.slice(index + 1);
    if (!this.unconfirmed.length) this.confirmed = undefined;
  }

  /** A speculative save failed: return to the last bytes Android confirmed. */
  async rollback() {
    this.discard();
    const target = this.confirmed;
    if (!target) return undefined;
    const SQL = await getSqlJs();
    const db = new SQL.Database(target.bytes);
    let profile: DatabaseInspection;
    try {
      db.run('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
      profile = inspectDatabase(db);
    } catch (error) {
      db.close();
      throw error;
    }
    this.connection.close();
    this.connection = db;
    this.bytes = target.bytes;
    this.current = target.checksum;
    this.confirmed = undefined;
    this.unconfirmed = [];
    return profile;
  }

  // The exported bytes are what Android writes, so they are reparsed and checked as written.
  private async stageDatabase(db: Database, dailyBackup: boolean) {
    this.discard();
    const bytes = lap('export', () => db.export());
    checkHeader(bytes);
    const SQL = await getSqlJs();
    const verification = lap('verifyOpen', () => new SQL.Database(bytes));
    let profile: DatabaseInspection;
    try {
      verification.run('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
      profile = lap('verifyInspect', () => inspectDatabase(verification));
      lap('verifyIntegrity', () => verifyDatabaseIntegrity(verification));
    } catch (error) {
      verification.close();
      throw error;
    }
    const start = performance.now();
    const checksum = await sha256Bytes(bytes);
    phases.hash = performance.now() - start;
    this.staged = { db: verification, profile };
    this.stage = { name: this.name, bytes, checksum, expected: this.checksum, dailyBackup };
  }
}
