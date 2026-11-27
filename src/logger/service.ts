import { canonicalCheckResults, prepareChecks, recordImportedCheckResults, saveCanonicalCheckResults, storeChecks, writeManualResult, type CommitmentSource } from '../checks/model.ts';
import { addIsoDays } from '../domain/date.ts';
import type { CheckClock } from '../checks/rules.ts';
import { inspectMedicalForm, writeMedicalForm, writeHealthCatalog, type MedicalInput, type CatalogInput } from './medical.ts';
import { App, normalizePath, TFile, TFolder } from 'obsidian';
import type { Database } from 'sql.js';
import { normalizeVaultDatabasePath } from '../database-path.ts';
import { hasUncheckpointedWal, UNCHECKPOINTED_WAL_MESSAGE } from '../database-source.ts';
import { getSqlJs } from '../sql-runtime.ts';
import createSchemaV1Sql from '../../migrations/000_create_schema_v1.sql';
import { arrayBufferFrom, sha256Bytes, sha256Text } from './checksum.ts';
import {
  type MealImportInput,
  type MealImportResult,
  assertMealImportSchema,
  writeMealInspection,
} from './meal-import.ts';
import { inspectMeals, type MealInspection, type NutritionThresholds } from './meals.ts';
import {
  inspectDailyNote,
  reconcileImportedMilestones,
  writeHistoricalDailyNote,
  type MilestoneReconciliationResult,
  type DailyImportResult,
  type DailyInspection,
  type DailyNoteInput,
} from './daily-note.ts';
import {
  syncPlanningDate as syncPlanningDateProjection,
  syncPlanningNotes,
  type PlanningNote,
  type PlanningDateSyncResult,
  type PlanningSyncResult,
} from './planning.ts';
import {
  inspectWeeklyPlan,
  prepareWeeklyDailyNoteWrites,
  writeWeeklyPlan,
  type DailyNoteWriteInput,
  type WeeklyNoteInput,
  type WeeklyImportResult,
  type WeeklyNoteWritePreview,
} from './weekly.ts';
import {
  backupDirectoryForDatabase,
  ensureStorageFolder,
  pluginBackupRetentionPlan,
  type StorageEntryType,
} from './backup-storage.ts';
import {
  shouldCreateDatabaseBackup,
  type DatabaseMutationDurability,
} from './mutation-policy.ts';
import {
  prepareAdminEventStage,
  type AdminEventStagePreview,
} from './admin-event-stage.ts';
import {
  previewSchemaV1Upgrade,
  upgradeV5ToOfficialSchemaV1,
  type SchemaV1UpgradePreview,
} from './schema-upgrade.ts';
import {
  inspectBudgetForm,
  writeBudgetForm,
  type BudgetImportResult,
  type BudgetFormInput,
} from './budget.ts';
import {
  prepareFinanceEntryStage,
  type FinanceEntryStageInput,
  type FinanceEntryStagePreview,
} from './finance-entry-stage.ts';
import {
  prepareValuationRateStage,
  type ValuationRateStageInput,
  type ValuationRateStagePreview,
} from './valuation-rate-stage.ts';
import { runDatabaseTransaction, verifyDatabaseIntegrity } from './persistence/sqlite-transaction.ts';
import { removeImportedFormBlock } from './form-removal.ts';
import type { EhFormKind } from '../forms/form-document.ts';

export interface BackupMutationMetadata {
  backupPath: string | null;
  backupsPruned: number;
  backupRetentionWarning: string | null;
}

export function backupMutationOutput(metadata: BackupMutationMetadata): string[] {
  const lines = [metadata.backupPath
    ? `Backup: ${metadata.backupPath}`
    : 'Backup: not created for this ephemeral-only write.'];
  if (metadata.backupsPruned > 0) {
    lines.push(`Backup retention: removed ${metadata.backupsPruned} older plugin backup${metadata.backupsPruned === 1 ? '' : 's'}.`);
  }
  if (metadata.backupRetentionWarning) lines.push(`Backup retention warning: ${metadata.backupRetentionWarning}`);
  return lines;
}

export interface MealImportRequest extends Omit<MealImportInput, 'sourceChecksum' | 'pluginVersion'> {
  databasePath: string;
  sourceText: string;
}

