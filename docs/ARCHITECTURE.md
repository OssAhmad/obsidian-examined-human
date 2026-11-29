# Examined Human architecture and maintainer notes

This document records how the first SQL.js-backed version works, why its boundaries exist, and where future features should be added. It is intended for both human maintainers and coding agents.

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
11. Exercise and milestone details are optional. Missing extension tables or columns must not prevent ordinary sessions from loading. Exercise Details in a Daily Form require exactly one session whose optional type is `exercise`; every structured exercise row in that form belongs to that one session.
12. Calendar review can read valid timed sessions from a single discovered Daily Form for past, current and future dates. A canonical receipt or stored session rows take precedence for the date. Commitment projections and untimed reminders are generated in memory, never as observations.
13. Form discovery reads only opted-in Markdown notes (`EH form: true` or `unimported` in YAML, case-insensitive) by default, or unmarked/eligible Markdown notes in the configured Journal folder when the user explicitly chooses that slower mode. Explicit `imported` and `false` markers are skipped. It caches descriptors and file timestamps—not note content—in local settings. Once every eligible Daily and Medical Form in a file is imported, the marker becomes `imported`. Native discovery excludes retired Weekly and Budget forms; compatibility parsing remains available for historical tools.
14. Runtime logger code uses only Obsidian APIs, Web Crypto, and SQL.js. Python and Node process/filesystem APIs are not plugin dependencies, so the complete workflow is mobile-compatible.
15. Daily, Weekly, and Budget form filenames are irrelevant. Canonical form headings are `#### EH Daily Form`, `#### EH Weekly Form`, and `#### EH Budget Form`, each closed by `#### END`; Daily Forms require `date`, Weekly Forms require an exact seven-day `start date`/`end date`, and Budget Forms require `period start`/`period end`.
16. Native writes are serialized. Daily Form imports are confirmation-gated, accept past dates only, and refuse today and future dates. The reversible, idempotent, today-only Calendar planning reconciliation remains the sole automatic write. Every actual write must verify official Data Schema v1, snapshot the source checksum, detect stale database bytes, use one transaction, run `quick_check` and `foreign_key_check`, and verify the persisted bytes. Durable/finalized writes create a pre-write backup; replaceable ephemeral Meals and planning projections deliberately do not. Optional retention cleanup runs only after a verified durable write, keeps the current backup, and targets only exact EH-created backup names. The optional-session-type table rebuild is the one migration that temporarily disables enforcement before its transaction; it still runs explicit foreign-key checks before commit and again after enforcement is restored.
17. Historical Meals components cannot be replaced by a Meals-only import once finalized. Explicit full Daily reimport replaces all daily records for its date, including finalized Meals, after a red warning and acknowledgement. It deletes old records and reinserts the new form without merging; shared catalogs and Weekly/Budget plans remain. Reimport requires empty Admin Events and blocks ambiguous cross-date dependencies. Current/future Meals are `ephemeral` and replaceable; if the date becomes historical while the component is still ephemeral, one confirmed component or canonical full-note import may replace and finalize it from the completed note.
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
- `read-models/commitment-progress.ts`: canonical stored outcomes are immutable on read. Only open periods compute provisional observations from imported facts and valid source rows through today. Future staged rows are occupancy for the planner, not evidence of completed work. Upper-bound success remains conservative while evidence is incomplete.
- `commitments/presentation.ts`: common outcome cards, progress, heatmap and evidence details for native portfolio, sidebar, Daily report and Engagement dashboard. Anniversary cadence is date-specific and does not participate in streak inheritance.
- `sidebar/config.ts` and `DashboardSidebarView.ts`: bounded versioned YAML, native read-only components and shared analytical renderer, lazy section mounting, remembered folds and guaranteed navigation fallback. Raw SQL uses the existing analytical worker (no JS execution or write access).
- `dashboard-range.ts`: independently remembered range controls over the existing inclusive date resolver. Engagement views query the recursive scope without rewriting fact ownership; direct-only is selectable. Recursive duration uses interval union.
- `daily-entry-ui.ts` and `logger/daily-row-edit.ts`: shared native Daily entry editor and pure, exact bounded row edits. A displayed source snapshot is checked before choosing an ordinal, and LoggerService rechecks the imported receipt and complete source text before atomically replacing Markdown. Stage is never an import. Imported dates are read-only in graphical staging; strict full-date reimport is unchanged. Inline Daily reports never receive edit actions.
- Native Weekly and Budget commands, dashboard navigation, settings and active discovery are retired. Keep old tables, test fixtures, legacy parsers, and shipped historical templates for existing data and read-only SQL/weekly reports. Do not delete or auto-convert historical records.
- Before release, exercise the native surfaces in WaxVault on desktop and phone (staging dialogs, touch scrolling, fold state, projections, and refresh/scroll retention). The follow-up inline UI pass is deliberately separate.

- `heatmap/calendar.ts`, `heatmap/render.ts`, and `read-models/heatmap.ts`: shared annual (whole civil year) and lifetime (5,200 consecutive weeks) calendar grids. Day year choices come from import receipts; optional birthday is local configuration only. Engagement durations preserve direct/recursive semantics. Commitment cell states come from persisted outcomes and scheduled closing-date eligibility, never historical fact reevaluation. Lazy heatmap data queries are bounded by the grid.
- Manual check toggles stage or remove exact same-day confirmation rows via LoggerService. One targeted, read-only portfolio query reads the freshly staged note and patches existing outcome cards in place; the heatmaps, sidebar fold state and other view DOM remain intact. The draft-only update excludes Calendar's legacy planning synchronization; historical results are not created or updated by a click.

## Runtime data flow

