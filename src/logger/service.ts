import { assertMealImportSchema } from './meal-import.ts';
import { inspectMedicalForm, writeMedicalForm, type MedicalInput } from './medical.ts';
import type { App } from 'obsidian';
import type { Database } from 'sql.js';
import { hasEngagementHierarchy } from '../domain/engagement-hierarchy.ts';
import { queryRows } from '../read-models/sql.ts';
import { applyDailyMetricsEdit, applyDailyRowEdit, type DailyEditSection, type DailyMetricValues, type DailyRowEdit } from './daily-row-edit.ts';
import {
  applyDailyDraftImport,
  applyMcpDraftMutation,
  planDailyDraftImport,
  readMcpDailyDraftSnapshot,
  saveBulkDailyDraft,
  type DraftImportChoices,
  type McpDraftMutationInput,
} from './daily-draft-import.ts';
import { updateInferredCommitmentSleep } from '../read-models/daily-commitment-projection.ts';
import type { DailyAssessmentQueryResult } from '../read-models/daily.ts';
import { evaluateClosingCommitments } from '../commitments/evaluation.ts';
import { assertDailyDraftPreservesDetails, exportDirectDaily, readDailyEditorState, readValidatedDailyDates, readFutureDraftDates, readDailyMarkdownDraft, saveDailyDraft, saveDailySnippetBatch, saveDailyMetricsDraft, saveDailyMarkdownDraft, recordDailyValidation, validateDailyDraft, type DailyDraftIssue, type DraftPreviewKeys, type DirectDailyEdit } from './daily-direct.ts';
import type { NutritionThresholds } from './meals.ts';
import { normalizeVaultDatabasePath } from '../database-path.ts';
import createSchemaV1Sql from '../../migrations/000_create_schema_v1.sql';
import { seedNewDatabaseStarterCatalog } from './starter-catalog-seed.ts';
import { readExerciseForMuscleEditor, writeExerciseMuscleMappings, type ExerciseMuscleMappingEdit } from './exercise-muscle-mappings.ts';
import { sha256Text } from './checksum.ts';
import {
  inspectDailyNote,
  reviewDailyNote,
  reconcileImportedMilestones,
  writeHistoricalDailyNote,
  type MilestoneReconciliationResult,
  type DailyImportResult,
  type DailyInspection,
  type DailyNoteInput,
} from './daily-note.ts';
import {
  syncPlanningDate as syncPlanningDateProjection,
  type PlanningNote,
  type PlanningDateSyncResult,
} from './planning.ts';
import { applyAdminEvents } from './admin/command-handlers.ts';
import type { AdminFieldChange } from './admin/named-fields.ts';
import { assertSchemaV1, requireIsoDate } from './database-utils.ts';
import { splitAdminFields } from '../forms/command-fields.ts';
import {
  previewSchemaV1Upgrade,
  upgradeV5ToOfficialSchemaV1,
  type SchemaV1UpgradePreview,
} from './schema-upgrade.ts';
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
import { finalizeClosingSqlRules } from '../commitments/sql-import.ts';
import { runDatabaseTransaction } from './persistence/sqlite-transaction.ts';
import { VaultDatabaseStorage, requireVaultFile, type BackupMutationMetadata, type CreatedDatabaseResult } from './persistence/vault-database.ts';
import { removeImportedFormBlock } from './form-removal.ts';
import type { EhFormKind } from '../forms/form-document.ts';

export type { BackupMutationMetadata, CreatedDatabaseResult } from './persistence/vault-database.ts';

const STALE_MCP_DRAFT = 'The draft revision is for a different date or database, or the database changed since reading the draft. Read this date again.';

export function backupMutationOutput(metadata: BackupMutationMetadata): string[] {
  const lines = [metadata.backupPath
    ? `Backup: ${metadata.backupPath}`
    : 'Backup: automatic backups are limited to Daily imports.'];
  if (metadata.backupsPruned > 0) {
    lines.push(`Backup retention: removed ${metadata.backupsPruned} older plugin backup${metadata.backupsPruned === 1 ? '' : 's'}.`);
  }
  if (metadata.backupRetentionWarning) lines.push(`Backup retention warning: ${metadata.backupRetentionWarning}`);
  return lines;
}

