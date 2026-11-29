ALTER TABLE engagements ADD COLUMN parent_id INTEGER REFERENCES engagements(id);
ALTER TABLE engagements ADD COLUMN color TEXT;
ALTER TABLE engagements ADD COLUMN emoji TEXT;
ALTER TABLE engagements ADD COLUMN linked_note_path TEXT;
CREATE INDEX idx_engagements_parent ON engagements(parent_id);
CREATE TRIGGER engagement_parent_cycle_insert BEFORE INSERT ON engagements
WHEN NEW.parent_id IS NOT NULL AND NEW.id = NEW.parent_id
BEGIN SELECT RAISE(ABORT, 'Engagement cannot parent itself'); END;
CREATE TRIGGER engagement_parent_cycle_update BEFORE UPDATE OF parent_id ON engagements
WHEN NEW.parent_id IS NOT NULL AND EXISTS (
  WITH RECURSIVE ancestors(id) AS (
    SELECT NEW.parent_id UNION SELECT e.parent_id FROM engagements e JOIN ancestors a ON e.id = a.id WHERE e.parent_id IS NOT NULL
  ) SELECT 1 FROM ancestors WHERE id = NEW.id
)
BEGIN SELECT RAISE(ABORT, 'Engagement hierarchy cycle'); END;

CREATE TABLE commitments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  start_date TEXT NOT NULL,
  end_date TEXT,
  schedule TEXT NOT NULL,
  week_start INTEGER NOT NULL CHECK (week_start BETWEEN 0 AND 6),
  condition TEXT NOT NULL,
  planned_start TEXT,
  planned_end TEXT,
  color TEXT,
  emoji TEXT,
  notes TEXT,
  discontinued_on TEXT,
  successor_id INTEGER REFERENCES commitments(id),
  inherit_streak INTEGER NOT NULL DEFAULT 0 CHECK (inherit_streak IN (0,1)),
  local_streak INTEGER NOT NULL DEFAULT 0,
  longest_streak INTEGER NOT NULL DEFAULT 0,
  inherited_streak INTEGER NOT NULL DEFAULT 0,
  inherited_days INTEGER NOT NULL DEFAULT 0,
  continuous_streak INTEGER NOT NULL DEFAULT 0,
  CHECK (end_date IS NULL OR end_date >= start_date),
  CHECK ((planned_start IS NULL AND planned_end IS NULL) OR
         (planned_start IS NOT NULL AND planned_end IS NOT NULL AND planned_start < planned_end))
);
CREATE TABLE commitment_engagements (
  commitment_id INTEGER NOT NULL REFERENCES commitments(id),
  engagement_id INTEGER NOT NULL REFERENCES engagements(id),
  recursive INTEGER NOT NULL DEFAULT 0 CHECK(recursive IN (0,1)),
  PRIMARY KEY(commitment_id, engagement_id)
);
CREATE INDEX idx_commitment_engagements_engagement ON commitment_engagements(engagement_id);
CREATE TABLE commitment_confirmations (
  commitment_id INTEGER NOT NULL REFERENCES commitments(id),
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  PRIMARY KEY(commitment_id,date,time)
);
CREATE INDEX idx_commitment_confirmations_date ON commitment_confirmations(date);
CREATE TABLE commitment_results (
  commitment_id INTEGER NOT NULL REFERENCES commitments(id),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  passed INTEGER NOT NULL CHECK(passed IN (0,1)),
  evidence TEXT NOT NULL,
  recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(commitment_id,period_start,period_end),
  CHECK(period_start <= period_end)
);
CREATE INDEX idx_commitment_results_end ON commitment_results(period_end);
INSERT INTO schema_migrations(version,name) VALUES(10,'engagement hierarchy and discrete commitments');