```text
Obsidian command/ribbon
        |
        v
TimelineView
        |
        +--> discover today's eligible Daily Form --> today-only ephemeral planning reconciliation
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
                 +--> past/today guarded writer --> backup + transaction + verification
                 +--> future-date review only; canonical import refused
                 +--> separate Meals component lifecycle controls

Command Center command
        |
        +--> ExaminedHumanDatabase --> read-only Food, Engagement, Exercise, and Account library queries
        |
        +--> typed command form --> choose unimported current/future Daily Note
                 |
                 +--> staged Admin Event lines --> normal Daily import validation and guarded writer

Engagement Dashboard command
        |
        +--> canonical-name/alias search + engagement navigator + date range
        |
        +--> ExaminedHumanDatabase --> queryEngagementDashboard
                 |
                 +--> canonical time, activity trend, and session-type mix
                 +--> lifetime milestones and owner sessions
                 +--> engagement-linked totals and complete transaction ledger by currency
                 +--> dismissible unresolved legacy-transaction coverage warning

Finance / Nutrition / Exercise Dashboard commands
        |
        +--> shared range controls + read-only refresh/fingerprint lifecycle
        |
        +--> ExaminedHumanDatabase --> feature query in read-models/
                 |
                 +--> Finance: currency-safe flow, linkage, accounts, engagements, detail
                 +--> Nutrition: effective daily values, adherence, meals, foods, leisure debt
                 +--> Exercise: canonical workout time, sets, performance, muscles, detail coverage
```

The source database is read into memory for each inspection or range query. sql.js operates on that in-memory copy and the database instance is always closed in a `finally` block. `PRAGMA query_only = ON` is defense in depth, and the reader exposes no mutation API. Approved writes cross the separate `LoggerService` boundary. Because SQL.js exports a whole replacement file, that service uses checksums, a serialized queue, transactions, and post-write verification for every write. It creates backups only for durable/finalized mutations; unlimited current/future Meals replacements and planning-projection refreshes are intentionally backup-free because they are explicitly ephemeral. Hidden `.examined-human-backups` storage is probed and written through the vault adapter because Obsidian may omit dot-prefixed folders from its indexed `TFolder` tree; this also makes repeated durable writes and external folder-creation races safe on desktop and mobile. After a verified durable write, a positive `backupRetentionLimit` lists that exact database's EH-named backups, protects the current backup, and deletes excess files oldest-first. Zero keeps all. Cleanup failures are reported separately and never misrepresent the already verified database write as failed. Preview operations mutate only an in-memory clone, which allows admin commands and dependent facts to be assessed together without touching the vault database.

## Repository map

### Runtime