export interface MealWriteResult extends MealImportResult, BackupMutationMetadata {
  databasePath: string;
  sourceChecksum: string;
}

export interface MealInspectionRequest {
  databasePath: string;
  sourceText: string;
  nutritionThresholds: NutritionThresholds;
}

export interface CreatedDatabaseResult {
  databasePath: string;
  byteLength: number;
  schemaVersion: 1;
}

export interface SchemaV1UpgradeResult extends SchemaV1UpgradePreview, BackupMutationMetadata {
  databasePath: string;
}

export interface BudgetRequest extends Omit<BudgetFormInput, 'sourceChecksum'> {
  databasePath: string;
}

export interface BudgetWriteResult extends BudgetImportResult, BackupMutationMetadata {
  databasePath: string;
  sourceChecksum: string;
}

export interface DailyRequest extends Omit<DailyNoteInput, 'sourceChecksum' | 'pluginVersion'> {
  databasePath: string;
  /** Database snapshot reviewed in the confirmation dialog. */
  expectedDatabaseChecksum?: string;
}

export interface DailyPreview extends DailyInspection {
  databaseChecksum: string;
}

export interface DailyWriteResult extends DailyImportResult, BackupMutationMetadata {
  databasePath: string;
  sourceChecksum: string;
}

export type PlanningNoteRequest = Omit<PlanningNote, 'sourceChecksum'>;

export interface PlanningRequest {
  databasePath: string;
  cutoffDate: string;
  notes: PlanningNoteRequest[];
}

export interface PlanningDateRequest {
  databasePath: string;
  noteDate: string;
  note: PlanningNoteRequest | null;
}

export interface WeeklyRequest extends Omit<WeeklyNoteInput, 'sourceChecksum'> {
  databasePath: string;
}

export interface WeeklyWriteResult extends WeeklyImportResult, BackupMutationMetadata {
  databasePath: string;
  sourceChecksum: string;
}

/** @deprecated Use MealImportRequest. */
export type NativeMealImportRequest = MealImportRequest;
/** @deprecated Use MealWriteResult. */
export type NativeMealImportResult = MealWriteResult;
/** @deprecated Use MealInspectionRequest. */
export type NativeMealInspectionRequest = MealInspectionRequest;
/** @deprecated Use BudgetRequest. */
export type NativeBudgetRequest = BudgetRequest;
/** @deprecated Use BudgetWriteResult. */
export type NativeBudgetWriteResult = BudgetWriteResult;
/** @deprecated Use DailyRequest. */
export type NativeDailyRequest = DailyRequest;
/** @deprecated Use DailyWriteResult. */
export type NativeDailyWriteResult = DailyWriteResult;
/** @deprecated Use PlanningNoteRequest. */
export type NativePlanningNoteRequest = PlanningNoteRequest;
/** @deprecated Use PlanningRequest. */
export type NativePlanningRequest = PlanningRequest;
/** @deprecated Use PlanningDateRequest. */
export type NativePlanningDateRequest = PlanningDateRequest;
/** @deprecated Use WeeklyRequest. */
export type NativeWeeklyRequest = WeeklyRequest;
/** @deprecated Use WeeklyWriteResult. */
export type NativeWeeklyWriteResult = WeeklyWriteResult;

export interface WeeklyDailyNoteWriteRequest {
  databasePath: string;
  selector: string;
  todayDate: string;
  notes: Array<Omit<DailyNoteWriteInput, 'sourceChecksum'>>;
}

export interface AdminEventStageRequest {
  noteDate: string;
  fileName: string;
  filePath: string;
  sourceText: string;
  command?: string;
  commands?: string[];
}

export type FinanceEntryStageRequest = FinanceEntryStageInput;
export type ValuationRateStageRequest = ValuationRateStageInput;

export interface ImportedFormRemovalRequest {
  fileName: string;
  filePath: string;
  kind: EhFormKind;
  expectedFormText: string;
}

function backupTimestamp(): string {
  return new Date().toISOString().replace(/[-:.TZ]/g, '');
}

