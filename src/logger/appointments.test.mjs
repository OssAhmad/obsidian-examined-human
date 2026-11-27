import assert from 'node:assert/strict';
import test from 'node:test';
import { createSchemaV1Database } from '../../test-support/database.mjs';
import { buildDailyForm } from '../../test-support/forms.mjs';
import { inspectDailyNote, writeHistoricalDailyNote } from './daily-note.ts';
import { queryCalendarAppointments } from '../read-models/appointments.ts';
import { queryEngagementDashboard } from '../read-models/engagement.ts';

test('confirmed Daily import creates engagement appointments without creating sessions', () => {
  const db = createSchemaV1Database();
  try {
    db.run(`
      INSERT INTO engagements (id, name, type_id)
        SELECT 1, 'Mathematics', id FROM engagement_types WHERE code = 'course';
      INSERT INTO engagement_aliases (engagement_id, alias) VALUES (1, 'Math');
    `);
    const date = '2026-11-21';
    const timed = 'APPOINTMENT_CREATE | Math | 2026-11-23 | 09:00 | 10:30';
    const untimed = 'APPOINTMENT_CREATE | Mathematics | 2026-12-01';
    const source = lines => ({
      noteDate: date, todayDate: date, fileName: 'day.md', filePath: 'day.md', sourceChecksum: 'source',
      pluginVersion: 'test', nutritionThresholds: { mealCalorieLimitKcal: 0, dailyCalorieLimitKcal: 0, minimumProteinG: 0 },
      sourceText: buildDailyForm({ date, sections: [
        { name: 'Daily Metrics' }, { name: 'Meals' }, { name: 'Admin Events', entries: true, lines },
      ] }),
    });
    assert.throws(() => writeHistoricalDailyNote(db, source([timed, timed])), /already exists/);
    assert.throws(() => writeHistoricalDailyNote(db, source([timed, 'APPOINTMENT_CREATE | Math | 2026-11-24 | 09:00 | '])), /both appointment times/);
    const input = source([timed, untimed]);
    const preview = inspectDailyNote(db, input);
    assert.equal(preview.ready, true, preview.errors.join('\n'));
    assert.deepEqual(queryCalendarAppointments(db, date, '2026-12-31'), []);
    assert.equal(db.exec('SELECT COUNT(*) FROM engagement_appointments')[0].values[0][0], 0);
    writeHistoricalDailyNote(db, input);
    const calendar = queryCalendarAppointments(db, date, '2026-12-31');
    assert.deepEqual(calendar.map(event => [event.engagementName, event.sourceKind, event.planningSource, event.startMinutes, event.endMinutes]),
      [['Mathematics', 'planned', 'appointment', 540, 630]]);
    const report = queryEngagementDashboard(db, 1, null, date, { allTime: true });
    assert.deepEqual(report.sessions, []);
    assert.deepEqual(report.appointments.map(record => [record.date, record.startTime]), [['2026-11-23', '09:00'], ['2026-12-01', null]]);
    assert.deepEqual(queryEngagementDashboard(db, 1, date, '2026-11-30').appointments.map(record => record.date), ['2026-11-23']);
    assert.equal(db.exec('PRAGMA foreign_key_check').length, 0);
  } finally { db.close(); }
});
