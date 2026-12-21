# Examined Human architecture and maintainer notes

This document records how the current SQL.js-backed plugin works, why its boundaries exist, and where future features should be added. It is intended for both human maintainers and coding agents.

## Product invariants

Treat these as part of the plugin contract unless a deliberate product decision changes them:

1. The `ExaminedHumanDatabase` dashboard query layer is permanently read-only. Approved mutations belong only in `LoggerService`; never add write APIs to the reader.
2. `EH.db`, SQLite sidecar files, and Obsidian's local `data.json` must never be committed.
3. A card title is the engagement's canonical name. Session type is optional secondary metadata shown only when the rendered card has enough room, and remains available in the tooltip and details modal when present. A typeless session uses its engagement type for calendar color.
4. A card duration is shown as zero-padded `hh:mm`.
5. Event geometry comes from `start_time` and `end_time`; the displayed duration comes from `duration_minutes` when it is valid.
6. `chor` is not an alias for `chore`. It is an invalid source value that renders gray and prompts the user to repair the database.
7. Unknown type colors render gray. Known session and engagement types can be recolored in settings; a supplied session type takes precedence over the engagement type.
8. Past, current, and future sessions share one scrollable calendar dashboard; current/future projections remain explicitly noncanonical.
9. Database paths are always relative to the vault root so the same setting works on desktop and mobile.
10. Close-session visual packing may move a displayed start or end by at most ten minutes. It never changes stored data, tooltips, or modal details.
11. Exercise and milestone details are optional. Missing extension tables or columns must not prevent ordinary sessions from loading. Exercise Details may explicitly select a same-day session with `| session: #N` (the numbered Sessions row). A legacy exercise row without that field defaults only when there is one explicitly typed exercise session.
12. Calendar displays recorded sessions and in-memory commitment projections. Actual sessions can be added or edited directly for today or earlier; projections are never recorded as observations.
13. The plugin does not discover forms by enumerating the vault. Daily Assessment saves unfinished observations in guarded SQLite draft storage, separate from canonical records. Validate Day checks the whole working draft and applies it atomically; future dates cannot be validated. Successful validation evaluates commitments whose period ends on the selected date, including today. Saving or previewing a draft does not record results. Legacy imports retain their existing closing-date behavior. Import Daily Form reads only an explicitly selected note. Review is read-only: matching observations show before/after, unmatched observations append, semantic duplicates skip, and omissions do not delete stored entries. Confirming writes only the selected date's working draft, never canonical observations or commitment results. Validate Day remains a separate dashboard action. Bulk Edit opens the working Markdown and merges it directly into the date's draft without a review screen; only unambiguous matches replace existing rows. It shows a small inline warning after an overwrite. All copy/paste is user-driven using normal text selection, not a clipboard API. Daily Assessment previews valid draft rows in their normal sections (including on future dates) without changing canonical reports; rows that cannot render stay editable at the top. Only future dates with stored drafts are pinned in the sidebar.
14. Runtime logger code uses only Obsidian APIs, Web Crypto, and SQL.js. Python and Node process/filesystem APIs are not plugin dependencies, so the complete workflow is mobile-compatible.
15. Active form filenames are irrelevant. Daily and Medical Forms use bounded `#### EH Daily Form` and `#### EH Medical Form` headings closed by `#### END`. Daily Forms require an ISO date and Medical Forms require a report name. Historical Weekly/Budget grammar and tables are retained for compatibility, not active imports.
16. Native writes are serialized. Explicit Daily Form import can stage a draft for any date; Validate Day can finalize today or a past date, but not a future date. Every write goes through the guarded persistence layer with a reviewed database checksum, schema and WAL checks, transaction integrity checks, and persisted-byte verification. A Markdown draft merge also rechecks source text before persistence. Whole-form validation and legacy full imports create verified pre-write backups; ordinary draft saves, row merges, and row-by-row validation do not. Retention targets only exact EH-created Daily backup names.
17. The standalone Meals import action is retired. Full Daily import validates and records foods as part of the same transaction; an existing finalized legacy Meals component must match before first full import, and a legacy ephemeral component can be finalized by full import. Explicit full Daily reimport deletes and reinserts the complete date, including meals, with red warning/acknowledgement, empty Admin Events and cross-date dependency guards. Shared catalogs and historical plans remain untouched. Dieted/fasted are legacy observations only; current previews omit them and absent values are NULL.
18. Snacks never directly increase the leisure-meal count. All structured food rows, including snacks, are authoritative for imported daily calories and protein; manual calorie/protein entries are treated as cross-checks and mismatches produce warnings.
19. The third canonical transaction field is `engagement`, not a free-form category. It must resolve uniquely through engagement names or aliases. The native importer stores the engagement ID in the legacy `transactions.category` column; unresolved or empty values block import, while legacy free-text database rows remain readable.
20. Every native milestone has exactly one owning canonical session. The required owner interval must match one same-engagement Daily Note session; official Data Schema v1 enforces `engagement_milestones.session_id NOT NULL` with restricted owner deletion.
21. Engagement Dashboard activity uses canonical sessions only. Its date range constrains sessions, the milestone timeline, engagement-linked transactions. The ledger preserves native amounts and per-currency totals. Net Flow uses point-in-time conversion to the configured reference currency and reports uncovered rows.
22. Financial Dashboard derives each account's recorded balance from every imported transaction through the selected as-of date. All-accounts analysis uses point-in-time valuation and single-account analysis can switch between native and valuation units. Each unit's latest observation carries forward independently but never backward; missing rates are omitted with visible coverage warnings. Only an unambiguous same-day, same-currency pair of opposite amounts in different accounts is classified as an internal transfer and excluded from personal inflow/outflow; it remains in both account balances and ledgers. Numeric engagement references alone participate in engagement and budget attribution.
23. Nutrition Dashboard shows neutral facts, nutrient trends and coverage. Legacy assessment snapshots and historical strategy columns remain in the database for SQL compatibility.
24. Exercise Dashboard counts canonical sessions typed `exercise` plus canonical sessions carrying structured exercise rows. Session totals and set-detail coverage remain separate so incomplete detail never erases valid workout time.
25. Engagement search covers canonical names and every `engagement_aliases.alias`. Linked-money totals and the complete selected-period transaction ledger use the same strict numeric engagement ownership and currency-separation rules.
26. Non-blocking dashboard data-quality warnings may be closed for the current render or hidden persistently by stable warning key. Settings must restore hidden warnings. Import blockers, validation errors, and mutation confirmations are never hideable.
27. Daily assessment derives `studied`, `worked`, `exercised`, calories, protein, and sleep instead of trusting manual values. Study is inferred from session type `study` or engagement type `study`/`course`; work from session or engagement type `work`; exercise from structured sets, session type `exercise`, or engagement type `exercise`/`fitness`. Sleep is inferred from session type `sleep`, engagement type `sleep`, or canonical engagement name `Sleep`, within a half-open 24-hour window ending at the user's configured whole-hour boundary on the assessment date; the default boundary is 21:00.
28. The active-file import command and Daily Assessment use one report model and renderer. Import confirmations require strict validation. Daily Assessment can independently render a partial report for an unimported form, with row errors in its import log. Missing historical valuation coverage is shown as `%$% error`.

## 0.9.9 native UI seams

