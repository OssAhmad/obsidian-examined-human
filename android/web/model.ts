import { AnalyticsClient } from '../../src/analytics/client.ts';
import type { AnalysisQuery } from '../../src/analytics/types.ts';
import { addIsoDays } from '../../src/domain/date.ts';
import { LoggerService, type DailyRequest } from '../../src/logger/logger-service.ts';
import { sha256Bytes } from '../../src/logger/checksum.ts';
import type { DailyEditSection, DailyMetricValues } from '../../src/logger/daily-row-edit.ts';
import type { ExerciseMuscleMappingEdit } from '../../src/logger/exercise-muscle-mappings.ts';
import type { DraftImportChoices } from '../../src/logger/daily-draft-import.ts';
import { readDirectDaily, readStoredDailyDrafts, readValidatedDailyDates } from '../../src/logger/daily-direct.ts';
import { practiceSnapshot, type PracticeSnapshot } from './practice.ts';
import { queryDashboardOverview } from '../../src/read-models/dashboard-overview.ts';
import { querySessions } from '../../src/read-models/calendar.ts';
import { queryDailyAssessment } from '../../src/read-models/daily.ts';
import { queryCommandCatalog, queryFoodLibrary } from '../../src/read-models/command-catalog.ts';
import { queryNutritionDashboard } from '../../src/read-models/nutrition.ts';
import { queryFinancialDashboard } from '../../src/read-models/finance.ts';
import { queryExerciseReport, type ExerciseReport } from '../../src/read-models/exercise.ts';
import { queryEngagementDashboard } from '../../src/read-models/engagement.ts';
import { queryMedicalDashboardPage, queryMedicalReport, queryHealthObservations, hasMedicalSchema } from '../../src/read-models/medical.ts';
import { queryCalendarWindow } from '../../src/read-models/calendar-window.ts';
import { queryEngagementHeatmap, queryCommitmentHeatmap } from '../../src/read-models/heatmap.ts';
import type { HeatmapRange } from '../../src/heatmap/calendar.ts';
import type { CommitmentDefinition } from '../../src/commitments/definitions.ts';
import { queryCommitmentPortfolio } from '../../src/read-models/commitment-progress.ts';
import { attachLiveSqlProgress } from '../../src/read-models/live-sql-progress.ts';
import type { CommitmentSqlDraftSnapshot } from '../../src/read-models/daily-commitment-projection.ts';
import { executeSqlRules } from '../../src/commitments/sql-runner.ts';
import { findAllEhForms } from '../../src/forms/form-document.ts';
import { requireIsoDate } from '../../src/domain/date.ts';
import { phases, Snapshot, toUpload } from './snapshot.ts';
import { readAgentCatalog, readAgentDay } from '../../src/agent/database.ts';
import type { AnalysisOutcome } from './custom-dashboards.ts';

declare const __EH_APP_VERSION__:string;
const loggerVersion='android-'+(typeof __EH_APP_VERSION__==='undefined'?'test':__EH_APP_VERSION__);

export interface Settings {
  reference: string;
  boundary: number;
  firstDay: number;
  forecasts?: boolean;
  earliest?: number;
  latest?: number;
  mealCalorieLimitKcal: number;
  dailyCalorieLimitKcal: number;
  minimumProteinG: number;
}
export interface Source {path: string; bytes: Uint8Array}
export type ImportMode = 'draft' | 'whole' | 'medical';
export type Edit =
  | { kind: 'row'; section: DailyEditSection; key?: string; line: string | null; entryDate?:string }
  | { kind: 'metrics'; values: DailyMetricValues; entryDate?: string }
  | { kind: 'snippet'; entries: {section: DailyEditSection; lines: string[]}[]; entryDate?: string }
  | { kind: 'bulk'; text: string }
  | { kind: 'validate' }
  | { kind: 'admin'; commands: string[] }
  | { kind: 'muscles'; edit: ExerciseMuscleMappingEdit }
  | { kind: 'upgrade' }
  | { kind: 'import'; choices: DraftImportChoices };
export type Context = { date: string; today: string; start: string; end: string; allTime?:boolean; settings: Settings };

export class Model {
  private source?: {path: string; text: string; hash: string; mode: ImportMode};
  // The worker and its single range index are discarded on save, refresh or file change.
  private workload?: { reportStart:string|null; end:string; today:string; compute:ExerciseReport['workoutWorkload'] };
  constructor(readonly data: Snapshot) {}