- `src/main.ts` — plugin lifecycle, settings load/save, view registration, ribbon icon, commands, and refreshing all open dashboard views.
- `src/DashboardSidebarView.ts` — native right-sidebar dashboard navigation, active-dashboard highlighting, touch-accessible new-tab buttons, and the compact recorded-activity summary.
- `src/commitments/` — canonical definitions, deterministic schedule and condition parser, manual observations, closing-date evaluations, and stored streak succession. Native portfolio, sidebar and contextual engagement panels share the open-progress/stored-outcome boundary.
- `src/inline-assessment.ts`, `src/assessment-loaders.ts`, and the assessment report renderers — read-only Daily and Weekly Assessment results embedded in Markdown.
- `src/read-models/commitment-occurrences.ts` and `src/read-models/engagement-scope.ts` — bounded stored-outcome and explicit direct/recursive fact queries; no writes or historical evidence reevaluation.
- `src/dashboard-navigation.ts` — dashboard registry, custom Stoic portico icon, modifier-click policy, and main-leaf routing shared by the sidebar and dashboard commands.
- `src/read-models/dashboard-overview.ts` — bounded-result aggregation of canonical session durations, session counts, distinct participating engagements, and recorded days through today.
- `src/plugin-services.ts` — stable capability contract supplied to views and staging workflows, avoiding dependencies on the complete plugin lifecycle class.
- `src/refresh/source-monitor.ts` — one serialized fingerprint/content-signature checker shared by file events, ten-second polling, and ten-minute authoritative source checks.
- `src/refresh/reading-view.ts` — non-disruptive update notices, deduplicated explicit redraws, and scroll preservation shared by all EH reading views.
- `src/refresh/scroll-state.ts` — outer and nested scroll capture/restoration, including sidebars, timelines, and horizontal tables.
- `src/examined-human-database.ts` — resolves configured paths, reads database bytes, initializes SQL.js, creates short-lived read-only database instances, and computes file fingerprints.
- `src/sql-runtime.ts` — shared, embedded SQL.js initialization used by the isolated reader and writer services.
- `src/read-models/` — owns every feature query contract, shared SQL/schema/value helpers, and the extracted command catalog, database inspection, weekly, nutrition, and exercise implementations.
- `src/examined-human-query.ts` — compatibility export surface plus the calendar, daily, engagement, and finance implementations whose shared precedence and ledger helpers still make a separate move riskier; existing public imports remain valid.
- `src/forms/` — shared EH Form boundary, section, `ENTRIES`, labeled-field, and delimited-row primitives.
- `src/domain/` — runtime-neutral date and valuation normalization rules shared by readers and importers.
- `src/events.ts` — shared event model, known session and engagement types, default colors, time parsing, duration/time formatting, card-label policy, and the hard-coded gray `chor` rule.
- `src/TimelineView.ts` — calendar range management, SQL queries, toolbar, sticky grid, scrolling, zoom, event rendering, warnings, and automatic refresh.
- `src/WeeklyAssessmentView.ts` — retained compatibility implementation; no longer registered in the native app.
- `src/weekly-note-index.ts` — weekly Markdown discovery, imported-plan reconciliation, newest-first ordering, and overdue/current/future classification.
- `src/DailyAssessmentView.ts` — daily-note navigation, assessment panels, full native preview/import, planning sync, and Meals component controls.
- `src/CommandCenterView.ts` — canonical Food, Engagement, Exercise, and Account audit/maintenance surface plus raw Batch staging; it only stages commands into unimported Daily Notes and never writes directly to SQLite.
- `src/CommandForms.ts` and `src/command-staging.ts` — typed create/update/alias forms and reusable target-note/confirmation staging path.
- `src/unresolved-references.ts` — pure grouping of parser blockers into contextual Daily Assessment corrections.
- `src/EngagementDashboardView.ts` — persistent engagement search and range controls with generation-guarded report updates. `src/engagement-panels.ts` renders the heatmap, milestone timeline, transaction ledger, sessions, and appointments.
- `migrations/010_engagement_commitments.sql` — adds hierarchy/metadata and unified commitment definitions, scope links, manual confirmations and results. Released schemas have no prototype 008/009 tables; unexpected nonempty prototype tables block the guarded upgrade.
- `src/DashboardViewBase.ts` — shared range, fingerprint refresh, toolbar, formatting, metric-card, bar, and trend primitives for analytical domain dashboards.
- `src/dismissible-warning.ts` and `src/warning-preferences.ts` — shared non-blocking warning UI, stable dismissal keys, persistent preference sanitization, and Settings recovery contract.
- `src/engagement-search.ts` — pure canonical-name and alias matching used by the Engagement navigator.
- `src/FinancialDashboardView.ts` — account selection, native/valuation display, exact balance and sampled trend presentation, opening/reconciliation staging, engagement cash flow, and recent transactions.
- `src/NutritionDashboardView.ts` — effective nutrition trends, adherence, meal/food mix, leisure debt, and assessment-coverage warnings.
- `src/ExerciseDashboardView.ts` — workout time/frequency, structured detail coverage, exercise performance, muscle exposure, and recent workouts.
- `src/daily-note-index.ts` — standard Daily Note discovery, imported/pending reconciliation, newest-first ordering, and overdue/current/future classification.
- `src/form-discovery.ts` — opt-in/journal-folder form discovery, descriptor cache, and bounded form/date parsing.
- `src/form-status.ts` — case-insensitive YAML lifecycle semantics and shared-file completion rules.
- `src/budget-note-index.ts` — fast filename/path filtering and chosen-note loading for explicit Budget Form import; it never reads the entire vault to find form contents.
- `src/logger/meals.ts` — pure new-schema Meals and supporting Daily Metrics parser/evaluator.
- `src/logger/meal-import.ts` — official Schema v1 capability checks, lifecycle policy, and normalized Meals SQL writes.
- `src/logger/daily-note.ts` — strict full Daily Note grammar, validators, admin command application, canonical import, and milestone reconciliation built on the shared form primitives.
- `src/logger/planning.ts` — tolerant current/future parser and replaceable `note_sources`/`planned_sessions` projection.
- `src/logger/weekly.ts` — strict weekly parser/import and weekly-to-Daily-Note write preparation.
- `src/logger/admin/command-registry.ts` — declarative Admin Event names, argument arities, and validation metadata.
- `src/logger/admin/command-handlers.ts` — database-side Admin Event command execution, isolated from Daily Form parsing and validation.
- `src/logger/daily-replacement.ts` — shared preview/deletion predicates for full-date replacement, child-before-parent deletion, and cross-date dependency guards.
- `src/DailyReplacementWarning.ts` — the red replacement warning shared by the active-file confirmation and Daily Assessment.
- `src/logger/note-staging.ts` — bounded, configurable Daily Form section mutation used by Admin, Finance, and Valuation staging.
- `src/logger/database-utils.ts` — shared schema, taxonomy, alias, and query helpers plus compatibility exports for moved date utilities.
- `src/logger/persistence/sqlite-transaction.ts` — reusable transaction staging and SQLite integrity/foreign-key verification.
- `src/logger/service.ts` — serialized vault writer, SHA-256 conflict detection, backup policy, database creation, multi-note rollback, and verified replacement orchestration.
- `src/logger/checksum.ts` — mobile-safe Web Crypto checksum helpers.
- `src/native-logger/` — temporary compatibility modules that reexport the corresponding `src/logger/` entry points.
- `src/MealImportConfirmationModal.ts` — Meals preview and explicit write confirmation boundary.
- `src/DailyAssessmentReport.ts` — shared report model and renderer used by active-file preview and Daily Assessment.
- `src/DailyImportConfirmationModal.ts` — full assessment review and the active-file Daily import confirmation boundary.
- `src/daily-inference.ts` — centralized activity, sleep-window, and today/Weekly interval-precedence policy.
- `src/WeeklyActionConfirmationModal.ts` — weekly dry-run review and confirmation boundary.
- `src/session-element.ts` — shared calendar/Daily Assessment session-card renderer.
- `src/overlap.ts` — deterministic side-by-side column assignment for overlapping timed sessions.
- `src/visual-stack.ts` — bounded compact positioning for close, non-overlapping short sessions.
- `src/SessionDetailsModal.ts` — read-only display of all mapped session fields.
- `src/settings.ts` — database path/testing/creation, nutrition thresholds, layout, and colors.
- `styles.css` — layout, sticky headers/gutter, past/today/future styling, cards, warnings, and modal presentation.

### Build and validation

- `esbuild.config.mjs` — bundles the plugin as CommonJS and embeds the SQL.js WASM binary and schema-creation SQL into `main.js`.
- `src/assets.d.ts` — TypeScript declarations for imported WASM bytes and SQL text.
- `migrations/000_create_schema_v1.sql` — complete empty official Schema v1 creation script with public taxonomy seeds and no user data.
- `migrations/001_upgrade_v5_to_schema_v1.sql` through `migrations/005_make_session_type_optional_schema_v1.sql` — the guarded pre-1.0/current-v1 upgrade path into the current official Schema v1 foundations.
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

Exercise metadata is an optional extension of this base contract. When all documented columns are available in `exercises`, `session_exercises`, and `exercise_sets`, the range query attaches ordered exercise definitions and their sets to their owning session, even when reading legacy structured rows whose owner lacks a type. New Daily Form imports with Exercise Details are stricter: exactly one session must carry the optional `exercise` type, and every exercise and set resolves to that session. Weight, reps, distance, duration, and set notes remain nullable because different exercise categories record different measurements. If the optional schema is absent or incomplete, the calendar still loads and the exercise modal reports that details are unavailable.

