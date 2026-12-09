# Examined Human development guide

This document is for maintainers and contributors. The end-user installation and operating manual is in [README.md](README.md). Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before changing data flow, form grammar, schema assumptions, or safety boundaries.

## Requirements

- Node.js 22 or newer
- npm
- Obsidian 1.8.7 or newer for manual plugin testing

Install dependencies:

```bash
npm ci
```

## Repository map

- `src/examined-human-database.ts` owns read-only database access and sql.js lifetime.
- `src/read-models/` contains the owning Calendar, Daily, Engagement, Finance, Nutrition, Exercise, Medical, Commitment and historical Weekly query implementations plus schema and value helpers.
- `src/examined-human-query.ts` is a compatibility barrel only; import the owning model in new code.
- `src/forms/` contains shared bounded-form, section, `ENTRIES`, labeled-field, and row primitives, including the shared three-/four-field Daily session grammar.
- `src/logger/` contains the isolated guarded writer and component import logic. `logger/daily/parse.ts`, `parsed.ts`, and `resolve.ts` implement the shared Daily parser and fact resolution; `logger/daily-note.ts` orchestrates preview and persistence.
- `src/logger/persistence/` owns reusable transaction and integrity verification infrastructure.
- `src/plugin-services.ts` is the stable capability interface supplied to views and note-staging workflows.
- Despite its historical name, `src/forms/form-discovery.ts` parses bounded forms from text already supplied by an explicit caller; it never lists vault files.
- `src/logger/daily-direct.ts` owns SQLite draft storage, row validation and optional Markdown export. `src/logger/daily-draft-import.ts` plans and applies the explicit row-by-row draft merge. `src/daily/daily-entry-ui.ts` and `src/dashboards/contextual-capture.ts` share the entry controls.
- `src/daily/snippet-ui.ts` renders the searchable catalogue; `src/daily/snippets.ts` owns matching, validation, and editor prefill.
- `src/sidebar/dashboard-navigation.ts` and `src/sidebar/DashboardSidebarView.ts` own the dashboard registry, Stoic icon, shared-tab navigation, and compact activity summary.
- `src/commands/HealthCommandForms.ts` and `src/commands/CommitmentCommandForms.ts` produce commands. `src/commands/command-staging.ts` previews and applies confirmed admin batches through the guarded Command Center service.
- `src/logger/medical.ts`, `src/logger/daily-health.ts`, and `src/logger/admin/health-commands.ts` own report imports, Daily health rows, and health catalog Admin Events.
- `src/read-models/medical.ts` owns medical catalog/report queries; `src/medical/MedicalDashboardView.ts` renders them without SQL in the view.
- `src/events.ts` owns the session domain model plus shared formatting and color policy.
- `src/calendar/TimelineView.ts` renders the calendar viewport.
- Feature directories such as `src/engagements/`, `src/commitments/`, `src/dashboards/` and `src/daily/` own the views. Keep query logic in the corresponding read models.
- `src/settings.ts` defines vault-local configuration and database creation/testing actions.
- `migrations/000_create_schema_v1.sql` creates an empty official Data Schema v1 database and public taxonomy seeds.
- `migrations/` also contains the explicit supported legacy upgrade SQL.
- `EH Forms/` contains explained and minimal user-facing Markdown templates.
- `scripts/` contains release and privacy-preserving validation tools.
- `docs/ARCHITECTURE.md` is the durable design record.
- [Examined Human Plugin Kanban](<Examined Human Plugin Kanban.md>) tracks open work and shipped fixes. Use [CHANGELOG.md](CHANGELOG.md) for release history and [the visual design notes](docs/UI-1.0-DESIGN.md) for design decisions.
- `docs/RELEASING.md` is the release checklist.

## Architecture and non-negotiable invariants

The plugin uses sql.js to read a SQLite database stored inside the Obsidian vault. The runtime is mobile-compatible and must not import Node filesystem or process modules.

The read boundary and write boundary are intentionally separate:

- `ExaminedHumanDatabase` and dashboard queries are permanently read-only.
- Approved mutations belong only in `LoggerService`.
- Guarded writes use a transaction, stale-file and WAL checks, integrity checks, and verified persistence. Draft edits require no separate preview; bulk operations do. Whole-form validation and legacy full Daily imports create verified pre-write backups. Ordinary draft writes and row-by-row validations do not.
- Calendar and dashboard refresh do not discover notes or reconcile Markdown forms. Standalone Meals imports and Weekly/Budget planning writes are retired; legacy component records remain compatible with explicit full Daily import.

Do not add direct SQLite writes to a view or to the reader. Do not place raw SQL or row mapping in DOM-rendering code.

Database paths must remain vault-relative. Never read or replace main-database bytes while a nonempty SQLite WAL contains uncheckpointed frames. The database source boundary is rebuilt by visible Refresh actions, database/WAL fingerprint changes, and the unconditional periodic reload described in the architecture document.

Calendar renders finalized sessions and display-only commitment projections. Entry editors save corrections to SQLite drafts; Daily Assessment is the only normal finalization surface. Weekly and Budget tables remain read-only historical data.

Keep session titles engagement-first, duration formatted as `hh:mm`, `chor` distinct from `chore`, and optional exercise/milestone tables backward-compatible.

## Data Schema v1

`migrations/000_create_schema_v1.sql` defines the current Data Schema v1. Database creation installs public taxonomy and an editable starter catalogue, not user records. Legacy upgrade previews, including exercise-note migration 012, do not reseed existing databases.

The primary domains are:

- engagements, aliases, statuses, and types;
- sessions and imported-note provenance;
- metrics, meals, food definitions, and nutrition assessment snapshots;
- accounts, transactions, budgets, expected movements, and valuation rates;
- exercises, sets, muscles, milestones, and measurements;
- weekly plans, commitments, and planned sessions;
- note-source and import-component provenance.
- source medical reports, typed measurements, procedures, health aliases, Daily medication intakes, and symptom occurrences.

Schema and parser changes must preserve compatibility rules documented in `docs/ARCHITECTURE.md`. Add or update in-memory SQLite fixtures and parser tests for every changed contract. Never use a personal database or note as a committed fixture.

Pre-1.0 legacy conversion remains an explicit, previewed, confirmed operation. Back up the database independently first. The upgrade must preserve historical rows and fail safely when the source is incompatible.

### Medical schema and single-owner upgrade

The one Settings action **Update to schema v1** previews all missing foundations: Food Dictionary, Finance, mutable budgets, Valuation, optional session types, medical extension 006, and single-owner layout 007. `PRAGMA user_version` stays `1`; readiness comes from actual schema capabilities. A current database returns `needed: false` and the disabled **Already updated** button, with no backup or write. Preview returns a database checksum; confirmation must match it before mutation.

The guarded writer disables foreign keys before BEGIN for table rebuilds, checks all foreign keys before commit, restores enforcement, verifies again, and persists with checksum/WAL checks. Migration 007 rebuilds `reports` rather than dropping `person_id` directly because older databases define its foreign key as a table constraint. Report IDs, remaining fields, linked results/receipts/procedures, custom SQL indexes/triggers, and the report AUTOINCREMENT high-water mark are preserved. Extra report columns or dependencies that cannot be recreated stop the transaction rather than discard data. Newly created databases already have this layout. No migration runs on plugin load.

`measurements` stores raw `value_text`, nullable numeric `value`, optional comparison operator, `unit_at_time`, `value_type_at_time`, and source ordinal. Numeric results require a catalog unit; qualitative/text results have no numeric unit. `medication_intakes` stores the actual amount and `unit_at_time`. These snapshots are not relabeled by later catalog unit/type edits. Display names remain shared canonical names, so a rename can affect older displays. This is collection, not clinical interpretation, OCR, or automatic unit conversion.

## Form processing

Explicit import parses bounded Daily and Medical Markdown only from a note chosen by the user. Historical Weekly and Budget blocks are recognized by compatibility utilities:

- `#### EH Daily Form`
- `#### EH Weekly Form`
- `#### EH Budget Form`
- `#### EH Medical Form`

Each block ends at its matching `#### END`. A file may contain one form of each kind. Do not inspect frontmatter as a discovery marker or enumerate the vault; read only the note explicitly chosen for import.

Keep explicit note selection, parsing, validation, and persistence separate:

1. the command reads the explicit active note and identifies its form and date;
2. pure parsers turn bounded text into typed data and validation findings;
3. inspection runs against an in-memory database clone;
4. the UI presents a dry-run confirmation;
5. the guarded writer repeats conflict checks and applies the approved mutation;
6. post-write integrity and replacement checks verify the result.

**Daily forms** normally merge into the working draft. Unmatched rows append, unchanged rows are skipped, and omitted rows stay put. The preview pairs replacements with the old rows. Confirmation binds the reviewed database checksum and source text. The merge leaves unsupported legacy sections unchanged on an existing day and identifies them in the review. An empty day can accept an entire legacy form as a draft. Whole-form validation is distinct from a row merge; a replacement is explicitly acknowledged and backed up. Only `ENGAGEMENT_CREATE` is allowed among legacy Admin Events in a stored Markdown draft. Use Command Center for other catalog changes.

### Daily drafts and validation

- `saveDailyEntry` and `saveDailyMetrics` persist the working version without writing canonical facts. Incomplete rows are allowed. Keep request nutrition thresholds restricted to the three supported fields.
- Direct draft preview applies the same row checks to a disposable database snapshot and rolls back. Render valid rows in the normal assessment sections; expose invalid rows for repair. Health preview must include the same daily-health projection as the canonical reader, and health child rows require their daily parent first.
- `validateDailyDay` finalizes the selected date, including today, in the guarded writer. Future dates stay draft-only. Evaluate commitments closing on this date after the facts and validation receipt exist. The SQL worker sees a staged read-only snapshot before persistence. No final result is written by a draft save, a Markdown import, or a checkbox click.
- The commitment read model overlays saved manual draft checks for open periods, so checking or unchecking is visible before Validate Day. Do not treat other unfinished entries as final evidence.
- Regression coverage: `src/logger/daily-all-sections.test.mjs`, `src/logger/daily-drafts.test.mjs`, and `src/daily/manual-draft-checkbox.test.mjs`. Before retiring a working route, test its replacement from entry through reopen, validation, and the downstream report or commitment result.

Daily session rows use one shared parser in `src/forms/session-row.ts` and accept exactly two shapes:

- typeless: `interval | engagement | notes`;
- explicitly typed: `interval | type | engagement | notes`.

The legacy four-field row with an empty type remains valid. Ordinary rows store a null `session_type_id`, retain the engagement's required type, and use that engagement type for calendar color. Exercise Details can explicitly reference a same-day owner via `| session: #N`. A legacy row without the field still requires one unambiguous `exercise`-typed owner. Keep exercise and per-set notes separate; verify round trips with `note-json:` and `set-notes:` instead of losing quotes, pipes, or newlines. Session and engagement type removal commands set `is_active = 0` so existing foreign-key references remain valid, and their add counterparts create or reactivate codes.

Historical Weekly/Budget parsing and tables are retained for compatibility tests and explicit maintenance validation. The Weekly grid, Sync week, standalone Meals import, and native Weekly/Budget write commands are retired.

Daily metrics separate observation from inference. `mood`, `energy`, `stress`, `weight_kg`, and free-text `notes` may come from the form. Historical `fasted`/`dieted` values are accepted for backward compatibility, omitted from the preview and readiness checklist, and stored as NULL if absent. Full Daily inspection always calculates `calories` and `protein_g` from structured foods, `studied`/`worked`/`exercised` from session and engagement signals, and `sleep_hours` from the configured whole-hour assessment boundary. A manual legacy value for a calculated field is accepted for compatibility but replaced by the inferred value and warned when different. Sleep evidence may be identified by session type `sleep`, engagement type `sleep`, or canonical engagement name `sleep`; overnight sleep must be split across dates because session intervals cannot cross midnight.

The forms in `EH Forms/` are part of the user-facing grammar. Update explained and minimal variants together when a field, command, or format changes.

The explained templates describe lifecycle and interpretation rules. Minimal templates intentionally contain only the required structure, accepted formats, type lists, and empty entry areas. Do not reintroduce calculated Daily metric inputs into the minimal form merely to mirror database columns.

