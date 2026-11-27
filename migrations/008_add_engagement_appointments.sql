CREATE TABLE engagement_appointments (
    id INTEGER PRIMARY KEY,
    engagement_id INTEGER NOT NULL REFERENCES engagements(id),
    date TEXT NOT NULL,
    start_time TEXT,
    end_time TEXT,
    CHECK ((start_time IS NULL AND end_time IS NULL) OR
           (start_time IS NOT NULL AND end_time IS NOT NULL AND start_time < end_time))
);
CREATE UNIQUE INDEX idx_appointments_slot ON engagement_appointments
    (engagement_id, date, COALESCE(start_time, ''), COALESCE(end_time, ''));
CREATE INDEX idx_appointments_date ON engagement_appointments(date);
INSERT INTO schema_migrations (version, name) VALUES (8, 'engagement appointments');
