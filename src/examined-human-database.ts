import { queryMedicalDashboardPage, queryHealthObservations, queryDailyHealth, queryHealthCatalog, queryMedicalReport, medicalImportPaths, type HealthCatalogKind } from './read-models/medical.ts';
import { App } from 'obsidian';
import type { Database } from 'sql.js';
import { reviewDailyNote } from './logger/daily-note.ts';
import type { DailyRequest } from './logger/service.ts';
import type { PendingDailySources } from './forms/pending-daily-sources.ts';
import { queryWeeklyReview, type WeeklyReviewInput } from './read-models/weekly-review.ts';
import { normalizeVaultDatabasePath } from './database-path.ts';
import { hasUncheckpointedWal, UNCHECKPOINTED_WAL_MESSAGE } from './database-source.ts';
import type {
  CommandCatalog,
  FoodLibraryRecord,
} from './read-models/command-catalog.ts';
import { queryCommandCatalog, queryFoodLibrary } from './read-models/command-catalog.ts';
import type { ParsedCalendarDrafts, SessionQueryResult } from './read-models/calendar.ts';
import { querySessions } from './read-models/calendar.ts';
import { queryCommitmentOccurrences } from './read-models/commitment-occurrences.ts';
import { queryEngagementScope } from './read-models/engagement-scope.ts';
import type { DailyAssessmentQueryResult, DailyNoteIndexQueryResult } from './read-models/daily.ts';
import { queryDailyAssessment, queryDailyNoteIndex } from './read-models/daily.ts';
import type { DatabaseInspection } from './read-models/database-inspection.ts';
import { inspectDatabase } from './read-models/database-inspection.ts';
import type { EngagementDashboardQueryResult } from './read-models/engagement.ts';
import { queryEngagementDashboard } from './read-models/engagement.ts';
import type { ExerciseDashboardQueryResult } from './read-models/exercise.ts';
import { queryExerciseDashboard } from './read-models/exercise.ts';
import type { FinancialDashboardQueryResult, FinancialValuationOptions } from './read-models/finance.ts';
import { queryFinancialDashboard } from './read-models/finance.ts';
import type { NutritionDashboardQueryResult } from './read-models/nutrition.ts';
import { queryNutritionDashboard } from './read-models/nutrition.ts';
import type { WeeklyPlanIndexQueryResult } from './read-models/weekly.ts';
import {
  queryWeeklyPlanIndex,
} from './read-models/weekly.ts';
import { getSqlJs } from './sql-runtime.ts';
import type { CommitmentDraftProjectionOptions, CommitmentSqlDraftSnapshot } from './read-models/daily-commitment-projection.ts';
import {
  readDailyEditorState,
  readDirectDaily,
  readFutureDraftDates,
  readValidatedDailyDates,
  exportDirectDaily,
} from './logger/daily-direct.ts';
import { inspectDailyNote, type DailyNoteInput } from './logger/daily-note.ts';
import type { DailyDraftPreviewRequest } from './logger/service.ts';
import type { SqlRuleResult } from './commitments/sql-rules.ts';
import { queryDashboardOverview, type DashboardOverview } from './read-models/dashboard-overview.ts';
import { ANALYSIS_LIMITS } from './analytics/types.ts';
import { addIsoDays } from './domain/date.ts';
import { queryRows } from './read-models/sql.ts';
import { projectCommitments, type ProjectionOptions } from './commitments/projection.ts';
import { hasEngagementHierarchy } from './domain/engagement-hierarchy.ts';
import { planCommitmentPortfolioDraftDates, queryCommitmentPortfolio } from './read-models/commitment-progress.ts';
import { queryEngagementHeatmap, queryCommitmentHeatmap } from './read-models/heatmap.ts';
import type { HeatmapRange } from './heatmap/calendar.ts';
import type { CommitmentDefinition } from './commitments/definitions.ts';

interface RefreshSnapshot {
  owners: number;
  bytes?: Promise<Uint8Array<ArrayBuffer>>;
  checksum?: Promise<string>;
  database?: Promise<Database>;
  operations: Set<Promise<unknown>>;
}

export class ExaminedHumanDatabase {
  private readonly snapshots = new Map<string, RefreshSnapshot>();
  private readonly liveSqlBatches = new WeakMap<Uint8Array,Map<string,Promise<SqlRuleResult[]>>>();