- `commitments/projection.ts`: bounded, deterministic display-only allocation; fixed commitment blocks and untimed reminders, then session duration/count/distinct-days targets. Narrow scopes precede overlapping broad scopes when deadlines match. Real or staged intervals cannot be covered by a forecast. Overlapping virtual blocks are explicitly reported as overload. No SQL, Markdown or database writes in the allocator.
- `read-models/commitment-progress.ts`: canonical stored outcomes are immutable on read. Only open periods compute provisional observations from imported facts and valid source rows through today. Valid SQLite session drafts are overlaid by date and row identity. A private projection applies valid native food, finance, exercise, daily metrics and medication rows for the same live calculations, including edits and deletions. Advanced SQL uses that snapshot in the bounded worker; no provisional result is recorded. Future staged rows are occupancy for the planner, not evidence of completed work. Upper-bound success remains conservative while evidence is incomplete.
- `heatmap/windowed-rows.ts`: weekly mode preserves the 100×52 scroll geometry using row placeholders; only nearby rows mount buttons. Observers are released on redraw, mode change, collapse and view disposal. Daily grids remain complete. Read-model heatmaps aggregate observed dates in a streaming pass and avoid allocating duplicate empty values.
- `commitments/presentation.ts`: common outcome cards, progress, heatmap and evidence details for native portfolio, sidebar, Daily report and Engagement dashboard. Anniversary cadence is date-specific and does not participate in streak inheritance.
- `sidebar/config.ts` and `DashboardSidebarView.ts`: bounded versioned YAML, native read-only components and shared analytical renderer, lazy section mounting, remembered folds and guaranteed navigation fallback. Raw SQL uses the existing analytical worker (no JS execution or write access).
- `dashboard-range.ts`: independently remembered range controls over the existing inclusive date resolver. Engagement views query the recursive scope without rewriting fact ownership; direct-only is selectable. Recursive duration uses interval union.
- `daily-entry-ui.ts` shares the date-scoped entry editors. `logger/daily-direct.ts` stores draft rows and metrics; previews resolve valid drafts on a disposable snapshot using the same row checks as validation. `logger/daily-row-edit.ts` retains bounded Markdown editing helpers. Inline Daily reports never receive edit actions.
- The explicit Markdown command reviews additions and replacements before merging into the draft; omit a row to leave it untouched. The legacy note-staging helpers remain for compatibility, not the normal save path.
- Native Weekly and Budget commands, dashboard navigation, settings and active discovery are retired. Keep old tables, test fixtures, legacy parsers, and shipped historical templates for existing data and read-only SQL/weekly reports. Do not delete or auto-convert historical records.
- Before release, exercise the native surfaces in WaxVault on desktop and phone (staging dialogs, touch scrolling, fold state, projections, and refresh/scroll retention). Include inline color options and chart/graph responsiveness in the same smoke test.

- `heatmap/calendar.ts`, `heatmap/render.ts`, and `read-models/heatmap.ts`: shared annual (whole civil year) and lifetime (5,200 consecutive weeks) calendar grids. Day year choices come from import receipts; optional birthday is local configuration only. Engagement durations preserve direct/recursive semantics. Commitment cell states come from persisted outcomes and scheduled closing-date eligibility, never historical fact reevaluation. Lazy heatmap data queries are bounded by the grid.
- Manual check toggles save or remove the same-day database draft row. The open-period portfolio overlays those confirmations and displays their provisional checkmarks. The canonical confirmation and outcome tables change only on Validate Day, not when the control is clicked.

## Runtime data flow

```text
Obsidian command/ribbon
        |
        v
TimelineView
        |
        +--> render recorded sessions and evaluate commitment projections
        |
        | visible YYYY-MM-DD range; valid Daily drafts including future; virtual commitments
        v
ExaminedHumanDatabase
        |
        | read vault-relative bytes through the vault adapter
        v
sql.js in-memory Database -- PRAGMA query_only = ON
        |
        v
feature read model + shared SQL/schema helpers
        |
        v
CalendarEvent[] + DataIssue[] + display-only ProjectionResult
        |
        +--> overlap layout --> positioned cards
        +--> warning banner / Obsidian Notice
        +--> read-only details modal, including source state, exercise sets, and milestones

Historical Weekly eh-report (read-only)
        |
        +--> historical plans and canonical facts --> shared report renderer

Daily Assessment / active-file Daily import
        |
        +--> vault note index + read-only daily SQL query or active-file inspection
        |        |
        |        +--> shared assessment report: metrics, timeline, foods, finance, exercises, notes
        |
        +--> native full-note parser --> hard-error resolution or report + confirmation
                 |
                 +--> past-date-only guarded writer --> backup + transaction + verification
                 +--> today/future review only; canonical import refused
                 +--> meals included in full Daily import

Command Center command
        |
        +--> ExaminedHumanDatabase --> read-only Food, Engagement, Exercise, and Account library queries
        |
        +--> typed command form or Batch --> preview changes against a disposable snapshot
                 |
                 +--> explicit confirmation --> guarded database writer
                 +--> dated valuation observations stage separately in an unimported Daily Form

Engagement Dashboard command
        |
        +--> canonical-name/alias search + engagement navigator + date range
        |
        +--> ExaminedHumanDatabase --> queryEngagementDashboard
                 |
                 +--> canonical time, activity trend, and session-type mix
                 +--> selected-period milestones and owner sessions
                 +--> engagement-linked totals and complete transaction ledger by currency
                 +--> dismissible unresolved legacy-transaction coverage warning

Finance / Nutrition / Exercise Dashboard commands
        |
        +--> shared range controls + read-only refresh/fingerprint lifecycle
        |
        +--> ExaminedHumanDatabase --> feature query in read-models/
                 |
                 +--> Finance: currency-safe flow, linkage, accounts, engagements, detail
                 +--> Nutrition: neutral recorded nutrient trends, meals, foods and coverage
                 +--> Exercise: canonical workout time, sets, performance, muscles, detail coverage
```

The source database is read into memory for standalone inspections and range queries. An explicit refresh shares one in-memory database among its native readers. Instances close after their readers finish. `PRAGMA query_only = ON` is defense in depth, and the reader exposes no mutation API. Approved writes cross the separate `LoggerService` boundary. Because SQL.js exports a whole replacement file, that service uses checksums, a serialized queue, transactions, and post-write verification for every write. It creates verified backups only for Daily imports and reimports. Hidden `.examined-human-backups` storage is probed and written through the vault adapter because Obsidian may omit dot-prefixed folders from its indexed `TFolder` tree; this also makes repeated durable writes and external folder-creation races safe on desktop and mobile. After a verified Daily import, a positive `backupRetentionLimit` lists that database’s Daily import backups, protects the current backup, and deletes excess Daily import backups oldest-first. Backups previously created by other actions are excluded. Zero keeps all. Cleanup failures are reported separately and never misrepresent the already verified database write as failed. Preview operations mutate only an in-memory clone, which allows admin commands and dependent facts to be assessed together without touching the vault database.

## Repository map

### Runtime

| Location | Responsibility |
| --- | --- |
| `src/main.ts`, `src/plugin-registration.ts`, `src/plugin-services.ts` | Obsidian lifecycle, view and command registration, and the capability contracts supplied to views. Registered readers use the same list for global refresh. |
| `src/settings-model.ts`, `src/settings.ts` | Settings defaults and normalization, then the Obsidian settings UI. MCP credentials and opt-in are loaded separately from device-local storage. |
| `src/examined-human-database.ts`, `src/sql-runtime.ts`, `src/database-path.ts`, `src/database-source.ts` | Vault-relative read boundary, SQLite/WASM lifetime, fingerprint and WAL safety. |
| `src/read-models/` | Feature-owned queries and typed records. `calendar.ts` owns source precedence; `session-details.ts` owns optional exercise/milestone joins; `daily.ts`, `engagement.ts` and `finance.ts` own their dashboard SQL. `sql.ts`, `values.ts`, and `core-schema.ts` are shared. |
| `src/examined-human-query.ts` | Small compatibility barrel. New consumers import the owner under read-models. No reverse imports. |
| `src/domain/`, `src/events.ts` | Date/time/valuation/hierarchy primitives, activity and sleep inference, session model and formatting/color policy. |
| `src/forms/` | Bounded document and section grammar, ENTRIES, diagnostics, row fields, active-note selection and legacy format compatibility. |
| `src/logger/` | `service.ts` authorizes and serializes writes. Its internal `persistence/vault-database.ts` handles file identity, WAL checks, backups, SQLite transactions and post-write verification. Daily parsing and fact resolution live under `daily/`. |
| `src/logger/legacy/` | Historical Weekly/Budget parsers and in-memory compatibility-fixture writers; no native service exposes these writes. |
| `src/logger/admin/` | Registry, named fields, command execution and health catalog commands. |
| `src/calendar/` | Calendar view, shared grid/card rendering, details, overlap and visual packing. |
| `src/daily/` | Daily Assessment, Daily Log, report rendering, and row editors. Both editable views use `draft-actions.ts` for Bulk Edit and whole-day replacement confirmation. |
| `src/engagements/` | Engagement search/hierarchy, period controls and report panels. |
| `src/commitments/` | Definitions, condition and cadence grammar, closing-date evaluation, streaks, calendar projections, shared cards and native portfolio. |
| `src/heatmap/` | Shared annual and 100-year weekly grid geometry and renderer; data comes only from read-models. |
| `src/dashboards/` | Finance, Nutrition, Exercise and shared dashboard range/format/warning presentation. |
| `src/medical/`, `src/commands/` | Medical reports and typed Command Center editors. `commitment-command.ts` builds commitment commands and converts condition clauses without relying on the modal. |
| `src/sidebar/` | Dashboard and sidebar registry, fold state, default/programmable sections and safe YAML configuration. |
| `src/reports/`, `src/analytics/` | Native inline reports, historical weekly read compatibility, bounded SQL worker and visual rendering/color options. |
| `src/refresh/`, `src/ui/` | Shared reading lifecycle, scroll restoration, record table markup, and reusable modals. Features own their table data, scroll wrappers and row actions. |
| `src/agent/` | The coach agent, shared by Android and the plugin: tools that take the person's words, name and time resolution, the loop, provider presets and parsing, and an in-process MCP tool server. It reads through `database.ts` and writes only through its `AgentHost`. See `docs/COACH-AGENT.md`. |
| `src/coach/` | The coach in Obsidian: host over `LoggerService` and the read-only database, `requestUrl` transport, key and preference store, side panel and settings section. |
| `styles.css` | Obsidian-loaded UI styles. |

