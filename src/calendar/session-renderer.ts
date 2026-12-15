import type { CalendarEvent } from '../events.ts';
import {
  colorForSession,
  formatMinutesAsClock,
  formatTimeOfDay,
  sessionFooterText,
  shouldShowSessionTypeFooter,
  UNKNOWN_TYPE_COLOR,
} from '../events.ts';
import { appendElement, type ElementFactory } from './calendar-dom.ts';
import { layoutOverlappingEvents, type PositionedEvent, type SessionSpan } from './overlap.ts';
import { layoutVisualStack, type VisualEventPosition } from './visual-stack.ts';

function spanHorizontalOverlap(span: SessionSpan, other: SessionSpan | undefined): { leftFrac: number; rightFrac: number } | null {
  if (!other) return null;
  const x0 = span.column / span.columnCount;
  const x1 = (span.column + 1) / span.columnCount;
  const width = x1 - x0;
  if (width <= 0) return null;
  const ox0 = other.column / other.columnCount;
  const ox1 = (other.column + 1) / other.columnCount;
  const leftFrac = Math.max(0, (ox0 - x0) / width);
  const rightFrac = Math.min(1, (ox1 - x0) / width);
  return rightFrac - leftFrac > 0.001 ? { leftFrac, rightFrac } : null;
}

function appendOverhangEdge(
  piece: HTMLElement,
  edge: 'top' | 'bottom',
  startFrac: number,
  endFrac: number,
): void {
  if (endFrac - startFrac <= 0.001) return;
  const seam = appendElement(piece, 'span', { cls: `eh-piece-seam eh-piece-seam--${edge}` });
  const startInset = startFrac <= 0.001 ? 1 : -1;
  const endInset = endFrac >= 0.999 ? 1 : -1;
  seam.style.left = `calc(${startFrac * 100}% + ${startInset}px)`;
  seam.style.width = `calc(${(endFrac - startFrac) * 100}% - ${startInset + endInset}px)`;

  const rim = appendElement(piece, 'span', { cls: `eh-piece-rim eh-piece-rim--${edge}` });
  const rimStartOffset = startFrac <= 0.001 ? 1 : -2;
  const rimEndOffset = endFrac >= 0.999 ? 1 : -1;
  rim.style.left = `calc(${startFrac * 100}% + ${rimStartOffset}px)`;
  rim.style.width = `calc(${(endFrac - startFrac) * 100}% - ${rimStartOffset + rimEndOffset}px)`;
}

export function renderPortableDaySessions(
  column: HTMLElement,
  makeElement: ElementFactory,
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
    column.appendChild(createPortableSessionElement(makeElement, item, vertical, pxPerMinute, sessionColors, onSelect));
  }
}

