-- Presentation preference; stored historical results and counters are unchanged.
ALTER TABLE commitments ADD COLUMN streak_enabled INTEGER CHECK (streak_enabled IN (0,1) OR streak_enabled IS NULL);
INSERT INTO schema_migrations(version,name) VALUES(11,'commitment streak presentation preference');
