import type { App } from 'obsidian';
import type { CalendarEvent } from '../events.ts';
import { SessionDetailsModal } from './SessionDetailsModal.ts';
import { createPortableSessionElement, renderPortableDaySessions } from './session-renderer.ts';
import type { PositionedEvent } from './overlap.ts';
import type { VisualEventPosition } from './visual-stack.ts';

export function renderDaySessions(column: HTMLElement, app: App, events: CalendarEvent[], pxPerMinute: number,
  sessionColors: Record<string, string>, onSelect?: (event: CalendarEvent) => void): void {
  // Use the target element's document, including embedded reports and popout windows.
  renderPortableDaySessions(column, tag=>column.ownerDocument.createElement(tag), events, pxPerMinute, sessionColors,
    onSelect ?? (event => new SessionDetailsModal(app, event).open()));
}

export function createSessionElement(app: App, item: PositionedEvent, vertical: VisualEventPosition | null,
  pxPerMinute: number, sessionColors: Record<string, string>, onSelect?: (event: CalendarEvent) => void): HTMLElement {
  return createPortableSessionElement(createEl, item, vertical, pxPerMinute, sessionColors,
    onSelect ?? (event => new SessionDetailsModal(app, event).open()));
}
