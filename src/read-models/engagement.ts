/** Retained only for the existing report contract until its UI is replaced. */
interface EngagementAppointment { id:number; date:string; startTime:string|null; endTime:string|null }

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
  heatmapActivity?: EngagementActivityRecord[];
  sessionTypes: EngagementSessionTypeRecord[];
  milestones: EngagementMilestoneRecord[];
  transactionTotals: EngagementTransactionTotalRecord[];
  transactions: EngagementTransactionRecord[];
  recentSessions: EngagementRecentSessionRecord[];
  sessions: EngagementRecentSessionRecord[];
  appointments: EngagementAppointment[];
  appointmentsAvailable: boolean;
  netFlow: { value: number; unit: string; missingCount: number };
  unassignedTransactionCount: number;
}

export { queryEngagementDashboard } from '../examined-human-query.ts';