Tests live beside the code they exercise. Use the official-schema fixture under `test-support/` for current-schema tests; use hand-built partial or obsolete schemas only when testing compatibility/migrations. The former native-logger reexport tree, obsolete Weekly dashboard, standalone Meals modals, appointment panels and old heatmaps are removed. Keep historical data and the saved Obsidian view-type IDs intact.

### Build and validation

- `esbuild.config.mjs` — bundles the plugin as CommonJS and embeds the SQL.js WASM binary and schema-creation SQL into `main.js`.
- `src/assets.d.ts` — TypeScript declarations for imported WASM bytes and SQL text.
- `migrations/000_create_schema_v1.sql` — complete empty official Schema v1 creation script with public taxonomy seeds and no user data.
- `migrations/001_upgrade_v5_to_schema_v1.sql` through `migrations/011_commitment_streak_preference.sql` (008/009 are historical prototype migrations, not part of the unified upgrade) — the guarded pre-1.0/current-v1 upgrade path into the current official Schema v1 foundations.
- `src/*.test.mjs` — Node tests for mapping, time formatting, `chor`, and overlap behavior.
- `test-support/database.mjs` — canonical in-memory database builder loaded from the official Schema v1 migration.
- `test-support/forms.mjs` — canonical EH Form fixture builders.
- `scripts/validate-database.mjs` — validates a real database without printing engagement names or notes.
- `scripts/check-release.mjs` — checks version agreement and required release assets.
- `docs/RELEASING.md` — release procedure.

### Local-only and generated files

- `main.js` is a tracked generated release artifact. Regenerate it with `npm run build`; do not hand-edit it.
- `data.json` is generated by Obsidian and intentionally ignored because it contains local settings.
- `EH.db`, `*.db-journal`, `*.db-wal`, and `*.db-shm` are intentionally ignored.

## Database contract

The required schema is deliberately checked before querying:

```text
sessions:
  id
  engagement_id
  date
  start_time
  end_time
  duration_minutes
  session_type_id -> session_types.code (nullable)
  notes

engagements:
  id
  name
  type_id -> engagement_types.code

session_types:
  id
  code

engagement_types:
  id
  code
```

The current query is an inner join from `sessions.engagement_id` to `engagements.id` and a left join from the optional `sessions.session_type_id` to `session_types.id`. Therefore, an orphaned engagement is not rendered, while a typeless session is rendered normally. The real-database validator compares the number of mapped rows with the session count, which helps expose the orphan condition. A future data-quality pass should report orphaned rows explicitly rather than silently omitting them.

Exercise metadata is an optional extension of this base contract. When all documented columns are available in `exercises`, `session_exercises`, and `exercise_sets`, the range query attaches ordered exercise definitions and their sets to their owning session, even when reading legacy structured rows whose owner lacks a type. Daily Forms can link each exercise to a same-day session with `session: #N`; a legacy row without an owner still needs one unambiguous exercise session. Weight, reps, distance, duration, and set notes remain nullable because different exercise categories record different measurements. If the optional schema is absent or incomplete, the calendar still loads and the exercise modal reports that details are unavailable.

Milestone metadata is an optional display extension. When `engagement_milestones.session_id` and the documented measurement columns are available, the query attaches every linked milestone and its measurements to the canonical session. The card footer adds a singular/plural milestone count, while the modal shows names, dates, values, and notes. Native input requires `engagement | milestone | metric | value | owner session interval`, and resolution must find exactly one same-engagement session. Official Data Schema v1 enforces a non-null owner with restricted deletion. Legacy unlinked milestones and databases without the optional column remain readable and do not affect ordinary session rendering, but native import and reconciliation will not create another ownerless milestone. Planned milestone projections are deliberately deferred.

Recorded sessions take precedence over generated commitment projections. The runtime does not search for Markdown dates.

Official Data Schema v1 includes canonical session and engagement taxonomies, `weekly_plans`, `weekly_plan_sessions`, and `weekly_commitments`; `sessions.session_type_id` optionally joins `session_types.id`, while `engagements.type_id` remains required and joins `engagement_types.id`. The Admin Events `SESSION_TYPE_ADD`, `SESSION_TYPE_REMOVE`, `ENGAGEMENT_TYPE_ADD`, and `ENGAGEMENT_TYPE_REMOVE` maintain those vocabularies. Removal is soft deactivation so historical references remain intact; add reactivates an existing code. It also includes normalized `meal_events`, daily nutrition/leisure assessment snapshots, component provenance, and summary views. The Food Dictionary stores canonical foods with required per-100 g calories, protein, carbs, fat, and salt plus optional fiber/cholesterol; compact `food_aliases` resolve alternative note spellings. The native parser accepts only `food | amount_g` meal rows (with an optional `g` suffix), resolves a canonical food, and records its ID, gram amount, and immutable nutrient snapshots. The full Daily importer writes normalized meal events, food snapshots and recorded totals. Legacy component reconciliation is retained for pre-upgrade ephemeral/finalized rows. `note_import_components` records lifecycle, source path/checksum, plugin version, row count, and timestamps. The same official Schema v1 includes dated, mutually non-overlapping `budget_plans`, signed `budget_targets`, and dated `expected_financial_movements`. The old Weekly/Budget plans remain readable through SQL and historical Weekly reports; neither is a new native import target. Finalized Daily receipts require explicit full-date replacement. Expected movements are planning evidence only: they never create transactions, reminders, or notifications. Valuation history is stored as dated partial `valuation_rate_sets` and `valuation_rates`: each set contains one positive multiplier per normalized unit, every account unit matches case-insensitively, and each unit carries its most recent rate forward independently for a selected Finance as-of date. The user-configured reference asset class always has multiplier 1; balances without an applicable rate remain native-unit evidence and are excluded from the aggregate valuation.

When an existing, legacy Meals-only component precedes the canonical full-note import, the whole-note checksum may legitimately change because Sessions, Transactions, or another unrelated section was edited. If the stored component is already finalized, the historical importer therefore compares the persisted meal events, foods, thresholds, and assessment snapshot with the newly parsed Meals inspection: an exact semantic match is adopted under the full-note provenance, while a changed finalized component remains rejected. An ephemeral component is not silently promoted at midnight; the first confirmed historical full-note import may replace it with the completed note and finalize it.