  async withReadSnapshot<T>(path: string, work: () => Promise<T>): Promise<T> {
    let normalizedPath: string;
    try {
      normalizedPath = this.normalizeVaultPath(path);
    } catch {
      return work();
    }
    const snapshot = this.snapshots.get(normalizedPath) ?? { owners: 0, operations: new Set<Promise<unknown>>() };
    this.snapshots.set(normalizedPath, snapshot);
    snapshot.owners++;
    try {
      return await work();
    } finally {
      if (--snapshot.owners === 0) {
        this.snapshots.delete(normalizedPath);
        await Promise.allSettled(snapshot.operations);
        const database = await snapshot.database?.catch(() => undefined);
        database?.close();
      }
    }
  }

  async withRefreshSnapshot(path: string, refresh: () => Promise<void>): Promise<void> {
    return this.withReadSnapshot(path, refresh);
  }
  constructor(private app: App) {}

  normalizeVaultPath(databasePath: string): string {
    return normalizeVaultDatabasePath(databasePath);
  }

  healthCatalog(databasePath: string, kind: HealthCatalogKind) {
    return this.withDatabase(databasePath, db => queryHealthCatalog(db, kind));
  }
  medicalDashboardPage(databasePath: string, page: number, from?: string | null, through?: string) {
    return this.withDatabase(databasePath, db => queryMedicalDashboardPage(db, page, from, through));
  }
  healthObservations(databasePath:string,from:string|null,through:string){
    return this.withDatabase(databasePath,db=>queryHealthObservations(db,from,through));
  }
  dailyHealth(databasePath: string, date: string) {
    return this.withDatabase(databasePath, db => queryDailyHealth(db, date));
  }
  medicalReport(databasePath: string, id: number) {
    return this.withDatabase(databasePath, db => queryMedicalReport(db, id));
  }
  medicalImportPaths(databasePath: string, filePath: string) {
    return this.withDatabase(databasePath, db => medicalImportPaths(db, filePath));
  }

  async inspect(databasePath: string): Promise<DatabaseInspection> {
    return this.withDatabase(databasePath, inspectDatabase);
  }

  async dashboardOverview(databasePath: string, todayDate: string): Promise<DashboardOverview> {
    return this.withDatabase(databasePath, db => queryDashboardOverview(db, todayDate));
  }

  async sessionsBetween(
    databasePath: string,
    startDate: string,
    endDate: string,
    todayDate: string,
    includePlanning = true,
    pendingSources?: PendingDailySources | ((from: string, through: string) => Promise<PendingDailySources>),
    projectionOptions?: Pick<ProjectionOptions,'now'|'earliest'|'latest'>,
  ): Promise<SessionQueryResult> {
    return this.withDatabase(databasePath, async db => {
      const defs = projectionOptions && endDate >= todayDate
        ? queryCommitmentOccurrences(db, addIsoDays(startDate > todayDate ? startDate : todayDate, -1), endDate, todayDate)
          .filter(def => def.scopeIds.length && def.outcomes.some(period =>
            (period.end >= todayDate && (period.state === 'open' || period.state === 'upcoming')) ||
            (period.end >= addIsoDays(todayDate,-1) && (def.schedule.overnight ||
              (def.schedule.kind === 'weekly' && def.schedule.fixedSlots?.some(slot => slot.start > slot.end))))))
        : [];
      const projectionStart = defs.length ? addIsoDays(todayDate, -366) : startDate;
      const historyStart = startDate < projectionStart ? startDate : projectionStart;
      const deadline = defs.flatMap(def => def.outcomes.filter(period =>
        period.state === 'open' || period.state === 'upcoming').map(period => period.end)).sort().at(-1) ?? endDate;
      const cap = defs.length ? addIsoDays(endDate, 366) : endDate;
      const historyEnd = deadline < endDate ? endDate : deadline > cap ? cap : deadline;
      const pending = typeof pendingSources === 'function'
        ? await pendingSources(historyStart, historyEnd)
        : pendingSources;
      const parsedDrafts: ParsedCalendarDrafts | undefined = defs.length ? new Map() : undefined;
      const result = querySessions(db, startDate, endDate, todayDate, includePlanning, pending, true, parsedDrafts);
      if (projectionOptions && defs.length) {
        const history = querySessions(db, historyStart, historyEnd, todayDate, true, pending, false, parsedDrafts);
        const engagements = queryRows(db, `SELECT e.id,e.name,t.code AS type,${hasEngagementHierarchy(db)?'e.color':'NULL'} AS color
          FROM engagements e JOIN engagement_types t ON t.id=e.type_id`).map(row => ({
            id: Number(row.id), name: String(row.name), type: String(row.type), color: row.color == null ? null : String(row.color),
          }));
        result.projection = projectCommitments(defs, engagements, history.events, {from:startDate,through:endDate,today:todayDate,importedDates:new Set(history.importedDates),...projectionOptions});
      }
      return result;
    });
  }


