-- Separate exercise notes from each set's existing notes field.
ALTER TABLE session_exercises ADD COLUMN notes TEXT;
INSERT INTO schema_migrations(version,name) VALUES(12,'exercise-level notes');