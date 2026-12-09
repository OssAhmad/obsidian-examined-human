# AGENTS.md — Examined Human

Read `docs/ARCHITECTURE.md` before structural changes. It is the durable design record for data flow, invariants, limitations, and extension seams.

## Product contract

- Desktop and mobile Obsidian plugin reading an Examined Human SQLite database through sql.js.
- `ExaminedHumanDatabase` access is permanently read-only. Approved mutations belong only in `LoggerService`, with transaction staging, conflict checks, and explicit confirmation where required.
- Only Daily imports and reimports create a verified pre-write backup. After a successful Daily import, retention prunes only exact EH-created Daily import backup names. A limit of 0 keeps all Daily backups. A positive whole number keeps that many newest Daily backups. Preserve legacy backups from other operations and unrelated files. Report cleanup failures separately from the verified database write.
- The database path must be relative to the vault root. Node filesystem/process modules are forbidden in runtime plugin code; every import workflow must remain mobile-safe.
- A session title is the engagement's canonical name. Session type is optional; when present, show it only as secondary metadata on sufficiently tall, non-stacked cards and in accessible/details text. Typeless sessions use their engagement type for calendar color.
- Duration is always displayed as `hh:mm`.
- Exercise details are optional read-only metadata from `exercises`, `session_exercises`, and `exercise_sets`; databases without those tables must still render sessions normally. An Exercise Details row can select its same-day owner with `| session: #N` (the numbered Sessions row); legacy rows still default to the sole explicitly typed exercise session, if any.
- Milestone details are optional read-only metadata linked by `engagement_milestones.session_id`; databases without schema version 2 must still render sessions normally.
- Canonical sessions win for dates present in `imported_notes`; otherwise an active `note_sources`/`planned_sessions` projection may supply mutable sessions.
- The plugin natively parses, validates, previews, and imports Schema v1 EH Forms. Active Daily and Medical Forms are imported; Weekly and Budget workflows are retired with historical data and read-only compatibility retained. Calendar uses valid Daily rows and display-only projections from commitments. Python is not a plugin runtime dependency.
- Commitments are canonical database records linked to one or more engagements, optionally recursively. They are defined through confirmed Command Center writes or existing legacy Admin Events; manual confirmations are Daily Form rows. Discrete results are evaluated only during closing-date imports/reimports, and the read layer never rescans historical facts to calculate outcomes. Today and future Daily Forms remain review-only. Inline assessment blocks share the read-only dashboard reports. Native graphical Daily edits modify only exact unimported Markdown rows via LoggerService; imported dates stay read-only for staging. Programmable sidebar defaults require no configuration and always retain navigation.
- Standalone Meals imports are retired. Foods are validated and imported with the complete Daily Form only. Existing finalized legacy Meals components must match before the first complete Daily import; previously ephemeral components may be finalized by a past-date Daily import. Explicit full Daily reimport replaces all daily records, including meals, with no merge; preserve shared catalogs and historical plans, require any legacy Admin Events to be empty, and block ambiguous cross-date dependencies. Dieted/fasted are accepted only as legacy observations, not current Daily Metrics, and omitted values stay NULL. Snacks still contribute to the recorded nutrient totals.
- Engagement Dashboard ranges constrain the session list, milestone timeline, linked transactions. Search covers canonical names and `engagement_aliases`. Keep native totals by `accounts.currency` and the complete selected-period ledger. Converted Net Flow uses dated valuation rates into the configured reference currency and reports missing coverage.
- Engagements may have a nullable parent (no cycles), optional color/emoji and ordinary vault-relative linked note. Aggregate facts without changing ownership and union overlapping recursive session intervals. One-off commitments replace appointments; annual date recurrence is separate from annual aggregates. Virtual planned times are not evidence or staged facts.
- Non-blocking dashboard data-quality warnings may be closed temporarily or hidden persistently per warning type. Preserve Settings recovery and never make import blockers, validation errors, or write confirmations dismissible.
- Financial Dashboard includes unresolved legacy rows in currency-separated flow totals but excludes them from engagement analysis; period net flow is not an account balance. Native Nutrition shows neutral recorded observations; historical nutrition strategy fields remain readable through SQL. Exercise totals use canonical exercise sessions plus canonical sessions with structured exercise rows.
- Treat whole-file sql.js loading as a long-horizon constraint: avoid unbounded history or large embedded content and preserve date indexes.
- Every visible Refresh action must rebuild the database source boundary and refresh all open EH views while preserving outer and nested scroll positions. Keep the shared low-cost file/WAL fingerprint poll and an unconditional authoritative source check every ten minutes for external writers that emit no usable vault event. Compare content signatures and combine overlapping checks; unchanged background checks must be invisible. Background database/note changes show a per-view update notice without rebuilding the screen until the user refreshes. Never read or overwrite main-file bytes while a nonempty SQLite WAL contains uncheckpointed frames.
- Keep `chor` distinct from `chore`: render it gray and tell the user to correct the source data.
- Build artifacts are `main.js`, `manifest.json`, and `styles.css`.
- Keep SQL and row mapping out of the view. Keep formatting and color policy centralized in `events.ts`.
- Close-session visual packing may move displayed endpoints by at most ten minutes. Dense groups retain the exact-start fallback. Concurrent sessions use exact times and divide the full day-column width among active sessions at each boundary.
- Preserve upstream attribution and both copyright lines in `LICENSE`.

