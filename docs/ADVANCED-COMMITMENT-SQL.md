# Advanced SQL commitment rules

Use **Advanced SQL** in the Commitment Command Center when the regular Rule builder does not describe the evidence. The linked engagements still file and display the commitment. They do not constrain the SQL: the query may read local sessions, medical records, or any other table in the Examined Human database. Use the [canonical schema](../migrations/000_create_schema_v1.sql) and [subsequent migrations](../migrations/) to check the table and column names.

A rule is one read-only SQLite `SELECT`, `WITH … SELECT`, or `VALUES` query, not a series of statements. Use `:evaluation_date` (an ISO date) rather than the system clock. Return one column whose result is `1` for pass, `0` for fail, or `NULL` for no data. A query returning no rows also means no data; multiple rows or columns and other values are invalid. Combine tests inside the SQL with `CASE`, `AND`, or `OR`, not by mixing an Advanced SQL block with normal clauses.

For example, require an average of seven hours of sleep over all seven recorded days ending on the evaluation date:

```sql
SELECT CASE
  WHEN COUNT(sleep_hours) < 7 THEN NULL
  WHEN AVG(sleep_hours) >= 7 THEN 1
  ELSE 0
END
FROM daily_metrics
WHERE date BETWEEN date(:evaluation_date, '-6 days') AND :evaluation_date;
```

Choose a date and preview the query before saving the rule. Preview reads the persisted database and does not include unfinished Daily drafts. **Validate Day** evaluates due SQL rules on a staged snapshot that includes the day's finalized observations. The isolated local worker uses a query-only copy and cannot write to the vault database. The batch allows two seconds per rule and ten seconds overall, including initialization. Errors, invalid results, no data, and exhausted budgets leave the commitment unevaluated, not failed. When a saved draft contributes to an open period, commitment views can show a provisional result using the earlier of today and the period end. The private snapshot uses valid observations from new days and complete replacements of existing days. An incomplete replacement or pending Admin Events leaves the affected rule unevaluated. Provisional results do not affect streaks, and the Calendar planner does not run these queries.
