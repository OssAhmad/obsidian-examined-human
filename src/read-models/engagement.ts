import type { Database } from 'sql.js';
import { queryRows as rows } from './sql.ts';
import { finiteNumber as nullableNumber, trimmedText as nullableText } from './values.ts';
import { validateSchema } from './core-schema.ts';
import { validateSchemaContract } from './sql.ts';
import { hasEngagementHierarchy, engagementScopeIds } from '../domain/engagement-hierarchy.ts';
import { parseDatabaseTime } from '../events.ts';
import { engagementNetFlow } from './engagement-net-flow.ts';


export interface EngagementDashboardSummaryRecord {
  id: number;
  name: string;
  aliases: string[];
  type: string;
  status: string;
  startDate: string | null;
  targetDate: string | null;
  completionDate: string | null;
  notes: string | null;
  sessionCount: number;
  totalMinutes: number;
  firstSessionDate: string | null;
  lastSessionDate: string | null;
  milestoneCount: number;
  parentId?:number|null;
  color?:string|null;
  emoji?:string|null;
  linkedNotePath?:string|null;
}

export interface EngagementActivityRecord {
  date: string;
  sessionCount: number;
  totalMinutes: number;
}

export interface EngagementSessionTypeRecord {
  sessionType: string;
  sessionCount: number;
  totalMinutes: number;
}

export interface EngagementMilestoneMeasurementRecord {
  id: number;
  metricName: string;
  metricValue: string;
  measurementDate: string | null;
  notes: string | null;
}

export interface EngagementMilestoneRecord {
  id: number;
  name: string;
  date: string | null;
  notes: string | null;
  ownerSessionId: number | null;
  ownerSessionDate: string | null;
  ownerStartTime: string | null;
  ownerEndTime: string | null;
  ownerNotes?: string | null;
  measurements: EngagementMilestoneMeasurementRecord[];
}

export interface EngagementTransactionTotalRecord {
  currency: string;
  transactionCount: number;
  inflow: number;
  outflow: number;
  net: number;
}

export interface EngagementRecentSessionRecord {
  id: number;
  engagementName?: string;
  date: string;
  startTime: string | null;
  endTime: string | null;
  durationMinutes: number;
  sessionType: string;
  notes: string | null;
}

export interface EngagementTransactionRecord {
  id: number;
  date: string;
  amount: number;
  currency: string;
  accountName: string;
  description: string | null;
}

export interface EngagementDashboardQueryResult {
  startDate: string | null;
  endDate: string;
  engagements: EngagementDashboardSummaryRecord[];
  selectedEngagement: EngagementDashboardSummaryRecord | null;
  dailyActivity: EngagementActivityRecord[];
  sessionTypes: EngagementSessionTypeRecord[];
  milestones: EngagementMilestoneRecord[];
  transactionTotals: EngagementTransactionTotalRecord[];
  transactions: EngagementTransactionRecord[];
  sessions: EngagementRecentSessionRecord[];
  netFlow: { value: number; unit: string; missingCount: number };
  unassignedTransactionCount: number;
}

const ENGAGEMENT_DASHBOARD_COLUMNS: Record<string, string[]> = {
  engagements: [
    'id', 'name', 'type_id', 'status_id', 'start_date', 'target_date', 'completion_date', 'notes',
  ],
  engagement_aliases: ['id', 'engagement_id', 'alias'],
  engagement_types: ['id', 'code'],
  engagement_statuses: ['id', 'code'],
  sessions: ['id', 'engagement_id', 'date', 'start_time', 'end_time', 'duration_minutes', 'session_type_id', 'notes'],
  session_types: ['id', 'code'],
  engagement_milestones: ['id', 'engagement_id', 'session_id', 'name', 'date', 'notes'],
  engagement_measurements: ['id', 'milestone_id', 'metric_name', 'metric_value', 'measurement_date', 'notes'],
  accounts: ['id', 'name', 'currency'],
  transactions: ['id', 'account_id', 'date', 'amount', 'category', 'description'],
};

function validateEngagementDashboardSchema(db: Database): void {
  validateSchemaContract(db, ENGAGEMENT_DASHBOARD_COLUMNS, {
    missingSource: (table) => `Engagement Dashboard requires table "${table}".`,
    missingColumns: (table, missing) => `Engagement Dashboard table "${table}" is missing: ${missing.join(', ')}.`,
  });
}