Milestone metadata is an optional display extension. When `engagement_milestones.session_id` and the documented measurement columns are available, the query attaches every linked milestone and its measurements to the canonical session. The card footer adds a singular/plural milestone count, while the modal shows names, dates, values, and notes. Native input requires `engagement | milestone | metric | value | owner session interval`, and resolution must find exactly one same-engagement session. Official Data Schema v1 enforces a non-null owner with restricted deletion. Legacy unlinked milestones and databases without the optional column remain readable and do not affect ordinary session rendering, but native import and reconciliation will not create another ownerless milestone. Planned milestone projections are deliberately deferred.

Past, current and future dates can use valid timed rows directly from a discovered Daily Form. Today's stored projection remains a fallback when the Calendar has no indexed source. Stored receipts or sessions take precedence on the day. The prior appointment projection is retired. Historical Weekly grid rows remain in the database for compatibility.

Official Data Schema v1 includes canonical session and engagement taxonomies, `weekly_plans`, `weekly_plan_sessions`, and `weekly_commitments`; `sessions.session_type_id` optionally joins `session_types.id`, while `engagements.type_id` remains required and joins `engagement_types.id`. The Admin Events `SESSION_TYPE_ADD`, `SESSION_TYPE_REMOVE`, `ENGAGEMENT_TYPE_ADD`, and `ENGAGEMENT_TYPE_REMOVE` maintain those vocabularies. Removal is soft deactivation so historical references remain intact; add reactivates an existing code. It also includes normalized `meal_events`, daily nutrition/leisure assessment snapshots, component provenance, and summary views. The Food Dictionary stores canonical foods with required per-100 g calories, protein, carbs, fat, and salt plus optional fiber/cholesterol; compact `food_aliases` resolve alternative note spellings. The native parser accepts only `food | amount_g` meal rows (with an optional `g` suffix), resolves a canonical food, and records its ID, gram amount, and immutable nutrient snapshots. The Meals-only importer writes four meal events even when headings are missing (missing headings produce warnings and empty non-leisure opportunities), preserves legacy `daily_meals` rows whose `food_id` is null, and deletes/replaces only linked native rows for current/future dates. `note_import_components` records lifecycle, source path/checksum, plugin version, row count, and timestamps. The same official Schema v1 includes dated, mutually non-overlapping `budget_plans`, signed `budget_targets`, and dated `expected_financial_movements`. Reimporting a Budget Form with identical start and end dates updates that plan; a Budget panel selects the plan containing its selected as-of date. Weekly plans similarly update by week start, while finalized Daily receipts require the explicit full-date replacement workflow described below. Expected movements are planning evidence only: they never create transactions, reminders, or notifications. Valuation history is stored as dated partial `valuation_rate_sets` and `valuation_rates`: each set contains one positive multiplier per normalized unit, every account unit matches case-insensitively, and each unit carries its most recent rate forward independently for a selected Finance as-of date. The user-configured reference asset class always has multiplier 1; balances without an applicable rate remain native-unit evidence and are excluded from the aggregate valuation.

When a Meals-only import precedes the canonical full-note import, the whole-note checksum may legitimately change because Sessions, Transactions, or another unrelated section was edited. If the stored component is already finalized, the historical importer therefore compares the persisted meal events, foods, thresholds, and assessment snapshot with the newly parsed Meals inspection: an exact semantic match is adopted under the full-note provenance, while a changed finalized component remains rejected. An ephemeral component is not silently promoted at midnight; the first confirmed historical Meals or full-note import may replace it with the completed note and finalize it.

The historical `transactions.category` column remains `TEXT` for compatibility, but the Daily Note grammar names its third transaction field `engagement`: `amount | account | engagement | description`. The native importer resolves that field through canonical engagement names and `engagement_aliases`, rejects empty or unresolved values, and writes the numeric engagement ID. The read model joins numeric stored values back to `engagements.name`; unmatched legacy free text is displayed unchanged.

`queryEngagementDashboard` treats that numeric transaction reference as the only valid cross-domain financial ownership link. Legacy free-text categories are counted as unresolved and excluded from engagement totals and detail. The query returns every linked transaction, native totals, and a converted Net Flow with a missing-rate count. It returns all canonical sessions in the selected period and retains lifetime milestone records for existing callers. The Engagement Dashboard filters the timeline by milestone date, falling back to the linked session date.

`queryFinancialDashboard` uses the same strict numeric engagement link for engagement attribution and Budget Target matching. It derives account balances from the complete recorded ledger: an opening balance is a normal Daily Note Transaction whose description begins `[EH opening balance]`; reconciliation is a normal Transaction whose description begins `[EH reconciliation]`. Those markers remain queryable but are not presented as balance components in the primary UI. A conservative transfer classifier marks only one negative and one positive normal transaction on the same ISO date, in different accounts with the same currency and exact absolute amount; ambiguous or unmatched rows remain ordinary personal flow. Transfers, opening balances, and reconciliations are included in account balances but excluded from personal inflow/outflow, engagement flow, and budget actuals. A target compares only actuals with the target's currency, resolved engagement, and sign. Expected movements match at most one actual transaction by exact date, account, engagement, currency, and signed amount. The account explorer returns exact daily native balances plus point-in-time valued balances. Every flow row uses the latest valuation rate on or before its own date; all-account totals omit uncovered values and report missing-rate coverage rather than backfilling from a future observation. The view adaptively samples only the visual line for long ranges while retaining exact calculations.

