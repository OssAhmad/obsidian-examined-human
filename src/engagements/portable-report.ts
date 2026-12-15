import { appendElement, portableReportDate as formatDashboardDate } from '../ui/portable-dom.ts';
import { formatMinutesAsClock } from '../events.ts';
import { renderHierarchyTree } from '../ui/hierarchy-tree.ts';
import { engagementMatchesSearch } from './engagement-search.ts';

function formatDashboardAmount(value: number, currency: string): string {
  const maximumFractionDigits = value !== 0 && Math.abs(value) < 0.01 ? 8 : 2;
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits }).format(value)} ${currency}`;
}

function humanizeDashboardCode(value: string | null): string {
  return value ? value.replace(/_/g, ' ').replace(/\b[a-z]/g, letter => letter.toUpperCase()) : 'Unspecified';
}

import type {
  EngagementDashboardQueryResult, EngagementDashboardSummaryRecord, EngagementMilestoneRecord, EngagementRecentSessionRecord,
} from '../read-models/engagement.ts';

function panel(parent: HTMLElement, title: string) {
  const section = appendElement(parent, 'section', { cls: 'examined-human-engagement-panel' });
  const heading = appendElement(section, 'div', { cls: 'examined-human-engagement-section-heading' });
  appendElement(heading, 'h3', { text: title });
  return { section, heading };
}

function timeRange(start: string | null, end: string | null): string {
  return start && end ? `${start}–${end}` : '—';
}

function signedAmount(amount: number, currency: string): string {
  return `${amount > 0 ? '+' : ''}${formatDashboardAmount(amount, currency)}`;
}

export function renderMilestoneTimeline(parent: HTMLElement, report: EngagementDashboardQueryResult, openMilestone: (record: EngagementMilestoneRecord) => void, lineColor = ''): void {
  const { section, heading } = panel(parent, 'Milestones');
  section.classList.add('eh-milestone-panel');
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
    const button = appendElement(node, 'button', { text: milestone.name, cls: 'eh-milestone-tag eh-text-control' });
    button.addEventListener('click', () => openMilestone(milestone));
  };
  if (groups.size) {
    const TIMELINE_WINDOW = 80;
    const entries = [...groups.entries()];
    let showAll = entries.length <= TIMELINE_WINDOW;
    const timelineHost = appendElement(section, 'div');
    const toggleBtn = !showAll ? appendElement(heading, 'button', {
      text: `Show all ${entries.length} dates`,
      cls: 'eh-text-control',
      attr: { type: 'button' },
    }) : null;
    const drawTimeline = () => {
      timelineHost.replaceChildren();
      const visible = showAll ? entries : entries.slice(-TIMELINE_WINDOW);
      const start = showAll ? (report.startDate ?? visible[0][0]) : visible[0][0];
      const wrap = appendElement(timelineHost, 'div', { cls: 'eh-milestone-scroll', attr: { tabindex: '0', 'aria-label': 'Milestone timeline' } });
      const track = appendElement(wrap, 'div', { cls: 'eh-milestone-track' });
      const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;
      const columns = ['max-content'];
      const gap = (from: string, to: string) => columns.push(`minmax(0, ${Math.max(0, day(to) - day(from))}fr)`);
      const endpoint = (date: string, column: number) => {
        const el = appendElement(track, 'span', { cls: 'eh-milestone-endpoint', text: formatDashboardDate(date) });
        el.style.gridColumn = String(column);
      };
      endpoint(start, 1);
      let previous = start;
      let index = 0;
      for (const [date, milestones] of visible) {
        gap(previous, date);
        columns.push('140px');
        const node = appendElement(track, 'div', { cls: `eh-milestone-node ${index++ % 2 === 0 ? 'is-above' : 'is-below'}` });
        node.style.gridColumn = String(columns.length);
        appendElement(node, 'button', {
          cls: 'eh-milestone-connector eh-text-control',
          attr: { type: 'button', 'aria-label': `Open ${milestones[0].name}` },
        }).addEventListener('click', () => openMilestone(milestones[0]));
        const callout = appendElement(node, 'div', { cls: 'eh-milestone-callout' });
        appendElement(callout, 'div', { cls: 'eh-milestone-date', text: formatDashboardDate(date) });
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
      toggleBtn.textContent = showAll ? `Show latest ${TIMELINE_WINDOW}` : `Show all ${entries.length} dates`;
      drawTimeline();
    });
    drawTimeline();
  } else if (!undated.length) {
    appendElement(section, 'div', { cls: 'examined-human-engagement-empty-inline', text: 'No milestones in this period.' });
  }
  if (undated.length) {
    const legacy = appendElement(section, 'div', { cls: 'eh-milestone-undated' });
    appendElement(legacy, 'span', { text: 'Undated milestones' });
    for (const milestone of undated) tag(legacy, milestone);
  }
}

function detailTable(section: HTMLElement, labels: string[], name: string) {
  const wrapper = appendElement(section, 'div', {
    cls: 'examined-human-engagement-table-wrap eh-engagement-scroll-table',
    attr: { tabindex: '0', 'aria-label': name },
  });
  const table = appendElement(wrapper, 'table', { cls: 'examined-human-engagement-detail-table' });
  const head = appendElement(appendElement(table, 'thead'), 'tr');
  for (const text of labels) appendElement(head, 'th', { text, attr: { scope: 'col' } });
  return table;
}

function detailRow(parent: HTMLElement, cells: Array<[string, string]>, openDay?: () => void) {
  const row = appendElement(parent, 'tr');
  for (const [label, text] of cells) {
    const dateAction = label === 'Date' && openDay;
    const cell = appendElement(row, 'td', { text: dateAction ? undefined : text, attr: { 'data-label': label } });
    if (dateAction) appendElement(cell, 'button', { type:'button', cls:'eh-text-control', text })
      .addEventListener('click', dateAction);
  }
}

const TABLE_PAGE_SIZE = 100;

function renderPager(host: HTMLElement, visibleCount: number, totalCount: number, noun: string, onMore: () => void, onAll: () => void): void {
  host.replaceChildren();
  if (totalCount <= TABLE_PAGE_SIZE && visibleCount >= totalCount) return;
  appendElement(host, 'span', {
    cls: 'eh-commitment-muted',
    text: `Showing ${Math.min(visibleCount, totalCount)} of ${totalCount} ${noun}`,
  });
  if (visibleCount < totalCount) {
    const remaining = totalCount - visibleCount;
    const nextBatch = Math.min(TABLE_PAGE_SIZE, remaining);
    appendElement(host, 'button', {
      text: `Show ${nextBatch} more`,
      attr: { type: 'button' },
    }).addEventListener('click', onMore);
    if (remaining > TABLE_PAGE_SIZE) {
      appendElement(host, 'button', {
        text: `Show all (${totalCount})`,
        attr: { type: 'button' },
      }).addEventListener('click', onAll);
    }
  }
}

export function renderTransactions(parent: HTMLElement, report: EngagementDashboardQueryResult): void {
  const { section } = panel(parent, 'Transactions');
  if (!report.transactions.length) {
    appendElement(section, 'div', { cls: 'examined-human-engagement-empty-inline', text: 'No linked transactions in this period.' });
    return;
  }
  const flow = appendElement(section, 'div', { cls: 'eh-engagement-net' });
  appendElement(flow, 'h4', { text: 'Net Flow' });
  const { value, unit, missingCount } = report.netFlow;
  appendElement(flow, 'strong', {
    text: missingCount === report.transactions.length ? 'Unavailable' : signedAmount(value, unit),
  });
  if (missingCount) appendElement(flow, 'div', { cls: 'eh-commitment-muted', text: `${missingCount} transactions lack a historical conversion rate.` });
  const table = detailTable(section, ['Date', 'Account', 'Description', 'Amount'], 'Transactions in this period');
  const body = appendElement(table, 'tbody');
  const pager = appendElement(section, 'div', { cls: 'eh-engagement-pager' });
  let limit = TABLE_PAGE_SIZE;
  const drawTransactions = () => {
    body.replaceChildren();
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
  const total = appendElement(section, 'div', { cls: 'eh-engagement-total' });
  appendElement(total, 'strong', { text: 'Total' });
  for (const amount of report.transactionTotals) appendElement(total, 'span', { text: signedAmount(amount.net, amount.currency) });
}

export function renderSessions(parent: HTMLElement, sessions: EngagementRecentSessionRecord[], openDay?: (date: string) => void): void {
  const { section, heading } = panel(parent, 'Sessions');
  if (!sessions.length) {
    appendElement(section, 'div', { cls: 'examined-human-engagement-empty-inline', text: 'No logged sessions in this period.' });
    return;
  }
  const controls = appendElement(heading, 'div', { cls: 'eh-engagement-session-controls' });
  const sort = appendElement(controls, 'select', { attr: { 'aria-label': 'Session sort order' } });
  for (const [value, text] of [['', 'Sort by…'], ['long', 'Longest first'], ['short', 'Shortest first']]) appendElement(sort, 'option', { value, text });
  const group = appendElement(controls, 'select', { attr: { 'aria-label': 'Session grouping' } });
  appendElement(group, 'option', { value: '', text: 'Group by…' });
  appendElement(group, 'option', { value: 'type', text: 'Session type' });
  const ownerColumn=sessions.some(s=>s.engagementName);
  const labels = ['Date', 'Time', ...(ownerColumn?['Engagement']:[]), 'Type', 'Duration', 'Notes'];
  const table = detailTable(section, labels, 'Sessions in this period');
  const body = appendElement(table, 'tbody');
  const pager = appendElement(section, 'div', { cls: 'eh-engagement-pager' });
  let limit = TABLE_PAGE_SIZE;
  const draw = () => {
    body.replaceChildren();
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
        appendElement(appendElement(body, 'tr', { cls: 'eh-session-group' }), 'th', { text: type, attr: { colspan: String(labels.length) } });
        previous = session.sessionType;
      }
      detailRow(body, [
        ['Date', formatDashboardDate(session.date)], ['Time', timeRange(session.startTime, session.endTime)],
        ...(ownerColumn?[['Engagement',session.engagementName??'—'] as [string,string]]:[]),
        ['Type', type], ['Duration', formatMinutesAsClock(session.durationMinutes)], ['Notes', session.notes ?? '-'],
      ], openDay ? () => openDay(session.date) : undefined);
    }
    renderPager(pager, limit, records.length, 'sessions',
      () => { limit += TABLE_PAGE_SIZE; draw(); },
      () => { limit = records.length; draw(); });
  };
  sort.addEventListener('change', () => { limit = TABLE_PAGE_SIZE; draw(); });
  group.addEventListener('change', () => { limit = TABLE_PAGE_SIZE; draw(); });
  draw();
}

export interface EngagementReportHost {
  renderHeatmap: (host: HTMLElement) => void;
  openMilestone: (record: EngagementMilestoneRecord) => void;
  renderCoverageWarning: (host: HTMLElement, message: string) => void;
  milestoneLineColor?: string;
  openSessionDay?: (day: string) => void;
}

export function renderPortableEngagementReport(parent: HTMLElement, report: EngagementDashboardQueryResult,
  engagement: EngagementDashboardSummaryRecord, host: EngagementReportHost): void {
  const intro = appendElement(parent, 'section', { cls: 'examined-human-engagement-intro examined-human-engagement-panel' });
  const title = appendElement(intro, 'div', { cls: 'examined-human-engagement-section-heading' });
  appendElement(title, 'h3', { text: (engagement.emoji?engagement.emoji+' ':'')+engagement.name });
  const badges = appendElement(title, 'div', { cls: 'examined-human-engagement-badges' });
  appendElement(badges, 'span', { cls: `examined-human-engagement-badge is-${engagement.status}`, text: humanizeDashboardCode(engagement.status) });
  appendElement(badges, 'span', { cls: 'examined-human-engagement-badge', text: humanizeDashboardCode(engagement.type) });
  appendElement(intro, 'div', {
    cls: 'examined-human-engagement-period',
    text: report.startDate ? `${formatDashboardDate(report.startDate)} – ${formatDashboardDate(report.endDate)}` : 'All time',
  });
  const dates = appendElement(intro, 'div', { cls: 'examined-human-engagement-dates' });
  for (const [label, date] of [['Started', engagement.startDate], ['Target', engagement.targetDate], ['Completed', engagement.completionDate]] as const) {
    const item = appendElement(dates, 'div', { cls: 'examined-human-engagement-date' });
    appendElement(item, 'span', { text: label });
    appendElement(item, 'strong', { text: formatDashboardDate(date) });
  }
  if (engagement.notes) appendElement(intro, 'div', { cls: 'examined-human-engagement-notes', text: engagement.notes });
  const activity = panel(parent, 'Activity heatmap').section;
  host.renderHeatmap(activity);
  appendElement(activity, 'div', {cls:'eh-commitment-muted',text:'Color intensity is relative to this engagement. Blue: today; white: selected period; green: start/target; red: completed.'});
  renderMilestoneTimeline(parent, report, host.openMilestone, host.milestoneLineColor);
  if (report.unassignedTransactionCount) {
    host.renderCoverageWarning(parent, `${report.unassignedTransactionCount} transaction rows in this period lack an engagement reference.`);
  }
  renderTransactions(parent, report);
  renderSessions(parent, report.sessions, host.openSessionDay);

}

export function renderMilestoneDetails(host: HTMLElement, record: EngagementMilestoneRecord): void {
  appendElement(host, 'p', { text: formatDashboardDate(record.date ?? record.ownerSessionDate) });
  if (record.notes) appendElement(host, 'p', { cls: 'examined-human-engagement-item-notes', text: record.notes });
  if (record.measurements.length) {
    appendElement(host, 'h3', { text: 'Measurements' });
    const measurements = appendElement(host, 'ul');
    for (const metric of record.measurements) {
      appendElement(measurements, 'li', {
        text: [`${metric.metricName} · ${metric.metricValue}`, metric.measurementDate && formatDashboardDate(metric.measurementDate), metric.notes].filter(Boolean).join(' · '),
      });
    }
  }
  appendElement(host, 'h3', { text: 'Owner session' });
  appendElement(host, 'p', {
    text: record.ownerSessionId == null ? 'No linked session'
      : `${formatDashboardDate(record.ownerSessionDate)} · ${timeRange(record.ownerStartTime, record.ownerEndTime)}`,
  });
  if (record.ownerNotes) appendElement(host, 'p', { cls: 'examined-human-engagement-item-notes', text: record.ownerNotes });
}

export function renderEngagementHierarchy(parent: HTMLElement, selected: EngagementDashboardSummaryRecord,
  engagements: readonly EngagementDashboardSummaryRecord[], navigate: (id: number) => void,
  openLinkedNote?: (path: string) => void): void {
    const panel=appendElement(parent, 'section',{cls:'examined-human-engagement-panel eh-local-tree'});
    appendElement(panel, 'h3',{text:'Engagement hierarchy'});
    const byId = new Map(engagements.map(e => [e.id, e]));
    renderHierarchyTree(panel, engagements.map(e => ({
      id: e.id, parentId: e.parentId ?? null, label: [e.emoji, e.name].filter(Boolean).join(' '),
    })), {
      rootId: selected.id,
      color: id => byId.get(id)?.color,
      navigate: node => navigate(node.id),
    });
    const linkedNote = selected.linkedNotePath;
    if (linkedNote && openLinkedNote) appendElement(panel, 'button', { cls: 'eh-text-control eh-hierarchy-link', text: 'Open linked workspace note' })
      .addEventListener('click', () => { openLinkedNote(linkedNote); });
  }

export function renderEngagementSearch(header: HTMLElement, engagements: () => readonly EngagementDashboardSummaryRecord[],
  onSelect: (id: number) => void): HTMLInputElement {
    const chooser = appendElement(header, 'div', { cls: 'eh-engagement-chooser' });
    const input = appendElement(chooser, 'input', {
      type: 'search', attr: { 'aria-label': 'Search engagements and aliases', placeholder: 'Search engagements or aliases', 'aria-expanded': 'false' },
    });
    const list = appendElement(chooser, 'div', { cls: 'eh-engagement-options' });
    list.hidden = true;
    const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); };
    const select = (id: number) => {
      input.value = '';
      input.focus();
      close();
      onSelect(id);
    };
    const open = () => {
      list.replaceChildren();
      const matches = engagements().filter(engagement => engagementMatchesSearch(engagement.name, engagement.aliases, input.value)).slice(0, 30);
      for (const match of matches) {
        const option = appendElement(list, 'button', { text: match.name, attr: { type: 'button' } });
        option.addEventListener('click', () => select(match.id));
      }
      if (!matches.length) appendElement(list, 'div', { text: 'No matching engagements.' });
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
    };
    input.addEventListener('focus', open);
    input.addEventListener('click', open);
    input.addEventListener('input', open);
    chooser.addEventListener('focusout', event => {
      if (!(event.relatedTarget instanceof Node) || !chooser.contains(event.relatedTarget)) close();
    });
    chooser.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        input.focus();
        close();
      }
      if (event.target === input && (event.key === 'ArrowDown' || event.key === 'Enter')) {
        event.preventDefault();
        open();
        const first = list.querySelector('button');
        if (event.key === 'Enter') first?.click();
        else first?.focus();
      }
    });
    return input;
}