The historical `transactions.category` column remains `TEXT` for compatibility, but the Daily Note grammar names its third transaction field `engagement`: `amount | account | engagement | description`. The native importer resolves that field through canonical engagement names and `engagement_aliases`, rejects empty or unresolved values, and writes the numeric engagement ID. The read model joins numeric stored values back to `engagements.name`; unmatched legacy free text is displayed unchanged.

`queryEngagementDashboard` treats that numeric transaction reference as the only valid cross-domain financial ownership link. Legacy free-text categories are counted as unresolved and excluded from engagement totals and detail. The query returns every linked transaction, native totals, and a converted Net Flow with a missing-rate count. It returns all canonical sessions in the selected period and retains lifetime milestone records for existing callers. The Engagement Dashboard filters the timeline by milestone date, falling back to the linked session date.

`queryFinancialDashboard` uses the same strict numeric engagement link for engagement attribution and Budget Target matching. It derives account balances from the complete recorded ledger: an opening balance is a normal Daily Note Transaction whose description begins `[EH opening balance]`; reconciliation is a normal Transaction whose description begins `[EH reconciliation]`. Those markers remain queryable but are not presented as balance components in the primary UI. A conservative transfer classifier marks only one negative and one positive normal transaction on the same ISO date, in different accounts with the same currency and exact absolute amount; ambiguous or unmatched rows remain ordinary personal flow. Transfers, opening balances, and reconciliations are included in account balances but excluded from personal inflow/outflow, engagement flow, and budget actuals. A target compares only actuals with the target's currency, resolved engagement, and sign. Expected movements match at most one actual transaction by exact date, account, engagement, currency, and signed amount. The account explorer returns exact daily native balances plus point-in-time valued balances. Every flow row uses the latest valuation rate on or before its own date; all-account totals omit uncovered values and report missing-rate coverage rather than backfilling from a future observation. The view adaptively samples only the visual line for long ranges while retaining exact calculations.

`queryNutritionDashboard` builds one daily grain across `daily_metrics` and `daily_meal_assessments`. An assessment snapshot controls effective calories, protein, and evaluated diet adherence when available; otherwise the older Daily Metrics value remains visible as recorded evidence. Native full-note import writes calories and protein calculated from every structured food row, rather than manual summary values. Leisure meals, the 10% rate, excess-meal debt, and the number of additional fully dieted three-meal days are calculated only from `daily_leisure_meal_summary` rows. The balance-day formula is `ceil(((leisure_meals / 0.10) - counted_meals) / 3)`, clamped at zero. Structured snacks contribute calories through the stored assessment but never direct leisure meals.

`queryExerciseDashboard` counts canonical sessions whose taxonomy is `exercise` or which own at least one `session_exercises` row. Duration comes from canonical session totals. Exercises, sets, load × reps, distance, measured duration, pain coverage, and muscle exposure are optional detail measures and are reported separately from workout count. Muscle exposure can count one set against multiple mapped muscles and is labeled accordingly; the dashboard does not invent measurement units.

Daily Form session rows accept `interval | engagement | notes` for a typeless session and `interval | type | engagement | notes` when an explicit type is present. The existing projection parser preserves raw types and names and can assign estimated slots. The review reader requires valid intervals and resolves names and aliases through the catalog. Calendar open and refresh do not reconcile Markdown forms. Historical Weekly slots are not rendered as future sessions.

Legacy Daily inspection runs Admin Events against a disposable in-memory database before final food, engagement, account, and exercise resolution. The Daily Assessment dashboard uses that staged full inspection as its authoritative validation result. The single full inspection is authoritative; no separate Meals panel or extra database read is required.

Daily assessment calculation uses the same session signals for previews and imported days. `studied`, `worked`, and `exercised` are boolean daily outputs derived from the confirmed type/name rules. Sleep clips and unions matching sessions inside `[previous date boundary, assessment date boundary)` so overlaps are not double-counted; at the default 21:00 boundary, a split 22:00–23:59 plus 00:00–07:00 record is treated as nine hours. Settings restrict the boundary to a whole hour from 00:00 through 23:00. The parser uses the previous day's canonical sleep sessions plus the assessed form's sessions. Calories and protein are the sums of structured food snapshots. Manual entries for any derived field can remain in a form for compatibility, but calculated values replace them and mismatches warn.

Dates are compared lexically and must use ISO `YYYY-MM-DD`. Times accept `H:mm`, `HH:mm`, and optional seconds. A session is skipped with a warning when either time is invalid or when the end is not later than the start. Overnight sessions are not currently supported.

The calendar uses these two notions of duration on purpose:

- Visual height: `end_time - start_time`
- Displayed duration: `duration_minutes`, rounded to a whole minute when it is finite and non-negative; otherwise the visual duration is used

This preserves the recorded Examined Human duration while keeping card placement faithful to the recorded endpoints. If those values disagree, the plugin currently does not warn.

## Paths and privacy

`databasePath` accepts only a path relative to the vault root and uses Obsidian's vault APIs. Windows, POSIX, UNC, URI, and parent-traversal paths are rejected with a clear settings error. Runtime code avoids Node modules entirely, keeping the same implementation available on desktop and mobile.

The database must be synchronized as part of the vault by the user's chosen system, such as Syncthing or Obsidian Sync. Examined Human does not provide synchronization or send database content anywhere.

The plugin does not send database content over the network. It does not log session titles or notes during normal operation. The validation script outputs only integrity, counts, date bounds, mapping issue counts, and the number of `chor` rows.

## Dashboard sidebar and navigation

On layout readiness the plugin ensures one `examined-human-dashboard-sidebar` leaf in the native right sidebar without revealing it or changing the active main tab. Its custom `examined-human-stoa` icon depicts a classical portico. The ribbon and `open-dashboard-sidebar` command reveal this panel. Saved sidebar leaves are reused, and concurrent creation requests share a promise. Layout changes also reconcile duplicate navigator leaves using their saved view type, including deferred restores. Reconciliation keeps the existing right-sidebar navigator when possible, never touches other view types, and does not recreate a navigator the user closes.

The dashboard registry covers Calendar, Daily Assessment, Commitments, Engagements, Finance, Nutrition, Exercise, Medical, and Command Center, with a native Lucide line icon for each accessible dashboard name. Normal selection uses `workspace.getMostRecentLeaf()` so focusing the sidebar does not lose the main destination. Only an unpinned EH dashboard is replaced; notes, other plugins, and pinned dashboards cause a new main tab. Selecting the same dashboard preserves its live view. Ctrl/Cmd-click, middle-click, each row's visible new-tab button, and existing dashboard commands request a fresh tab. Main navigation is serialized to keep rapid selections ordered. The mobile right drawer collapses after successful navigation.

The sidebar extends `ReadingView`, participates in global explicit refresh and deferred background update notices, and changes only active-button styling when focus/layout changes. Its read model aggregates canonical `sessions` through today without loading session histories into JavaScript. Planned rows and future sessions do not contribute. Time sums recorded non-negative durations and uses the centralized `hh:mm` formatter. Distinct engagements count only those participating in the selected session set. Database failures affect the summary only; dashboard navigation remains available. Accents are centralized in `events.ts` and do not depend on session color settings.

## Calendar window and scrolling

The view initially loads 45 days before today, today, and 45 days after today (91 columns). As horizontal scrolling approaches either edge, the old grid stays scrollable while the next window loads. The window shifts by 28 days and restores the latest center date and fractional offset on the new grid's first animation frame. Calendar and inline reports keep their date headers and full scroll width in place. They mount session cards in the viewport and two neighboring days on either side, retaining up to four recently visited offscreen columns for panning back. A focused session stays mounted. Webviews without IntersectionObserver render all loaded cards.

Important constants are near the top of `TimelineView.ts`:

- `INITIAL_DAYS_EACH_SIDE = 45`
- `WINDOW_SHIFT_DAYS = 28`
- `FINGERPRINT_INTERVAL_MS = 10_000`
- `ZOOM_LEVELS` and `BASE_PX_PER_MINUTE`

The viewport capture stores the date at the horizontal center and the minute at the top of the vertical viewport. Renders restore both values. The Today button deliberately resets the window around today and returns to the configured initial hour.

