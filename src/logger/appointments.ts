import type { Database } from 'sql.js';
import { requireIsoDate } from '../domain/date.ts';
import { parseDatabaseTime } from '../events.ts';
import { hasAppointmentSchema } from '../read-models/appointments.ts';
import { queryRows, resolveEntity } from './database-utils.ts';

export function validateAppointmentSlot(date: string, start: string, end: string): void {
  requireIsoDate(date, 'Appointment date');
  if (!start && !end) return;
  const startsAt = parseDatabaseTime(start);
  const endsAt = parseDatabaseTime(end);
  if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)
    || startsAt == null || endsAt == null || startsAt >= endsAt) {
    throw new Error('Enter both appointment times as HH:mm, with the end after the start, or leave both blank.');
  }
}

export function createAppointment(db: Database, args: string[], noteDate: string): void {
  if (!hasAppointmentSchema(db)) throw new Error('Enable appointments with Update to schema v1 in Examined Human settings.');
  const [name, date, start = '', end = ''] = args;
  validateAppointmentSlot(date, start, end);
  if (date < noteDate) throw new Error('The appointment cannot be earlier than the staging Daily Form date.');
  const engagement = resolveEntity(db, name, 'engagements');
  if (!engagement) throw new Error(`Unknown engagement '${name}'.`);
  if (queryRows(db, `SELECT id FROM engagement_appointments
    WHERE engagement_id = ? AND date = ? AND start_time IS ? AND end_time IS ?`,
  [engagement.id, date, start || null, end || null]).length) {
    throw new Error('An appointment already exists for this engagement and time.');
  }
  db.run('INSERT INTO engagement_appointments (engagement_id, date, start_time, end_time) VALUES (?, ?, ?, ?)',
    [engagement.id, date, start || null, end || null]);
}