  commitments(databasePath:string,from:string,through:string,today:string,engagementId?:number){
    return this.withDatabase(databasePath,db=>queryCommitmentOccurrences(db,from,through,today,engagementId));
  }
  commitmentPortfolio(
    databasePath: string,
    from: string,
    through: string,
    today: string,
    pending?: PendingDailySources | ((dates: ReadonlySet<string>) => Promise<PendingDailySources>),
    reference = 'USD',
    includeHistory = false,
    commitmentId?: number,
    draftConfig?: Pick<CommitmentDraftProjectionOptions,'thresholds'|'sleepBoundary'>,
  ) {
    return this.withReadSnapshot(databasePath, () => this.withDatabase(databasePath, async db => {
      const plan = planCommitmentPortfolioDraftDates(db, from, through, today, includeHistory, commitmentId);
      const resolved = typeof pending === 'function'
        ? plan.neededDates.size > 0 ? await pending(plan.neededDates) : new Map<string, string | null>()
        : pending;
      const needsSqlOrLegacyProjection = plan.hasOpen && plan.records.some(record =>
        (record.condition.kind === 'sql' || record.domains.some(domain => ['daily', 'nutrition', 'finance', 'exercise', 'health', 'milestones'].includes(domain)))
        && record.outcomes.some(outcome => outcome.state === 'open'));
      const [SQL, bytes] = needsSqlOrLegacyProjection
        ? await Promise.all([getSqlJs(), this.sourceBytes(this.normalizeVaultPath(databasePath))])
        : [null, null];
      let sqlDraft: CommitmentSqlDraftSnapshot | undefined;
      const projection: CommitmentDraftProjectionOptions = {
        thresholds: draftConfig?.thresholds ?? { mealCalorieLimitKcal: 0, dailyCalorieLimitKcal: 0, minimumProteinG: 0 },
        sleepBoundary: draftConfig?.sleepBoundary ?? 21,
        openProjection: () => {
          if (!SQL || !bytes) throw new Error('Snapshot bytes unavailable for draft projection.');
          return new SQL.Database(bytes);
        },
        captureSqlDraft: snapshot => { sqlDraft = snapshot; },
      };
      const records = queryCommitmentPortfolio(db, from, through, today, resolved, reference, includeHistory, commitmentId, plan, projection);
      if (sqlDraft && bytes) await this.attachLiveSqlProgress(bytes, sqlDraft, today, records);
      return records;
    }));
  }

  readDailySidebarDates(databasePath: string, today: string) {
    return this.withDatabase(databasePath, db => ({
      validated: readValidatedDailyDates(db),
      futureDrafts: readFutureDraftDates(db, today),
    }));
  }

  readBulkDailyDraft(databasePath: string, date: string) {
    return this.withReadSnapshot(databasePath, async () => {
      const checksum = await this.snapshotChecksum(databasePath);
      const text = await this.withDatabase(databasePath, db => exportDirectDaily(db, date));
      return { text, checksum };
    });
  }

  readDailyEditor(databasePath: string, date: string, request?: DailyDraftPreviewRequest, pluginVersion = 'read') {
    return this.withReadSnapshot(databasePath, async () => {
      const path = this.normalizeVaultPath(databasePath);
      const [checksum, editor] = await Promise.all([
        this.snapshotChecksum(databasePath),
        this.withDatabase(databasePath, db => readDirectDaily(db, date)),
      ]);
      if (!request || !editor.hasDrafts) return { ...editor, checksum };
      const [SQL, bytes] = await Promise.all([getSqlJs(), this.sourceBytes(path)]);
      const scratch = new SQL.Database(bytes);
      try {
        scratch.run('PRAGMA foreign_keys = ON');
        const state = readDailyEditorState(scratch, date, request, pluginVersion, (input: DailyNoteInput) => inspectDailyNote(scratch, input, false), editor);
        return { ...state, checksum };
      } finally {
        scratch.close();
      }
    });
  }

  private async snapshotChecksum(databasePath: string): Promise<string> {
    const path = this.normalizeVaultPath(databasePath);
    const snapshot = this.snapshots.get(path);
    if (snapshot?.checksum) return snapshot.checksum;
    const compute = async () => {
      const bytes = await this.sourceBytes(path);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
    };
    const promise = compute();
    if (snapshot) snapshot.checksum = promise;
    return promise;
  }
  private async runLiveSql(bytes:Uint8Array,rules:readonly {sql:string;date:string}[]):Promise<SqlRuleResult[]>{
    const {executeSqlRules}=await import('./commitments/sql-runner.ts');
    return executeSqlRules(async()=>bytes,rules);
  }