The toolbar and date row scroll vertically with the Calendar. While the toolbar is in view, it and the time gutter stay aligned with the left edge during horizontal scrolling. The time gutter's vertical offset lets Calendar distinguish a position in the header area from a minute in the day grid. Other tab toolbars scroll with their reports. Examined Human hides Obsidian's view title bar, and mobile layouts also hide the tab strip while an Examined Human view is active.

Mobile and desktop day widths are stored separately in Settings. Mobile defaults to a compact 160-pixel column and accepts 120–280 pixels; desktop retains its configurable fixed column width. The scroll viewport adapts to resizing with the current data. Zoom reuses that data and restores the center date and top minute. Explicit Refresh still reloads the sources, with today's planning reconciled once before the shared read snapshot.

Calendar projections come from commitments, not Markdown.

## Close-session visual stacking

The normal card minimum height makes very short back-to-back sessions readable but can also make them appear to overlap. `visual-stack.ts` detects those visual collisions among sessions that do not actually overlap.

For each collision cluster it attempts a compact one-line layout using a 13-pixel minimum height and one-pixel gaps. The layout centers expanded cards around their real intervals, packs them in order, and translates the cluster to minimize displacement. Every visual start and end must remain within ten minutes of the stored endpoint, remain within the 24-hour day, and avoid neighboring cards.

If any constraint cannot be satisfied, the cluster uses exact starts and minimum heights, capped at the next concurrent group or midnight. Tooltips and details always show stored times, never visual positions.

## Overlap algorithm

Calendar and Daily Assessment share the same day renderer. It divides the day into spans at exact timed-session starts and ends. In each occupied span, active sessions share the entire column width, ordered by start time, longer end time, then ID. Adjacent spans of the same session join when their column and width match. All the pieces of a session share one focusable button and its original times, duration, and actions.

Events that meet exactly at an endpoint do not overlap. The algorithm is deterministic and isolated from Obsidian, so it should remain covered by unit tests as future event sources are added.

## Refresh behavior

Source freshness and visible redraws are separate:

1. Every toolbar/notice Refresh button and the refresh command rebuild the `ExaminedHumanDatabase` source boundary and refresh every open EH view. Controlled import actions also request this explicit global refresh.
2. Database/WAL file events are debounced and share one serialized checker with the ten-second size/mtime poll. When metadata changes, a SHA-256 content signature distinguishes an actual source change from metadata-only changes. A single change produces one update notification even if both an event and a poll detect it.
3. The ten-minute timer unconditionally rebuilds the source boundary and checks the physical bytes, detecting external writers that preserve metadata or emit no event. An unchanged source performs no DOM work and displays no notice. Date rollover is also detected for date-relative views.
4. A background change displays an undismissed, per-view “Updated data available” notice with a Refresh button. The existing report/grid remains mounted until the user chooses Refresh. Selected Daily/Weekly source-note edits and Weekly note structural events also notify instead of rebuilding the reading view. Unavailable/WAL-blocked sources show an explicit source-status notice without reading stale main-file bytes.

Calendar, Daily/Weekly Assessment, Command Center, Engagement, Finance, Nutrition, and Exercise share `ReadingView`. It captures outer and nested scrolling before an explicit redraw and restores it after renderer initialization frames, including zero-position timelines. Duplicate redraw requests for the same context share one promise; navigation during an in-flight redraw schedules the latest context. Late frames cannot restore a different selected day. Calendar additionally preserves fractional horizontal offsets and ignores obsolete grid restoration frames. Navigation to a different date/range starts the new context normally. Notices are mounted outside the scrolling content, so they neither replace the page nor shift its layout. Subscriptions are released when a view closes.

Engagement preserves its selected item, canonical-name/alias search, and taxonomy filters; analytical dashboards preserve date range and Finance also preserves its currency filter. This behavior uses no new persisted settings.

The fingerprint mechanism does not hold a database open. During global refresh, the source signature and native reports use the same WAL-checked bytes. The database closes after the redraw and any in-flight readers finish. Failed polls are ignored so a transient replacement or lock can recover on the next interval. Query failures render an in-view error with the configured path and recovery instructions.

The unpublished migration 009 prototype was superseded by migration 010. The new domain uses individual engagement-linked commitments and immutable stored closing-date results; see the 0.9.9 backend contract below.

An external SQLite plugin may use write-ahead logging and keep committed frames in `EH.db-wal` while the main file remains stale. The reader fingerprints that sidecar and refuses to present stale main-file bytes when the WAL contains frames. The guarded writer checks the WAL around main-file reads and rechecks file identity, checksum and WAL state before replacement. The user must close or checkpoint the external writer, then press Refresh; an empty or header-only WAL does not block access.

## Data-quality behavior

`querySessions` returns events and issues separately. Invalid time ranges are omitted because they cannot be positioned. A `chor` event is retained, marked with `dataWarning`, colored gray regardless of settings, and included in the issue list.

The view shows aggregated issues in a banner. It also shows a longer-lived Obsidian Notice once per view lifetime when `chor` exists. Opening the card repeats the correction message in the details modal.

Do not normalize invalid source values in the UI. The database is the source of truth, and silent correction would conceal data quality problems.

## Settings persistence

Settings are merged with defaults during plugin load so newly added settings remain backward-compatible with an older `data.json`. Session colors are merged separately to preserve defaults for newly introduced known types. Journal folders are normalized as vault-relative paths, with an empty value meaning the vault root; invalid stored paths fall back to `Oss Ahmad Journal`. Desktop and mobile day widths are bounded to 120–280 pixels. The sleep day boundary is bounded to a whole hour from 0 through 23 and falls back to 21 when missing or invalid. `backupRetentionLimit` accepts only a non-negative safe integer; missing or invalid values become `0`, preserving the historical keep-all behavior. `dismissedWarningKeys` is sanitized to unique known keys, preventing arbitrary persisted values from suppressing future warnings. The Settings reset clears all warning keys and refreshes open views. Import leaves the active note unchanged.

`ExaminedHumanSettingTab` owns one declarative definition tree. Obsidian 1.13+ renders that tree as searchable General, Nutrition, Financial, Styling, and Exercise pages. The legacy `display()` path renders the same tree for the retained Obsidian 1.8.7 minimum, preventing the two settings interfaces from drifting.

Optional post-import source cleanup remains a note mutation and therefore runs through `LoggerService`. The caller passes the complete bounded form text that was actually validated. An atomic `Vault.process` edit removes only one exact match, preserves other forms and surrounding note content, and refuses cleanup if the form changed, disappeared, or became ambiguous during the database import. Cleanup failure never misreports or rolls back a database import that already passed its guarded write; it leaves the note intact and shows a warning. The active-file commands and Daily Assessment use the same cleanup boundary; the retired Weekly and Budget import surfaces no longer write.

Adding a new known type requires updating `SESSION_TYPES` and `DEFAULT_SESSION_COLORS` in `events.ts`. Unknown types need no migration and will remain gray until promoted to a known type.

## Testing strategy

Daily Assessment and contextual editors write guarded database drafts. A user can reopen the working date without a note, review good rows in place and fix incomplete ones before Validate Day. All-section integration tests cover metrics, sessions, all meal slots, finance, exercise, medication, symptoms, and commitments through save, reopen, preview, and validation.

Legacy full Daily reimport and whole-form validation use the explicitly acknowledged replacement path, not the normal row merge. Inspection runs in a rollback-only savepoint. Replacements reconstruct dated facts and provenance, and can remove omitted optional rows; cross-date dependencies block them. Before changing the live file, the guarded writer checks the reviewed database checksum, makes and verifies the required backup, and rechecks the WAL. Legacy reimport also rechecks the source note. Shared Admin Events are not replayed on legacy reimport. Tests use synthetic SQLite fixtures, never a personal database.

`npm run check` performs:

1. Obsidian-aware ESLint checks
2. TypeScript typechecking
3. Node's built-in test runner

