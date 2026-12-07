import type { CalendarEvent } from '../events.ts';

export interface SessionSpan {
  startMinutes: number;
  endMinutes: number;
  column: number;
  columnCount: number;
}

export interface PositionedEvent {
  event: CalendarEvent;
  spans: SessionSpan[];
}

export function layoutOverlappingEvents(events: CalendarEvent[]): PositionedEvent[] {
  const positioned = events
    .filter((event) => event.kind === 'timed' && event.endMinutes > event.startMinutes)
    .sort((a, b) => a.startMinutes - b.startMinutes || b.endMinutes - a.endMinutes || a.id.localeCompare(b.id))
    .map((event): PositionedEvent => ({ event, spans: [] }));
  const boundaries = new Map<number, { starts: PositionedEvent[]; ends: PositionedEvent[] }>();
  const boundary = (minute: number) => {
    let change = boundaries.get(minute);
    if (!change) {
      change = { starts: [], ends: [] };
      boundaries.set(minute, change);
    }
    return change;
  };
  for (const item of positioned) {
    boundary(item.event.startMinutes).starts.push(item);
    boundary(item.event.endMinutes).ends.push(item);
  }

  const active = new Set<PositionedEvent>();
  let startMinutes = 0;
  for (const [minute, change] of [...boundaries].sort(([a], [b]) => a - b)) {
    let column = 0;
    for (const item of active) {
      const previous = item.spans.at(-1);
      if (previous?.column === column && previous.columnCount === active.size) {
        previous.endMinutes = minute;
      } else {
        item.spans.push({ startMinutes, endMinutes: minute, column, columnCount: active.size });
      }
      column += 1;
    }
    for (const item of change.ends) active.delete(item);
    for (const item of change.starts) active.add(item);
    startMinutes = minute;
  }
  return positioned;
}