`queryNutritionDashboard` builds one daily grain across `daily_metrics` and `daily_meal_assessments`. An assessment snapshot controls effective calories, protein, and evaluated diet adherence when available; otherwise the older Daily Metrics value remains visible as recorded evidence. Native full-note import writes calories and protein calculated from every structured food row, rather than manual summary values. Leisure meals, the 10% rate, excess-meal debt, and the number of additional fully dieted three-meal days are calculated only from `daily_leisure_meal_summary` rows. The balance-day formula is `ceil(((leisure_meals / 0.10) - counted_meals) / 3)`, clamped at zero. Structured snacks contribute calories through the stored assessment but never direct leisure meals.

`queryExerciseDashboard` counts canonical sessions whose taxonomy is `exercise` or which own at least one `session_exercises` row. Duration comes from canonical session totals. Exercises, sets, load × reps, distance, measured duration, pain coverage, and muscle exposure are optional detail measures and are reported separately from workout count. Muscle exposure can count one set against multiple mapped muscles and is labeled accordingly; the dashboard does not invent measurement units.

Daily Form session rows accept `interval | engagement | notes` for a typeless session and `interval | type | engagement | notes` when an explicit type is present. The existing projection parser preserves raw types and names and can assign estimated slots. The review reader requires valid intervals and resolves names and aliases through the catalog. Calendar open and refresh still reconcile the today-only projection. A discovered Daily Form takes precedence over that projection in Calendar review. Reimported Weekly Forms replace their stored rows.

Daily inspection runs Admin Events against a disposable in-memory database before final food, engagement, account, and exercise resolution. The Daily Assessment dashboard uses that staged full inspection as its authoritative validation result. A Meals-only import cannot persist a food definition or alias by itself, so when standalone Meals validation fails but the staged full Daily inspection succeeds, the dashboard reports the Meals as included in the full Daily import and keeps the separate Meals import action disabled.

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

On layout readiness the plugin ensures one `examined-human-dashboard-sidebar` leaf in the native right sidebar without revealing it or changing the active main tab. Its custom `examined-human-stoa` icon depicts a classical portico. The ribbon and `open-dashboard-sidebar` command reveal this panel. Saved sidebar leaves are reused, and concurrent creation requests share a promise.

The dashboard registry covers Calendar, Daily Assessment, Commitments, Engagements, Finance, Nutrition, Exercise, Medical, and Command Center, with a native Lucide line icon for each accessible dashboard name. Normal selection uses `workspace.getMostRecentLeaf()` so focusing the sidebar does not lose the main destination. Only an unpinned EH dashboard is replaced; notes, other plugins, and pinned dashboards cause a new main tab. Selecting the same dashboard preserves its live view. Ctrl/Cmd-click, middle-click, each row's visible new-tab button, and existing dashboard commands request a fresh tab. Main navigation is serialized to keep rapid selections ordered. The mobile right drawer collapses after successful navigation.

The sidebar extends `ReadingView`, participates in global explicit refresh and deferred background update notices, and changes only active-button styling when focus/layout changes. Its read model aggregates canonical `sessions` through today without loading session histories into JavaScript. Planned rows and future sessions do not contribute. Time sums recorded non-negative durations and uses the centralized `hh:mm` formatter. Distinct engagements count only those participating in the selected session set. Database failures affect the summary only; dashboard navigation remains available. Accents are centralized in `events.ts` and do not depend on session color settings.

## Calendar window and scrolling

The view initially loads 45 days before today, today, and 45 days after today: 91 columns total. When horizontal scrolling approaches either edge, the date window shifts by 28 days and rerenders around the captured center date. This gives the experience of continuous scrolling while bounding DOM and query size.

Important constants are near the top of `TimelineView.ts`:

- `INITIAL_DAYS_EACH_SIDE = 45`
- `WINDOW_SHIFT_DAYS = 28`
- `FINGERPRINT_INTERVAL_MS = 10_000`
- `ZOOM_LEVELS` and `BASE_PX_PER_MINUTE`

The viewport capture stores the date at the horizontal center and the minute at the top of the vertical viewport. Renders restore both values. The Today button deliberately resets the window around today and returns to the configured initial hour.

The top date row and left time gutter are CSS-sticky. Grid position and sizing values that vary at runtime are passed through CSS custom properties or dynamic styles; theme-dependent appearance remains in `styles.css`.

Mobile and desktop day widths are stored separately in Settings. Mobile defaults to a compact 160-pixel column and accepts 120–280 pixels; desktop retains its configurable fixed column width. A debounced resize refresh preserves the visible viewport after rotation.

Today's active, unimported Daily Form projection uses the same card renderer as canonical and Weekly sessions. Planned provenance and estimated-time state remain available in the tooltip and details modal. Past projections are not calendar sources; future Daily projections are deliberately ignored.

## Close-session visual stacking

The normal card minimum height makes very short back-to-back sessions readable but can also make them appear to overlap. `visual-stack.ts` detects those visual collisions among sessions that do not actually overlap.

For each collision cluster it attempts a compact one-line layout using a 13-pixel minimum height and one-pixel gaps. The layout centers expanded cards around their real intervals, packs them in order, and translates the cluster to minimize displacement. Every visual start and end must remain within ten minutes of the stored endpoint, remain within the 24-hour day, and avoid neighboring cards.

If any constraint cannot be satisfied, the entire cluster uses the previous exact-top/minimum-height behavior. Truly overlapping temporal groups also retain the existing horizontal-column layout and exact vertical fallback. Tooltips and details always show stored times, never visual positions.

## Overlap algorithm

Events for one day are sorted by start time, then longer end time, then ID. Connected overlap groups are identified, and each event is assigned the first column whose previous event has ended. Every event in a group receives the group's maximum column count.

Events that meet exactly at an endpoint do not overlap. The algorithm is deterministic and isolated from Obsidian, so it should remain covered by unit tests as future event sources are added.

## Refresh behavior

Source freshness and visible redraws are separate:

1. Every toolbar/notice Refresh button and the refresh command rebuild the `ExaminedHumanDatabase` source boundary and refresh every open EH view. Today's optional Calendar projection is reconciled before the shared source baseline and readers are loaded. Controlled import actions also request this explicit global refresh.
2. Database/WAL file events are debounced and share one serialized checker with the ten-second size/mtime poll. When metadata changes, a SHA-256 content signature distinguishes an actual source change from metadata-only changes. A single change produces one update notification even if both an event and a poll detect it.
3. The ten-minute timer unconditionally rebuilds the source boundary and checks the physical bytes, detecting external writers that preserve metadata or emit no event. An unchanged source performs no DOM work and displays no notice. Date rollover is also detected for date-relative views.
4. A background change displays an undismissed, per-view “Updated data available” notice with a Refresh button. The existing report/grid remains mounted until the user chooses Refresh. Selected Daily/Weekly source-note edits and Weekly note structural events also notify instead of rebuilding the reading view. Unavailable/WAL-blocked sources show an explicit source-status notice without reading stale main-file bytes.

Calendar, Daily/Weekly Assessment, Command Center, Engagement, Finance, Nutrition, and Exercise share `ReadingView`. It captures outer and nested scrolling before an explicit redraw and restores it after renderer initialization frames, including zero-position timelines. Duplicate redraw requests for the same context share one promise; navigation during an in-flight redraw schedules the latest context. Late frames cannot restore a different selected day. Calendar additionally preserves fractional horizontal offsets and ignores obsolete grid restoration frames. Navigation to a different date/range starts the new context normally. Notices are mounted outside the scrolling content, so they neither replace the page nor shift its layout. Subscriptions are released when a view closes.

Engagement preserves its selected item, canonical-name/alias search, and taxonomy filters; analytical dashboards preserve date range and Finance also preserves its currency filter. This behavior uses no new persisted settings.

The fingerprint mechanism does not continuously hold the database open. Every query constructs a new sql.js database from freshly read bytes and closes it in `finally`; no SQLite database image is intentionally retained between renders. Failed polls are ignored so a transient replacement or lock can recover on the next interval. Query failures render an in-view error with the configured path and recovery instructions.

The unpublished migration 009 prototype was superseded by migration 010. The new domain uses individual engagement-linked commitments and immutable stored closing-date results; see the 0.9.9 backend contract below.

An external SQLite plugin may use write-ahead logging and keep committed frames in `EH.db-wal` while the main file remains stale. The reader fingerprints that sidecar and refuses to present stale main-file bytes when the WAL contains frames. The guarded writer applies the same check before inspection and immediately before replacement so it cannot erase another writer's uncheckpointed changes. The user must close or checkpoint the external writer, then press Refresh; an empty or header-only WAL does not block access.

## Data-quality behavior

`querySessions` returns events and issues separately. Invalid time ranges are omitted because they cannot be positioned. A `chor` event is retained, marked with `dataWarning`, colored gray regardless of settings, and included in the issue list.

The view shows aggregated issues in a banner. It also shows a longer-lived Obsidian Notice once per view lifetime when `chor` exists. Opening the card repeats the correction message in the details modal.

Do not normalize invalid source values in the UI. The database is the source of truth, and silent correction would conceal data quality problems.

## Settings persistence

Settings are merged with defaults during plugin load so newly added settings remain backward-compatible with an older `data.json`. Session colors are merged separately to preserve defaults for newly introduced known types. Journal folders are normalized as vault-relative paths, with an empty value meaning the vault root; invalid stored paths fall back to `Oss Ahmad Journal`. Desktop and mobile day widths are bounded to 120–280 pixels. The sleep day boundary is bounded to a whole hour from 0 through 23 and falls back to 21 when missing or invalid. `backupRetentionLimit` accepts only a non-negative safe integer; missing or invalid values become `0`, preserving the historical keep-all behavior. `dismissedWarningKeys` is sanitized to unique known keys, preventing arbitrary persisted values from suppressing future warnings. The Settings reset clears all warning keys and refreshes open views. The three form-cleanup preferences default to `false` and are sanitized as strict booleans when older settings are loaded.

`ExaminedHumanSettingTab` owns one declarative definition tree. Obsidian 1.13+ renders that tree as searchable General, Nutrition, Financial, Styling, and Exercise pages. The legacy `display()` path renders the same tree for the retained Obsidian 1.8.7 minimum, preventing the two settings interfaces from drifting.

Optional post-import source cleanup remains a note mutation and therefore runs through `LoggerService`. The caller passes the complete bounded form text that was actually validated. An atomic `Vault.process` edit removes only one exact match, preserves other forms and surrounding note content, and refuses cleanup if the form changed, disappeared, or became ambiguous during the database import. Cleanup failure never misreports or rolls back a database import that already passed its guarded write; it leaves the note intact and shows a warning. Every import surface—active-file commands, Daily Assessment, Weekly Assessment, and Financial Dashboard budget import—uses the same cleanup boundary.

Adding a new known type requires updating `SESSION_TYPES` and `DEFAULT_SESSION_COLORS` in `events.ts`. Unknown types need no migration and will remain gray until promoted to a known type.

## Testing strategy

Pending-form review reads bounded notes from the discovery index. Calendar and Weekly Assessment share the valid-session reader and omit invalid intervals, unknown types, and unresolved or ambiguous catalog references. Weekly totals add pending Daily time through today to stored actuals and expose the pending portion separately. An imported date with zero sessions still takes precedence over the note. Pending weekly commitments use the same field parser as import and skip failures individually. Partial Daily Assessment uses the stored catalog and filters invalid rows before computing totals. Strict inspection and the guarded writer still validate the complete form, including Admin Events.

Full Daily reimport is an explicit `replaceExisting` workflow, not a relaxation of ordinary duplicate-import validation. Inspection runs deletion and validation inside a savepoint that always rolls back. The imported receipt stays visible in the report metadata while the preview is derived from the cleared day and the new form. Writes require the database checksum reviewed in the confirmation; the writer verifies both source note text and database bytes again before persistence. The guarded service supplies the durable backup, serialized transaction, WAL checks, SQLite checks, and post-write verification/restoration. The Daily writer also uses a savepoint so direct callers cannot retain partial deletions on failure. Replacements recreate receipts and provenance, clear daily planning projections, and remove omitted optional rows. Milestone measurements from another/unknown date and inconsistent cross-date owners block replacement. Shared Admin Events are never replayed or reversed during reimport: the section must be empty. Integration tests use an in-memory Obsidian storage double and synthetic official-schema fixtures; they never access a vault database.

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