  private async attachLiveSqlProgress(bytes:Uint8Array,snapshot:CommitmentSqlDraftSnapshot,today:string,
    records:ReturnType<typeof queryCommitmentPortfolio>):Promise<void>{
    const dates=[...snapshot.dates], incomplete=[...snapshot.incomplete];
    const rules=records.flatMap(record=>{
      if(record.condition.kind!=='sql')return [];
      const predicate=record.condition;
      return record.outcomes.flatMap(outcome=>{
        const evaluationDate=outcome.end<today?outcome.end:today;
        const inPeriod=(date:string)=>outcome.start<=date&&date<=evaluationDate;
        if(outcome.state!=='open'||!dates.some(inPeriod))return [];
        if(incomplete.some(inPeriod)){
          outcome.progress={evidence:[],passed:false,draft:true,warning:'SQL preview needs a complete, valid replacement form. No result was recorded.'};
          return [];
        }
        return [{outcome,predicate,evaluationDate}];
      });
    });
    if(!rules.length)return;
    const inputs=rules.map(({predicate,evaluationDate})=>({sql:predicate.sql,date:evaluationDate}));
    const key=JSON.stringify([dates,inputs]);
    let cache=this.liveSqlBatches.get(bytes);
    if(!cache){cache=new Map();this.liveSqlBatches.set(bytes,cache);}
    let task=cache.get(key);
    if(!task){task=this.runLiveSql(snapshot.bytes,inputs);cache.set(key,task);}
    let results:SqlRuleResult[];
    try{results=await task;}
    catch(error){results=inputs.map(()=>({status:'error',message:String(error)}));}
    rules.forEach(({outcome,predicate},index)=>{
      const result=results[index];
      const decided=result?.status==='pass'||result?.status==='fail';
      const passed=result?.status==='pass';
      outcome.progress={evidence:decided?[{predicate,value:Number(passed),passed}]:[],passed,draft:true,
        warning:decided?undefined:result&&'message' in result?result.message:'SQL preview returned no data.'};
    });
  }

  engagementHeatmap(databasePath:string,id:number,recursive:boolean,range:HeatmapRange,firstDay:number){
    return this.withDatabase(databasePath,db=>queryEngagementHeatmap(db,id,recursive,range,firstDay));
  }
  commitmentHeatmap(databasePath:string,definition:CommitmentDefinition,range:HeatmapRange,firstDay:number,today:string){
    return this.withDatabase(databasePath,db=>queryCommitmentHeatmap(db,definition,range,firstDay,today));
  }

  engagementScope(databasePath:string,engagementId:number,recursive:boolean,start:string,end:string){
    return this.withDatabase(databasePath,db=>queryEngagementScope(db,engagementId,recursive,start,end));
  }

  weeklyReview(databasePath: string, input: WeeklyReviewInput) {
    return this.withDatabase(databasePath, db => queryWeeklyReview(db, input));
  }

  async weeklyPlanIndex(databasePath: string): Promise<WeeklyPlanIndexQueryResult> {
    return this.withDatabase(databasePath, queryWeeklyPlanIndex);
  }

  async dailyNoteIndex(databasePath: string): Promise<DailyNoteIndexQueryResult> {
    return this.withDatabase(databasePath, queryDailyNoteIndex);
  }

  reviewDaily(request: DailyRequest) {
    return this.withDatabase(request.databasePath, db => reviewDailyNote(db, request));
  }

  async dailyAssessment(
    databasePath: string,
    date: string,
    todayDate: string,
    valuationOptions: FinancialValuationOptions = { label: 'EHM', referenceUnit: 'USD' },
    sleepDayBoundaryHour = 21,
  ): Promise<DailyAssessmentQueryResult> {
    return this.withDatabase(
      databasePath,
      (db) => ({ ...queryDailyAssessment(db, date, todayDate, valuationOptions, sleepDayBoundaryHour), health: queryDailyHealth(db, date) }),
    );
  }

  async engagementDashboard(
    databasePath: string,
    engagementId: number | null,
    startDate: string | null,
    endDate: string,
    options: { referenceUnit?: string; allTime?: boolean; recursive?:boolean } = {},
  ): Promise<EngagementDashboardQueryResult> {
    return this.withDatabase(
      databasePath,
      (db) => queryEngagementDashboard(db, engagementId, startDate, endDate, options),
    );
  }

  async financialDashboard(
    databasePath: string,
    startDate: string | null,
    endDate: string,
    valuationOptions: FinancialValuationOptions,
  ): Promise<FinancialDashboardQueryResult> {
    return this.withDatabase(databasePath, (db) => queryFinancialDashboard(db, startDate, endDate, {...valuationOptions,includeLegacyBudget:false}));
  }