export interface MedicalRequest extends Omit<MedicalInput, 'sourceChecksum' | 'pluginVersion'> {
  databasePath: string;
  expectedDatabaseChecksum?: string;
}

export class LoggerService {
  private writeQueue: Promise<void> = Promise.resolve();
  private activeWrites = 0;

  constructor(
    private app: App,
    private pluginVersion: string,
    private backupRetentionLimit: () => number = () => 0,
  ) {}

  get isRunning(): boolean {
    return this.activeWrites > 0;
  }

  inspectMedicalUpgrade(databasePath: string) {
    return this.inspectSchemaV1Upgrade(databasePath);
  }

  upgradeMedical(databasePath: string, expectedDatabaseChecksum: string) {
    return this.upgradeToOfficialSchemaV1(databasePath, expectedDatabaseChecksum);
  }

  inspectHealthCatalog(databasePath: string, input: CatalogInput) {
    return this.inspectDatabase(databasePath, (db, databaseChecksum) => {
      // Catalog validation runs against a disposable database, never the vault.
      writeHealthCatalog(db, input);
      return { databaseChecksum };
    });
  }

  saveHealthCatalog(databasePath: string, input: CatalogInput, expectedDatabaseChecksum: string) {
    return this.enqueue(() => this.mutateDatabase(databasePath, 'health-catalog', db => writeHealthCatalog(db, input),
      'durable', true, expectedDatabaseChecksum));
  }

  async inspectMedical(request: MedicalRequest) {
    const input = { ...request, sourceChecksum: await sha256Text(request.sourceText), pluginVersion: this.pluginVersion };
    return this.inspectDatabase(request.databasePath, (db, databaseChecksum) => ({ ...inspectMedicalForm(db, input), databaseChecksum }));
  }

  importMedical(request: MedicalRequest) {
    return this.enqueue(async () => {
      if (!request.expectedDatabaseChecksum) throw new Error('Preview and confirm the complete Medical Form before importing.');
      const file = this.requireFile(request.filePath, 'Medical Form');
      const assertSource = async () => {
        if (await this.app.vault.read(file) !== request.sourceText) throw new Error('The Medical Form changed after preview; review it again.');
      };
      await assertSource();
      const input = { ...request, sourceChecksum: await sha256Text(request.sourceText), pluginVersion: this.pluginVersion };
      return this.mutateDatabase(request.databasePath, 'medical-import', db => writeMedicalForm(db, input),
        'durable', true, request.expectedDatabaseChecksum, assertSource);
    });
  }

