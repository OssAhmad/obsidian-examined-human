import type { App } from 'obsidian';
import type { CalendarEvent } from '../events.ts';
import {
  colorForSession,
  formatMinutesAsClock,
  formatTimeOfDay,
  sessionFooterText,
  shouldShowSessionTypeFooter,
  UNKNOWN_TYPE_COLOR,
} from '../events.ts';
import { SessionDetailsModal } from './SessionDetailsModal.ts';
import { layoutOverlappingEvents, type PositionedEvent } from './overlap.ts';
import { layoutVisualStack, type VisualEventPosition } from './visual-stack.ts';

export function renderDaySessions(
  column: HTMLElement,
  app: App,
  events: CalendarEvent[],
  pxPerMinute: number,
  sessionColors: Record<string, string>,
  onSelect?: (event: CalendarEvent) => void,
): void {
  const positioned = layoutOverlappingEvents(events);
  const packed = events.some(event => event.planningSource === 'commitment')
    ? undefined : layoutVisualStack(positioned.map(({ event }) => event), pxPerMinute);
  for (const item of positioned) {
    const { event, spans } = item;
    const vertical = spans.some(span => span.columnCount > 1) ? null : packed?.get(event.id) ?? {
      startMinutes: event.startMinutes,
      durationMinutes: event.endMinutes - event.startMinutes,
      stacked: false,
    };
    column.appendChild(createSessionElement(app, item, vertical, pxPerMinute, sessionColors, onSelect));
  }
}

export function createSessionElement(
  app: App,
  { event, spans }: PositionedEvent,
  vertical: VisualEventPosition | null,
  pxPerMinute: number,
  sessionColors: Record<string, string>,
  onSelect?: (event: CalendarEvent) => void,
): HTMLElement {
  const noteText = event.notes?.trim() ?? '';
  const element = createEl('button');
  element.className = [
    'examined-human-event',
    event.dataWarning ? 'examined-human-event--warning' : '',
    event.planningSource === 'commitment' ? 'examined-human-event--projection' : '',
    noteText ? 'examined-human-event--has-notes' : '',
    vertical?.stacked ? 'examined-human-event--stacked' : '',
    vertical ? '' : 'examined-human-event--segmented',
  ].filter(Boolean).join(' ');
  element.type = 'button';
  element.style.top = `${(vertical?.startMinutes ?? event.startMinutes) * pxPerMinute}px`;
  element.style.height = `${(vertical?.durationMinutes ?? (event.endMinutes - event.startMinutes)) * pxPerMinute}px`;
  element.style.setProperty(
    '--examined-human-event-color',
    event.dataWarning ? UNKNOWN_TYPE_COLOR : (event.projectionColor || colorForSession(event, sessionColors)),
  );
  const plannedSourceLabel = event.planningSource === 'commitment' ? 'virtual commitment projection'
    : event.pendingReview ? 'unimported Daily Form session'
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
      .filter(Boolean).join(', ') + sourceLabel + estimatedLabel + milestoneLabel + (noteText ? `, notes: ${noteText}` : ''),
  );
  const tooltipLines = [
    event.title,
    `Type: ${event.sessionType || 'Not specified'}`,
    `${formatTimeOfDay(event.startMinutes)}–${formatTimeOfDay(event.endMinutes)} · ${formatMinutesAsClock(event.durationMinutes)}`,
  ];
  if (event.sourceKind === 'planned') {
    tooltipLines.push(event.planningSource === 'commitment' ? 'Source: virtual commitment projection (not a session)'
      : event.pendingReview ? 'Source: unimported Daily Form'
      : 'Source: planned journal note');
  }
  if (event.timeEstimated) tooltipLines.push('Time is an estimated display slot.');
  if (noteText) tooltipLines.push(`Notes: ${noteText}`);
  if (event.dataWarning) tooltipLines.push(event.dataWarning);
  if (milestoneCount > 0) {
    tooltipLines.push(`${milestoneCount} milestone${milestoneCount === 1 ? '' : 's'} achieved`);
  }
  tooltipLines.push(...(event.planningWarnings ?? []));
  element.title = tooltipLines.join('\n');

  let content: HTMLElement = element;
  let renderedHeightPx = (vertical?.durationMinutes ?? 0) * pxPerMinute;
  if (!vertical) {
    // Each colored piece belongs to the same button. Empty parts of the
    // button's bounding rectangle let clicks through to the session beneath.
    const contentIndex = spans.findIndex(span => (span.endMinutes - span.startMinutes) * pxPerMinute >= 18);
    spans.forEach((span, index) => {
      const piece = element.createSpan({
        cls: [
          'examined-human-event-piece',
          index > 0 ? 'examined-human-event-piece--continued' : '',
          index + 1 < spans.length ? 'examined-human-event-piece--continues' : '',
        ].filter(Boolean).join(' '),
      });
      const height = (span.endMinutes - span.startMinutes) * pxPerMinute;
      piece.style.top = `${(span.startMinutes - event.startMinutes) * pxPerMinute}px`;
      piece.style.height = `${height}px`;
      piece.style.left = `${span.column * 100 / span.columnCount}%`;
      piece.style.width = `${100 / span.columnCount}%`;
      if (index === Math.max(0, contentIndex)) {
        content = piece.createSpan({ cls: 'examined-human-event-piece-content' });
        renderedHeightPx = height;
      }
    });
  }

  const title = createSpan();
  title.className = 'examined-human-event-title';
  title.textContent = event.dataWarning ? `⚠ ${event.title}` : event.title;
  content.appendChild(title);
  const stacked = vertical?.stacked ?? false;
  const showPlannedNotePreview = event.sourceKind === 'planned'
    && Boolean(noteText)
    && shouldShowSessionTypeFooter(renderedHeightPx, stacked);
  const showCompactNoteBadge = event.sourceKind === 'planned' && Boolean(noteText) && !showPlannedNotePreview;
  if (showCompactNoteBadge) {
    const meta = content.createSpan({ cls: 'examined-human-event-meta' });
    meta.createSpan({ cls: 'examined-human-event-note-badge', text: '📝', attr: { 'aria-hidden': 'true' } });
    meta.createSpan({ cls: 'examined-human-event-duration', text: formatMinutesAsClock(event.durationMinutes) });
  } else {
    const duration = createSpan();
    duration.className = 'examined-human-event-duration';
    duration.textContent = formatMinutesAsClock(event.durationMinutes);
    content.appendChild(duration);
  }
  if (showPlannedNotePreview) {
    content.createSpan({ cls: 'examined-human-event-note', text: noteText });
  }
  const footerText = sessionFooterText(event);
  if (footerText && shouldShowSessionTypeFooter(renderedHeightPx, stacked)) {
    content.createSpan({ cls: 'examined-human-event-type', text: footerText });
  }
  element.addEventListener('click', () => onSelect ? onSelect(event) : new SessionDetailsModal(app, event).open());
  return element;
}
