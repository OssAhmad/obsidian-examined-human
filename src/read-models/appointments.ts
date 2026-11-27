import type { Database } from 'sql.js';
import { parseDatabaseTime, type CalendarEvent } from '../events.ts';
import { hasTableColumns, queryRows } from './sql.ts';

export interface EngagementAppointment {
  id: number;
  date: string;
  startTime: string | null;
  endTime: string | null;
}

export function hasAppointmentSchema(db: Database): boolean {
  return hasTableColumns(db, 'engagement_appointments', ['id', 'engagement_id', 'date', 'start_time', 'end_time']);
}

export function queryEngagementAppointments(db: Database, id: number, start: string | null, end: string | null): EngagementAppointment[] {
  return queryRows(db, `
    SELECT id, date, start_time, end_time FROM engagement_appointments
    WHERE engagement_id = ? AND (? IS NULL OR date >= ?) AND (? IS NULL OR date <= ?)
    ORDER BY date, start_time, id
  `, [id, start, start, end, end]).map(row => ({
    id: Number(row.id), date: String(row.date),
    startTime: row.start_time == null ? null : String(row.start_time),
    endTime: row.end_time == null ? null : String(row.end_time),
  }));
}

export function queryCalendarAppointments(db: Database, start: string, end: string): CalendarEvent[] {
  if (start > end || !hasAppointmentSchema(db)) return [];
  return queryRows(db, `
    SELECT a.id, a.date, a.start_time, a.end_time, e.name, t.code
    FROM engagement_appointments AS a
    JOIN engagements AS e ON e.id = a.engagement_id
    JOIN engagement_types AS t ON t.id = e.type_id
    WHERE a.date >= ? AND a.date <= ? AND a.start_time IS NOT NULL
    ORDER BY a.date, a.start_time, a.id
  `, [start, end]).flatMap(row => {
    const startMinutes = parseDatabaseTime(String(row.start_time));
    const endMinutes = parseDatabaseTime(String(row.end_time));
    if (startMinutes == null || endMinutes == null || startMinutes >= endMinutes) return [];
    const name = String(row.name);
    return [{
      id: `appointment:${Number(row.id)}`, date: String(row.date), title: name,
      engagementName: name, engagementType: String(row.code), sessionType: '', notes: null,
      kind: 'timed', sourceKind: 'planned', planningSource: 'appointment',
      startMinutes, endMinutes, durationMinutes: endMinutes - startMinutes,
    }];
  });
}