  createDatabase(databasePathSetting: string): Promise<CreatedDatabaseResult> {
    return this.enqueue(async () => {
      const databasePath = normalizeVaultDatabasePath(databasePathSetting);
      if (!databasePath.toLowerCase().endsWith('.db')) {
        throw new Error('The database path must end in .db.');
      }
      if (this.app.vault.getAbstractFileByPath(databasePath)) {
        throw new Error(`Refusing to overwrite an existing vault file: ${databasePath}`);
      }
      const slash = databasePath.lastIndexOf('/');
      if (slash >= 0) await this.ensureFolder(databasePath.slice(0, slash));

      const SQL = await getSqlJs();
      const db = new SQL.Database();
      let bytes: Uint8Array;
      try {
        db.run(createSchemaV1Sql);
        db.run('PRAGMA foreign_keys = ON');
        assertMealImportSchema(db);
        verifyDatabaseIntegrity(db);
        bytes = db.export();
      } finally {
        db.close();
      }

      const file = await this.app.vault.createBinary(databasePath, arrayBufferFrom(bytes));
      try {
        await this.verifyWrittenDatabase(file, bytes);
      } catch (error) {
        await this.app.fileManager.trashFile(file);
        throw new Error(
          `The new database failed verification and was removed. ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return { databasePath, byteLength: bytes.byteLength, schemaVersion: 1 };
    });
  }

  inspectSchemaV1Upgrade(databasePathSetting: string): Promise<SchemaV1UpgradePreview & { databaseChecksum: string }> {
    return this.inspectDatabase(databasePathSetting, (db, databaseChecksum) => ({ ...previewSchemaV1Upgrade(db), databaseChecksum }));
  }

  upgradeToOfficialSchemaV1(databasePathSetting: string, expectedDatabaseChecksum: string): Promise<SchemaV1UpgradeResult> {
    return this.enqueue(async () => {
      if (!expectedDatabaseChecksum) throw new Error('Preview and confirm the schema update before applying it.');
      const mutation = await this.mutateDatabase(
        databasePathSetting,
        'schema-v1-upgrade',
        db => {
          if (!previewSchemaV1Upgrade(db).needed) throw new Error('Already updated.');
          return upgradeV5ToOfficialSchemaV1(db);
        },
        'durable',
        false,
        expectedDatabaseChecksum,
      );
      return {
        ...mutation.value,
        databasePath: mutation.databasePath,
        backupPath: mutation.backupPath,
        backupsPruned: mutation.backupsPruned,
        backupRetentionWarning: mutation.backupRetentionWarning,
      };
    });
  }

  async inspectBudget(request: BudgetRequest): Promise<BudgetImportResult> {
    const input = await this.budgetInput(request);
    return this.inspectDatabase(request.databasePath, (db) => inspectBudgetForm(db, input));
  }

  importBudget(request: BudgetRequest): Promise<BudgetWriteResult> {
    return this.enqueue(async () => {
      const input = await this.budgetInput(request);
      const mutation = await this.mutateDatabase(
        request.databasePath,
        'budget-plan',
        (db) => writeBudgetForm(db, input),
      );
      return {
        ...mutation.value,
        databasePath: mutation.databasePath,
        sourceChecksum: input.sourceChecksum,
        backupPath: mutation.backupPath,
        backupsPruned: mutation.backupsPruned,
        backupRetentionWarning: mutation.backupRetentionWarning,
      };
    });
  }

  importMeals(request: MealImportRequest): Promise<MealWriteResult> {
    return this.enqueue(async () => {
      const sourceChecksum = await sha256Text(request.sourceText);
      const mutation = await this.mutateDatabase(
        request.databasePath,
        'meals',
        (db) => writeMealInspection(db, {
            ...request,
            sourceChecksum,
            pluginVersion: this.pluginVersion,
          }),
        (result) => result.lifecycleState === 'ephemeral' ? 'ephemeral' : 'durable',
      );
      return {
        ...mutation.value,
        backupPath: mutation.backupPath,
        backupsPruned: mutation.backupsPruned,
        backupRetentionWarning: mutation.backupRetentionWarning,
        databasePath: mutation.databasePath,
        sourceChecksum,
      };
    });
  }

  inspectMeals(request: MealInspectionRequest): Promise<MealInspection> {
    return this.inspectDatabase(
      request.databasePath,
      (db) => inspectMeals(db, request.sourceText, request.nutritionThresholds),
    );
  }

  async inspectDaily(request: DailyRequest): Promise<DailyPreview> {
    const input = await this.dailyInput(request);
    return this.inspectDatabase(request.databasePath, (db, databaseChecksum) => ({
      ...inspectDailyNote(db, input), databaseChecksum,
    }));
  }

  checkRulePreview(databasePath: string, source: CommitmentSource) {
    return this.inspectDatabase(databasePath, (db, checksum) => ({ checksum, checks: prepareChecks(db, source).rules }));
  }

  saveCheckRules(databasePath: string, source: CommitmentSource, checksum: string): Promise<unknown> {
    return this.enqueue(async () => {
      const file = this.requireFile(source.path, 'Commitment source');
      const verifyNote = async () => {
        if (await this.app.vault.read(file) !== source.text) throw new Error('The source note changed. Review its checks again.');
      };
      await verifyNote();
      return this.mutateDatabase(databasePath, 'commitment-rules', db => storeChecks(db, source),
        'durable', true, checksum, verifyNote);
    });
  }

  saveManualCheck(databasePath: string, id: number, period: string, passed: boolean, clock: CheckClock): Promise<unknown> {
    return this.enqueue(() => this.mutateDatabase(databasePath, 'manual-check',
      db => writeManualResult(db, id, period, passed, clock)));
  }

  previewCheckResults(databasePath: string, clock: CheckClock) {
    return this.inspectDatabase(databasePath, (db, checksum) => ({ checksum, count: canonicalCheckResults(db, clock).length }));
  }

  saveCheckResults(databasePath: string, clock: CheckClock, checksum: string): Promise<unknown> {
    return this.enqueue(() => this.mutateDatabase(databasePath, 'commitment-results',
      db => saveCanonicalCheckResults(db, clock), 'durable', true, checksum));
  }

  importHistoricalDaily(request: DailyRequest): Promise<DailyWriteResult> {
    return this.enqueue(async () => {
      if (request.replaceExisting && !request.expectedDatabaseChecksum) {
        throw new Error('Preview and confirm the complete day replacement before reimporting.');
      }
      const source = this.requireFile(request.filePath, 'Daily Note');
      if (await this.app.vault.read(source) !== request.sourceText) {
        throw new Error('The Daily Form changed after preview. Review it again before importing; no data was written.');
      }
      const input = await this.dailyInput(request);
      const mutation = await this.mutateDatabase(
        request.databasePath,
        'daily-import',
        (db) => {
          const result = writeHistoricalDailyNote(db, input);
          const now = new Date();
          const clock = { date: input.todayDate, minute: now.getHours() * 60 + now.getMinutes() };
          recordImportedCheckResults(db, input.noteDate, clock);
          const yesterday = addIsoDays(clock.date, -1);
          if (yesterday !== input.noteDate) recordImportedCheckResults(db, yesterday, clock);
          return result;
        },
        'durable',
        true,
        request.expectedDatabaseChecksum,
        async () => {
          if (await this.app.vault.read(source) !== request.sourceText) {
            throw new Error('The Daily Form changed during import. Review it again; no data was written.');
          }
        },
      );
      return {
        ...mutation.value,
        backupPath: mutation.backupPath,
        backupsPruned: mutation.backupsPruned,
        backupRetentionWarning: mutation.backupRetentionWarning,
        databasePath: mutation.databasePath,
        sourceChecksum: input.sourceChecksum,
      };
    });
  }

  reconcileMilestones(
    request: DailyRequest,
  ): Promise<MilestoneReconciliationResult & BackupMutationMetadata> {
    return this.enqueue(async () => {
      const input = await this.dailyInput(request);
      const mutation = await this.mutateDatabase(
        request.databasePath,
        'milestones',
        (db) => reconcileImportedMilestones(db, input),
      );
      return {
        ...mutation.value,
        backupPath: mutation.backupPath,
        backupsPruned: mutation.backupsPruned,
        backupRetentionWarning: mutation.backupRetentionWarning,
      };
    });
  }

  async previewPlanning(request: PlanningRequest): Promise<PlanningSyncResult> {
    const notes = await this.planningInputs(request.notes);
    return this.inspectDatabase(
      request.databasePath,
      (db) => syncPlanningNotes(db, notes, request.cutoffDate),
    );
  }

  syncPlanning(request: PlanningRequest): Promise<PlanningSyncResult & BackupMutationMetadata> {
    return this.enqueue(async () => {
      const notes = await this.planningInputs(request.notes);
      const mutation = await this.mutateDatabase(
        request.databasePath,
        'planning-sync',
        (db) => syncPlanningNotes(db, notes, request.cutoffDate),
        'ephemeral',
      );
      return {
        ...mutation.value,
        backupPath: mutation.backupPath,
        backupsPruned: mutation.backupsPruned,
        backupRetentionWarning: mutation.backupRetentionWarning,
      };
    });
  }

  syncPlanningDate(
    request: PlanningDateRequest,
  ): Promise<PlanningDateSyncResult & BackupMutationMetadata> {
    return this.enqueue(async () => {
      const note = request.note == null
        ? null
        : (await this.planningInputs([request.note]))[0];
      const preview = await this.inspectDatabase(
        request.databasePath,
        (db) => syncPlanningDateProjection(db, request.noteDate, note),
      );
      if (!preview.changed) {
        return {
          ...preview,
          backupPath: null,
          backupsPruned: 0,
          backupRetentionWarning: null,
        };
      }
      const mutation = await this.mutateDatabase(
        request.databasePath,
        'planning-date-sync',
        (db) => syncPlanningDateProjection(db, request.noteDate, note),
        'ephemeral',
      );
      return {
        ...mutation.value,
        backupPath: mutation.backupPath,
        backupsPruned: mutation.backupsPruned,
        backupRetentionWarning: mutation.backupRetentionWarning,
      };
    });
  }

  async inspectWeekly(request: WeeklyRequest): Promise<WeeklyImportResult> {
    const input = await this.weeklyInput(request);
    return this.inspectDatabase(request.databasePath, (db) => inspectWeeklyPlan(db, input));
  }

  importWeekly(request: WeeklyRequest): Promise<WeeklyWriteResult> {
    return this.enqueue(async () => {
      const input = await this.weeklyInput(request);
      const mutation = await this.mutateDatabase(
        request.databasePath,
        'weekly-import',
        (db) => writeWeeklyPlan(db, input),
      );
      return {
        ...mutation.value,
        backupPath: mutation.backupPath,
        backupsPruned: mutation.backupsPruned,
        backupRetentionWarning: mutation.backupRetentionWarning,
        databasePath: mutation.databasePath,
        sourceChecksum: input.sourceChecksum,
      };
    });
  }

  async previewWeeklyDailyNoteWrites(
    request: WeeklyDailyNoteWriteRequest,
  ): Promise<WeeklyNoteWritePreview> {
    const notes = await this.dailyWriteInputs(request.notes);
    return this.inspectDatabase(
      request.databasePath,
      (db) => prepareWeeklyDailyNoteWrites(db, request.selector, request.todayDate, notes),
    );
  }

  writeWeeklyDailyNotes(request: WeeklyDailyNoteWriteRequest): Promise<WeeklyNoteWritePreview> {
    return this.enqueue(async () => {
      const preview = await this.previewWeeklyDailyNoteWrites(request);
      const writable = preview.notes.filter((note) => note.updatedText != null);
      const originals = new Map<string, string>();
      for (const note of writable) {
        const file = this.requireFile(note.filePath, 'Daily Note');
        const current = await this.app.vault.read(file);
        if (await sha256Text(current) !== note.sourceChecksum) {
          throw new Error(`${note.fileName} changed during preview. Refresh and retry; no notes were written.`);
        }
        originals.set(note.filePath, current);
      }
      const modified: TFile[] = [];
      try {
        for (const note of writable) {
          const file = this.requireFile(note.filePath, 'Daily Note');
          await this.app.vault.modify(file, note.updatedText!);
          modified.push(file);
        }
      } catch (error) {
        for (const file of modified.reverse()) {
          const original = originals.get(file.path);
          if (original != null) await this.app.vault.modify(file, original);
        }
        throw new Error(
          `Weekly-plan note write failed; modified notes were restored. ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return preview;
    });
  }

  async previewAdminEventStage(request: AdminEventStageRequest): Promise<AdminEventStagePreview> {
    return prepareAdminEventStage({
      ...request,
      sourceChecksum: await sha256Text(request.sourceText),
    });
  }

  stageAdminEvent(preview: AdminEventStagePreview): Promise<AdminEventStagePreview> {
    return this.stageNotePreview(preview);
  }

  previewFinanceEntryStage(request: FinanceEntryStageRequest): Promise<FinanceEntryStagePreview> {
    return prepareFinanceEntryStage(request);
  }

  stageFinanceEntry(preview: FinanceEntryStagePreview): Promise<FinanceEntryStagePreview> {
    return this.stageNotePreview(preview);
  }

  previewValuationRateStage(request: ValuationRateStageRequest): Promise<ValuationRateStagePreview> {
    return prepareValuationRateStage(request);
  }

  stageValuationRates(preview: ValuationRateStagePreview): Promise<ValuationRateStagePreview> {
    return this.stageNotePreview(preview);
  }

  removeImportedForm(request: ImportedFormRemovalRequest): Promise<void> {
    return this.enqueue(async () => {
      const file = this.requireFile(request.filePath, 'Imported form source note');
      await this.app.vault.process(file, (sourceText) => removeImportedFormBlock({
        kind: request.kind,
        expectedFormText: request.expectedFormText,
        sourceText,
      }));
    });
  }

  private stageNotePreview<T extends { filePath: string; fileName: string; sourceChecksum: string; updatedText: string }>(
    preview: T,
  ): Promise<T> {
    return this.enqueue(async () => {
      const file = this.requireFile(preview.filePath, 'Daily Note');
      const current = await this.app.vault.read(file);
      if (await sha256Text(current) !== preview.sourceChecksum) {
        throw new Error(`${preview.fileName} changed during preview. Refresh and retry; no note was written.`);
      }
      await this.app.vault.modify(file, preview.updatedText);
      return preview;
    });
  }

  private async dailyInput(request: DailyRequest): Promise<DailyNoteInput> {
    return {
      ...request,
      sourceChecksum: await sha256Text(request.sourceText),
      pluginVersion: this.pluginVersion,
    };
  }

  private async weeklyInput(request: WeeklyRequest): Promise<WeeklyNoteInput> {
    return { ...request, sourceChecksum: await sha256Text(request.sourceText) };
  }

  private async budgetInput(request: BudgetRequest): Promise<BudgetFormInput> {
    return { ...request, sourceChecksum: await sha256Text(request.sourceText) };
  }

  private async planningInputs(notes: PlanningNoteRequest[]): Promise<PlanningNote[]> {
    return Promise.all(notes.map(async (note) => ({
      ...note,
      sourceChecksum: await sha256Text(note.sourceText),
    })));
  }

  private async dailyWriteInputs(
    notes: Array<Omit<DailyNoteWriteInput, 'sourceChecksum'>>,
  ): Promise<DailyNoteWriteInput[]> {
    return Promise.all(notes.map(async (note) => ({
      ...note,
      sourceChecksum: await sha256Text(note.sourceText),
    })));
  }

  private async inspectDatabase<T>(
    databasePathSetting: string,
    operation: (db: Database, databaseChecksum: string) => T,
  ): Promise<T> {
    const databasePath = normalizeVaultDatabasePath(databasePathSetting);
    const file = this.requireFile(databasePath, 'Examined Human database');
    await this.assertNoUncheckpointedWal(databasePath);
    const bytes = new Uint8Array(await this.app.vault.readBinary(file));
    const databaseChecksum = await sha256Bytes(bytes);
    const SQL = await getSqlJs();
    const db = new SQL.Database(bytes);
    try {
      db.run('PRAGMA foreign_keys = ON');
      return operation(db, databaseChecksum);
    } finally {
      db.close();
    }
  }

  private async mutateDatabase<T>(
    databasePathSetting: string,
    backupLabel: string,
    operation: (db: Database) => T,
    durability: DatabaseMutationDurability | ((value: T) => DatabaseMutationDurability) = 'durable',
    enforceForeignKeysDuringMutation = true,
    expectedDatabaseChecksum?: string,
    beforePersist?: () => Promise<void>,
  ): Promise<{ value: T; backupPath: string | null; databasePath: string; backupsPruned: number; backupRetentionWarning: string | null }> {
    const databasePath = normalizeVaultDatabasePath(databasePathSetting);
    const databaseFile = this.requireFile(databasePath, 'Examined Human database');
    await this.assertNoUncheckpointedWal(databasePath);
    const originalBytes = new Uint8Array(await this.app.vault.readBinary(databaseFile));
    const originalChecksum = await sha256Bytes(originalBytes);
    if (expectedDatabaseChecksum && originalChecksum !== expectedDatabaseChecksum) {
      throw new Error('The database changed after preview. Review and confirm the action again; no data was written.');
    }
    const SQL = await getSqlJs();
    const db = new SQL.Database(originalBytes);
    try {
      const value = runDatabaseTransaction(db, operation, enforceForeignKeysDuringMutation);
      const stagedBytes = db.export();
      await this.assertNoUncheckpointedWal(databasePath);
      const currentBytes = new Uint8Array(await this.app.vault.readBinary(databaseFile));
      if (await sha256Bytes(currentBytes) !== originalChecksum) {
        throw new Error('EH.db changed during validation. Refresh and retry; no data was written.');
      }
      const resolvedDurability = typeof durability === 'function' ? durability(value) : durability;
      const backupPath = shouldCreateDatabaseBackup(resolvedDurability)
        ? await this.createBackup(databasePath, originalBytes, backupLabel)
        : null;
      if (beforePersist) await beforePersist();
      // Backup storage can yield to external writers. Recheck immediately before
      // replacement as well as before backup creation.
      await this.assertNoUncheckpointedWal(databasePath);
      if (await sha256Bytes(new Uint8Array(await this.app.vault.readBinary(databaseFile))) !== originalChecksum) {
        throw new Error('EH.db changed before replacement. Refresh and retry; no data was written.');
      }
      await this.app.vault.modifyBinary(databaseFile, arrayBufferFrom(stagedBytes));
      try {
        await this.verifyWrittenDatabase(databaseFile, stagedBytes);
      } catch (error) {
        await this.app.vault.modifyBinary(databaseFile, arrayBufferFrom(originalBytes));
        throw new Error(
          `The staged database failed post-write verification and the original was restored. ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      const retention = backupPath
        ? await this.pruneBackups(databasePath, backupPath)
        : { backupsPruned: 0, backupRetentionWarning: null };
      return { value, backupPath, databasePath, ...retention };
    } finally {
      db.close();
    }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(async () => {
      this.activeWrites += 1;
      try {
        return await operation();
      } finally {
        this.activeWrites -= 1;
      }
    });
    this.writeQueue = run.then(() => undefined, () => undefined);
    return run;
  }

  private async assertNoUncheckpointedWal(databasePath: string): Promise<void> {
    const walStats = await this.app.vault.adapter.stat(`${databasePath}-wal`);
    if (hasUncheckpointedWal(walStats?.size)) throw new Error(UNCHECKPOINTED_WAL_MESSAGE);
  }

  private requireFile(path: string, label: string): TFile {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error(`${label} was not found inside the vault: ${path}`);
    return file;
  }

  private async createBackup(databasePath: string, bytes: Uint8Array, label = 'meals'): Promise<string> {
    const slash = databasePath.lastIndexOf('/');
    const fileName = slash >= 0 ? databasePath.slice(slash + 1) : databasePath;
    const dot = fileName.lastIndexOf('.');
    const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
    const extension = dot > 0 ? fileName.slice(dot) : '.db';
    const backupDirectory = normalizePath(backupDirectoryForDatabase(databasePath));
    await this.ensureFolder(backupDirectory);
    const backupPath = normalizePath(
      `${backupDirectory}/${stem}.before-${label}-${backupTimestamp()}${extension}`,
    );
    if (await this.app.vault.adapter.exists(backupPath)) {
      throw new Error(`Refusing to overwrite an existing database backup: ${backupPath}`);
    }
    await this.app.vault.adapter.writeBinary(backupPath, arrayBufferFrom(bytes));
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
      const listing = await this.app.vault.adapter.list(backupDirectory);
      const removals = pluginBackupRetentionPlan(databasePath, listing.files, limit, protectedPath);
      for (const path of removals) {
        const stat = await this.app.vault.adapter.stat(path);
        if (stat?.type !== 'file') continue;
        await this.app.vault.adapter.remove(path);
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
        const existing = this.app.vault.getAbstractFileByPath(candidate);
        if (!existing) return null;
        return existing instanceof TFolder ? 'folder' : 'file';
      },
      persistedType: async (candidate): Promise<StorageEntryType | null> => {
        const stat = await this.app.vault.adapter.stat(candidate);
        return stat?.type ?? null;
      },
      createFolder: async (candidate): Promise<void> => {
        await this.app.vault.createFolder(candidate);
      },
    }, path);
  }

  private async verifyWrittenDatabase(file: TFile, expectedBytes: Uint8Array): Promise<void> {
    const writtenBytes = new Uint8Array(await this.app.vault.readBinary(file));
    const [writtenChecksum, expectedChecksum] = await Promise.all([
      sha256Bytes(writtenBytes),
      sha256Bytes(expectedBytes),
    ]);
    if (writtenChecksum !== expectedChecksum) throw new Error('The database bytes do not match the staged write.');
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

/** @deprecated Import LoggerService from logger/service.ts. */
export { LoggerService as NativeLoggerWriteService };