  private logger(settings: Settings) {
    return new LoggerService(this.data, path => {
      const file = this.source;
      if (!file || file.path !== path) throw new Error('Choose the Markdown note again.');
      return {
        read: async () => file.text,
        process: async () => { throw new Error('Source notes are read-only.'); },
      };
    }, loggerVersion, () => settings.firstDay);
  }

  private daily(ctx: Context, date = ctx.date): Omit<DailyRequest, 'sourceText'> {
    const s = ctx.settings;
    return {
      databasePath: this.data.name, noteDate: date, todayDate: ctx.today, fileName: date, filePath: '@eh/days/' + date,
      nutritionThresholds: { dailyCalorieLimitKcal: s.dailyCalorieLimitKcal, mealCalorieLimitKcal: s.mealCalorieLimitKcal, minimumProteinG: s.minimumProteinG },
      sleepDayBoundaryHour: s.boundary, firstDayOfWeek: s.firstDay, valuationReferenceUnit: s.reference, valuationLabel: 'EHM',
    };
  }

  async preview(ctx: Context, mode: ImportMode, file: Source) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes);
    const hash = await sha256Bytes(file.bytes);
    this.source = { text, path: file.path, mode, hash };
    const request = this.importRequest(ctx);
    const logger = this.logger(ctx.settings);
    if (mode === 'medical') return { mode, review: await logger.inspectMedical(request) } as const;
    if (mode === 'whole') return { mode, review: await logger.inspectDaily(request) } as const;
    return { mode, review: await logger.inspectDailyDraftImport(request) } as const;
  }

  private importRequest(ctx: Context): DailyRequest {
    if (!this.source) throw new Error('Review the source note again.');
    const { text, path, mode } = this.source;
    const forms = findAllEhForms(text, [mode === 'medical' ? 'medical' : 'daily']);
    if (forms.length !== 1) throw new Error('Choose a note containing exactly one matching EH Form.');
    const date = mode === 'medical' ? ctx.today : /^date:[ \t]*(\d{4}-\d{2}-\d{2})[ \t]*$/mi.exec(forms[0].body)?.[1] ?? '';
    requireIsoDate(date, 'Daily Form date');
    return { ...this.daily(ctx, date), filePath: path, fileName: path.split('/').pop()!, sourceText: text,
      activeMarkdownOnly: true, replaceExisting: true, expectedDatabaseChecksum: this.data.checksum };
  }

  /** With `speculative`, the stage becomes the snapshot at once and Android confirms or rolls it back later. */
  async edit(ctx: Context, checksum: string, edit: Edit, speculative = false) {
    if (this.data.checksum !== checksum) throw new Error('Refresh and review your changes again.');
    const { settings: s, date, today } = ctx;
    const path = this.data.name;
    const logger = this.logger(s);
    const thresholds = this.daily(ctx).nutritionThresholds;
    // Rows, metrics and snippets may name their own day (the coach logs to any day up to today).
    const day = (entryDate: string | undefined) => {
      if (entryDate === undefined) return date;
      requireIsoDate(entryDate,'Entry date');
      if (entryDate > today) throw new Error('Select an entry date no later than today.');
      return entryDate;
    };
    const commit = async () => {
      switch (edit.kind) {
        case 'row': {
          const {entryDate, ...row} = edit;
          return logger.saveDailyEntry(path, checksum, { ...row, date:day(entryDate), today, thresholds });
        }
        case 'metrics': return logger.saveDailyMetrics(path, checksum, day(edit.entryDate), today, edit.values);
        case 'snippet': return logger.saveDailySnippetEntries(path, checksum, day(edit.entryDate), today, edit.entries);
        case 'bulk': return logger.saveBulkDailyDraft(path, checksum, date, today, edit.text, thresholds);
        case 'validate': return logger.validateDailyDay(path, checksum, date, today, thresholds, s.reference, s.boundary);
        case 'admin': return logger.applyConfirmedAdminCommands(await logger.previewAdminCommands(path, edit.commands, date));
        case 'muscles': return logger.saveExerciseMuscleMappings(path, edit.edit, checksum);
        case 'upgrade': return logger.upgradeToOfficialSchemaV1(path, checksum);
        case 'import': {
          const input = this.importRequest(ctx);
          switch (this.source!.mode) {
            case 'medical': return logger.importMedical(input);
            case 'whole': return logger.importHistoricalDaily(input);
            case 'draft': return logger.importDailyFormDraft(input, edit.choices);
          }
        }
      }
    };
    this.data.discard();
    for (const key of Object.keys(phases)) delete phases[key];
    const started = performance.now();
    const result = await commit();
    const total = performance.now() - started;
    const stage = this.getStage();
    if (edit.kind === 'import') stage.noteHash = this.source!.hash;
    const staged = Object.values(phases).reduce((sum, ms) => sum + ms, 0);
    const timings = { ...phases, logger: total - staged };
    // A speculative change is shown first; its upload is encoded when its save starts.
    if (speculative) return { result, timings, ...this.promote(stage.checksum, true) };
    const encoding = performance.now();
    const upload = toUpload(stage);
    return { stage: upload, result, timings: { ...timings, encode: performance.now() - encoding } };
  }

  upload(checksum: string) { return this.data.upload(checksum); }

  /** The stage becomes the snapshot, and per-file caches reset. */
  promote(checksum: string, speculative = false) {
    const profile = this.data.promote(checksum, speculative);
    this.source = undefined;
    this.workload = undefined;
    return { profile, checksum: this.data.checksum };
  }

  discard() { this.data.discard(); }
  confirm(checksum: string) { this.data.confirm(checksum); }
  async rollback() {
    const profile = await this.data.rollback();
    this.workload = undefined;
    return profile ? { profile, checksum: this.data.checksum } : undefined;
  }

  private getStage() {
    if (!this.data.stage) throw new Error('No changes were staged.');
    return this.data.stage;
  }

  static async create(name: string, settings: Settings) {
    const snapshot = await Snapshot.empty(name);
    try {
      const model = new Model(snapshot);
      await model.logger(settings).createDatabase(name);
      return toUpload(model.getStage());
    } finally { snapshot.discard(); snapshot.reader.close(); }
  }

  queries(ctx: Context) {
    const { date, today, start, end, settings: s } = ctx;
    const reportStart=ctx.allTime ? null : start;
    const { reader: db, name } = this.data;
    const logger = this.logger(s);
    const valuation = { referenceUnit: s.reference, label: 'EHM', includeLegacyBudget: false };
    const exercise = () => {
      const { workoutWorkload:compute, ...report } = queryExerciseReport(db, reportStart, end, today);
      this.workload = { reportStart, end, today, compute };
      return report;
    };
    const queries = {
      /** Streaks for the Practice screen, widgets and nudges; always computed for the real today. */
      practice: async (): Promise<PracticeSnapshot> => {
        const records = await queries.commitments(today, today, true);
        return practiceSnapshot(readValidatedDailyDates(db), records, today);
      },
      home: () => ({
        overview: queryDashboardOverview(db, today),
        week: querySessions(db, addIsoDays(today, -6), today, today, false),
        pending: readStoredDailyDrafts(db, addIsoDays(today, -30), addIsoDays(today, 90)).map(d => d.date),
        medical: hasMedicalSchema(db),
      }),
      calendar: (from=start, through=end) => {
        requireIsoDate(from,'Calendar start'); requireIsoDate(through,'Calendar end');
        const span=Date.parse(through)-Date.parse(from);
        if(span<0||span>92*86400000)throw new Error('Calendar windows support 1 to 93 days at a time.');
        const now = new Date();
        return queryCalendarWindow(db, from, through, today, true, undefined, s.forecasts === false ? undefined : {
          now: now.getHours() * 60 + now.getMinutes(), earliest: (s.earliest ?? 7) * 60, latest: (s.latest ?? 22) * 60,
        });
      },
      daily: async () => ({
        recorded: queryDailyAssessment(db, date, today, valuation, s.boundary, false),
        editor: await logger.readDailyEditor(name, date, this.daily(ctx)),
      }),
      entryRows: (day:string,section:DailyEditSection) => readDirectDaily(db,day).sections[section],
      bulk: () => logger.readBulkDailyDraft(name, date),
      commands: (commands: string[]) => logger.previewAdminCommands(name, commands, date),
      sidebarLifetime: () => queryDashboardOverview(db,today),
      sidebarActivity: (from:string, through:string) => querySessions(db,from,through,today,true),
      sidebarAnalysis: async (query:AnalysisQuery) => {
        const client=new AnalyticsClient(async()=>this.data.readAnalysisBytes());
        try{return await client.query(name,{sql:query.sql,params:query.params,rowLimit:Math.min(query.rowLimit??100,100)});}
        finally{client.invalidate();}
      },
      catalog: () => queryCommandCatalog(db),
      // The coach: catalog names with usage, one day's draft, and read-only SQL on a copy of the file.
      agentCatalog: () => readAgentCatalog(db, today),
      agentDay: (day: string) => { requireIsoDate(day, 'Date'); return readAgentDay(db, day); },
      /** Custom dashboards: every block of a dashboard runs on one read-only copy of the file. */
      customAnalysis: async (requests: AnalysisQuery[]) => {
        if (requests.length > 12) throw new Error('Show at most 12 blocks at a time.');
        const client=new AnalyticsClient(async()=>this.data.readAnalysisBytes());
        try{
          const outcomes:AnalysisOutcome[]=[];
          for(const query of requests){
            try{outcomes.push({ok:true,result:await client.query(name,{sql:query.sql,params:query.params,rowLimit:query.rowLimit})});}
            catch(error){outcomes.push({ok:false,error:error instanceof Error?error.message:String(error)});}
          }
          return outcomes;
        }finally{client.invalidate();}
      },
      agentSql: async (sql: string) => {
        const client=new AnalyticsClient(async()=>this.data.readAnalysisBytes());
        try{return await client.query(name,{sql,params:{},rowLimit:200});}
        finally{client.invalidate();}
      },
      foods: () => queryFoodLibrary(db),
      muscleChoices: () => logger.listExercisesForMuscleEditor(name),
      muscles: (id: number) => logger.inspectExerciseMuscleMappings(name, id),
      upgrade: () => logger.inspectSchemaV1Upgrade(name),
      nutrition: () => queryNutritionDashboard(db, reportStart, end),
      finance: (selectedAccountId: number | null) => queryFinancialDashboard(db, reportStart, end, { ...valuation, selectedAccountId, completeLedger: true }),
      exercise,
      exerciseWorkload: (id:number, exerciseId?:number) => {
        const index=this.workload;
        if (!index || index.reportStart!==reportStart || index.end!==end || index.today!==today) exercise();
        return this.workload!.compute(id,exerciseId);
      },
      engagementHeatmap: (id:number, recursive:boolean, range:HeatmapRange, firstDay:number) => queryEngagementHeatmap(db,id,recursive,range,firstDay),
      commitmentHeatmap: (definition:CommitmentDefinition, range:HeatmapRange, firstDay:number) => queryCommitmentHeatmap(db,definition,range,firstDay,today),
      engagements: (id: number | null, recursive: boolean) => {
        const data = queryEngagementDashboard(db, id, reportStart, end, { ...valuation, recursive, allTime:ctx.allTime });
        if (!ctx.allTime) data.milestones = data.milestones.filter(item => {
          const day = item.date ?? item.ownerSessionDate;
          return day && day >= start && day <= end;
        });
        return data;
      },
      medical: (page: number, bounded=false) => ({
        ...queryMedicalDashboardPage(db, page, bounded?start:null, bounded?end:undefined),
        observations: queryHealthObservations(db, bounded?start:null, bounded?end:today),
      }),
      report: (id: number) => queryMedicalReport(db, id),
      commitments: async (from=start, through=end, raw=false, includeHistory=false) => {
        const drafts = readStoredDailyDrafts(db, addIsoDays(from, -366), through).map(d => d.date);
        let sql: CommitmentSqlDraftSnapshot | undefined;
        const records = queryCommitmentPortfolio(db, from, through, today, new Map(), s.reference, includeHistory, undefined, undefined, {
          thresholds: this.daily(ctx).nutritionThresholds,
          sleepBoundary: s.boundary,
          openProjection: await this.data.projectionFactory(),
          captureSqlDraft: value => { sql = value; },
        });
        if (sql) {
          const snapshot = sql;
          await attachLiveSqlProgress(snapshot, today, records, (_, inputs) => executeSqlRules(async () => snapshot.bytes, inputs));
        }
        return records.map(item => ({
          ...item,
          outcomes: item.outcomes.map(period => ({
            ...period,
            draftReview: drafts.some(day => day >= period.start && day <= period.end),
            state: raw ? period.state : drafts.some(day => day >= period.start && day <= period.end) ? 'under review'
              : !period.recorded && period.end < today ? 'no result' : period.state,
          })),
        }));
      },
    };
    return queries;
  }
}
export type Queries = ReturnType<Model['queries']>;
export type QueryResult<K extends keyof Queries> = Awaited<ReturnType<Queries[K]>>;
export type Preview = Awaited<ReturnType<Model['preview']>>;