sql.js imports the complete SQLite file into memory, and the current database service reopens it for each range query. The development database is only about 291 KB, but a pessimistic extrapolation across 18,500 Daily Notes is roughly 125 MB before accounting for future text-heavy domains.

This is not a current blocker, but future work must avoid unbounded revision history and binary payloads, preserve date indexes, and periodically measure mobile loading behavior. Before the database reaches tens of megabytes, profile a cached read-only sql.js instance or worker-backed queries. Food logs, daily summaries, and other large text fields require explicit size review.

## Known limitations

- Pre-1.0 releases retain an explicit confirmed conversion from the retired v5 database to the current official Data Schema v1, including the Food Dictionary, Finance, and Valuation foundations. It may be removed only once the project reaches the user-approved post-1.0 migration policy.
- The dashboard presents validation feedback in Obsidian instead of writing managed feedback blocks into Markdown notes
- Python chart/report generation remains outside the plugin runtime; the four native analytical dashboards replace static images for current engagement, finance, nutrition, and exercise testing
- Today's eligible Daily Form projection refreshes automatically on Calendar open or refresh. Future Calendar slots come from timed appointments.
- SQL.js still replaces the whole database file for a native write; the safety service mitigates but does not remove the memory/large-file limitation
- Planned exercise prescriptions are not mapped yet
- No overnight sessions
- No explicit orphaned-engagement warning yet
- No warning when `duration_minutes` disagrees with start/end geometry
- The calendar has no recurrence, all-day events, filters, search, or export
- Engagement-linked finance excludes legacy free-text transaction categories; currency conversion, valuation bases, and net worth are not yet modeled
- Finance recognizes only conservative unambiguous internal transfers; Nutrition leisure history is limited to Schema v1 assessed days
- The grid rerenders the bounded window instead of virtualizing individual columns
- Dense short-session clusters can still use the old visually overlapping fallback when compact packing would exceed the ten-minute fidelity limit

These are boundaries, not accidental promises. Add future behavior behind a clear data-source/service boundary rather than placing SQL or mutations directly in the view.

## Recommended extension seams

- Add new read models under `src/read-models/`; keep raw SQL out of views and keep the compatibility query surface stable while callers migrate.
- Add future-event sources behind a provider interface that returns `CalendarEvent`-compatible objects.
- Extend `LoggerService` and pure component import modules for future mutations. Preserve backups, transactions, conflict handling, explicit confirmation, and the read-only reader invariant.
- Add filters as view state operating on mapped events, not as ad hoc DOM hiding.
- Add schema/version adaptation before changing the required column contract.
- Keep format and color policy in `events.ts` so cards, modals, exports, and future views agree.

## Fork history

The repository originated from `seonggoos/obsidian-schedule-calendar`. The fork retained useful Obsidian plugin/view scaffolding and adapted the overlap-layout idea. Daily Notes parsing, note creation, write-back, drag/edit behavior, localization, daily/weekly/monthly modes, and their tests were removed. The compatibility identity remains `examined-human`; the visible product became EH Calendar in `0.2.0` and Examined Human in `0.3.0` as the product expanded beyond a single view.

Preserve both copyright lines in `LICENSE` and keep the upstream attribution in `README.md`.

## Medical and Daily health records

Medical Forms reuse the shared bounded-form grammar and one-source-report-per-form model. `src/logger/medical.ts` owns parsing, canonical catalog validation, typed observations, and report-scoped replacement. `src/logger/daily-health.ts` adds actual intakes and symptoms to full Daily inspection/import and replacement. `src/read-models/medical.ts` owns read-only catalog/report queries and bounded, deterministic record-table paging. `MedicalForms.ts` supplies import confirmation modals; `MedicalDashboardView.ts` supplies a left-hand imported-report navigator with in-place selection and imported-order tables, sharing global refresh and scroll preservation. `RecordsView.ts` is a compatibility reexport for older integrations.

Each vault is single-owner. The current creation schema has no People table or report owner foreign key; migration 007 removes these obsolete fields from existing review databases through the existing confirmed Settings upgrade. The read model requires that upgrade before health use. No automatic database migration occurs on plugin load.

Command Center → Health reads canonical measurements, medications, symptoms, procedures, units, types, and aliases from `queryCommandCatalog`. `HealthCommandForms.ts` generates typed CREATE/UPDATE Admin Events through the shared staging picker and confirmation, never directly saving the catalog. `logger/admin/health-commands.ts` applies those commands with the existing validated catalog writer in the Daily transaction. Updates replace the complete alias list. Daily inspection resolves health rows after staging Admin Events, allowing same-form medication/symptom creation and use; previews always roll back, and reimport still requires empty Admin Events. Imported unit/type snapshots are not rewritten. Optional missing health tables do not break other Command Center libraries.

Migration 006 upgrades existing Schema v1 databases through the unified previewed and checksum-confirmed LoggerService schema update. New database creation embeds the same SQL. Legacy numeric measurement IDs, values, notes, ranges, flags, and report links are retained; foreign-key failures roll back the upgrade. Measurements support raw text, nullable numeric values, comparators, and immutable unit/value-type snapshots. Canonical medications have required dose units. Shared aliases are checked against canonical names as well as aliases to prevent ambiguous resolution.

`medical_report_imports` owns exactly one report by source note path. An optional `report id` header allows a moved note to explicitly retain that report identity. Only reports with native receipts can be replaced. Replacement deletes only that report's measurements/procedures, retaining catalogs, unrelated reports, and original import time. The UI previews old counts and all new entries, requires replacement acknowledgement, and passes the reviewed database checksum to the guarded writer. It verifies the source before mutation and immediately before persistence. Medical source forms are retained regardless of Daily/Weekly/Budget cleanup preferences. Medical receipts participate in mixed-file completion.

