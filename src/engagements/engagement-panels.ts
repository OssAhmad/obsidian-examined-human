import type { DashboardServices } from '../plugin-services.ts';
import { renderDismissibleWarning } from '../dashboards/dismissible-warning.ts';
import { DASHBOARD_WARNING_KEYS } from '../dashboards/warning-preferences.ts';
import { Modal, type App } from 'obsidian';
import { formatDashboardAmount, formatDashboardDate, humanizeDashboardCode } from '../dashboards/DashboardViewBase.ts';
import { colorForSession, formatMinutesAsClock } from '../events.ts';
import { renderSharedHeatmap } from '../heatmap/render.ts';
import type {
  EngagementDashboardQueryResult, EngagementDashboardSummaryRecord, EngagementMilestoneRecord, EngagementRecentSessionRecord,
} from '../read-models/engagement.ts';

function panel(parent: HTMLElement, title: string) {
  const section = parent.createEl('section', { cls: 'examined-human-engagement-panel' });
  const heading = section.createDiv({ cls: 'examined-human-engagement-section-heading' });
  heading.createEl('h3', { text: title });
  return { section, heading };
}

function timeRange(start: string | null, end: string | null): string {
  return start && end ? `${start}–${end}` : '—';
}

function signedAmount(amount: number, currency: string): string {
  return `${amount > 0 ? '+' : ''}${formatDashboardAmount(amount, currency)}`;
}

export function renderActivityHeatmap(
  app: App, parent: HTMLElement, report: EngagementDashboardQueryResult,
  engagement: EngagementDashboardSummaryRecord, today: string, services: DashboardServices, recursive=false,
): void {
  const { section } = panel(parent, 'Activity heatmap');
  const settings=services.settings;
  renderSharedHeatmap(section,{
    app,key:'engagement:'+engagement.id,today,from:report.startDate??engagement.startDate??engagement.firstSessionDate,through:report.endDate,
    firstDay:settings.firstDayOfWeek,birthday:settings.birthday,
    color:engagement.color??colorForSession({sessionType:'',engagementType:engagement.type},settings.sessionColors),
    markers:{start:engagement.startDate,target:engagement.targetDate,complete:engagement.completionDate},
    load:range=>services.database.engagementHeatmap(settings.databasePath,engagement.id,recursive,range,settings.firstDayOfWeek),
  });
  section.createDiv({cls:'eh-commitment-muted',text:'Color intensity is relative to this engagement. Blue: today; white: selected period; green: start/target; red: completed.'});
}

class MilestoneDetails extends Modal {
  constructor(app: App, private milestone: EngagementMilestoneRecord) { super(app); }

  onOpen(): void {
    const record = this.milestone;
    this.setTitle(record.name);
    this.contentEl.createEl('p', { text: formatDashboardDate(record.date ?? record.ownerSessionDate) });
    if (record.notes) this.contentEl.createEl('p', { cls: 'examined-human-engagement-item-notes', text: record.notes });
    if (record.measurements.length) {
      this.contentEl.createEl('h3', { text: 'Measurements' });
      const measurements = this.contentEl.createEl('ul');
      for (const metric of record.measurements) {
        measurements.createEl('li', {
          text: [`${metric.metricName} · ${metric.metricValue}`, metric.measurementDate && formatDashboardDate(metric.measurementDate), metric.notes].filter(Boolean).join(' · '),
        });
      }
    }
    this.contentEl.createEl('h3', { text: 'Owner session' });
    this.contentEl.createEl('p', {
      text: record.ownerSessionId == null ? 'No linked session'
        : `${formatDashboardDate(record.ownerSessionDate)} · ${timeRange(record.ownerStartTime, record.ownerEndTime)}`,
    });
    if (record.ownerNotes) this.contentEl.createEl('p', { cls: 'examined-human-engagement-item-notes', text: record.ownerNotes });
  }

  onClose(): void { this.contentEl.empty(); }
}

