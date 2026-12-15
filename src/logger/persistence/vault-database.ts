import { normalizePath, TFile, TFolder, type Vault } from 'obsidian';
import type { Database } from 'sql.js';
import { normalizeVaultDatabasePath } from '../../database-path.ts';
import { hasUncheckpointedWal, UNCHECKPOINTED_WAL_MESSAGE } from '../../database-source.ts';
import { getSqlJs } from '../../sql-runtime.ts';
import {
  backupDirectoryForDatabase, databaseBackupPath, ensureStorageFolder, pluginBackupRetentionPlan, type StorageEntryType,
} from '../backup-storage.ts';
import { arrayBufferFrom, sha256Bytes } from '../checksum.ts';
import { runDatabaseTransaction, verifyDatabaseIntegrity } from './sqlite-transaction.ts';

export interface BackupMutationMetadata {
  backupPath: string | null;
  backupsPruned: number;
  backupRetentionWarning: string | null;
}

export interface CreatedDatabaseResult {
  databasePath: string;
  byteLength: number;
  schemaVersion: 1;
}

export interface DatabaseMutation<T> extends BackupMutationMetadata {
  value: T;
  databasePath: string;
  databaseChecksum: string;
}

export interface DatabaseMutationOptions<T> {
  createDailyBackup?: boolean;
  enforceForeignKeys?: boolean;
  expectedDatabaseChecksum?: string | ((actualChecksum: string) => Promise<boolean>);
  staleMessage?: string;
  beforePersist?: () => Promise<void>;
  afterTransaction?: (db: Database, value: T) => Promise<void>;
  shouldPersist?: (value: T) => boolean;
}

function backupTimestamp(): string {
  return new Date().toISOString().replace(/[-:.TZ]/g, '');
}

export function requireVaultFile(vault: Vault, path: string, label: string): TFile {
  const file = vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) throw new Error(`${label} was not found inside the vault: ${path}`);
  return file;
}

/**
 * Internal to LoggerService. Handles vault IO, disposable snapshots and the
 * checks around a write. The service authorizes and serializes each mutation.
 */
export class VaultDatabaseStorage {
  constructor(private vault: Vault, private backupRetentionLimit: () => number) {}

  async create(databasePathSetting: string, initialize: (db: Database) => void): Promise<CreatedDatabaseResult> {
    const databasePath = normalizeVaultDatabasePath(databasePathSetting);
    if (!databasePath.toLowerCase().endsWith('.db')) {
      throw new Error('The database path must end in .db.');
    }
    if (this.vault.getAbstractFileByPath(databasePath) || await this.vault.adapter.exists(databasePath)) {
      throw new Error(`Refusing to overwrite an existing vault file: ${databasePath}`);
    }
    const slash = databasePath.lastIndexOf('/');
    if (slash >= 0) await this.ensureFolder(databasePath.slice(0, slash));

    const SQL = await getSqlJs();
    const db = new SQL.Database();
    let bytes: Uint8Array;
    try {
      initialize(db);
      verifyDatabaseIntegrity(db);
      bytes = db.export();
    } finally {
      db.close();
    }

    const expectedChecksum = await sha256Bytes(bytes);
    await this.assertNoUncheckpointedWal(databasePath);
    if (await this.vault.adapter.exists(databasePath)) {
      throw new Error(`Refusing to overwrite an existing vault file: ${databasePath}`);
    }
    try {
      const file = await this.vault.createBinary(databasePath, arrayBufferFrom(bytes));
      await this.verifyWrittenDatabase(databasePath, file, expectedChecksum);
    } catch (error) {
      throw new Error(`Database creation could not be verified. Inspect ${databasePath} before retrying. ${String(error)}`);
    }
    return { databasePath, byteLength: bytes.byteLength, schemaVersion: 1 };
  }

  async inspect<T>(
    databasePathSetting: string,
    operation: (db: Database, databaseChecksum: string) => T | Promise<T>,
  ): Promise<T> {
    const databasePath = normalizeVaultDatabasePath(databasePathSetting);
    const file = requireVaultFile(this.vault, databasePath, 'Examined Human database');
    const bytes = await this.readDatabaseBytes(databasePath, file);
    const databaseChecksum = await sha256Bytes(bytes);
    const SQL = await getSqlJs();
    const db = new SQL.Database(bytes);
    try {
      db.run('PRAGMA foreign_keys = ON');
      return await operation(db, databaseChecksum);
    } finally {
      db.close();
    }
  }