  async nutritionDashboard(
    databasePath: string,
    startDate: string | null,
    endDate: string,
  ): Promise<NutritionDashboardQueryResult> {
    return this.withDatabase(databasePath, (db) => queryNutritionDashboard(db, startDate, endDate));
  }

  async foodLibrary(databasePath: string): Promise<FoodLibraryRecord[]> {
    return this.withDatabase(databasePath, queryFoodLibrary);
  }

  async commandCatalog(databasePath: string): Promise<CommandCatalog> {
    return this.withDatabase(databasePath, queryCommandCatalog);
  }

  async exerciseDashboard(
    databasePath: string,
    startDate: string | null,
    endDate: string,
    asOfDate = endDate,
  ): Promise<ExerciseDashboardQueryResult> {
    return this.withDatabase(databasePath, (db) => queryExerciseDashboard(db, startDate, endDate, asOfDate));
  }

  async fingerprint(databasePath: string): Promise<string> {
    const normalizedPath = this.normalizeVaultPath(databasePath);
    const [stats, walStats] = await Promise.all([
      this.app.vault.adapter.stat(normalizedPath),
      this.app.vault.adapter.stat(`${normalizedPath}-wal`),
    ]);
    if (!stats) return 'missing';
    const walFingerprint = walStats ? `${walStats.size}:${walStats.mtime}` : 'none';
    return `${stats.size}:${stats.mtime}:wal:${walFingerprint}`;
  }

  async contentSignature(databasePath: string, useRefreshSnapshot = false): Promise<string> {
    const path = this.normalizeVaultPath(databasePath);
    if (useRefreshSnapshot) {
      return `${path}:${await this.snapshotChecksum(databasePath)}`;
    }
    const bytes = await this.readBytes(path);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const checksum = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
    return `${path}:${checksum}`;
  }

  private sourceBytes(path: string): Promise<Uint8Array<ArrayBuffer>> {
    const snapshot = this.snapshots.get(path);
    return snapshot
      ? snapshot.bytes ??= this.readBytes(path)
      : this.readBytes(path);
  }

  private async readBytes(databasePath: string): Promise<Uint8Array<ArrayBuffer>> {
    const normalizedPath = this.normalizeVaultPath(databasePath);
    const walStats = await this.app.vault.adapter.stat(`${normalizedPath}-wal`);
    if (hasUncheckpointedWal(walStats?.size)) throw new Error(UNCHECKPOINTED_WAL_MESSAGE);
    const bytes = new Uint8Array(await this.app.vault.adapter.readBinary(normalizedPath));
    const after = await this.app.vault.adapter.stat(`${normalizedPath}-wal`);
    if (hasUncheckpointedWal(after?.size)) throw new Error(UNCHECKPOINTED_WAL_MESSAGE);
    return bytes;
  }

  /** Detached bytes only; the isolated analytical worker never sees the
   * vault adapter, file path or guarded mutation services. */
  async analysisSnapshot(databasePath: string): Promise<Uint8Array> {
    const size = (await this.app.vault.adapter.stat(this.normalizeVaultPath(databasePath)))?.size;
    if (size != null && size > ANALYSIS_LIMITS.databaseBytes) throw new Error('Database is too large for an analytical snapshot.');
    const before = await this.fingerprint(databasePath);
    const bytes = await this.readBytes(databasePath);
    const after = await this.fingerprint(databasePath);
    if (before !== after) throw new Error('The database changed while taking an analytical snapshot. Refresh to retry.');
    const wal = await this.app.vault.adapter.stat(`${this.normalizeVaultPath(databasePath)}-wal`);
    if (hasUncheckpointedWal(wal?.size)) throw new Error(UNCHECKPOINTED_WAL_MESSAGE);
    return bytes;
  }

  private async openDatabase(path: string): Promise<Database> {
    const [SQL, bytes] = await Promise.all([getSqlJs(), this.sourceBytes(path)]);
    const db = new SQL.Database(bytes);
    try {
      db.run('PRAGMA query_only = ON');
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  private async withDatabase<T>(databasePath: string, operation: (db: Database) => T | Promise<T>): Promise<T> {
    const path = this.normalizeVaultPath(databasePath);
    const snapshot = this.snapshots.get(path);
    if (snapshot) {
      const pending = (snapshot.database ??= this.openDatabase(path)).then(operation);
      snapshot.operations.add(pending);
      try {
        return await pending;
      } finally {
        snapshot.operations.delete(pending);
      }
    }
    const db = await this.openDatabase(path);
    try {
      return await operation(db);
    } finally {
      db.close();
    }
  }
}
