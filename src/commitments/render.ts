import { Notice, type App } from 'obsidian';
import { addIsoDays } from '../domain/date.ts';
import { formatMinutesAsClock } from '../events.ts';
import { commitmentPeriods, type Commitment, type CommitmentEvidence, type CommitmentPeriod } from './rules.ts';
import { setManualCompletion } from './sources.ts';

export type EvidenceByNote = ReadonlyMap<string, CommitmentEvidence>;

const STATUS_LABELS = {
  done: 'Complete', draft: 'Target reached in draft', open: 'Open',
  past: 'Incomplete', upcoming: 'Upcoming', unavailable: 'Progress unavailable',
} satisfies Record<CommitmentPeriod['state'], string>;

export function periodDescription(item: Commitment, period: CommitmentPeriod): string {
  if (item.rule.mode === 'manual' || period.state === 'unavailable' || period.state === 'upcoming') {
    return STATUS_LABELS[period.state];
  }
  const time = `${formatMinutesAsClock(period.recorded)} / ${formatMinutesAsClock(item.rule.minutes)} imported`;
  const draft = period.draft ? ` · +${formatMinutesAsClock(period.draft)} draft` : '';
  const status = period.state === 'done' ? ' · Complete' : period.state === 'draft' ? ' · Target reached in draft' : '';
  return `${time}${draft}${status}`;
}

export function renderCommitmentPeriod(
  row: HTMLElement, item: Commitment, period: CommitmentPeriod, today: string, app?: App, onSaved?: () => void,
): void {
  const status = row.createSpan({ cls: 'eh-commitment-status' });
  const paint = () => {
    row.setAttribute('data-progress', period.state);
    status.setText(periodDescription(item, period));
  };
  paint();
  if (app && item.rule.mode === 'manual' && period.state !== 'upcoming') {
    const input = row.createEl('input', {
      type: 'checkbox', attr: { 'aria-label': `Complete ${item.title} for ${period.key}` },
    });
    input.checked = period.state === 'done';
    input.addEventListener('change', () => {
      input.disabled = true;
      void setManualCompletion(app, item, period.key, input.checked, today).then(() => {
        if (item.rule.mode === 'manual') {
          item.rule.completed = item.rule.completed.filter(key => key !== period.key);
          if (input.checked) item.rule.completed.push(period.key);
        }
        period.state = input.checked ? 'done' : period.end < today ? 'past' : 'open';
        paint();
        onSaved?.();
      }).catch(error => {
        input.checked = period.state === 'done';
        new Notice(error instanceof Error ? error.message : String(error));
      }).finally(() => { input.disabled = false; });
    });
  }
}

export function renderCommitmentList(
  container: HTMLElement,
  items: readonly Commitment[],
  evidence: EvidenceByNote,
  range: { start: string; end: string; today: string },
  options: { app?: App; empty: string; aggregateDaily?: boolean },
): void {
  const { start, end, today } = range;
  const list = container.createEl('ul', { cls: 'eh-commitment-list' });
  let count = 0;
  for (const item of items) {
    const source = evidence.get(item.path);
    const periods = commitmentPeriods(item, start, end, today, source);
    if (!periods.length) continue;
    count++;
    const row = list.createEl('li');
    row.createSpan({ cls: 'eh-commitment-name', text: item.title });
    if (source?.error) row.createDiv({ cls: 'eh-commitment-muted', text: source.error });
    if (options.aggregateDaily && item.schedule === 'daily') {
      const elapsed = periods.filter(period => period.start <= today);
      const complete = elapsed.filter(period => period.state === 'done').length;
      const draft = elapsed.filter(period => period.state === 'draft').length;
      const later = periods.length - elapsed.length;
      const parts = source?.error ? [] : [
        elapsed.length ? `${complete}/${elapsed.length} days complete so far` : '',
        draft ? `${draft} reached in draft` : '',
        later ? `${later} scheduled ${later === 1 ? 'day' : 'days'} ahead` : '',
      ];
      row.createDiv({ cls: 'eh-commitment-status', text: parts.filter(Boolean).join(' · ') });
    } else {
      for (const period of periods) {
        const line = row.createDiv({ cls: 'eh-commitment-period' });
        if (start !== end) {
          const label = item.schedule === 'weekly' ? `${period.start} to ${period.end}` : period.start;
          line.createSpan({ cls: 'eh-commitment-muted', text: label });
        }
        renderCommitmentPeriod(line, item, period, today, options.app);
      }
    }
  }
  if (!count) {
    list.remove();
    container.createDiv({ cls: 'eh-commitment-muted', text: options.empty });
  }
}

export function renderCommitmentHeatmap(
  card: HTMLElement, item: Commitment, from: string, to: string, today: string, evidence?: CommitmentEvidence,
): void {
  const periods = commitmentPeriods(item, from, to, today, evidence);
  if (!periods.length) return;
  const weekly = item.schedule === 'weekly';
  const grid = card.createDiv({
    cls: `eh-commitment-heatmap${weekly ? ' is-weekly' : ''}`,
    attr: { role: 'group', 'aria-label': `Recent progress for ${item.title}` },
  });
  const detail = card.createDiv({
    cls: 'eh-commitment-muted', text: 'Select a cell to see its progress.', attr: { 'aria-live': 'polite' },
  });
  const byDate = new Map(periods.map(period => [period.key, period]));
  for (let date = from; date <= to; date = addIsoDays(date, weekly ? 7 : 1)) {
    const period = byDate.get(date);
    if (!period) {
      grid.createSpan({ cls: 'eh-commitment-cell', attr: { 'aria-hidden': 'true' } });
      continue;
    }
    const label = `${period.key} · ${periodDescription(item, period)}`;
    const cell = grid.createEl('button', {
      cls: 'eh-commitment-cell',
      attr: { title: label, 'aria-label': label, 'data-progress': period.state },
    });
    if (item.rule.mode === 'time' && period.state !== 'unavailable' && period.recorded > 0) {
      cell.style.setProperty('--eh-recorded-share', `${25 + 75 * Math.min(1, period.recorded / item.rule.minutes)}%`);
    }
    cell.addEventListener('click', () => detail.setText(label));
  }
}