  async mutate<T>(
    databasePathSetting: string,
    operation: (db: Database) => T,
    {
      createDailyBackup = false, enforceForeignKeys = true, expectedDatabaseChecksum,
      beforePersist, afterTransaction, staleMessage, shouldPersist,
    }: DatabaseMutationOptions<T> = {},
  ): Promise<DatabaseMutation<T>> {
    const databasePath = normalizeVaultDatabasePath(databasePathSetting);
    const databaseFile = requireVaultFile(this.vault, databasePath, 'Examined Human database');
    const originalBytes = await this.readDatabaseBytes(databasePath, databaseFile);
    const originalChecksum = await sha256Bytes(originalBytes);
    const stale = typeof expectedDatabaseChecksum === 'function'
      ? !await expectedDatabaseChecksum(originalChecksum)
      : expectedDatabaseChecksum && originalChecksum !== expectedDatabaseChecksum;
    if (stale) {
      throw new Error(staleMessage??'The database changed after preview. Review and confirm the action again; no data was written.');
    }
    const SQL = await getSqlJs();
    const db = new SQL.Database(originalBytes);
    try {
      let persist = true;
      const shouldCommit = shouldPersist && ((value: T) => {
        persist = shouldPersist(value);
        return persist;
      });
      const value = runDatabaseTransaction(db, operation, enforceForeignKeys, shouldCommit);
      if (!persist) {
        return { value, databasePath, databaseChecksum: originalChecksum, backupPath: null, backupsPruned: 0, backupRetentionWarning: null };
      }
      await afterTransaction?.(db, value);
      const stagedBytes = db.export();
      const stagedChecksum = await sha256Bytes(stagedBytes);
      const backupPath = createDailyBackup
        ? await this.createBackup(databasePath, originalBytes, originalChecksum)
        : null;
      if (beforePersist) await beforePersist();
      // These adapter calls cannot lock out external writers. Recheck after
      // backup and note validation, and preserve the file if verification fails.
      if (await sha256Bytes(await this.readDatabaseBytes(databasePath, databaseFile)) !== originalChecksum) {
        throw new Error('EH.db changed before replacement. Refresh and retry; no data was written.');
      }
      await this.assertNoUncheckpointedWal(databasePath);
      this.assertDatabaseFile(databasePath, databaseFile);
      try {
        await this.vault.modifyBinary(databaseFile, arrayBufferFrom(stagedBytes));
        await this.verifyWrittenDatabase(databasePath, databaseFile, stagedChecksum);
      } catch (error) {
        const recovery = backupPath ? ` Verified backup: ${backupPath}.` : '';
        throw new Error(`The database write could not be verified. Inspect ${databasePath} before retrying.${recovery} ${String(error)}`);
      }
      const retention = backupPath
        ? await this.pruneBackups(databasePath, backupPath)
        : { backupsPruned: 0, backupRetentionWarning: null };
      return { value, backupPath, databasePath, databaseChecksum:stagedChecksum, ...retention };
    } finally {
      db.close();
    }
  }

  private async assertNoUncheckpointedWal(databasePath: string): Promise<void> {
    const walStats = await this.vault.adapter.stat(`${databasePath}-wal`);
    if (hasUncheckpointedWal(walStats?.size)) throw new Error(UNCHECKPOINTED_WAL_MESSAGE);
  }

  private async createBackup(databasePath: string, bytes: Uint8Array<ArrayBuffer>, checksum: string): Promise<string> {
    await this.ensureFolder(normalizePath(backupDirectoryForDatabase(databasePath)));
    const backupPath = normalizePath(databaseBackupPath(databasePath, backupTimestamp()));
    const adapter = this.vault.adapter;
    if (await adapter.exists(backupPath)) {
      throw new Error(`Refusing to overwrite an existing database backup: ${backupPath}`);
    }
    await adapter.writeBinary(backupPath, arrayBufferFrom(bytes));
    const savedChecksum = await sha256Bytes(new Uint8Array(await adapter.readBinary(backupPath)));
    if (savedChecksum !== checksum) throw new Error(`Database backup failed verification: ${backupPath}`);
    return backupPath;
  }

  private async pruneBackups(
    databasePath: string,
    protectedPath: string,
  ): Promise<{ backupsPruned: number; backupRetentionWarning: string | null }> {
    const configured = this.backupRetentionLimit();
    const limit = Number.isSafeInteger(configured) && configured > 0 ? configured : 0;
    if (limit === 0) return { backupsPruned: 0, backupRetentionWarning: null };
    let backupsPruned = 0;
    try {
      const backupDirectory = normalizePath(backupDirectoryForDatabase(databasePath));
      const listing = await this.vault.adapter.list(backupDirectory);
      const removals = pluginBackupRetentionPlan(databasePath, listing.files, limit, protectedPath);
      for (const path of removals) {
        const stat = await this.vault.adapter.stat(path);
        if (stat?.type !== 'file') continue;
        await this.vault.adapter.remove(path);
        backupsPruned += 1;
      }
      return { backupsPruned, backupRetentionWarning: null };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        backupsPruned,
        backupRetentionWarning: `The database write succeeded, but backup retention cleanup did not finish: ${message}`,
      };
    }
  }

  private async ensureFolder(path: string): Promise<void> {
    await ensureStorageFolder({
      indexedType: (candidate): StorageEntryType | null => {
        const existing = this.vault.getAbstractFileByPath(candidate);
        if (!existing) return null;
        return existing instanceof TFolder ? 'folder' : 'file';
      },
      persistedType: async (candidate): Promise<StorageEntryType | null> => {
        const stat = await this.vault.adapter.stat(candidate);
        return stat?.type ?? null;
      },
      createFolder: async (candidate): Promise<void> => {
        await this.vault.createFolder(candidate);
      },
    }, path);
  }

  private assertDatabaseFile(path: string, file: TFile): void {
    if (file.path !== path || this.vault.getAbstractFileByPath(path) !== file) {
      throw new Error(`Database file changed identity: ${path}`);
    }
  }

  private async readDatabaseBytes(path: string, file: TFile): Promise<Uint8Array<ArrayBuffer>> {
    await this.assertNoUncheckpointedWal(path);
    this.assertDatabaseFile(path, file);
    const bytes = new Uint8Array(await this.vault.readBinary(file));
    await this.assertNoUncheckpointedWal(path);
    this.assertDatabaseFile(path, file);
    return bytes;
  }

  private async verifyWrittenDatabase(path: string, file: TFile, expectedChecksum: string): Promise<void> {
    const writtenBytes = await this.readDatabaseBytes(path, file);
    if (await sha256Bytes(writtenBytes) !== expectedChecksum) {
      throw new Error('The database bytes do not match the staged write.');
    }
    const SQL = await getSqlJs();
    const verification = new SQL.Database(writtenBytes);
    try {
      verification.run('PRAGMA foreign_keys = ON');
      verifyDatabaseIntegrity(verification);
    } finally {
      verification.close();
    }
  }
}
