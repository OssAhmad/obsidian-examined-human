# Programmable inline reports (0.9.9)

EH has two complementary block types. Neither executes JavaScript, invokes a language model, modifies the database, or imports a form.

- **eh-report** is a shortcut to EH's native read models and presentation.
- **eh-analysis** runs a read-only SQL query on the actual SQLite schema and renders its result. It does not discover or parse Markdown Daily Forms, synthesize draft observations, create convenience views, or reinterpret historical commitment results.

Native Calendar and Daily reports retain forgiving pending-note behavior; historical weekly embeds read stored records only. SQL reports intentionally do not read pending Markdown. Raw SQL can inspect already-persisted historical plan/projection tables and ephemeral Meals components explicitly. Those are not finalized facts. For an imported-only record set, select the actual facts and restrict the dates to the relevant import receipt or finalized component.

## Native reports

```eh-report
daily 2026-11-24
```

```eh-report
weekly 2026-W48
```

```eh-report
calendar 2026-11-23..2026-11-29
```

Calendar uses the same session cards, overlap placement, hour gutter and pending-date labels as the native calendar. It has hour rows and horizontally scrollable day columns, limited to 366 inclusive days per block.

```eh-report
engagement #12 past-30-days
```

Use a stable numeric engagement ID (find it with a SQL table query), followed by a date range; omit the range for all-time. Native engagement panels include heatmap, milestones, ledger and sessions.

```eh-report
commitments this-week
```

This compact read-only report generates bounded occurrences from the existing canonical scheduler and displays the stored outcomes, or open/upcoming/elapsed-unrecorded status. It does not reevaluate evidence or write missing results. A commitment report accepts a bounded range of up to ten years. This is not a separate Checks dashboard. The native Commitments dashboard and programmable sidebar offer provisional progress and manual staging; this inline report remains read-only and uses stored outcomes. Additional native report types can be added later.

Calendar, engagement and commitment dates accept a single ISO date, inclusive `YYYY-MM-DD..YYYY-MM-DD`, or a relative range from the list below. The legacy Daily and Weekly syntax is retained.

## SQL block syntax

A SQL-only block defaults to a table:

```eh-analysis
SELECT id, name FROM engagements ORDER BY name;
```

Or place a small YAML mapping before a line containing exactly `---`, followed by one ordinary SQL query:

```eh-analysis
title: Logged activity this week
render: bar
range: this-week
x: engagement
y: minutes
format: duration
---
SELECT e.name AS engagement, SUM(s.duration_minutes) AS minutes
FROM sessions AS s
JOIN engagements AS e ON e.id = s.engagement_id
WHERE s.date BETWEEN :from AND :to
  AND EXISTS (SELECT 1 FROM imported_notes i WHERE i.note_date = s.date)
GROUP BY e.id, e.name
ORDER BY minutes DESC;
```

This example totals logged session rows; overlapping sessions may inflate the sum. For elapsed clock time, explicitly union overlapping intervals in SQL or use the native report. EH does not rewrite your SQL or silently choose aggregation rules.

### Dates and parameters

- `from: YYYY-MM-DD`, `to: YYYY-MM-DD` bind `:from`, `:to`; the range is not an implicit SQL filter.
- `range: today`, `yesterday`, `this-week`, `last-week`, `this-month`, `last-month`, `this-year`, `last-year`, `past-30-days`, `past-4-weeks`, `next-7-days`, or `all-time`. Past/next ranges include today. Week boundaries use the EH first-day-of-week setting. All-time supplies no date bounds.
- `:today` is the local civil date. Named `params` bind values, not executable SQL or identifiers. Other than `:today`, a missing bind is SQL NULL. Use explicit dates or valid relative bounds if your SQL requires both.
- Absolute and relative date settings are mutually exclusive. Templater may generate the ordinary date literals in a Markdown template before EH renders it. EH has no dependency on Templater.

```eh-analysis
render: metric
title: Selected engagement activity
from: 2026-11-01
to: 2026-11-30
params:
  engagement_id: 12
format: duration
---
SELECT COALESCE(SUM(duration_minutes), 0) AS minutes
FROM sessions
WHERE engagement_id = :engagement_id AND date BETWEEN :from AND :to;
```

### Renderer reference

Column-role options name an SQL output column (use AS aliases for descriptive or duplicate column names). SQL row order determines categorical order. Missing numerical values remain NULL rather than becoming zero.

### Optional presentation colors