export interface SchemaV1UpgradeResult extends SchemaV1UpgradePreview, BackupMutationMetadata {
  databasePath: string;
}

export interface DailyRequest extends Omit<DailyNoteInput, 'sourceChecksum' | 'pluginVersion'> {
  databasePath: string;
  /** Database snapshot reviewed in the confirmation dialog. */
  expectedDatabaseChecksum?: string;
}

export type DailyDraftPreviewRequest = Omit<DailyRequest, 'sourceText'>;
export interface DailyDraftDisplay {
  assessment?: DailyAssessmentQueryResult;
  inspection?: DailyInspection | null;
  issues: DailyDraftIssue[];
  keys: DraftPreviewKeys;
  confirmations: Array<{ key: string; id: number; time: string }>;
}

export interface DailyPreview extends DailyInspection {
  databaseChecksum: string;
}

export interface DailyWriteResult extends DailyImportResult, BackupMutationMetadata {
  databasePath: string;
  sourceChecksum: string;
}

export type PlanningNoteRequest = Omit<PlanningNote, 'sourceChecksum'>;

export interface PlanningDateRequest {
  databasePath: string;
  noteDate: string;
  note: PlanningNoteRequest | null;
}

export interface AdminCommandsPreview {
  readonly databasePath: string;
  readonly databaseChecksum: string;
  readonly date: string;
  readonly firstDayOfWeek: number;
  readonly commands: readonly string[];
  readonly changes: readonly AdminFieldChange[];
}

