import type { DashboardServices } from '../plugin-services.ts';
import { renderDismissibleWarning } from '../dashboards/dismissible-warning.ts';
import { DASHBOARD_WARNING_KEYS } from '../dashboards/warning-preferences.ts';
import { Modal, type App } from 'obsidian';
import { formatDashboardDate } from '../dashboards/DashboardViewBase.ts';
import { colorForSession } from '../events.ts';
import { renderSharedHeatmap } from '../heatmap/render.ts';
import { renderMilestoneDetails, renderPortableEngagementReport } from './portable-report.ts';
import type {
  EngagementDashboardQueryResult, EngagementDashboardSummaryRecord, EngagementMilestoneRecord, EngagementRecentSessionRecord,
} from '../read-models/engagement.ts';

class MilestoneDetails extends Modal {
  constructor(app: App, private milestone: EngagementMilestoneRecord) { super(app); }
  onOpen(): void {
    this.setTitle(this.milestone.name);
    renderMilestoneDetails(this.contentEl, this.milestone);
  }
  onClose(): void { this.contentEl.empty(); }
}

export function renderEngagementReport(app: App, parent: HTMLElement, report: EngagementDashboardQueryResult,
  engagement: EngagementDashboardSummaryRecord, today: string, services: DashboardServices, recursive = false): void {
  const settings = services.settings;
  renderPortableEngagementReport(parent, report, engagement, {
    renderHeatmap: host => renderSharedHeatmap(host, {
      app, key: 'engagement:' + engagement.id, today, from: report.startDate ?? engagement.startDate ?? engagement.firstSessionDate, through: report.endDate,
      firstDay: settings.firstDayOfWeek, birthday: settings.birthday, formatDate: formatDashboardDate,
      color: engagement.color ?? colorForSession({sessionType: '', engagementType: engagement.type}, settings.sessionColors),
      markers: {start: engagement.startDate, target: engagement.targetDate, complete: engagement.completionDate},
      load: range => services.database.engagementHeatmap(settings.databasePath, engagement.id, recursive, range, settings.firstDayOfWeek),
    }),
    milestoneLineColor: settings.milestoneLineColor,
    openMilestone: milestone => new MilestoneDetails(app, milestone).open(),
    renderCoverageWarning: (host, text) => renderDismissibleWarning(host, services, DASHBOARD_WARNING_KEYS.engagementUnresolvedTransactions,
      text, 'examined-human-engagement-coverage-warning'),
  });
}