## Architecture

- `src/examined-human-database.ts`: file access, sql.js initialization, read-only database lifetime.
- `src/read-models/`: feature-specific read-model entry points plus shared SQL/schema helpers.
- `src/examined-human-query.ts`: small compatibility barrel only; implementations live under read-models/.
- `src/forms/`: shared bounded-form, section, ENTRIES, field, and row primitives.
- `src/logger/`: pure parsing/import logic plus the isolated guarded writer. `src/logger/daily/` separates parsing, parsed records and fact resolution; `src/logger/persistence/` handles transaction integrity.
- `src/events.ts`: session domain model and formatting/color rules.
- `src/calendar/`: calendar viewport, session cards, details, overlap and compact layout.
- `src/daily/`, `src/engagements/`, `src/commitments/`, `src/dashboards/`, `src/medical/`, `src/commands/`: feature-owned views and presentation.
- `src/sidebar/`, `src/reports/`, `src/analytics/`, `src/heatmap/`, `src/refresh/`: shared navigation, embedded reports, rendering and refresh boundaries.
- `src/settings.ts`: database path and session colors.

Keep SQL/data mapping separate from DOM rendering so it remains testable with an in-memory SQLite fixture.

## Verification

Run before handoff:

```bash
npm run check
npm run build
```

Never commit `EH.db`, SQLite journal files, `data.json`, or another user's private session data.

## Tooling and Wax Vault testing

- Python is not a plugin runtime dependency. If a maintenance or validation task explicitly needs Python, use the verified interpreter: `& 'C:\Users\Azimi\Apps\Anaconda\Ins\python.exe' -X utf8 ...`. Do not use `C:\Users\Azimi\Apps\Anaconda\python.exe`; that path does not exist.
- After a major plugin-facing change (for example, UI behavior, imports, refresh behavior, dashboard queries, settings, or data flow), build and deploy the current plugin for the user to test in the Wax Vault: `C:\Users\Azimi\ossaFiles\vaults\ossaWaxVault\.obsidian\plugins\examined-human`.
- A Wax Vault deployment contains only `main.js`, `manifest.json`, and `styles.css`. Preserve fresh settings by never copying `data.json`; never modify `EQH.db`, any SQLite journal/WAL file, or unrelated plugins. Do not commit, tag, or push unless the user explicitly asks.
- Run verification commands separately when diagnosing a failure. A previous combined `npm run check`/build sequence stalled at the lint startup banner, while direct linting later completed normally; give every command a bounded run, report a stall as unverified rather than successful, and continue with separately bounded `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` checks. In the restricted Windows sandbox, esbuild access-denied errors are environmental; rerun the identical build in the permitted environment before treating it as a source failure.

## Project Kanban

The engagement Kanban in Ossa's Obsidian vault is the source of truth. The same-named Markdown board in this checkout is a mirror. Do not edit the repo board directly unless Ossa explicitly asks. Instead, send proposed card changes to Ossa so he can update the vault and run Sync Project Kanban. Conflict reports stay in the vault, not in this checkout.
