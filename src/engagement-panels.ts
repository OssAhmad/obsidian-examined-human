import type { DashboardServices } from './plugin-services.ts';
import { renderDismissibleWarning } from './dismissible-warning.ts';
import { DASHBOARD_WARNING_KEYS } from './warning-preferences.ts';
import { Modal, setTooltip, type App } from 'obsidian';
import { formatDashboardAmount, formatDashboardDate, humanizeDashboardCode } from './DashboardViewBase.ts';
import { addIsoDays } from './domain/date.ts';
import { colorForSession, formatMinutesAsClock } from './events.ts';
import { buildEngagementHeatmap, engagementHeatmapStart } from './engagement-activity.ts';
import type {
  EngagementDashboardQueryResult, EngagementDashboardSummaryRecord, EngagementMilestoneRecord, EngagementRecentSessionRecord,
} from './read-models/engagement.ts';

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
  parent: HTMLElement, report: EngagementDashboardQueryResult, engagement: EngagementDashboardSummaryRecord, colors: Record<string, string>, firstDayOfWeek=1,
): void {
  const { section, heading } = panel(parent, 'Activity heatmap');
  const mode = heading.createEl('select', { attr: { 'aria-label': 'Heatmap time grouping' } });
  mode.createEl('option', { value: 'day', text: 'Day' });
  mode.createEl('option', { value: 'week', text: 'Week' });
  const navigation = section.createDiv({ cls: 'eh-heatmap-navigation' });
  const earlier = navigation.createEl('button', { text: 'Earlier' });
  const caption = navigation.createSpan({ cls: 'eh-commitment-muted' });
  const later = navigation.createEl('button', { text: 'Later' });
  const scroller = section.createDiv({ cls: 'eh-engagement-heatmap-scroll' });
  const details = section.createDiv({ cls: 'eh-commitment-muted', attr: { 'aria-live': 'polite' } });
  const activity=report.heatmapActivity??report.dailyActivity;
  const first = engagementHeatmapStart(null,activity[0]?.date??engagement.firstSessionDate, report.endDate);
  const paged = first < addIsoDays(report.endDate, -729);
  const chart = section.createDiv({ cls: 'eh-commitment-muted', text: 'Color intensity is relative to this engagement.' });
  chart.hidden = !activity.length;
  let end = report.endDate;
  let start = first;
  const draw = () => {
    start = paged && addIsoDays(end, -384) > first ? addIsoDays(end, -384) : first;
    earlier.hidden = later.hidden = !paged;
    earlier.disabled = start === first;
    later.disabled = end === report.endDate;
    caption.setText(`${formatDashboardDate(start)} – ${formatDashboardDate(end)}`);
    scroller.empty();
    details.setText('Select a square to see logged time.');
    const weekly = mode.value === 'week';
    const grid = scroller.createDiv({ cls: `eh-engagement-heatmap${weekly ? ' is-weekly' : ''}` });
    grid.style.setProperty('--eh-engagement-color', engagement.color??colorForSession({ sessionType: '', engagementType: engagement.type }, colors));
    const cells = buildEngagementHeatmap(activity, start, end, weekly,firstDayOfWeek);
    const active = cells.map(cell => cell.minutes).filter(minutes => minutes > 0).sort((a, b) => a - b);
    const scale = active[Math.ceil(active.length * 0.95) - 1] ?? 1;
    if (!weekly) {
      const padding = (new Date(`${start}T00:00:00Z`).getUTCDay() - firstDayOfWeek + 7) % 7;
      for (let i = 0; i < padding; i++) grid.createSpan();
    }
    for (const cell of cells) {
      const dates = weekly ? `${formatDashboardDate(cell.start)} – ${formatDashboardDate(cell.end)}` : formatDashboardDate(cell.date);
      const label = `${dates} · ${formatMinutesAsClock(cell.minutes)} logged`;
      const square = grid.createEl('button', { cls: 'eh-engagement-heatmap-cell', attr: { 'aria-label': label } });
      if((!report.startDate||cell.end>=report.startDate)&&cell.start<=report.endDate)square.addClass('is-selected-period');
      const intensity = cell.minutes > 0 ? Math.max(8, 100 * Math.min(1, (cell.minutes / scale) ** 1.65)) : 0;
      square.style.setProperty('--eh-heatmap-intensity', `${intensity}%`);
      setTooltip(square, label);
      square.addEventListener('click', () => details.setText(label));
    }
  };
  earlier.addEventListener('click', () => { end = addIsoDays(start, -1); draw(); });
  later.addEventListener('click', () => {
    const next = addIsoDays(end, 385);
    end = next > report.endDate ? report.endDate : next;
    draw();
  });
  mode.addEventListener('change', draw);
  draw();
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

export function renderMilestoneTimeline(app: App, parent: HTMLElement, report: EngagementDashboardQueryResult): void {
  const { section } = panel(parent, 'Milestones');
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
    const button = node.createEl('button', { text: milestone.name, cls: 'eh-milestone-tag' });
    button.addEventListener('click', () => new MilestoneDetails(app, milestone).open());
  };
  if (groups.size) {
    const start = report.startDate ?? [...groups.keys()][0];
    const wrap = section.createDiv({ cls: 'eh-milestone-scroll', attr: { tabindex: '0', 'aria-label': 'Milestone timeline' } });
    const track = wrap.createDiv({ cls: 'eh-milestone-track' });
    const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;
    const gap = (from: string, to: string) => {
      track.createSpan({ cls: 'eh-milestone-gap' }).style.flexGrow = String(Math.max(0, day(to) - day(from)));
    };
    track.createSpan({ cls: 'eh-milestone-endpoint', text: formatDashboardDate(start) });
    let previous = start;
    for (const [date, milestones] of groups) {
      gap(previous, date);
      const node = track.createDiv({ cls: 'eh-milestone-node' });
      node.createEl('button', {
        cls: 'eh-milestone-connector',
        attr: { 'aria-label': `Open ${milestones[0].name}` },
      }).addEventListener('click', () => new MilestoneDetails(app, milestones[0]).open());
      node.createDiv({ cls: 'eh-milestone-date', text: formatDashboardDate(date) });
      for (const milestone of milestones) tag(node, milestone);
      previous = date;
    }
    gap(previous, report.endDate);
    track.createSpan({ cls: 'eh-milestone-endpoint', text: formatDashboardDate(report.endDate) });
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
  for (const transaction of report.transactions) {
    detailRow(body, [
      ['Date', formatDashboardDate(transaction.date)], ['Account', transaction.accountName],
      ['Description', transaction.description ?? '—'], ['Amount', signedAmount(transaction.amount, transaction.currency)],
    ]);
  }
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
    for (const session of records) {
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
  };
  sort.addEventListener('change', draw);
  group.addEventListener('change', draw);
  draw();
}

export function renderAppointments(parent: HTMLElement, report: EngagementDashboardQueryResult, today: string): void {
  const { section } = panel(parent, 'Appointments');
  if (!report.appointmentsAvailable) {
    section.createDiv({ cls: 'examined-human-engagement-empty-inline', text: 'Appointments are now one-off commitments; their dashboard presentation will follow.' });
    return;
  }
  if (!report.appointments.length) {
    section.createDiv({ cls: 'examined-human-engagement-empty-inline', text: 'No appointments in this period.' });
    return;
  }
  const dueThrough = addIsoDays(today, 7);
  const list = section.createEl('ul', { cls: 'eh-engagement-appointments' });
  for (const appointment of report.appointments) {
    const status = appointment.date < today ? 'Passed' : appointment.date <= dueThrough ? 'Due soon' : 'Planned';
    const row = list.createEl('li');
    row.createSpan({
      text: `${formatDashboardDate(appointment.date)} · ${appointment.startTime ? timeRange(appointment.startTime, appointment.endTime) : 'Time unspecified'}`,
    });
    row.createSpan({ cls: 'eh-appointment-status', text: status, attr: { 'data-status': status } });
  }
}

export function renderEngagementReport(app: App, parent: HTMLElement, report: EngagementDashboardQueryResult,
  engagement: EngagementDashboardSummaryRecord, today: string, services: DashboardServices): void {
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
  renderActivityHeatmap(parent, report, engagement, services.settings.sessionColors,services.settings.firstDayOfWeek);
  renderMilestoneTimeline(app, parent, report);
  if (report.unassignedTransactionCount) {
    renderDismissibleWarning(parent, services, DASHBOARD_WARNING_KEYS.engagementUnresolvedTransactions,
      `${report.unassignedTransactionCount} transaction rows in this period lack an engagement reference.`,
      'examined-human-engagement-coverage-warning');
  }
  renderTransactions(parent, report);
  renderSessions(parent, report.sessions);
  void today;
}