export function createPortableSessionElement(
  makeElement: ElementFactory,
  { event, spans }: PositionedEvent,
  vertical: VisualEventPosition | null,
  pxPerMinute: number,
  sessionColors: Record<string, string>,
  onSelect?: (event: CalendarEvent) => void,
): HTMLElement {
  const noteText = event.notes?.trim() ?? '';
  const element = makeElement('button');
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
  const timeRange = `${formatTimeOfDay(event.startMinutes)}–${formatTimeOfDay(event.endMinutes)} · ${formatMinutesAsClock(event.durationMinutes)}`;
  const sourceDetail = event.sourceKind === 'planned'
    ? (event.planningSource === 'commitment' ? 'virtual commitment projection'
      : event.pendingReview ? 'unimported Daily Form'
      : 'planned journal note')
    : '';
  const estimatedLabel = event.timeEstimated ? 'estimated time' : '';
  const milestoneCount = event.milestoneDetails?.length ?? 0;
  const milestoneLabel = milestoneCount > 0
    ? `${milestoneCount} milestone${milestoneCount === 1 ? '' : 's'} achieved`
    : '';
  const labelLines = [
    event.title,
    `Type: ${event.sessionType || 'Not specified'}`,
    timeRange,
    ...(sourceDetail ? [`Source: ${sourceDetail}`] : []),
    ...(estimatedLabel ? [estimatedLabel] : []),
    ...(milestoneLabel ? [milestoneLabel] : []),
    ...(noteText ? [`Notes: ${noteText}`] : []),
    ...(event.dataWarning ? [event.dataWarning] : []),
    ...(event.planningWarnings ?? []),
  ];
  // Use aria-label only (Obsidian's accent pop-up) and omit HTML title so Chromium never paints a duplicate dark tooltip.
  element.setAttribute('aria-label', labelLines.join('\n'));

  let content: HTMLElement = element;
  let renderedHeightPx = (vertical?.durationMinutes ?? 0) * pxPerMinute;
  if (!vertical) {
    // Each colored piece belongs to the same button. Empty parts of the
    // button's bounding rectangle let clicks through to the session beneath.
    const contentIndex = spans.findIndex(span => (span.endMinutes - span.startMinutes) * pxPerMinute >= 18);
    const chosenIndex = Math.max(0, contentIndex);
    spans.forEach((span, index) => {
      const prev = index > 0 && spans[index - 1].endMinutes === span.startMinutes ? spans[index - 1] : undefined;
      const next = index + 1 < spans.length && spans[index + 1].startMinutes === span.endMinutes ? spans[index + 1] : undefined;
      const topJoin = spanHorizontalOverlap(span, prev);
      const bottomJoin = spanHorizontalOverlap(span, next);
      const piece = appendElement(element, 'span', {
        cls: [
          'examined-human-event-piece',
          topJoin ? 'examined-human-event-piece--continued' : '',
          bottomJoin ? 'examined-human-event-piece--continues' : '',
        ].filter(Boolean).join(' '),
      });
      const height = (span.endMinutes - span.startMinutes) * pxPerMinute;
      piece.style.top = `${(span.startMinutes - event.startMinutes) * pxPerMinute}px`;
      piece.style.height = `${height}px`;
      piece.style.left = `${span.column * 100 / span.columnCount}%`;
      piece.style.width = `${100 / span.columnCount}%`;

      const body = appendElement(piece, 'span', {
        cls: [
          'examined-human-event-piece-body',
          !topJoin && height >= 3 ? 'eh-piece-top-edge' : '',
          !bottomJoin && height >= 3 ? 'eh-piece-bottom-edge' : '',
        ].filter(Boolean).join(' '),
      });
      if (topJoin) {
        const leftTouch = topJoin.leftFrac <= 0.001;
        const rightTouch = topJoin.rightFrac >= 0.999;
        const bridge = appendElement(piece, 'span', {
          cls: [
            'eh-piece-join-bridge',
            leftTouch ? 'eh-piece-join-bridge--left' : '',
            rightTouch ? 'eh-piece-join-bridge--right' : '',
          ].filter(Boolean).join(' '),
        });
        const leftGap = leftTouch ? 1 : 0;
        const rightGap = rightTouch ? 1 : 0;
        bridge.style.left = `calc(${topJoin.leftFrac * 100}% + ${leftGap}px)`;
        bridge.style.width = `calc(${(topJoin.rightFrac - topJoin.leftFrac) * 100}% - ${leftGap + rightGap}px)`;
        if (topJoin.leftFrac > 0.001) appendOverhangEdge(piece, 'top', 0, topJoin.leftFrac);
        if (topJoin.rightFrac < 0.999) appendOverhangEdge(piece, 'top', topJoin.rightFrac, 1);
      }
      if (bottomJoin) {
        if (bottomJoin.leftFrac > 0.001) appendOverhangEdge(piece, 'bottom', 0, bottomJoin.leftFrac);
        if (bottomJoin.rightFrac < 0.999) appendOverhangEdge(piece, 'bottom', bottomJoin.rightFrac, 1);
      }
      if (index === chosenIndex) {
        content = appendElement(body, 'span', { cls: 'examined-human-event-piece-content' });
        renderedHeightPx = height;
      }
    });
  }

  const title = makeElement('span');
  title.className = 'examined-human-event-title';
  title.textContent = event.dataWarning ? `⚠ ${event.title}` : event.title;
  content.appendChild(title);
  const stacked = vertical?.stacked ?? false;
  const showPlannedNotePreview = event.sourceKind === 'planned'
    && Boolean(noteText)
    && shouldShowSessionTypeFooter(renderedHeightPx, stacked);
  const showCompactNoteBadge = event.sourceKind === 'planned' && Boolean(noteText) && !showPlannedNotePreview;
  if (showCompactNoteBadge) {
    const meta = appendElement(content, 'span', { cls: 'examined-human-event-meta' });
    appendElement(meta, 'span', { cls: 'examined-human-event-note-badge', text: '📝', attr: { 'aria-hidden': 'true' } });
    appendElement(meta, 'span', { cls: 'examined-human-event-duration', text: formatMinutesAsClock(event.durationMinutes) });
  } else {
    const duration = makeElement('span');
    duration.className = 'examined-human-event-duration';
    duration.textContent = formatMinutesAsClock(event.durationMinutes);
    content.appendChild(duration);
  }
  if (showPlannedNotePreview) {
    appendElement(content, 'span', { cls: 'examined-human-event-note', text: noteText });
  }
  const footerText = sessionFooterText(event);
  if (footerText && shouldShowSessionTypeFooter(renderedHeightPx, stacked)) {
    appendElement(content, 'span', { cls: 'examined-human-event-type', text: footerText });
  }
  if (onSelect) element.addEventListener('click', () => onSelect(event));
  return element;
}
