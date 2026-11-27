CREATE TABLE commitments (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    source_path TEXT NOT NULL UNIQUE,
    type_id INTEGER NOT NULL REFERENCES engagement_types(id)
);
CREATE TABLE commitment_engagements (
    commitment_id INTEGER NOT NULL REFERENCES commitments(id),
    engagement_id INTEGER NOT NULL REFERENCES engagements(id),
    PRIMARY KEY (commitment_id, engagement_id)
);
CREATE TABLE commitment_checks (
    id INTEGER PRIMARY KEY,
    commitment_id INTEGER NOT NULL REFERENCES commitments(id),
    definition TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    UNIQUE (commitment_id, definition)
);
CREATE TABLE commitment_check_results (
    check_id INTEGER NOT NULL REFERENCES commitment_checks(id),
    period_start TEXT NOT NULL,
    passed INTEGER NOT NULL CHECK (passed IN (0, 1)),
    observed REAL NOT NULL,
    recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (check_id, period_start)
);
INSERT INTO schema_migrations (version, name) VALUES (9, 'commitments and recurring checks');
CREATE INDEX idx_commitment_result_period ON commitment_check_results(period_start);