`EH Forms/fa/` mirrors all eight templates in Persian, with the same filenames and a language-specific README. Translate human-facing prose and sample values, not parser tokens: preserve bounded headings, section names, labeled keys, `ENTRIES:`, metadata states, command/type codes, weekday grid labels, and ASCII numeric/date/time delimiters. Do not add RTL control characters or translated suffixes to parser headings. Keep the localized templates aligned with the English grammar and exercise both empty templates and Persian data through the actual import functions; no runtime locale branch is needed for Unicode names or notes.

### Grouped Daily health and finance

`dailyFormSections` maps `##### Medical` with `###### Medication` and `###### Symptoms`, and `##### Financial` with `###### Transactions` and `###### Valuation Rates`, onto the same leaf contracts as the legacy flat headings. Reject duplicate flat/grouped leaves, duplicate groups, unknown children, and group-level `ENTRIES:` markers. Preserve absolute source offsets for bounded staging. Do not change stored taxonomy just to group the presentation.

Medication rows are `time | medication | amount | notes` (strict 24-hour `HH:mm`, positive amount, required dose unit resolved from the catalog). Symptom rows are `time | symptom | notes`. All row fields are nonempty. Each collection stores an independent state: `unrecorded` for missing/empty entries, `none` for one exclusive standalone `none`, or `recorded` for rows. A `none` notes field does not change collection state. Full Daily replacement deletes health children before their daily owner and retains separately imported Medical reports and shared catalogs. Reimport requires empty Admin Events; it does not replay catalog writes.

### Confirmed Command Center writes

`queryCommandCatalog` exposes four catalogs with units, value types, and aliases behind `health.available`. Missing optional health schema yields unavailable/empty health lists without breaking Foods, Engagements, Exercises, or Accounts. Command Center displays persisted catalog state only; staged note text is not a pending catalog overlay.

`HealthCommandForms.ts` builds `MEASUREMENT_CREATE/UPDATE`, `MEDICATION_CREATE/UPDATE`, `SYMPTOM_CREATE/UPDATE`, and `PROCEDURE_CREATE/UPDATE`. `command-registry.ts` defines exact arities. Measurement CREATE takes name/type/unit and optional aliases; UPDATE adds the existing name and requires the alias field. Medication CREATE takes name/unit and optional aliases; UPDATE adds the existing name and requires aliases. Symptom/procedure CREATE takes name and optional aliases; UPDATE takes existing name/new name/aliases. UPDATE resolves one canonical record by name or alias and replaces its complete alias list, including clearing it when empty. The writer checks case-insensitive canonical/alias collisions within the selected catalog.

The editor validates delimiters, required fields, and aliases before calling `applyAdminCommands`. The same path serves catalog and commitment forms and Batch. `LoggerService.previewAdminCommands` uses a disposable SQLite snapshot; confirmation shows commands and field changes and binds the database path, checksum, effective date, and weekday setting. `applyConfirmedAdminCommands` rechecks that context, runs the batch atomically, and verifies the saved database. Ordinary Daily facts and metrics save through the separate direct-entry service. Use explicit Daily Form import for dated valuation observations. The legacy `manage-health-catalogs` command opens Command Center → Health.

### Medical source imports and dashboard

Keep exactly one Medical Form per source note, representing one source report with many compact observations/procedures. Header fields are `report`, `performed`, `reported`, `source`, and optional `report id`; no person field is parsed. `report` is required. Unknown dates/source paths may remain blank; known paths are vault-relative. Numeric comparisons are preserved, repeated measurements remain separate rows, and source order is retained. Compact report fields support `\\|`, `\\n`, and `\\\\` escapes. Context such as observation dates and specimen belongs in notes rather than new inferred fields.

`medical_report_imports` links a native receipt to its report and source note path. The optional explicit report ID supports a moved source note, but must refer to an existing native import. A source document cannot be silently attached to another native report. Preview reports old row counts; confirmed reimport replaces only that report's measurements/procedures, not unrelated reports, Daily logs, or catalogs. Verify both source and reviewed database before persistence. Medical source forms are retained without rewriting the note. Daily and Medical forms in one note still require separate explicit imports.