Blank health sections are `unrecorded`; standalone `none` is an explicit, mutually exclusive absence; entered rows are `recorded`. These states are stored independently for Medical sections and Daily Medication/Symptoms. Full Daily reimport deletes health children before daily owners and preserves separately imported Medical reports. Unknown dates remain null in provenance; the legacy reports timestamp uses an empty string when neither date is supplied. Per-observation dates and complex source context remain in notes. No clinical interpretation, conversion inference, or automatic health write is performed.

### Grouped Daily sections and medical review build

`dailyFormSections` resolves `##### Medical` / `###### Medication` / `###### Symptoms` and `##### Financial` / `###### Transactions` / `###### Valuation Rates` to the same leaf contracts as older flat forms. Duplicate roots, duplicate leaves, unknown group children, and group-level ENTRIES markers are rejected. Absolute offsets are retained so finance and valuation staging can target the nested subsection while preserving other rows and line endings. Meals keep their existing independent nested grammar.

All schema migrations share the Settings Update to schema v1 action. Capability inspection returns Already updated without writing when all foundations are present. A reviewed checksum guards the combined update. Migration 007 rebuilds reports with foreign keys disabled before BEGIN, retaining IDs, children, custom SQL indexes/triggers, and the AUTOINCREMENT sequence; direct DROP COLUMN cannot remove legacy table-level owner constraints. Import and read-model failures direct users there. The command palette exposes Medical Dashboard, catalog management, and Medical import, but no migration action. Existing saved records tabs keep their workspace type and open as Medical Dashboard. Its bounded navigator includes only native EH Medical Form receipts, with wrapping report names and vertical-only scrolling. Daily health collections remain in Daily views. Selection identity is stable, and detail queries preserve source ordinal order.

Review-build release notes are bundled in `ReleaseNotesModal`, shown once per notes ID after layout readiness and reachable through Settings. Closing records the acknowledged ID through ordinary plugin settings persistence. No release version is bumped or published during owner review.

### Calendar date reports

Calendar date headings open `DailyLogModal` over the Calendar while preserving its tabs and scroll position. The shared report shows stored records for imported dates and can show a partial review for pending forms. Daily Assessment handles imports and shows row validation errors. The plugin includes the active modal in global refresh and closes it on unload. Modal refresh preserves nested and outer scroll. Background notices leave the report mounted. Closing unsubscribes source listeners and blocks late async rendering. The legacy Daily Log view registration restores previously saved tabs.

## 0.9.9 backend contract

The schema upgrade is explicit and guarded. Migration 010 adds nullable hierarchy and optional metadata without changing canonical fact ownership; recursive CTEs use a set of IDs, with cycle prevention at the writer and database boundaries. The canonical fresh schema matches the upgrade. Prototype appointment/Check migrations are historical only, never run in the new upgrade. A nonempty unexpected prototype schema is refused rather than discarded.

Admin Events use a shared quoted-field and named-field parser with backward-compatible positional catalog commands. Named updates whitelist catalog fields; imported facts remain correctable only via full Daily replacement. Preview returns changed-field data for later UI, and every row is isolated in a savepoint. Optional linked notes are ordinary workspaces; the guarded path-only rename writer never synchronizes note content.

The first day of the week defaults to Monday and is captured per new commitment (override permitted). Aggregate periods use full calendar boundaries, including facts before creation when active at close. Manual confirmation rows are date-owned observations, evaluated using half-open time windows. Closing-date import/reimport simulates and then persists results in the same transaction as canonical facts; no automatic historical reevaluation. Missing elapsed closures are read as failed, with no independent database write. Streak summaries use saved results, and succession retains lineage and calendar-unit conversion. A closing import fails on missing applicable currency conversion (including internal transfers); a supplied closing-date rate can fill otherwise missing coverage. Read-only projections use existing canonical data or stored result evidence and never invoke the writer.
### Programmable analysis boundary (0.9.9)

- `src/analytics/spec.ts` parses bounded YAML presentation options, civil-date presets and bind parameters. `src/analytics/query.ts` executes a single prepared read expression on a query-only SQLite snapshot with bounded output; SQL is not a new mutation interface.
- `ExaminedHumanDatabase.analysisSnapshot` uses the existing vault-relative/WAL boundary plus a before/after fingerprint check. `src/analytics/client.ts` serializes requests against one detached, replaceable browser-worker snapshot; `worker.ts` owns its SQLite lifetime. Timeout/unload/refresh terminate it; no vault adapter or LoggerService crosses the worker boundary. The build embeds the worker and third-party notices in main.js.
- `src/analytics/data-model.ts` and `render.ts` have no database access; they turn structured rows into chart/table/card/graph representations using bundled Chart.js, its matrix extension and Cytoscape.js. The source schema is raw SQLite; no persisted report tables or convenience views.
- `src/refresh/inline-reading.ts` shares the explicit refresh, update notice, generation and scroll preservation contract for native reports and SQL blocks. `src/calendar-grid.ts` and `src/engagement-panels.ts` share actual calendar and engagement report rendering with their tabs. Native Daily/Weekly/Calendar continue to accept valid pending-note rows; inline SQL never reads draft Markdown.
- `migrations/011_commitment_streak_preference.sql` adds only nullable presentation metadata. Native read models expose evidence domains derived from the condition tree and streak eligibility separately from stored counters and outcomes. This additive migration uses the existing confirmed upgrade path; it never executes on plugin startup.

See [ANALYTICS.md](ANALYTICS.md) for the user/agent-facing syntax, data grain and verification constraints. `node scripts/verify-analytics-worker.mjs` tests the actual browser-target worker bundle in a local Worker thread; Obsidian desktop and mobile rendering still require device checks.
