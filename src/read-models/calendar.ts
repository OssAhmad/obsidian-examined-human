import type { CalendarDayState, CalendarEvent, DataIssue } from '../events.ts';
import type { ProjectionResult } from '../commitments/projection.ts';

export interface SessionQueryResult {
  events: CalendarEvent[];
  issues: DataIssue[];
  dayStates: Record<string, CalendarDayState>;
  projection?: ProjectionResult;
}

export { querySessions } from '../examined-human-query.ts';