The saved view type remains `examined-human-records` for existing workspaces; its implementation is directly `medical/MedicalDashboardView.ts`. Medical Dashboard lists only native EH Medical Form report receipts. Daily health collections are excluded from both its page count and list, while their stored records remain available to Daily Assessment and Calendar Daily Logs. Paging is deterministic and bounded to 50 items, newest first. Details retain source ordinal order, expose source links, preserve selection/scroll on shared refresh, and use a left navigator with wrapping titles and vertical-only scrolling (above details on narrow screens). No charts, laboratory grouping, or interpretation are implemented.

### Calendar Daily Logs

Calendar date headings open the requested day in `DailyLogModal` over the unchanged Calendar. This report does not select or import a source note. Actual add/edit controls are in the Calendar grid and Daily Assessment. Preserve scroll on explicit refresh and release view resources on close. The old Daily Log view registration remains for restoring existing saved tabs.

## Dashboard navigation and presentation

The shared registry has nine dashboards: Calendar, Daily Assessment, Commitments, Engagements, Finance, Nutrition, Exercise, Medical, and Command Center. A custom Stoic portico icon opens the right-sidebar navigator; dashboard rows use built-in Lucide icons and colored active accents. Register icons once rather than rendering emoji or requiring an icon plugin.

Normal selection reuses the most recent unpinned EH dashboard leaf. Preserve notes, other plugins, and pinned dashboards by opening a fresh main leaf instead. Selecting the current dashboard preserves it. Ctrl/Cmd-click, middle-click, the visible ↗ action, and dashboard commands request a fresh tab. Navigation is serialized; the mobile right drawer collapses after navigation. Do not replace the sidebar leaf itself with a dashboard.

The default sidebar has foldable This day so far, This week so far, and Dashboards sections, with optional YAML configuration and lifetime totals. Manual checkoffs update the Daily Assessment draft and are shown provisionally; they do not record a finalized result on click.

Daily Assessment and active-file previews share the same time-chart selector: engagement or presentation-only session-type grouping. Use the explicit type, falling back to engagement type; keep exact canonical Sleep separate. Do not rewrite persisted taxonomy to implement grouped chart labels. The release-notes modal and Health editor use scoped responsive widths and scrollable content with visible actions; other plugins' modal styling must remain untouched.

### Calendar capture, diagnostics, and navigation

Calendar uses the shared Daily editor to save actual sessions for today or earlier; projected and future entries are read-only. Explicit fixed slots keep their times and reduce the relevant planning budget, but never count as logged evidence. Preserve grouped diagnostics, focus restoration, overlap handling, and responsive navigation.

### Engagement Dashboard queries

Life-wide views share one read-only snapshot and query bounded detail pages. Keep selected-period totals separate from pagination; page changes must not redefine currency totals or engagement scope. Continue using real-device profiling for performance conclusions.

## Build and verification

Run the checks separately when diagnosing failures so a stalled step is not mistaken for success:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

The aggregate source check is `npm run check`. The release workflow and local `npm run release:check` use the same `npm run preflight`: lint, typecheck, unit/integration tests, the five scorecard-style TypeScript checks, a production build, release and worker validation, and a whitespace check. See [the release checklist](docs/RELEASING.md) for versioned artifact attestation and publication.

On restricted Windows hosts, an esbuild `Access is denied` result may be environmental. Rerun the identical build in a permitted environment before treating it as a source defect.

## Database and note validators

Validate a database without printing private session content:

```bash
npm run validate:database -- C:\path\to\EH.db
```

Rehearse one historical Daily Form against an in-memory clone without writing the source database or note:

```bash
npm run validate:historical-import -- C:\path\to\EH.db C:\path\to\YYYY-MM-DD.md 0 1850 0
```

Validate one or more Daily or Weekly notes against a read-only database snapshot.

```bash
npm run validate:notes -- C:\path\to\EH.db C:\path\to\Daily.md C:\path\to\Weekly.md
```

The JSON report includes the note path, form date, blocker messages, and `invalidRows` grouped by one-based line number with the original rejected text. A failed form produces a nonzero exit status after the batch is reported. The report can contain private text from invalid rows. Keep it local or redact it before sharing.

## Build output and local deployment

SQL.js, the SQLite WebAssembly runtime, and the required SQL assets are bundled into `main.js`. Obsidian/Electron APIs remain external. A normal installation therefore contains only:

- `main.js`
- `manifest.json`
- `styles.css`

`main.js` is tracked as a generated release artifact. Always regenerate it through the production build and never edit it by hand.