The SQL mapping tests create in-memory databases with the required base schema and optional extensions. Native logger tests use synthetic notes and in-memory databases to lock down grammar rejection, thresholds, snack accountability, objective diet evaluation, historical immutability, ephemeral replacement, preservation of unlinked legacy rows, provenance, and full schema creation. No personal note or database fixture is committed.

Use the real database validator without exposing private content:

```bash
npm run validate:database -- C:\path\to\EH.db
```

Rehearse one historical Daily Note import against an in-memory database clone without writing the source file:

```bash
npm run validate:historical-import -- C:\path\to\EH.db C:\path\to\YYYY-MM-DD.md 0 1850 0
```

Before publishing, also run `npm run build` and manually test the generated `main.js`, `manifest.json`, and `styles.css` in a disposable or development vault.

## Build details

SQL.js ships SQLite as WebAssembly. The esbuild `.wasm` and `.sql` loaders embed the runtime, empty Schema v1 creation SQL, and pre-1.0 V5-to-V1 Food/Finance/Valuation upgrade SQL in `main.js`, so installation requires only the normal three Obsidian plugin files. No separate runtime asset or network request is required. The resulting JavaScript file is expected to be substantially larger than a typical Obsidian plugin.

Obsidian/Electron APIs are externalized from the bundle. Node imports are confined to development tooling. The build uses an absolute entry path because restricted Windows development environments can otherwise make esbuild resolve the entry as a package path.

## Long-horizon database size

sql.js imports the complete SQLite file into memory. An explicit refresh shares one query-only snapshot across native readers and closes it after the redraw. Standalone range queries open their own snapshots. The development database is only about 291 KB, but a pessimistic extrapolation across 18,500 Daily Notes is roughly 125 MB before accounting for future text-heavy domains.

This is not a current blocker, but future work must avoid unbounded revision history and binary payloads, preserve date indexes, and periodically measure mobile loading behavior. Before the database reaches tens of megabytes, profile a cached read-only sql.js instance or worker-backed queries. Food logs, daily summaries, and other large text fields require explicit size review.

## Known limitations

- Pre-1.0 releases retain an explicit confirmed conversion from the retired v5 database to the current official Data Schema v1, including the Food Dictionary, Finance, and Valuation foundations. It may be removed only once the project reaches the user-approved post-1.0 migration policy.
- The dashboard presents validation feedback in Obsidian instead of writing managed feedback blocks into Markdown notes
- Python chart/report generation remains outside the plugin runtime; the four native analytical dashboards replace static images for current engagement, finance, nutrition, and exercise testing
Calendar projections come from commitments, not Markdown.
- SQL.js still replaces the whole database file for a native write; the safety service mitigates but does not remove the memory/large-file limitation
- Planned exercise prescriptions are not mapped yet
- No overnight sessions
- No explicit orphaned-engagement warning yet
- No warning when `duration_minutes` disagrees with start/end geometry
- The calendar has recurring commitment projections and untimed reminders; session filtering, searching and export remain future work
- Engagement-linked finance excludes legacy free-text transaction categories; dated currency conversion and valued net flow are supported; uncovered rates are reported
- Finance recognizes only conservative unambiguous internal transfers; Nutrition leisure history is limited to Schema v1 assessed days
- Dense short-session clusters can still use the old visually overlapping fallback when compact packing would exceed the ten-minute fidelity limit

These are boundaries, not accidental promises. Add future behavior behind a clear data-source/service boundary rather than placing SQL or mutations directly in the view.

## Recommended extension seams

- Add new read models under `src/read-models/`; keep raw SQL out of views and keep the compatibility query surface stable while callers migrate.
- Add future-event sources behind a provider interface that returns `CalendarEvent`-compatible objects.
- Extend `LoggerService` and pure component import modules for future mutations. Preserve backups, transactions, conflict handling, explicit confirmation, and the read-only reader invariant.
- Add filters as view state operating on mapped events, not as ad hoc DOM hiding.
- Add schema/version adaptation before changing the required column contract.
- Keep format and color policy in `events.ts` so cards, modals, exports, and future views agree.

## Android practice, coaches, widgets and nudges

The Android app (`android/`) is a Gradle project. Its WebView runs the shared TypeScript engine and dashboard renderers; Kotlin (`android/kotlin/`) owns everything that must work while the app is closed: two Glance home-screen widgets and opt-in nudges. The Obsidian plugin is unaffected; `android/web/dashboards.css` and `dashboard-polish.ts` restyle the shared renderers for phones only.

Data flow:

1. `queries.practice` (`android/web/model.ts`, `practice.ts`) derives a `PracticeSnapshot` in the worker: validated dates, the examined-day streak, and for each commitment its name, engagement, emoji, color, cadence, streaks, period progress and today's status. It contains no notes, amounts or journal text.
2. The page sends it with the `coach-snapshot` host action. `CoachStore` keeps it in app-private preferences, then widgets refresh and alarms are rescheduled.
3. Kotlin recomputes "today" from the stored dates (`CoachContent.examined`), so widgets stay right on later days without opening the app. Commitment statuses are trusted only on the snapshot's own date.
4. Before a nudge decides, `DbProbe` refreshes validated dates from the database through the folder grant. It copies the main file to private storage, opens the copy read-only and deletes it. It skips whenever the `-wal` or `-journal` sidecar is nonempty, and never writes to the user's folder.

Invariants:

- Nudges are off by default (Practice → Nudges, also linked from Settings) and need `POST_NOTIFICATIONS`, which is requested only when the person switches them on. `Nudges.fire` posts only if nudges and that kind are on, they are not paused, the daily cap (1, at most 2) is unused, it is outside quiet hours, and a guarded streak is actually at risk; the weekly letter instead needs an examined day in the last seven. Three unanswered nudges in a row pause them; opening the app or tapping **Not now** counts as an answer. Alarms are inexact windows, so no exact-alarm permission is needed.
- Privacy protections are opt-in device preferences, all off by default and changed in **Settings → Privacy and notifications**: `lock` (screen lock; on Android 13+ it also disables the recent-apps snapshot), `secure` (`FLAG_SECURE`, applied at startup and on every toggle; while on it is also offered on the welcome screen, so it can be undone without a database) and `hideNames`. Screenshots are allowed unless `secure` is on. With `hideNames` on, widgets, picker previews and nudges never name a commitment: rows say "Daily promise" and lines say "today's promise". Notifications are always `VISIBILITY_PRIVATE` with a public version that names only the coach, so Android's own lock-screen setting decides what shows there.
- Coach art lives only in `android/web/coach-art.ts`. `web-build.mjs` compiles it to `coach_<id>_<mood>` and `lamp_*` VectorDrawables and exports `coach-lines.json`. `res/raw/keep.xml` keeps them through resource shrinking, because Kotlin resolves them by name. A VectorDrawable paints its paths in the order given, so `coachShapes()` and `lampShapes()` return shapes back to front in the order the page layers their parts (`COACH_LAYERS`, `LAMP_LAYERS`); `coach-art.test.mjs` checks every coach mood and lamp state.
- The same FNV-1a pick (`hash` in `coach-lines.ts` and `CoachContent.kt`) selects a line, so the app, widget and notification say the same thing on the same day. Placeholders are `{streak}`, `{next}`, `{days}` and `{name}`; `practice.test.mjs` checks that every coach covers every situation.
- Glance widgets store a version stamp in their state; `Widgets.updateAll` bumps it, which is the only way a live Glance session reloads its model.
- Release builds are minified with R8 full mode, which the debug build does not exercise. Glance pulls in WorkManager 2.7 and Room 2.2, whose bundled keep rules omit the constructors they create by reflection; `proguard-rules.pro` restores them. Without it the release app crashes at startup. Test the signed APK, not only `assembleDebug`, after dependency changes.

Extension seam: each coach in `COACHES` carries a `persona` string for a future LLM-backed coach. Keep any generated text behind the same snapshot boundary (derived numbers and names only) unless the person explicitly opts into sharing more.

## Android saves and screen switching

The page keeps the open database in its worker. Android storage is the verified tail of each edit, not something the screen waits for.