function executeAdminCommands(db: Database, commands: readonly string[], date: string, firstDayOfWeek: number) {
  assertSchemaV1(db);
  requireIsoDate(date, 'Command date');
  if (commands.length === 0) throw new Error('Enter at least one command.');
  const events = commands.map((raw, index) => {
    if (!raw.trim() || /\r|\n/.test(raw)) throw new Error('Each command must occupy one nonempty line.');
    try {
      const [command, ...args] = splitAdminFields(raw);
      return { raw, command, args };
    } catch (error) {
      throw new Error(`Command ${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  const errors: string[] = [];
  const changes: AdminFieldChange[] = [];
  for (const [index, event] of events.entries()) {
    applyAdminEvents(db, [event], date, errors, firstDayOfWeek, date, changes);
    if (errors.length) throw new Error(`Command ${index + 1}: ${errors.join('\n')}`);
  }
  return changes;
}

export type FinanceEntryStageRequest = FinanceEntryStageInput;
export type ValuationRateStageRequest = ValuationRateStageInput;

export interface ImportedFormRemovalRequest {
  fileName: string;
  filePath: string;
  kind: EhFormKind;
  expectedFormText: string;
}

export interface MedicalRequest extends Omit<MedicalInput, 'sourceChecksum' | 'pluginVersion'> {
  databasePath: string;
  expectedDatabaseChecksum?: string;
}

export class LoggerService {
  private readonly storage: VaultDatabaseStorage;
  private writeQueue: Promise<void> = Promise.resolve();
  private activeWrites = 0;

  constructor(
    private app: App,
    private pluginVersion: string,
    backupRetentionLimit: () => number = () => 0,
    private firstDayOfWeek: () => number = () => 1,
  ) {
    this.storage = new VaultDatabaseStorage(app.vault, backupRetentionLimit);
  }

  get isRunning(): boolean {
    return this.activeWrites > 0;
  }

  async inspectMedical(request: MedicalRequest) {
    const input = { ...request, sourceChecksum: await sha256Text(request.sourceText), pluginVersion: this.pluginVersion };
    return this.storage.inspect(request.databasePath, (db, databaseChecksum) => ({ ...inspectMedicalForm(db, input), databaseChecksum }));
  }

  importMedical(request: MedicalRequest) {
    return this.enqueue(async () => {
      if (!request.expectedDatabaseChecksum) throw new Error('Preview and confirm the complete Medical Form before importing.');
      const file = requireVaultFile(this.app.vault, request.filePath, 'Medical Form');
      const assertSource = async () => {
        if (await this.app.vault.read(file) !== request.sourceText) throw new Error('The Medical Form changed after preview; review it again.');
      };
      await assertSource();
      const input = { ...request, sourceChecksum: await sha256Text(request.sourceText), pluginVersion: this.pluginVersion };
      return this.storage.mutate(request.databasePath, db => writeMedicalForm(db, input),
        { expectedDatabaseChecksum: request.expectedDatabaseChecksum, beforePersist: assertSource });
    });
  }

  createDatabase(databasePathSetting: string): Promise<CreatedDatabaseResult> {
    return this.enqueue(() => this.storage.create(databasePathSetting, db => {
      db.run(createSchemaV1Sql);
      seedNewDatabaseStarterCatalog(db);
      db.run('PRAGMA foreign_keys = ON');
      assertMealImportSchema(db);
    }));
  }

  listExercisesForMuscleEditor(databasePath: string) {
    return this.storage.inspect(databasePath, db => queryRows(db, 'SELECT id, name FROM exercises ORDER BY name COLLATE NOCASE, id')
      .map(row => ({ id: Number(row.id), name: String(row.name) })));
  }

  inspectExerciseMuscleMappings(databasePath: string, exerciseId: number) {
    return this.storage.inspect(databasePath, (db, databaseChecksum) => ({
      ...readExerciseForMuscleEditor(db, exerciseId), databaseChecksum,
    }));
  }

  saveExerciseMuscleMappings(databasePath: string, edit: ExerciseMuscleMappingEdit, databaseChecksum: string) {
    return this.enqueue(async () => {
      if (!databaseChecksum) throw new Error('Review the current muscle mappings before saving.');
      return this.storage.mutate(databasePath, db => writeExerciseMuscleMappings(db, edit),
        { expectedDatabaseChecksum: databaseChecksum });
    });
  }

  inspectSchemaV1Upgrade(databasePathSetting: string): Promise<SchemaV1UpgradePreview & { databaseChecksum: string }> {
    return this.storage.inspect(databasePathSetting, (db, databaseChecksum) => ({ ...previewSchemaV1Upgrade(db), databaseChecksum }));
  }

  upgradeToOfficialSchemaV1(databasePathSetting: string, expectedDatabaseChecksum: string): Promise<SchemaV1UpgradeResult> {
    return this.enqueue(async () => {
      if (!expectedDatabaseChecksum) throw new Error('Preview and confirm the schema update before applying it.');
      const mutation = await this.storage.mutate(
        databasePathSetting,
        db => {
          if (!previewSchemaV1Upgrade(db).needed) throw new Error('Already updated.');
          return upgradeV5ToOfficialSchemaV1(db);
        },
        { enforceForeignKeys: false, expectedDatabaseChecksum },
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

  async inspectDaily(request: DailyRequest): Promise<DailyPreview> {
    const input = await this.dailyInput(request);
    return this.storage.inspect(request.databasePath, (db, databaseChecksum) => ({
      ...inspectDailyNote(db, input), databaseChecksum,
    }));
  }

  /** Obsidian rename events maintain only the optional note path. No note
   * contents or canonical settings are mirrored. */
  followEngagementNoteRename(databasePath:string,oldPath:string,newPath:string):Promise<void>{
    return this.enqueue(async()=>{
      const affected=(db:Database)=>hasEngagementHierarchy(db)
        ? queryRows(db,'SELECT id,linked_note_path FROM engagements WHERE linked_note_path IS NOT NULL')
          .filter(row=>String(row.linked_note_path)===oldPath||String(row.linked_note_path).startsWith(oldPath+'/'))
        : [];
      const preview=await this.storage.inspect(databasePath,(db,checksum)=>({rows:affected(db),checksum}));
      if(!preview.rows.length)return;
      await this.storage.mutate(databasePath,db=>{
        for(const row of affected(db))db.run('UPDATE engagements SET linked_note_path=? WHERE id=?',[
          newPath+String(row.linked_note_path).slice(oldPath.length),row.id]);
      }, { expectedDatabaseChecksum: preview.checksum });
    });
  }

  readDailyEditor(databasePath: string, date: string, request?: DailyDraftPreviewRequest) {
    return this.storage.inspect(databasePath, (db, checksum) => ({
      ...readDailyEditorState(db, date, request, this.pluginVersion, input => inspectDailyNote(db, input, false)),
      checksum,
    }));
  }

  readBulkDailyDraft(databasePath:string,date:string) {
    return this.storage.inspect(databasePath,(db,checksum)=>({text:exportDirectDaily(db,date),checksum}));
  }

  private mcpDraftRequest(databasePath: string, date: string, today: string, thresholds: NutritionThresholds, reference = 'USD', sleepBoundary = 21) {
    return {
      databasePath,
      noteDate: date,
      todayDate: today,
      fileName: date,
      filePath: '@eh/days/' + date,
      nutritionThresholds: thresholds,
      valuationLabel: reference,
      valuationReferenceUnit: reference,
      sleepDayBoundaryHour: sleepBoundary,
      firstDayOfWeek: this.firstDayOfWeek(),
    };
  }

  private mcpDraftRevision(databasePath: string, date: string, checksum: string): Promise<string> {
    return sha256Text(JSON.stringify([normalizeVaultDatabasePath(databasePath), date, checksum]));
  }

  readMcpDailyDraft(databasePath: string, date: string, today: string, thresholds: NutritionThresholds, reference = 'USD', sleepBoundary = 21) {
    const request = this.mcpDraftRequest(databasePath, date, today, thresholds, reference, sleepBoundary);
    return this.storage.inspect(databasePath, async (db, checksum) => ({
      ...readMcpDailyDraftSnapshot(db, date, request, this.pluginVersion, input => inspectDailyNote(db, input, false)),
      revision: await this.mcpDraftRevision(databasePath, date, checksum),
    }));
  }

  previewMcpDailyDraft(databasePath: string, revision: string, date: string, today: string, input: McpDraftMutationInput, thresholds: NutritionThresholds, reference = 'USD', sleepBoundary = 21) {
    requireIsoDate(date, 'Date');
    if (!revision) throw new Error('Pass the revision returned by read_daily_draft for this date.');
    const request = this.mcpDraftRequest(databasePath, date, today, thresholds, reference, sleepBoundary);
    return this.storage.inspect(databasePath, async (db, checksum) => {
      if (await this.mcpDraftRevision(databasePath, date, checksum) !== revision) {
        throw new Error(STALE_MCP_DRAFT);
      }
      const { rows, issues, ...result } = applyMcpDraftMutation(db, date, today, input, request, this.pluginVersion, note => inspectDailyNote(db, note, false), true);
      return {
        ...result,
        // Hypothetical edits can renumber rows. Only the base snapshot has usable targets.
        rows: rows.map(({ section, text }) => ({ section, text })),
        issues: issues.map(({ section, text, message }) => ({ section, text, message })),
        revision,
      };
    });
  }

  saveMcpDailyDraft(databasePath: string, revision: string, date: string, today: string, input: McpDraftMutationInput, thresholds: NutritionThresholds, reference = 'USD', sleepBoundary = 21) {
    return this.enqueue(async () => {
      requireIsoDate(date, 'Date');
      if (!revision) throw new Error('Pass the revision returned by read_daily_draft for this date.');
      const request = this.mcpDraftRequest(databasePath, date, today, thresholds, reference, sleepBoundary);
      const { value, databaseChecksum } = await this.storage.mutate(
        databasePath,
        db => applyMcpDraftMutation(db, date, today, input, request, this.pluginVersion, note => inspectDailyNote(db, note, false)),
        {
          expectedDatabaseChecksum: async checksum => await this.mcpDraftRevision(databasePath, date, checksum) === revision,
          staleMessage: STALE_MCP_DRAFT,
          shouldPersist: result => result.saved > 0,
        },
      );
      return { ...value, databaseChecksum, revision: await this.mcpDraftRevision(databasePath, date, databaseChecksum) };
    });
  }

  saveBulkDailyDraft(databasePath:string,checksum:string,date:string,today:string,source:string,thresholds:NutritionThresholds) {
    return this.enqueue(async()=>{
      if(!checksum)throw new Error('Open Bulk Edit before saving.');
      const {value,databaseChecksum}=await this.storage.mutate(databasePath,db=>{
        const result=saveBulkDailyDraft(db,source,date,today,thresholds);
        return {...result,text:exportDirectDaily(db,date)};
      },{expectedDatabaseChecksum:checksum,staleMessage:'The database changed since Bulk Edit opened. Keep your text and reopen Bulk Edit. Nothing was saved.'});
      return {...value,checksum:databaseChecksum};
    });
  }

  readDailySidebarDates(databasePath:string,today:string) {
    return this.storage.inspect(databasePath, db=>({
      validated:readValidatedDailyDates(db),futureDrafts:readFutureDraftDates(db,today),
    }));
  }

  saveDailyEntry(databasePath: string, checksum: string, edit: DirectDailyEdit, _reference='USD') {
    return this.enqueue(async () => {
      if (!checksum) throw new Error('Open the working draft before saving an entry.');
      return this.storage.mutate(databasePath,db=>saveDailyDraft(db,edit),{expectedDatabaseChecksum:checksum});
    });
  }

  saveDailySnippetEntries(databasePath: string, checksum: string, date: string, today: string, entries: readonly { section: DailyEditSection; lines: readonly string[] }[]) {
    return this.enqueue(async () => {
      if (!checksum) throw new Error('Open the working draft before adding a snippet.');
      return this.storage.mutate(databasePath, db => saveDailySnippetBatch(db, date, today, entries), { expectedDatabaseChecksum: checksum });
    });
  }

  saveDailyMetrics(databasePath: string, checksum:string, date:string, today:string, values: DailyMetricValues, _reference='USD') {
    return this.enqueue(async () => {
      if (!checksum) throw new Error('Open the working draft before saving Daily Metrics.');
      return this.storage.mutate(databasePath,db=>saveDailyMetricsDraft(db,date,today,values),{expectedDatabaseChecksum:checksum});
    });
  }

  async inspectDailyDraftImport(request:DailyRequest) {
    const input=await this.dailyInput({...request,validationDraft:true});
    return this.storage.inspect(request.databasePath,(db,databaseChecksum)=>({
      databaseChecksum,
      plan:planDailyDraftImport(db,input.sourceText,input.noteDate),
      inspection:inspectDailyNote(db,input,false),
      partial:reviewDailyNote(db,input),
    }));
  }

  importDailyFormDraft(request:DailyRequest, choices:DraftImportChoices):Promise<void> {
    return this.enqueue(async()=>{
      if(!request.expectedDatabaseChecksum)throw new Error('Review the import before writing a draft.');
      const source=requireVaultFile(this.app.vault, request.filePath,'Daily Note');
      const checkSource=async()=>{
        if(await this.app.vault.read(source)!==request.sourceText)
          throw new Error('The Daily Form changed after review. Reopen Import Daily Form. Nothing was saved.');
      };
      await checkSource();
      await this.storage.mutate(request.databasePath,db=>
        applyDailyDraftImport(db,request.sourceText,request.noteDate,request.todayDate,request.nutritionThresholds,choices),{
        expectedDatabaseChecksum:request.expectedDatabaseChecksum,beforePersist:checkSource,
      });
    });
  }

  applyDailyMarkdownDraft(request:DailyRequest):Promise<void> {
    return this.enqueue(async()=>{
      if(!request.expectedDatabaseChecksum)throw new Error('Review the Markdown preview before applying it as a draft.');
      const source=requireVaultFile(this.app.vault, request.filePath,'Daily Note');
      const checkSource=async()=>{
        if(await this.app.vault.read(source)!==request.sourceText)
          throw new Error('The Daily Form changed after preview. Review it again; nothing was saved.');
      };
      await checkSource();
      await this.storage.mutate(request.databasePath,db=>saveDailyMarkdownDraft(db,request.noteDate,request.sourceText),{
        expectedDatabaseChecksum:request.expectedDatabaseChecksum,
        beforePersist:checkSource,
      });
    });
  }

  validateDailyDay(databasePath:string,checksum:string,date:string,today:string,thresholds:NutritionThresholds,reference='USD',sleepBoundary=21) {
    return this.enqueue(async()=>{
      if(date>today)throw new Error('Future days can be drafted but not validated.');
      const snapshot=await this.storage.inspect(databasePath,(db,current)=>({markdown:readDailyMarkdownDraft(db,date),current}));
      if(snapshot.current!==checksum)throw new Error('The database changed after preview. Refresh and retry; no data was written.');
      const input=snapshot.markdown===null?null:await this.dailyInput({
        databasePath, noteDate:date, todayDate:today, fileName:date, filePath:'@eh/days/'+date,
        sourceText:snapshot.markdown, nutritionThresholds:thresholds, valuationReferenceUnit:reference,sleepDayBoundaryHour:sleepBoundary,
        replaceExisting:true, activeMarkdownOnly:true, validationDraft:true,
      });
      return this.storage.mutate(databasePath,db=>{
        if(input){
          assertDailyDraftPreservesDetails(db,date);
          writeHistoricalDailyNote(db,input);
          recordDailyValidation(db,date);
        }else{
          validateDailyDraft(db,date,today,thresholds);
          updateInferredCommitmentSleep(db,date,today,sleepBoundary);
        }
        return {commitmentResults:evaluateClosingCommitments(db,date,reference)};
      },{
        expectedDatabaseChecksum:checksum,
        createDailyBackup:input!==null,
        afterTransaction:(db,result)=>finalizeClosingSqlRules(db,date,result,reference),
      });
    });
  }

  importHistoricalDaily(request: DailyRequest): Promise<DailyWriteResult> {
    return this.enqueue(async () => {
      if (request.replaceExisting && !request.expectedDatabaseChecksum) {
        throw new Error('Preview and confirm the complete day replacement before reimporting.');
      }
      const source = requireVaultFile(this.app.vault, request.filePath, 'Daily Note');
      if (await this.app.vault.read(source) !== request.sourceText) {
        throw new Error('The Daily Form changed after preview. Review it again before importing; no data was written.');
      }
      const input = await this.dailyInput({...request,validationDraft:false});
      const mutation = await this.storage.mutate(
        request.databasePath,
        db=>{
          const result=writeHistoricalDailyNote(db,input);
          recordDailyValidation(db,input.noteDate);
          return result;
        },
        {
          createDailyBackup: true,
          afterTransaction: (db, value) => finalizeClosingSqlRules(db, input.noteDate, value, input.valuationReferenceUnit),
          expectedDatabaseChecksum: request.expectedDatabaseChecksum,
          beforePersist: async () => {
            if (await this.app.vault.read(source) !== request.sourceText) {
              throw new Error('The Daily Form changed during import. Review it again; no data was written.');
            }
          },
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
      const mutation = await this.storage.mutate(
        request.databasePath,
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

  syncPlanningDate(
    request: PlanningDateRequest,
  ): Promise<PlanningDateSyncResult & BackupMutationMetadata> {
    return this.enqueue(async () => {
      const note = request.note == null
        ? null
        : (await this.planningInputs([request.note]))[0];
      const preview = await this.storage.inspect(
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
      const mutation = await this.storage.mutate(
        request.databasePath,
        (db) => syncPlanningDateProjection(db, request.noteDate, note),
      );
      return {
        ...mutation.value,
        backupPath: mutation.backupPath,
        backupsPruned: mutation.backupsPruned,
        backupRetentionWarning: mutation.backupRetentionWarning,
      };
    });
  }

  previewAdminCommands(path: string, commands: readonly string[], date: string): Promise<AdminCommandsPreview> {
    const databasePath = normalizeVaultDatabasePath(path);
    const firstDayOfWeek = this.firstDayOfWeek();
    const reviewedCommands = Object.freeze(commands.map(command => command.trim()));
    return this.storage.inspect(databasePath, (db, databaseChecksum) => {
      const changes = runDatabaseTransaction(db, () => executeAdminCommands(db, reviewedCommands, date, firstDayOfWeek));
      return Object.freeze({ databasePath, databaseChecksum, date, firstDayOfWeek, commands: reviewedCommands, changes });
    });
  }

  applyConfirmedAdminCommands(preview: AdminCommandsPreview) {
    return this.enqueue(async () => {
      if (!preview.databaseChecksum) throw new Error('Preview and confirm the commands before saving.');
      return this.storage.mutate(preview.databasePath,
        db => executeAdminCommands(db, preview.commands, preview.date, preview.firstDayOfWeek),
        { expectedDatabaseChecksum: preview.databaseChecksum });
    });
  }

  previewFinanceEntryStage(request: FinanceEntryStageRequest): Promise<FinanceEntryStagePreview> {
    return prepareFinanceEntryStage(request);
  }

  stageFinanceEntry(preview: FinanceEntryStagePreview): Promise<FinanceEntryStagePreview> {
    return this.stageNotePreview(preview);
  }

  stageDailyRow(request:{databasePath:string;filePath:string;noteDate:string;sourceText:string;edit:DailyRowEdit}):Promise<void>{
    return this.enqueue(async()=>{
      await this.storage.inspect(request.databasePath,db=>{
        if(queryRows(db,'SELECT 1 FROM imported_notes WHERE note_date=? LIMIT 1',[request.noteDate]).length)
          throw new Error('Imported days are read-only here. Use the complete confirmed Daily reimport workflow.');
      });
      const updated=applyDailyRowEdit(request.sourceText,request.noteDate,request.edit);
      const file=requireVaultFile(this.app.vault, request.filePath,'Daily Note');
      await this.app.vault.process(file,current=>{
        if(current!==request.sourceText)throw new Error('The Daily Form changed while editing. Refresh and retry; nothing was written.');
        return updated;
      });
    });
  }

  stageDailyMetrics(request:{databasePath:string;filePath:string;noteDate:string;sourceText:string;values:Partial<DailyMetricValues>}):Promise<void>{
    return this.enqueue(async()=>{
      await this.storage.inspect(request.databasePath,db=>{
        if(queryRows(db,'SELECT 1 FROM imported_notes WHERE note_date=? LIMIT 1',[request.noteDate]).length)
          throw new Error('Imported days are read-only here. Use the complete confirmed Daily reimport workflow.');
      });
      const updated=applyDailyMetricsEdit(request.sourceText,request.noteDate,request.values);
      const file=requireVaultFile(this.app.vault, request.filePath,'Daily Note');
      await this.app.vault.process(file,current=>{
        if(current!==request.sourceText)throw new Error('The Daily Form changed while editing. Refresh and retry; nothing was written.');
        return updated;
      });
    });
  }

  previewValuationRateStage(request: ValuationRateStageRequest): Promise<ValuationRateStagePreview> {
    return prepareValuationRateStage(request);
  }

  stageValuationRates(preview: ValuationRateStagePreview): Promise<ValuationRateStagePreview> {
    return this.stageNotePreview(preview);
  }

  removeImportedForm(request: ImportedFormRemovalRequest): Promise<void> {
    return this.enqueue(async () => {
      const file = requireVaultFile(this.app.vault, request.filePath, 'Imported form source note');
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
      const file = requireVaultFile(this.app.vault, preview.filePath, 'Daily Note');
      const current = await this.app.vault.read(file);
      if (await sha256Text(current) !== preview.sourceChecksum) {
        throw new Error(`${preview.fileName} changed during preview. Refresh and retry; no note was written.`);
      }
      await this.app.vault.process(file, latest => {
        if (latest !== current) throw new Error(preview.fileName + ' changed during preview. Refresh and retry; no note was written.');
        return preview.updatedText;
      });
      return preview;
    });
  }

  private async dailyInput(request: DailyRequest): Promise<DailyNoteInput> {
    return {
      ...request,
      sourceChecksum: await sha256Text(request.sourceText),
      pluginVersion: this.pluginVersion,
      firstDayOfWeek: request.firstDayOfWeek ?? this.firstDayOfWeek(),
    };
  }

  private async planningInputs(notes: PlanningNoteRequest[]): Promise<PlanningNote[]> {
    return Promise.all(notes.map(async (note) => ({
      ...note,
      sourceChecksum: await sha256Text(note.sourceText),
    })));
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
}