export function renderMilestoneTimeline(app: App, parent: HTMLElement, report: EngagementDashboardQueryResult, lineColor = ''): void {
  const { section, heading } = panel(parent, 'Milestones');
  section.addClass('eh-milestone-panel');
  if (/^#[0-9a-f]{6}$/i.test(lineColor)) section.style.setProperty('--eh-milestone-color', lineColor);
  const groups = new Map<string, EngagementMilestoneRecord[]>();
  const undated: EngagementMilestoneRecord[] = [];
  for (const milestone of [...report.milestones].reverse()) {
    const date = milestone.date ?? milestone.ownerSessionDate;
    if (date == null) { if (!report.startDate) undated.push(milestone); continue; }
    if ((report.startDate && date < report.startDate) || date > report.endDate) continue;
    const group = groups.get(date) ?? [];
    group.push(milestone);
    groups.set(date, group);
  }
  const tag = (node: HTMLElement, milestone: EngagementMilestoneRecord) => {
    const button = node.createEl('button', { text: milestone.name, cls: 'eh-milestone-tag eh-text-control' });
    button.addEventListener('click', () => new MilestoneDetails(app, milestone).open());
  };
  if (groups.size) {
    const TIMELINE_WINDOW = 80;
    const entries = [...groups.entries()];
    let showAll = entries.length <= TIMELINE_WINDOW;
    const timelineHost = section.createDiv();
    const toggleBtn = !showAll ? heading.createEl('button', {
      text: `Show all ${entries.length} dates`,
      cls: 'eh-text-control',
      attr: { type: 'button' },
    }) : null;
    const drawTimeline = () => {
      timelineHost.empty();
      const visible = showAll ? entries : entries.slice(-TIMELINE_WINDOW);
      const start = showAll ? (report.startDate ?? visible[0][0]) : visible[0][0];
      const wrap = timelineHost.createDiv({ cls: 'eh-milestone-scroll', attr: { tabindex: '0', 'aria-label': 'Milestone timeline' } });
      const track = wrap.createDiv({ cls: 'eh-milestone-track' });
      const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;
      const columns = ['max-content'];
      const gap = (from: string, to: string) => columns.push(`minmax(0, ${Math.max(0, day(to) - day(from))}fr)`);
      const endpoint = (date: string, column: number) => {
        const el = track.createSpan({ cls: 'eh-milestone-endpoint', text: formatDashboardDate(date) });
        el.style.gridColumn = String(column);
      };
      endpoint(start, 1);
      let previous = start;
      let index = 0;
      for (const [date, milestones] of visible) {
        gap(previous, date);
        columns.push('140px');
        const node = track.createDiv({ cls: `eh-milestone-node ${index++ % 2 === 0 ? 'is-above' : 'is-below'}` });
        node.style.gridColumn = String(columns.length);
        node.createEl('button', {
          cls: 'eh-milestone-connector eh-text-control',
          attr: { type: 'button', 'aria-label': `Open ${milestones[0].name}` },
        }).addEventListener('click', () => new MilestoneDetails(app, milestones[0]).open());
        const callout = node.createDiv({ cls: 'eh-milestone-callout' });
        callout.createDiv({ cls: 'eh-milestone-date', text: formatDashboardDate(date) });
        for (const milestone of milestones) tag(callout, milestone);
        previous = date;
      }
      gap(previous, report.endDate);
      columns.push('max-content');
      endpoint(report.endDate, columns.length);
      track.style.gridTemplateColumns = columns.join(' ');
    };
    toggleBtn?.addEventListener('click', () => {
      showAll = !showAll;
      toggleBtn.setText(showAll ? `Show latest ${TIMELINE_WINDOW}` : `Show all ${entries.length} dates`);
      drawTimeline();
    });
    drawTimeline();
  } else if (!undated.length) {
    section.createDiv({ cls: 'examined-human-engagement-empty-inline', text: 'No milestones in this period.' });
  }
  if (undated.length) {
    const legacy = section.createDiv({ cls: 'eh-milestone-undated' });
    legacy.createSpan({ text: 'Undated milestones' });
    for (const milestone of undated) tag(legacy, milestone);
  }
}

function detailTable(section: HTMLElement, labels: string[], name: string) {
  const wrapper = section.createDiv({
    cls: 'examined-human-engagement-table-wrap eh-engagement-scroll-table',
    attr: { tabindex: '0', 'aria-label': name },
  });
  const table = wrapper.createEl('table', { cls: 'examined-human-engagement-detail-table' });
  const header = table.createEl('thead').createEl('tr');
  for (const label of labels) header.createEl('th', { text: label, attr: { scope: 'col' } });
  return table;
}

function detailRow(parent: HTMLElement, cells: Array<[string, string]>) {
  const row = parent.createEl('tr');
  for (const [label, text] of cells) row.createEl('td', { text, attr: { 'data-label': label } });
}

const TABLE_PAGE_SIZE = 100;

function renderPager(host: HTMLElement, visibleCount: number, totalCount: number, noun: string, onMore: () => void, onAll: () => void): void {
  host.empty();
  if (totalCount <= TABLE_PAGE_SIZE && visibleCount >= totalCount) return;
  host.createSpan({
    cls: 'eh-commitment-muted',
    text: `Showing ${Math.min(visibleCount, totalCount)} of ${totalCount} ${noun}`,
  });
  if (visibleCount < totalCount) {
    const remaining = totalCount - visibleCount;
    const nextBatch = Math.min(TABLE_PAGE_SIZE, remaining);
    host.createEl('button', {
      text: `Show ${nextBatch} more`,
      attr: { type: 'button' },
    }).addEventListener('click', onMore);
    if (remaining > TABLE_PAGE_SIZE) {
      host.createEl('button', {
        text: `Show all (${totalCount})`,
        attr: { type: 'button' },
      }).addEventListener('click', onAll);
    }
  }
}

export function renderTransactions(parent: HTMLElement, report: EngagementDashboardQueryResult): void {
  const { section } = panel(parent, 'Transactions');
  if (!report.transactions.length) {
    section.createDiv({ cls: 'examined-human-engagement-empty-inline', text: 'No linked transactions in this period.' });
    return;
  }
  const flow = section.createDiv({ cls: 'eh-engagement-net' });
  flow.createEl('h4', { text: 'Net Flow' });
  const { value, unit, missingCount } = report.netFlow;
  flow.createEl('strong', {
    text: missingCount === report.transactions.length ? 'Unavailable' : signedAmount(value, unit),
  });
  if (missingCount) flow.createDiv({ cls: 'eh-commitment-muted', text: `${missingCount} transactions lack a historical conversion rate.` });
  const table = detailTable(section, ['Date', 'Account', 'Description', 'Amount'], 'Transactions in this period');
  const body = table.createEl('tbody');
  const pager = section.createDiv({ cls: 'eh-engagement-pager' });
  let limit = TABLE_PAGE_SIZE;
  const drawTransactions = () => {
    body.empty();
    for (const transaction of report.transactions.slice(0, limit)) {
      detailRow(body, [
        ['Date', formatDashboardDate(transaction.date)], ['Account', transaction.accountName],
        ['Description', transaction.description ?? '—'], ['Amount', signedAmount(transaction.amount, transaction.currency)],
      ]);
    }
    renderPager(pager, limit, report.transactions.length, 'transactions',
      () => { limit += TABLE_PAGE_SIZE; drawTransactions(); },
      () => { limit = report.transactions.length; drawTransactions(); });
  };
  drawTransactions();
  const total = section.createDiv({ cls: 'eh-engagement-total' });
  total.createEl('strong', { text: 'Total' });
  for (const amount of report.transactionTotals) total.createSpan({ text: signedAmount(amount.net, amount.currency) });
}

export function renderSessions(parent: HTMLElement, sessions: EngagementRecentSessionRecord[]): void {
  const { section, heading } = panel(parent, 'Sessions');
  if (!sessions.length) {
    section.createDiv({ cls: 'examined-human-engagement-empty-inline', text: 'No logged sessions in this period.' });
    return;
  }
  const controls = heading.createDiv({ cls: 'eh-engagement-session-controls' });
  const sort = controls.createEl('select', { attr: { 'aria-label': 'Session sort order' } });
  for (const [value, text] of [['', 'Sort by…'], ['long', 'Longest first'], ['short', 'Shortest first']]) sort.createEl('option', { value, text });
  const group = controls.createEl('select', { attr: { 'aria-label': 'Session grouping' } });
  group.createEl('option', { value: '', text: 'Group by…' });
  group.createEl('option', { value: 'type', text: 'Session type' });
  const ownerColumn=sessions.some(s=>s.engagementName);
  const labels = ['Date', 'Time', ...(ownerColumn?['Engagement']:[]), 'Type', 'Duration', 'Notes'];
  const table = detailTable(section, labels, 'Sessions in this period');
  const body = table.createEl('tbody');
  const pager = section.createDiv({ cls: 'eh-engagement-pager' });
  let limit = TABLE_PAGE_SIZE;
  const draw = () => {
    body.empty();
    const records = [...sessions];
    records.sort((a, b) => {
      if (group.value === 'type') {
        const byType = a.sessionType.localeCompare(b.sessionType);
        if (byType) return byType;
      }
      if (sort.value === 'long') return b.durationMinutes - a.durationMinutes;
      if (sort.value === 'short') return a.durationMinutes - b.durationMinutes;
      return 0;
    });
    let previous: string | null = null;
    for (const session of records.slice(0, limit)) {
      const type = humanizeDashboardCode(session.sessionType);
      if (group.value === 'type' && previous !== session.sessionType) {
        body.createEl('tr', { cls: 'eh-session-group' }).createEl('th', { text: type, attr: { colspan: String(labels.length) } });
        previous = session.sessionType;
      }
      detailRow(body, [
        ['Date', formatDashboardDate(session.date)], ['Time', timeRange(session.startTime, session.endTime)],
        ...(ownerColumn?[['Engagement',session.engagementName??'—'] as [string,string]]:[]),
        ['Type', type], ['Duration', formatMinutesAsClock(session.durationMinutes)], ['Notes', session.notes ?? '—'],
      ]);
    }
    renderPager(pager, limit, records.length, 'sessions',
      () => { limit += TABLE_PAGE_SIZE; draw(); },
      () => { limit = records.length; draw(); });
  };
  sort.addEventListener('change', () => { limit = TABLE_PAGE_SIZE; draw(); });
  group.addEventListener('change', () => { limit = TABLE_PAGE_SIZE; draw(); });
  draw();
}

export function renderEngagementReport(app: App, parent: HTMLElement, report: EngagementDashboardQueryResult,
  engagement: EngagementDashboardSummaryRecord, today: string, services: DashboardServices, recursive=false): void {
  const intro = parent.createEl('section', { cls: 'examined-human-engagement-intro examined-human-engagement-panel' });
  const title = intro.createDiv({ cls: 'examined-human-engagement-section-heading' });
  title.createEl('h3', { text: (engagement.emoji?engagement.emoji+' ':'')+engagement.name });
  const badges = title.createDiv({ cls: 'examined-human-engagement-badges' });
  badges.createSpan({ cls: `examined-human-engagement-badge is-${engagement.status}`, text: humanizeDashboardCode(engagement.status) });
  badges.createSpan({ cls: 'examined-human-engagement-badge', text: humanizeDashboardCode(engagement.type) });
  intro.createDiv({
    cls: 'examined-human-engagement-period',
    text: report.startDate ? `${formatDashboardDate(report.startDate)} – ${formatDashboardDate(report.endDate)}` : 'All time',
  });
  const dates = intro.createDiv({ cls: 'examined-human-engagement-dates' });
  for (const [label, date] of [['Started', engagement.startDate], ['Target', engagement.targetDate], ['Completed', engagement.completionDate]] as const) {
    const item = dates.createDiv({ cls: 'examined-human-engagement-date' });
    item.createSpan({ text: label });
    item.createEl('strong', { text: formatDashboardDate(date) });
  }
  if (engagement.notes) intro.createDiv({ cls: 'examined-human-engagement-notes', text: engagement.notes });
  renderActivityHeatmap(app,parent,report,engagement,today,services,recursive);
  renderMilestoneTimeline(app, parent, report, services.settings.milestoneLineColor);
  if (report.unassignedTransactionCount) {
    renderDismissibleWarning(parent, services, DASHBOARD_WARNING_KEYS.engagementUnresolvedTransactions,
      `${report.unassignedTransactionCount} transaction rows in this period lack an engagement reference.`,
      'examined-human-engagement-coverage-warning');
  }
  renderTransactions(parent, report);
  renderSessions(parent, report.sessions);

}