Use quoted six-digit hex colors (for example `"#22C55E"`) in YAML. No SQL or schema changes are needed. `color` is a default accent, `background` sets the card/table/chart background, and `text_color` overrides text and chart labels. `colors` maps a displayed status, category, series, card label or graph node ID/label to an accent. `color_column` optionally names a SQL output column containing a hex color per row; a NULL falls back to the mapping, then the default accent, then the renderer's palette. Table rows have a subtle colored background and leading accent, cards have a colored accent and value/status, and charts and graphs use the color for points, series or nodes. Commitment lists default to green Passed and red Failed if no override is provided. Existing blocks without these options otherwise keep their theme and palette.

```eh-analysis
render: commitments
label: name
status: status
colors:
  Passed: "#22C55E"
  Failed: "#EF4444"
background: "#202A36"
---
SELECT 'Example A' AS name, 'Passed' AS status
UNION ALL SELECT 'Example B', 'Failed';
```

For tables, charts and hierarchy graphs, use `color_column: tint` with a SQL output alias `AS tint` to select the accent dynamically. Invalid or missing color columns and invalid hex values report an error rather than applying arbitrary CSS.

| render | Data shape | Optional column roles |
| --- | --- | --- |
| table (default) | Any result; paginated | none |
| metric | One value per row, optionally labeled | value, label |
| bar / line | One numeric y per x/category (per series) | x, y, series |
| stacked | One value for each x and series pair | x, y, series |
| scatter | Numeric x and y pairs | x, y |
| heatmap | Two categorical coordinates and a numeric value | x, y, value |
| progress | Numeric actual and positive target, optional label | value, target, label |
| commitments | Label and status, optional measured value and target | label, status, value, target |
| tree | Stable unique node ID, nullable parent ID, label; no cycles/multiple parents | id, parent, label |
| graph | Stable node ID, parent/edge source, label; multiple edges allowed | id, parent, label |

If roles are omitted, chart x/y use the first two columns, heatmap value uses the third, tree/graph look for id and parent_id (name when present), metric uses the first column unless a two-column textual label and numeric (or NULL) value form an unambiguous pair, progress defaults to first and second columns, and commitments defaults to first label and second status columns. A graph relationship is parent → id; ensure both endpoints appear among the selected IDs. For graphics, an expandable result table provides the original values. Set `title`, `height` (120–800 CSS px), `format: duration` (numeric minutes displayed as hh:mm), `format: number`, or `unit` as appropriate. No custom executable chart configuration.

```eh-analysis
render: line
range: past-30-days
x: date
y: minutes
format: duration
---
SELECT date, SUM(duration_minutes) AS minutes
FROM sessions
WHERE date BETWEEN :from AND :to
GROUP BY date ORDER BY date;
```

```eh-analysis
render: tree
title: Engagement hierarchy
---
SELECT id, parent_id, name FROM engagements ORDER BY name;
```

```eh-analysis
render: commitments
title: Recorded commitment outcomes
range: this-month
label: name
status: result
---
SELECT c.name || ' · ' || r.period_end AS name,
       CASE r.passed WHEN 1 THEN 'Passed' ELSE 'Failed' END AS result
FROM commitment_results r
JOIN commitments c ON c.id = r.commitment_id
WHERE r.period_end BETWEEN :from AND :to
ORDER BY r.period_end, c.name;
```

Compose a personal dashboard using ordinary Markdown headings and several blocks. Each block owns its presentation, SQL, date parameters and refresh control; there is no separate dashboard file format.

## Canonical schema reference

The installed SQLite schema is authoritative, not a secondary analytical schema. Inspect `schema_migrations` and tables/columns using ordinary read-only queries:

```eh-analysis
SELECT version, name FROM schema_migrations ORDER BY version;
```

```eh-analysis
SELECT name, sql FROM sqlite_schema WHERE type='table' ORDER BY name;
```

```eh-analysis
SELECT name, type, "notnull", pk FROM pragma_table_info('sessions');
```

The full definitions and constraints are in [the current schema SQL](../migrations/000_create_schema_v1.sql); older files may lack additive columns/tables until the owner confirms the normal schema update.