- **Opening.** The `open` host action returns the file's length, its fingerprint (`stamp`: document id, size and modification time from one folder listing) and a one-time `token`. The page fetches the bytes from `transfer/<token>` on its own origin as one binary response. Base64 parts over the message port are the fallback. A token works once.
- **Ordinary draft edits** (`row`, `metrics` and `snippet`) are speculative. The worker applies them through `LoggerService`, promotes the staged bytes at once, and the screen redraws from them; the save is queued behind earlier ones. Each save sends its stage as raw `chunk:` messages, then `save`. Android checks the length and SHA-256, skips the early content check when `stamp` still matches the file, hashes the copy it moves aside against `expected`, renames the new file in, and returns the new fingerprint, so the page never re-reads its own write. `confirm` retires each saved state. A failed save rolls back to the last confirmed bytes (`Snapshot.rollback`), drops the later unsaved states with it, and lists what was not saved.
- **Every other write** (Validate Day, imports, batch commands, schema upgrades and muscle mappings) waits for the queue. Android verifies the written file, and only then does the page adopt it. `Snapshot.promote` refuses such a stage while speculative saves are pending, and whole-form validation keeps its verified pre-write backup.
- The storage guards are unchanged. A nonempty `-journal`, a `-wal` holding frames, a foreign `.eh-…old` file or a case mismatch stops a save before any byte is written.
- **Reports** for the reusable screens (Daily, Calendar, Home and the domain dashboards) are cached per database checksum and arguments, so Back and day switches reuse work. A new checksum invalidates them.
- **Redraws.** A redraw of the same screen (a save, another day, Refresh) holds an inert copy of the current content until the new content is ready: `stillFrame` in `app.ts` copies scroll positions and chart pixels too. "Loading…" appears only when a different screen takes more than 250 ms. Cards animate when a screen opens, not on redraws.
- Timing is opt-in. Set `localStorage['eh.timing']='1'`, then read `window.__ehTimings` in DevTools. On the Pixel 8 emulator an ordinary draft edit shows in 140–240 ms and is saved in about 0.9–1.1 s; before this design, nothing changed on screen for 1.3–2.1 s.

### Android screens and controls

- Daily Assessment is the home screen and the fallback for Back. Its date control (`day-strip.ts`) is the week around the selected day: swipe or use the arrows for other weeks, and tap the month to choose any date.
- The coach is a floating button (`coach-dock.ts`) on every screen except Practice. It hides while a sheet is open or a field has focus. It offers the day's line, then short original thoughts (`MAXIMS` in `coach-lines.ts`), and links to Practice for streaks and the coach choice.
- Calendar (`calendar-view.ts`, `calendar.css`) is a single scroller. Day headers stick to the top, a 32 px hour gutter sticks to the left, and the month title in the app bar opens a sheet with the number of days on screen and a month grid. It shows 1, 3 or 7 days (remembered on the device), keeps its position across saves, Refresh and Back, and still moves its 21-day window in seven-day steps. Tapping an empty slot starts a session at that quarter hour.
- Catalog fields (engagements, foods and exercises) use an inline picker (`suggest` in `ui.ts`). It ranks matches on names and aliases, lists recent choices first, supports the keyboard, and notes a value that is not in the catalog. The list renders in the sheet's flow instead of covering other fields.
- `controls.css` is the one button system: raised primary and secondary buttons that press down, flat quiet and icon buttons, pill chips, and a spinner only after 250 ms of work. It loads last, after the plugin's and the Android layers' CSS.

## Coach agent (Android 0.2.5 and the plugin)

The coach turns typed messages into draft rows, opened screens and answers. One agent (`src/agent/`) serves both apps; each app supplies an `AgentHost` (catalog and day reads, draft writes, navigation, optional SQL and catalog commands) and a `Transport` (one HTTPS request to the provider). The full action catalog is in `docs/COACH-AGENT.md`.

Data flow for one message:

1. `matchLocal` answers plain navigation and undo on the device, with no model call.
2. Otherwise the agent sends the system prompt (rules, examples and, if allowed, catalog names: byte-identical for the conversation so providers can cache it), the conversation and the tools that the host can carry out. A context line gives the date, time, day in focus and screen.
3. Tool calls are repaired if needed, validated against their schemas, and run in a fixed order (sessions before their exercise sets). Writes are staged, then saved as one snippet batch per date. Guesses, removals and catalog changes become cards instead.
4. When every write succeeded, the agent writes the reply itself. It calls the model again only for reads, errors or questions, and stops after six steps.

Invariants:

- The coach writes only working-draft rows and metrics, through the same `LoggerService` methods and checksum guard as Daily Assessment's editors. It never validates a day, never writes a future date and never imports.
- Removals, new catalog items and aliases are applied only from a card the person tapped. Admin commands go through `previewAdminCommands` and then `applyConfirmedAdminCommands`.
- A host declares its screens (`AgentHost.screens`). Tools and local commands drop a day, period or engagement that a screen cannot show, so a reply never claims more than happened. A tool the host cannot run (`query_data` without `sql`, `show_dashboard` without `showDashboard`, aliases and new items without `admin`) is not offered at all.
- `query_data` runs one read-only SELECT on an isolated copy (`query_only`, 5 s, 200 rows to the agent, 50 to the model), and only while "Let the coach read my records" is on.
- Keys never reach page code on Android: `CoachAgent.kt` seals them with a non-exportable Android Keystore key, bound to the provider's https origin, and attaches them natively. The WebView stays offline. In Obsidian, keys sit in Obsidian's keychain when available (1.11.4 and later), otherwise in device-local storage; never in the vault, `data.json` or Sync. Both send a key only over HTTPS, only to its own origin, and only on the two chat paths.
- Coach preferences are device-local (`eh.coach.agent.1` on Android, `eh-coach-settings` in Obsidian's local storage) and parsed by `readCoachSettings`, which keeps only well-typed fields.
- Android's coach saves use the app's speculative save queue. `coachSave` waits for any running save, and `coachDraw` keeps the panel open across the redraw that follows.
- The Android web bundles keep their boundary: the agent's database reads run only in the worker, and `web-build.mjs` refuses `logger-service` or sql.js in the page bundles. Custom dashboards load the chart renderer lazily (`analysis.js`).

Extension seams: new tools in `tools.ts` (flat schema, the person's words in, resolution in code); new screens through `Screen`, the hints in `tools.ts` and each host's `screens`. Exposing the tools to outside agents over the desktop MCP bridge would need the loop's grouped saving and cards; it is not done.

## Fork history

The repository originated from `seonggoos/obsidian-schedule-calendar`. The fork retained useful Obsidian plugin/view scaffolding and adapted the overlap-layout idea. Daily Notes parsing, note creation, write-back, drag/edit behavior, localization, daily/weekly/monthly modes, and their tests were removed. The compatibility identity remains `examined-human`; the visible product became EH Calendar in `0.2.0` and Examined Human in `0.3.0` as the product expanded beyond a single view.

Preserve both copyright lines in `LICENSE` and keep the upstream attribution in `README.md`.

## Medical and Daily health records

Medical Forms reuse the shared bounded-form grammar and one-source-report-per-form model. `src/logger/medical.ts` owns parsing, canonical catalog validation, typed observations, and report-scoped replacement. `src/logger/daily-health.ts` adds actual intakes and symptoms to full Daily inspection/import and replacement. `src/read-models/medical.ts` owns read-only catalog/report queries and bounded, deterministic record-table paging. `MedicalForms.ts` supplies import confirmation modals; `MedicalDashboardView.ts` supplies a left-hand imported-report navigator with in-place selection and imported-order tables, sharing global refresh and scroll preservation. The saved view-type identifier remains compatible with earlier workspaces.

Each vault is single-owner. The current creation schema has no People table or report owner foreign key; migration 007 removes these obsolete fields from existing review databases through the existing confirmed Settings upgrade. The read model requires that upgrade before health use. No automatic database migration occurs on plugin load.

Command Center sends catalog and commitment commands to LoggerService. Preview applies the batch to a disposable database opened with foreign keys enabled and reports named-field changes. Confirmation binds the database path, content checksum, commands, effective date, and weekday setting. The serialized writer reruns the batch in one transaction and verifies persisted bytes. A failing command aborts the batch. New Daily Forms omit Admin Events. Existing sections are supported on first import and require an empty command list on reimport.

Command Center → Health reads canonical measurements, medications, symptoms, procedures, units, types, and aliases from `queryCommandCatalog`. It uses the same direct write path as other administrative commands. Updates replace the supplied alias list. Imported unit and type snapshots stay attached to their original observations. Optional missing health tables do not break other Command Center libraries.

Migration 006 upgrades existing Schema v1 databases through the unified previewed and checksum-confirmed LoggerService schema update. New database creation embeds the same SQL. Legacy numeric measurement IDs, values, notes, ranges, flags, and report links are retained; foreign-key failures roll back the upgrade. Measurements support raw text, nullable numeric values, comparators, and immutable unit/value-type snapshots. Canonical medications have required dose units. Shared aliases are checked against canonical names as well as aliases to prevent ambiguous resolution.

`medical_report_imports` owns exactly one report by source note path. An optional `report id` header allows a moved note to explicitly retain that report identity. Only reports with native receipts can be replaced. Replacement deletes only that report's measurements/procedures, retaining catalogs, unrelated reports, and original import time. The UI previews old counts and all new entries, requires replacement acknowledgement, and passes the reviewed database checksum to the guarded writer. It verifies the source before mutation and immediately before persistence. Medical source forms are always retained. Medical receipts participate in mixed-file completion.

Blank health sections are `unrecorded`; standalone `none` is an explicit, mutually exclusive absence; entered rows are `recorded`. These states are stored independently for Medical sections and Daily Medication/Symptoms. Full Daily reimport deletes health children before daily owners and preserves separately imported Medical reports. Unknown dates remain null in provenance; the legacy reports timestamp uses an empty string when neither date is supplied. Per-observation dates and complex source context remain in notes. No clinical interpretation, conversion inference, or automatic health write is performed.

### Grouped Daily sections and medical review build

`dailyFormSections` resolves `##### Medical` / `###### Medication` / `###### Symptoms` and `##### Financial` / `###### Transactions` / `###### Valuation Rates` to the same leaf contracts as older flat forms. Duplicate roots, duplicate leaves, unknown group children, and group-level ENTRIES markers are rejected. Absolute offsets are retained so finance and valuation staging can target the nested subsection while preserving other rows and line endings. Meals keep their existing independent nested grammar.

All schema migrations share the Settings Update to schema v1 action. Capability inspection returns Already updated without writing when all foundations are present. A reviewed checksum guards the combined update. Migration 007 rebuilds reports with foreign keys disabled before BEGIN, retaining IDs, children, custom SQL indexes/triggers, and the AUTOINCREMENT sequence; direct DROP COLUMN cannot remove legacy table-level owner constraints. Import and read-model failures direct users there. The command palette exposes Medical Dashboard, catalog management, and Medical import, but no migration action. Existing saved records tabs keep their workspace type and open as Medical Dashboard. Its bounded navigator includes only native EH Medical Form receipts, with wrapping report names and vertical-only scrolling. Daily health collections remain in Daily views. Selection identity is stable, and detail queries preserve source ordinal order.

Review-build release notes are bundled in `ReleaseNotesModal`, shown once per notes ID after layout readiness and reachable through Settings. Closing records the acknowledged ID through ordinary plugin settings persistence. No release version is bumped or published during owner review.

### Calendar date reports

Calendar date headings open `DailyLogModal` over the Calendar while preserving its tabs and scroll position. The shared report shows stored records for imported dates and can show a partial review for pending forms. Daily Assessment handles imports. The shared report shows one numbered strict-validation card on every Daily surface (including active-file confirmation and embedded Daily reports), while retaining forgiving valid rows when the partial review is available. Strict readiness alone controls import. The plugin includes the active modal in global refresh and closes it on unload. Modal refresh preserves nested and outer scroll. Background notices leave the report mounted. Closing unsubscribes source listeners and blocks late async rendering. The legacy Daily Log view registration restores previously saved tabs.

## 0.9.9 backend contract

The schema upgrade is explicit and guarded. Migration 010 adds nullable hierarchy and optional metadata without changing canonical fact ownership; recursive CTEs use a set of IDs, with cycle prevention at the writer and database boundaries. The canonical fresh schema matches the upgrade. Prototype appointment/Check migrations are historical only, never run in the new upgrade. A nonempty unexpected prototype schema is refused rather than discarded.

Admin Events use a shared quoted-field and named-field parser with backward-compatible positional catalog commands. Named updates whitelist catalog fields; imported facts remain correctable only via full Daily replacement. Preview returns changed-field data for confirmation, and every row is isolated in a savepoint. Optional linked notes are ordinary workspaces; the guarded path-only rename writer never synchronizes note content.

The first day of the week defaults to Monday and is captured per new commitment (override permitted). Aggregate periods use full calendar boundaries, including facts before creation when active at close. Manual confirmation rows are date-owned observations, evaluated using half-open time windows. Closing-date import/reimport simulates and then persists results in the same transaction as canonical facts; no automatic historical reevaluation. Missing elapsed closures are read as failed, with no independent database write. Streak summaries use saved results, and succession retains lineage and calendar-unit conversion. A closing import fails on missing applicable currency conversion (including internal transfers); a supplied closing-date rate can fill otherwise missing coverage. Read-only projections use existing canonical data or stored result evidence and never invoke the writer.
### Session evidence selectors and weekly reservations

Session duration, count, and distinct-day predicates can select an explicit canonical session type and can opt into all-engagement evidence. The commitment itself remains linked to its original engagements. Canonical and draft computations use the same matcher and per-day duration union; imported dates take precedence over draft rows. Typeless sessions have no matching session type regardless of Calendar color. A filtered or global upper bound must not pass on missing evidence. These selectors do not generate flexible Calendar allocations.

A weekly linked session-duration minimum can include exact recurring reservations in schedule JSON. The Calendar allocator reserves those times before looking for the remaining duration. A conflicting recorded or draft row takes precedence, and a skipped reservation does not reduce the outstanding forecast. Reservations use the same virtual-event boundary as other projections and never create sessions, draft rows, or commitment outcomes.

### Programmable analysis boundary (0.9.9)

- `src/analytics/spec.ts` parses bounded YAML presentation options, civil-date presets and bind parameters. `src/analytics/query.ts` executes a single prepared read expression on a query-only SQLite snapshot with bounded output; SQL is not a new mutation interface.
- `ExaminedHumanDatabase.analysisSnapshot` uses the existing vault-relative/WAL boundary plus a before/after fingerprint check. `src/analytics/client.ts` serializes requests against one detached, replaceable browser-worker snapshot; `worker.ts` owns its SQLite lifetime. Timeout/unload/refresh terminate it; no vault adapter or LoggerService crosses the worker boundary. The build embeds the worker and third-party notices in main.js.
- `src/analytics/data-model.ts` and `render.ts` have no database access; they turn structured rows into chart/table/card/graph representations using bundled Chart.js, its matrix extension and Cytoscape.js. The source schema is raw SQLite; no persisted report tables or convenience views.
- `src/refresh/inline-reading.ts` shares the explicit refresh, update notice, generation and scroll preservation contract for native reports and SQL blocks. `src/calendar/calendar-grid.ts` and `src/engagements/engagement-panels.ts` share actual calendar and engagement report rendering with their tabs. Native Daily and Calendar accept valid pending-note rows; historical weekly embeds read stored records. Inline SQL never reads draft Markdown.
- `migrations/011_commitment_streak_preference.sql` adds only nullable presentation metadata. Native read models expose evidence domains derived from the condition tree and streak eligibility separately from stored counters and outcomes. This additive migration uses the existing confirmed upgrade path; it never executes on plugin startup.

See [ANALYTICS.md](ANALYTICS.md) for the user/agent-facing syntax, data grain and verification constraints. `node scripts/verify-analytics-worker.mjs` tests the actual browser-target worker bundle in a local Worker thread; Obsidian desktop and mobile rendering still require device checks.
