import type { App } from 'obsidian';
import type { CalendarEvent } from './events.ts';
import {
  colorForSession,
  formatMinutesAsClock,
  formatTimeOfDay,
  sessionFooterText,
  shouldShowSessionTypeFooter,
} from './events.ts';
import { SessionDetailsModal } from './SessionDetailsModal.ts';
import type { VisualEventPosition } from './visual-stack.ts';

export function createSessionElement(
  app: App,
  event: CalendarEvent,
  overlapColumn: number,
  overlapCount: number,
  vertical: VisualEventPosition,
  pxPerMinute: number,
  sessionColors: Record<string, string>,
  onSelect?: (event: CalendarEvent) => void,
): HTMLElement {
  const element = createEl('button');
  element.className = [
    'examined-human-event',
    event.dataWarning ? 'examined-human-event--warning' : '',
    event.planningSource === 'commitment' ? 'examined-human-event--projection' : '',
    event.planningSource === 'appointment' ? 'examined-human-event--appointment' : '',
    vertical.stacked ? 'examined-human-event--stacked' : '',
  ].filter(Boolean).join(' ');
  element.type = 'button';
  element.style.top = `${vertical.startMinutes * pxPerMinute}px`;
  element.style.height = `${vertical.durationMinutes * pxPerMinute}px`;
  element.style.left = `calc(${overlapColumn * 100 / overlapCount}% + 2px)`;
  element.style.width = `calc(${100 / overlapCount}% - 4px)`;
  element.style.setProperty('--examined-human-event-color', event.projectionColor || colorForSession(event, sessionColors));
  const plannedSourceLabel = event.planningSource === 'commitment' ? 'virtual commitment projection'
    : event.planningSource === 'appointment' ? 'appointment'
    : event.pendingReview ? 'unimported Daily Form session' : event.planningSource === 'weekly-plan'
    ? 'imported weekly plan session'
    : 'planned journal session';
  const sourceLabel = event.sourceKind === 'planned' ? `, ${plannedSourceLabel}` : '';
  const estimatedLabel = event.timeEstimated ? ', estimated time' : '';
  const milestoneCount = event.milestoneDetails?.length ?? 0;
  const milestoneLabel = milestoneCount > 0
    ? `, ${milestoneCount} milestone${milestoneCount === 1 ? '' : 's'} achieved`
    : '';
  element.setAttribute(
    'aria-label',
    [event.title, event.sessionType, formatMinutesAsClock(event.durationMinutes)]
      .filter(Boolean).join(', ') + sourceLabel + estimatedLabel + milestoneLabel,
  );
  const tooltipLines = [
    event.title,
    `Type: ${event.sessionType || 'Not specified'}`,
    `${formatTimeOfDay(event.startMinutes)}–${formatTimeOfDay(event.endMinutes)} · ${formatMinutesAsClock(event.durationMinutes)}`,
  ];
  if (event.sourceKind === 'planned') {
    tooltipLines.push(event.planningSource === 'commitment' ? 'Source: virtual commitment projection (not a session)'
      : event.planningSource === 'appointment' ? 'Source: engagement appointment'
      : event.pendingReview ? 'Source: unimported Daily Form'
      : event.planningSource === 'weekly-plan' ? 'Source: imported Weekly Form' : 'Source: planned journal note');
  }
  if (event.timeEstimated) tooltipLines.push('Time is an estimated display slot.');
  if (event.dataWarning) tooltipLines.push(event.dataWarning);
  if (milestoneCount > 0) {
    tooltipLines.push(`${milestoneCount} milestone${milestoneCount === 1 ? '' : 's'} achieved`);
  }
  tooltipLines.push(...(event.planningWarnings ?? []));
  element.title = tooltipLines.join('\n');

  const title = createSpan();
  title.className = 'examined-human-event-title';
  title.textContent = event.dataWarning ? `⚠ ${event.title}` : event.title;
  element.appendChild(title);
  const duration = createSpan();
  duration.className = 'examined-human-event-duration';
  duration.textContent = formatMinutesAsClock(event.durationMinutes);
  element.appendChild(duration);
  const renderedHeightPx = vertical.durationMinutes * pxPerMinute;
  const footerText = sessionFooterText(event);
  if (footerText && shouldShowSessionTypeFooter(renderedHeightPx, vertical.stacked)) {
    element.createSpan({ cls: 'examined-human-event-type', text: footerText });
  }
  element.addEventListener('click', () => onSelect ? onSelect(event) : new SessionDetailsModal(app, event).open());
  return element;
}