export function queryEngagementDashboard(
  db: Database,
  requestedEngagementId: number | null,
  startDate: string | null,
  endDate: string,
  options: { referenceUnit?: string; allTime?: boolean; recursive?: boolean } = {},
): EngagementDashboardQueryResult {
  validateSchema(db);
  validateEngagementDashboardSchema(db);

  const summaryRows = rows(db, `
    SELECT e.id,
           e.name,
           et.code AS engagement_type,
           COALESCE(es.code, 'unspecified') AS engagement_status,
           e.start_date,
           e.target_date,
           e.completion_date,
           e.notes,
           ${hasEngagementHierarchy(db)?"e.parent_id,e.color,e.emoji,e.linked_note_path,":""}
           COUNT(s.id) AS session_count,
           COALESCE(SUM(CASE
             WHEN s.duration_minutes IS NOT NULL AND s.duration_minutes >= 0 THEN s.duration_minutes
             ELSE 0
           END), 0) AS total_minutes,
           MIN(s.date) AS first_session_date,
           MAX(s.date) AS last_session_date,
           COALESCE(em.milestone_count, 0) AS milestone_count
    FROM engagements AS e
    JOIN engagement_types AS et ON et.id = e.type_id
    LEFT JOIN engagement_statuses AS es ON es.id = e.status_id
    LEFT JOIN (
      SELECT engagement_id, COUNT(*) AS milestone_count
      FROM engagement_milestones
      GROUP BY engagement_id
    ) AS em ON em.engagement_id = e.id
    LEFT JOIN sessions AS s
      ON s.engagement_id = e.id
     AND (? IS NULL OR s.date >= ?)
     AND s.date <= ?
    GROUP BY e.id, e.name, et.code, es.code, e.start_date, e.target_date,
             e.completion_date, e.notes
    ORDER BY CASE COALESCE(es.code, 'unspecified')
               WHEN 'active' THEN 0
               WHEN 'pending' THEN 1
               WHEN 'planned' THEN 2
               WHEN 'paused' THEN 3
               WHEN 'unspecified' THEN 4
               WHEN 'completed' THEN 5
               WHEN 'abandoned' THEN 6
               ELSE 7
             END,
             total_minutes DESC,
             last_session_date DESC,
             e.name COLLATE NOCASE,
             e.id
  `, [startDate, startDate, endDate]);

  const aliasesByEngagement = new Map<number, string[]>();
  for (const row of rows(db, `
    SELECT engagement_id, alias
    FROM engagement_aliases
    ORDER BY alias COLLATE NOCASE, id
  `)) {
    const engagementId = Number(row.engagement_id);
    const aliases = aliasesByEngagement.get(engagementId) ?? [];
    aliases.push(String(row.alias));
    aliasesByEngagement.set(engagementId, aliases);
  }

  const engagements = summaryRows.map((row): EngagementDashboardSummaryRecord => ({
    id: Number(row.id),
    name: String(row.name),
    aliases: aliasesByEngagement.get(Number(row.id)) ?? [],
    type: String(row.engagement_type),
    status: String(row.engagement_status),
    startDate: nullableText(row.start_date),
    targetDate: nullableText(row.target_date),
    completionDate: nullableText(row.completion_date),
    notes: nullableText(row.notes),
    sessionCount: Number(row.session_count ?? 0),
    totalMinutes: Number(row.total_minutes ?? 0),
    firstSessionDate: nullableText(row.first_session_date),
    lastSessionDate: nullableText(row.last_session_date),
    milestoneCount: Number(row.milestone_count ?? 0),
    ...(hasEngagementHierarchy(db)?{parentId:row.parent_id==null?null:Number(row.parent_id),color:nullableText(row.color),emoji:nullableText(row.emoji),linkedNotePath:nullableText(row.linked_note_path)}:{}),
  }));
  const selectedEngagement = engagements.find((engagement) => engagement.id === requestedEngagementId)
    ?? engagements[0]
    ?? null;

  const unresolvedRow = rows(db, `
    SELECT COUNT(*) AS unresolved_count
    FROM transactions AS transaction_row
    LEFT JOIN engagements AS engagement
      ON CAST(engagement.id AS TEXT) = TRIM(CAST(transaction_row.category AS TEXT))
    WHERE engagement.id IS NULL
      AND (? IS NULL OR transaction_row.date >= ?)
      AND transaction_row.date <= ?
  `, [startDate, startDate, endDate])[0];
  const unassignedTransactionCount = Number(unresolvedRow?.unresolved_count ?? 0);

  if (!selectedEngagement) {
    return {
      startDate,
      endDate,
      engagements,
      selectedEngagement: null,
      dailyActivity: [],
      sessionTypes: [],
      milestones: [],
      transactionTotals: [],
      transactions: [],

      sessions: [],


      netFlow: engagementNetFlow(db, [], options.referenceUnit ?? 'USD'),
      unassignedTransactionCount,
    };
  }

  const engagementId = selectedEngagement.id;
  const scopeIds=options.recursive ? engagementScopeIds(db,[{id:engagementId,recursive:true}]) : [engagementId];
  const placeholders=scopeIds.map(()=>"?").join(",");
  const dailyActivity = rows(db, `
    SELECT s.date,
           COUNT(*) AS session_count,
           COALESCE(SUM(CASE
             WHEN s.duration_minutes IS NOT NULL AND s.duration_minutes >= 0 THEN s.duration_minutes
             ELSE 0
           END), 0) AS total_minutes
    FROM sessions AS s
    WHERE s.engagement_id IN (${placeholders})
      AND (? IS NULL OR s.date >= ?)
      AND s.date <= ?
    GROUP BY s.date
    ORDER BY s.date
  `, [...scopeIds, startDate, startDate, endDate]).map((row): EngagementActivityRecord => ({
    date: String(row.date),
    sessionCount: Number(row.session_count ?? 0),
    totalMinutes: Number(row.total_minutes ?? 0),
  }));

  const sessionTypes = rows(db, `
    SELECT st.code AS session_type,
           COUNT(*) AS session_count,
           COALESCE(SUM(CASE
             WHEN s.duration_minutes IS NOT NULL AND s.duration_minutes >= 0 THEN s.duration_minutes
             ELSE 0
           END), 0) AS total_minutes
    FROM sessions AS s
    JOIN session_types AS st ON st.id = s.session_type_id
    WHERE s.engagement_id IN (${placeholders})
      AND (? IS NULL OR s.date >= ?)
      AND s.date <= ?
    GROUP BY st.id, st.code
    ORDER BY total_minutes DESC, st.code COLLATE NOCASE
  `, [...scopeIds, startDate, startDate, endDate]).map((row): EngagementSessionTypeRecord => ({
    sessionType: nullableText(row.session_type) ?? '',
    sessionCount: Number(row.session_count ?? 0),
    totalMinutes: Number(row.total_minutes ?? 0),
  }));

  const milestoneRows = rows(db, `
    SELECT milestone.id,
           milestone.name,
           milestone.date,
           milestone.notes,
           milestone.session_id,
           owner.date AS owner_session_date,
           owner.start_time AS owner_start_time,
           owner.end_time AS owner_end_time,
           owner.notes AS owner_notes,
           measurement.id AS measurement_id,
           measurement.metric_name,
           measurement.metric_value,
           measurement.measurement_date,
           measurement.notes AS measurement_notes
    FROM engagement_milestones AS milestone
    LEFT JOIN sessions AS owner ON owner.id = milestone.session_id
    LEFT JOIN engagement_measurements AS measurement ON measurement.milestone_id = milestone.id
    WHERE milestone.engagement_id IN (${placeholders})
    ORDER BY COALESCE(milestone.date, owner.date) DESC, milestone.id DESC, measurement.id
  `, scopeIds);
  const milestoneMap = new Map<number, EngagementMilestoneRecord>();
  for (const row of milestoneRows) {
    const milestoneId = Number(row.id);
    let milestone = milestoneMap.get(milestoneId);
    if (!milestone) {
      milestone = {
        id: milestoneId,
        name: String(row.name),
        date: nullableText(row.date),
        notes: nullableText(row.notes),
        ownerSessionId: nullableNumber(row.session_id),
        ownerSessionDate: nullableText(row.owner_session_date),
        ownerStartTime: nullableText(row.owner_start_time),
        ownerEndTime: nullableText(row.owner_end_time),
        ownerNotes: nullableText(row.owner_notes),
        measurements: [],
      };
      milestoneMap.set(milestoneId, milestone);
    }
    if (row.measurement_id != null) {
      milestone.measurements.push({
        id: Number(row.measurement_id),
        metricName: String(row.metric_name),
        metricValue: String(row.metric_value),
        measurementDate: nullableText(row.measurement_date),
        notes: nullableText(row.measurement_notes),
      });
    }
  }

  const transactionTotals = rows(db, `
    SELECT COALESCE(NULLIF(TRIM(account.currency), ''), 'Unspecified') AS currency,
           COUNT(*) AS transaction_count,
           COALESCE(SUM(CASE WHEN transaction_row.amount > 0 THEN transaction_row.amount ELSE 0 END), 0) AS inflow,
           COALESCE(SUM(CASE WHEN transaction_row.amount < 0 THEN -transaction_row.amount ELSE 0 END), 0) AS outflow,
           COALESCE(SUM(transaction_row.amount), 0) AS net
    FROM transactions AS transaction_row
    JOIN accounts AS account ON account.id = transaction_row.account_id
    WHERE TRIM(CAST(transaction_row.category AS TEXT)) IN (${scopeIds.map(()=> "CAST(? AS TEXT)").join(",")})
      AND (? IS NULL OR transaction_row.date >= ?)
      AND transaction_row.date <= ?
    GROUP BY COALESCE(NULLIF(TRIM(account.currency), ''), 'Unspecified')
    ORDER BY currency COLLATE NOCASE
  `, [...scopeIds, startDate, startDate, endDate]).map((row): EngagementTransactionTotalRecord => ({
    currency: String(row.currency),
    transactionCount: Number(row.transaction_count ?? 0),
    inflow: Number(row.inflow ?? 0),
    outflow: Number(row.outflow ?? 0),
    net: Number(row.net ?? 0),
  }));

  const transactions = rows(db, `
    SELECT transaction_row.id,
           transaction_row.account_id,
           transaction_row.date,
           transaction_row.amount,
           COALESCE(NULLIF(TRIM(account.currency), ''), 'Unspecified') AS currency,
           account.name AS account_name,
           transaction_row.description
    FROM transactions AS transaction_row
    JOIN accounts AS account ON account.id = transaction_row.account_id
    WHERE TRIM(CAST(transaction_row.category AS TEXT)) IN (${scopeIds.map(()=> "CAST(? AS TEXT)").join(",")})
      AND (? IS NULL OR transaction_row.date >= ?)
      AND transaction_row.date <= ?
    ORDER BY transaction_row.date DESC, transaction_row.id DESC
  `, [...scopeIds, startDate, startDate, endDate]).map((row): EngagementTransactionRecord => ({
    id: Number(row.id),
    date: String(row.date),
    amount: Number(row.amount),
    currency: String(row.currency),
    accountName: String(row.account_name),
    description: nullableText(row.description),
  }));

  const sessions = rows(db, `
    SELECT s.id,
           s.date,
           s.start_time,
           s.end_time,
           s.duration_minutes,
           st.code AS session_type,
           s.notes,
           e.name AS engagement_name
    FROM sessions AS s
    JOIN engagements AS e ON e.id=s.engagement_id
    LEFT JOIN session_types AS st ON st.id = s.session_type_id
    WHERE s.engagement_id IN (${placeholders})
      AND (? IS NULL OR s.date >= ?)
      AND s.date <= ?
    ORDER BY s.date, s.start_time, s.id
  `, [...scopeIds, startDate, startDate, endDate]).map((row): EngagementRecentSessionRecord => ({
    id: Number(row.id),
    ...(options.recursive?{engagementName:String(row.engagement_name)}:{}),
    date: String(row.date),
    startTime: nullableText(row.start_time),
    endTime: nullableText(row.end_time),
    durationMinutes: Math.max(0, Number(row.duration_minutes ?? 0)),
    sessionType: nullableText(row.session_type) ?? '',
    notes: nullableText(row.notes),
  }));

  if(options.recursive){
    const grouped=new Map<string,{right:number;minutes:number}>();
    for(const session of sessions){
      const day=grouped.get(session.date)??{right:0,minutes:0};
      const start=parseDatabaseTime(session.startTime??''),finish=parseDatabaseTime(session.endTime??'');
      if(start!=null&&finish!=null&&finish>start){day.minutes+=Math.max(0,finish-Math.max(day.right,start));day.right=Math.max(day.right,finish);}
      grouped.set(session.date,day);
    }
    for(const day of dailyActivity)day.totalMinutes=grouped.get(day.date)?.minutes??0;
    selectedEngagement.totalMinutes=dailyActivity.reduce((sum,day)=>sum+day.totalMinutes,0);
    selectedEngagement.sessionCount=sessions.length;
  }
  return {
    startDate,
    endDate,
    engagements,
    selectedEngagement,
    dailyActivity,
    sessionTypes,
    milestones: [...milestoneMap.values()],
    transactionTotals,
    transactions,
    sessions,


    netFlow: engagementNetFlow(db, transactions, options.referenceUnit ?? 'USD'),
    unassignedTransactionCount,
  };
}
