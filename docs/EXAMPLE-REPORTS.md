# Practical programmable reports

Use these blocks in ordinary Obsidian Markdown notes. Save a reusable note as a template, or combine blocks to create your own dashboard. The SQL blocks read canonical database records; they do not parse pending Markdown. Use native Daily and Calendar reports for provisional review. A completed commitment result is stored at closing-date import, not recomputed by a report.

## Weekly examination

Choose a recurring review note and include an imported-day coverage indicator, the engagement ranking, and stored commitment outcomes. Week ranges follow the first day of the week in EH Settings.

```eh-analysis
title: Imported days this week
render: metric
range: this-week
---
SELECT COUNT(DISTINCT note_date) AS days
FROM imported_notes
WHERE note_date BETWEEN :from AND :to;
```

```eh-analysis
title: Recorded engagement minutes this week
render: bar
range: this-week
x: engagement
y: minutes
format: duration
---
SELECT e.name AS engagement, SUM(s.duration_minutes) AS minutes
FROM sessions s JOIN engagements e ON e.id = s.engagement_id
WHERE s.date BETWEEN :from AND :to
  AND EXISTS (SELECT 1 FROM imported_notes i WHERE i.note_date = s.date)
GROUP BY e.id, e.name ORDER BY minutes DESC;
```

These are recorded row durations; overlapping sessions are not deduplicated by this SQL. The native engagement dashboard unions overlapping intervals for hierarchical totals.

```eh-analysis
title: Stored commitment outcomes
render: commitments
range: this-week
label: name
status: status
---
SELECT c.name || ' · ' || r.period_end AS name,
       CASE r.passed WHEN 1 THEN 'Passed' ELSE 'Failed' END AS status
FROM commitment_results r JOIN commitments c ON c.id = r.commitment_id
WHERE r.period_end BETWEEN :from AND :to
ORDER BY r.period_end DESC, c.name;
```

## Engagement hierarchy

Find the integer ID of an engagement with `SELECT id, name FROM engagements ORDER BY name`. Replace `12` below. This native report includes its hierarchy, heatmap, sessions, milestones and transactions.

```eh-report
engagement #12 past-30-days
```

For an explicit SQL subtree report, use a recursive CTE. Each engagement ID appears once; the underlying rows retain their own engagement IDs.

```eh-analysis
title: Engagement subtree activity
render: table
range: past-30-days
params:
  root: 12
---
WITH RECURSIVE subtree(id) AS (
  SELECT id FROM engagements WHERE id = :root
  UNION
  SELECT e.id FROM engagements e JOIN subtree p ON e.parent_id = p.id
)
SELECT e.name, COUNT(s.id) AS sessions, SUM(s.duration_minutes) AS minutes
FROM subtree t JOIN engagements e ON e.id = t.id
JOIN sessions s ON s.engagement_id = t.id
WHERE s.date BETWEEN :from AND :to
  AND EXISTS (SELECT 1 FROM imported_notes i WHERE i.note_date = s.date)
GROUP BY e.id, e.name ORDER BY minutes DESC;
```

## Financial history

Use native-currency totals, not a sum of incomparable currencies. This example includes transfers and does not pretend to show an account balance. Native Finance offers recorded balances and dated valuation coverage.

```eh-analysis
title: Monthly recorded net flow by currency
range: this-month
render: table
---
SELECT COALESCE(a.currency, 'Unspecified') AS currency,
       SUM(t.amount) AS net, COUNT(*) AS transactions
FROM transactions t JOIN accounts a ON a.id = t.account_id
WHERE t.date BETWEEN :from AND :to
  AND EXISTS (SELECT 1 FROM imported_notes i WHERE i.note_date = t.date)
GROUP BY a.currency ORDER BY currency;
```

## Recorded observations and exercise

Combine neutral fact reports with your own review notes rather than recreating retired diet strategy or forecast modules.

```eh-analysis
title: Recorded protein observations
render: line
range: past-30-days
x: date
y: protein_g
unit: g
---
SELECT d.date, d.protein_g
FROM daily_metrics d
WHERE d.date BETWEEN :from AND :to AND d.protein_g IS NOT NULL
  AND EXISTS (SELECT 1 FROM imported_notes i WHERE i.note_date = d.date)
ORDER BY d.date;
```

```eh-analysis
title: Exercise sets by day
range: this-month
render: table
---
SELECT s.date, COUNT(es.id) AS recorded_sets
FROM exercise_sets es JOIN session_exercises se ON se.id = es.session_exercise_id
JOIN sessions s ON s.id = se.session_id
WHERE s.date BETWEEN :from AND :to
  AND EXISTS (SELECT 1 FROM imported_notes i WHERE i.note_date = s.date)
GROUP BY s.date ORDER BY s.date;
```

## Historical data and upgrades

The old Weekly/Budget forms and tables remain available for historical read-only reports. No automatic conversion or deletion occurs. A legacy Weekly report is not a new planning workflow:

```eh-report
weekly 2026-W36
```

Use the Settings maintenance action to inspect and upgrade older schemas before using hierarchy or commitment queries. Back up the database; never edit a live SQLite WAL. If an analytical report fails, check that your database contains the requested table and columns (the schema reference in [ANALYTICS.md](ANALYTICS.md) explains them). For a broken draft, correct every error in the native Daily report and import only after the day ends.

## A compact custom sidebar

Paste and adapt this YAML in the programmable sidebar setting. Navigation is retained. The native activity and commitments blocks can show pending valid evidence; the optional SQL summary reads stored data only.

```yaml
version: 1
sections:
  - id: focus
    title: Today's commitments
    collapsed: false
    blocks:
      - type: activity
        range: today
      - type: commitments
        range: today
        activeOnly: true
        cadence: [daily, weekdays, once, anniversary]
  - id: review
    title: Weekly review
    blocks:
      - type: activity
        range: this-week
      - type: commitments
        range: this-week
        cadence: [weekly, monthly, seasonal, yearly]
      - type: analysis
        title: Imported days
        range: this-week
        render: metric
        sql: |
          SELECT COUNT(DISTINCT note_date) AS days
          FROM imported_notes WHERE note_date BETWEEN :from AND :to;
  - id: dashboards
    title: Dashboards
    blocks:
      - type: navigation
```

For the full grammar, bounds, styling options and native report kinds, see [ANALYTICS.md](ANALYTICS.md) and the [README](../README.md).