| Domain | Tables and important semantics |
| --- | --- |
| Engagements | engagements (id, name, parent_id after migration 010, taxonomy IDs, dates), engagement_types, engagement_statuses, engagement_aliases. Join by canonical ID; recursive CTEs can follow parent_id. |
| Sessions | sessions.engagement_id, date, start_time/end_time, duration_minutes, nullable session_type_id; session_types. Times are local civil time, durations are minutes. Imported receipt is imported_notes.note_date. |
| Draft projections | note_sources, planned_sessions, note_import_components. These are persisted lifecycle/preview records, not proof of completed work. No live Markdown input is fed to SQL. |
| Daily facts | daily_metrics (date, self-reported observations), stoicism_entries. Null indicates unknown rather than zero. |
| Milestones | engagement_milestones.session_id refers to the owner session; engagement_measurements refer to milestones. |
| Finance | transactions.account_id and engagement_id; accounts.currency, account_aliases. Signed amounts are in the account's native currency. Do not add different currencies without explicit conversion; missing rate coverage is not zero. valuation_rate_sets and valuation_rates retain dated rates and source receipts. |
| Exercise | exercises, exercise_aliases, session_exercises.session_id, exercise_sets.session_exercise_id, muscles, exercise_muscles. A session and its sets are different grains; joining them can multiply session duration. |
| Nutrition | meal_events, daily_meals, foods, food_aliases, daily_meal_assessments. Stored item quantities are grams, nutritional units are indicated by the column suffix. Daily assessment and item rows have different grains; don't add them together. |
| Health | reports, markers, measurements, marker_aliases, medical_procedures, report_procedures, medical_report_imports, medications, medication_aliases, symptoms, symptom_aliases, daily_health, medication_intakes, symptom_entries. Units and value types belong to the corresponding catalogs; history is observational rather than diagnostic. |
| Commitments | commitments, commitment_engagements, commitment_confirmations, commitment_results. Definitions contain schedule/condition JSON, week_start (0 Sunday to 6 Saturday), lifetime, planned times, lineage and counters. Scope links carry recursive (0/1); results are keyed by commitment_id + period_start + period_end, passed is 0/1, evidence is stored JSON. |
| Retained historical planning | weekly_plans, weekly_commitments, weekly_plan_sessions, budget_plans, budget_targets, expected_financial_movements. These are historical plan/expectation artifacts, not activity facts. |

SQL users can inspect the exact stored `schedule`, `condition` and `evidence` values using SQLite JSON functions. The native scheduler projects bounded occurrences when there is no stored result yet; raw SQL does not create a second occurrence table or recalculate historical outcomes. The optional `commitments.streak_enabled` preference (migration 011; NULL = auto, 0 = off, 1 = enabled) supports native presentation. Native streak display is restricted to open-ended recurring commitments; custom SQL is free to use the stored counters according to its author's own rules.

## Refresh, resource limits and troubleshooting

Opening a block runs its query/report. One isolated browser worker shares a detached SQLite snapshot across analysis blocks; queries are serialized and a refresh discards the previous snapshot. The shared source monitor checks for actual changes; existing output is not redrawn on a background update. The refresh button refreshes all EH views, including inline blocks, and restores nested and surrounding scrolling without editing the note or selection. A new block can see a newer snapshot after a detected source change.

SQL accepts one read-only SELECT, WITH, or VALUES expression, including ordinary joins, subqueries, recursive CTEs, windows and SQLite calculations. Mutations and multiple statements are rejected; the isolated database also has SQLite query-only enabled. The worker has no vault adapter or writer. SQL is local and never sent to an external service. There is a 5-second execution timeout (20 seconds to initialize), 128 MiB snapshot size limit, 32,768-character SQL limit, 5,000 rows, 64 columns, 100,000 characters per cell and approximately 2 million result characters. A timed-out worker is terminated; shorten the query or use date filters/indexed columns. Chart and graph renderers enforce additional bounded sizes; cells containing binary data are displayed as size placeholders. These are practical bounds, not a guarantee of a fixed peak WebAssembly memory footprint.

No main-file read is allowed while an uncheckpointed WAL is detected; if the database fingerprint changes during the read, refresh again after the writer completes. If a table/column is missing, inspect schema_migrations and review the upgrade through EH Settings. If your Obsidian environment cannot initialize browser workers, SQL blocks show an error rather than falling back to synchronous unrestricted execution. Do not run schema updates unless you explicitly intend to change the database.

## Library reuse

Chart.js powers line, bar, stacked and scatter charts; its matrix extension powers heatmaps. Cytoscape.js provides tree layout and graph rendering. YAML parses the presentation mapping. The implementation borrows the pattern of local, declarative inline blocks from Dataview/Obsidian Charts rather than copying their plugin implementations. Dependencies are bundled; neither plugin needs to be installed. [License notices](../THIRD_PARTY_NOTICES.md) are included in the bundle.