After a plugin-facing change, manually test those current artifacts in a disposable or development vault. For the owner’s Windows test vault, [verify-build-deploy-wax.ps1](verify-build-deploy-wax.ps1) is the build and deploy helper. A Wax Vault deployment contains only the same three files under `.obsidian/plugins/examined-human/`.

Never deploy or copy:

- `data.json`;
- `EH.db` or another personal database;
- SQLite `-wal`, `-shm`, or journal files;
- backup directories;
- another user's private notes or sessions.

Preserve the destination vault's settings and database. Do not commit, tag, push, publish, or create a release unless the user explicitly authorizes that action.

## Testing expectations

Use synthetic notes and in-memory databases. Tests should cover both accepted input and intentional rejection, including:

- explicit current-note selection without vault discovery, form bounds, and date handling;
- canonical-name and alias resolution;
- same-form Admin Event resolution in full Daily preview without persistent inspection writes;
- both accepted Daily session row shapes and engagement-type fallback in canonical and planned calendar events;
- inferred nutrition, activity, and configured-boundary sleep metrics;
- unknown or ambiguous references;
- direct writes, stable saved IDs, Markdown export and confirmed replacement, and projection isolation;
- legacy first-import Admin Events, confirmed Command Center transactions, dated valuation imports, and direct Calendar edits;
- same-form medication/symptom creation and use, catalog alias replacement/collisions, unit/type snapshots, empty/unrecorded/none distinctions, and rejected People commands;
- Medical source identity, moved-note IDs, report-scoped replacement, retained source forms, and bounded imported-order dashboard paging;
- fresh single-owner schema, migration 006/007 readiness, and checksum-confirmed upgrade without automatic writes;
- dashboard sidebar reuse/new-tab/mobile actions, canonical-only summaries, and responsive notice/editor layouts;
- Meals thresholds, snack contribution, nutrition snapshots, and unresolved foods;
- weekly commitments, fixed-slot caps, overlap rules, and read-only SQL rule timeouts;
- budgets, transactions, transfers, balances, reconciliation, and valuation coverage;
- multiple workouts per day, per-set notes, muscle maps, and optional milestone extensions;
- WAL refusal, backups, retention, conflicts, and integrity verification;
- query mapping, dashboard semantics, and bounded calendar layout.

When behavior or an invariant changes, update tests, the appropriate user forms, `README.md`, `docs/ARCHITECTURE.md`, and `CHANGELOG.md` in proportion to the change.

## Release process

Follow [docs/RELEASING.md](docs/RELEASING.md). At minimum, a release candidate should have:

- matching versions in `package.json`, `manifest.json`, and the release metadata;
- passing lint, typecheck, tests, build, and release checks;
- only the three supported release artifacts in the installation payload;
- user-visible behavior documented in `README.md` and `CHANGELOG.md`;
- no personal data, local settings, or SQLite sidecars in Git.

Release instructions never imply authorization to commit, push, tag, or publish. Those actions require an explicit request.

## Privacy and repository hygiene

Never commit `EH.db`, personal SQLite databases, SQLite sidecars, `.examined-human-backups`, vault-local `data.json`, or private Daily Notes. Keep validation output aggregate and content-free.

Before handoff, inspect:

```bash
git status --short
git diff --check
```

Preserve unrelated user changes in a dirty worktree.

## Extension seams

- Add read models in the appropriate feature module under `src/read-models/`; preserve compatibility exports when existing imports depend on them.
- Add approved writes through `LoggerService` and pure logger modules.
- Reuse `src/forms/` for EH Form boundaries, sections, `ENTRIES`, labeled fields, and delimited rows instead of adding parser-local variants.
- Add future event sources behind a provider that returns the shared session/event domain model.
- Keep filters as view state over mapped domain records.
- Keep formatting and color policy centralized in `src/events.ts`.
- Preserve bounded date queries and avoid large embedded content because sql.js loads the complete database file.

The detailed rationale, limitations, refresh model, query semantics, visual packing, and long-horizon constraints remain authoritative in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Attribution and license

Examined Human originated as a fork of `seonggoos/obsidian-schedule-calendar`. Preserve the upstream attribution in `README.md` and both copyright lines in `LICENSE`.
