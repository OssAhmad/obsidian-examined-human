# Examined Human outside Obsidian

> Historical proposal: the read-only design below predates the writable Android preview. The current app is a quick way to log sessions, transactions, and other daily entries away from your laptop. See the [Android guide](android/README.md) for the current workflow and storage precautions.

**Decision proposal · 15 December 2026 · Plugin 0.10.4 · Reviewed at `044d9ac`**

**Build a read-only companion as a small experiment.** Give it one web interface, a local browser build for laptops and an offline Android package. Let Obsidian remain the place where people log, validate and correct their records. Both products should use the same SQLite schema and TypeScript calculations.

The strongest reason to build this is the experience of opening EH directly on a phone. A person could choose their home screen, check a day, swipe through the Calendar and open a report without opening a vault. The strongest performance opportunity is to open the database **once per snapshot** and keep dashboard queries off the scrolling thread. Both optimizations could also benefit the plugin.

**Test on the phone before porting every screen.** If the only goal is smoother scrolling, measure the plugin alongside the prototype. If a smaller Calendar renderer solves the problem equally well in Obsidian, share that improvement. Continue the separate app if independent access and personalized dashboards justify maintaining a second product.

This is a source review and implementation plan. There are no device timings, memory measurements or verified speedups yet. All proposed tests use synthetic data.

[Code reuse](#what-can-travel-from-the-plugin) · [Dashboards](#dashboard-scope-and-differences) · [Speed and memory](#would-it-be-faster) · [Phone trial](#how-quickly-could-someone-test-it) · [Data safety](#database-safety-and-syncthing) · [Milestones](#implementation-sequence-for-contributors)

## What the first version would do

1. Open a self-contained snapshot of an EH database using the device's file picker. Explain when the file was opened, which dates it covers and which features it supports.
2. Show an overview, daily history and dashboards from the selected snapshot. Keep the distinction between recorded time, unvalidated work and predicted time visible everywhere.
3. Keep working offline. **Open newer snapshot** changes the data. **Close database** clears the session. A screen redraw or period change never implies the file has been reloaded.
4. Remember layout preferences on that device. Start with no persistent copy of the database in the viewer. After a cold restart the user picks the file again. If that friction dominates the trial, prioritize an explicit, revocable Android permission to reopen the chosen snapshot.

I interpret “like Syncthing” as local operation, a browser interface and control over where the file lives. File delivery, dashboard viewing and database editing are separate concerns. The pilot needs no account, cloud, phone-to-laptop network connection after installation, background sync engine or continuously running database server.

## What can travel from the plugin

The repository already has a meaningful boundary between **what a dashboard means** and **how Obsidian displays it**. The first is the expensive knowledge to preserve.

| Evidence at the reviewed revision | Implication |
| --- | --- |
| [Read models](src/read-models/) have 26 TypeScript files and 4,086 lines. [Domain helpers](src/domain/) have 7 files and 275 lines. None directly imports Obsidian. | Start with the existing queries, types, inference and valuation rules. Check each dependency before adding it to a browser bundle. |
| Five dashboard query paths plus overview and inspection have a particularly small dependency set of **17 files and 2,364 lines**. | Finance, Nutrition, Exercise, Medical and the core Engagement report are strong candidates for direct reuse with sql.js. This excludes their screen renderers and additional panels. |
| Of 185 tracked implementation TypeScript files, 56 directly import from Obsidian, including type-only imports. A separate 53-file count finds calls to common Obsidian DOM helpers. The counts overlap. | Budget for new navigation, file access and screen components. Files without a direct import can still depend on the host. |
| [Calendar overlap](src/calendar/overlap.ts), [compact packing](src/calendar/visual-stack.ts), [session formatting and colors](src/events.ts), [heatmap geometry](src/heatmap/calendar.ts) and [date ranges](src/analytics/spec.ts) are separate from the main view classes. | Share the rules that users notice, including full-width time when alone, exact split boundaries, `hh:mm`, canonical titles and color fallback. |
| [ReadingView](src/refresh/reading-view.ts) extends Obsidian's `ItemView`. [DashboardViewBase](src/dashboards/DashboardViewBase.ts) mixes formatting, range state, chart markup and view lifecycle. Even [windowed heatmap rows](src/heatmap/windowed-rows.ts) call `createDiv` and `empty`. | Port the windowing strategy and styles selectively. Use standard DOM components for the viewer. Avoid emulating Obsidian or patching browser prototypes. |

**How to interpret the counts.** These are static counts of tracked `src/**/*.ts` files excluding declaration files, with blank lines and comments included. The DOM scan looked for `createEl`, `createDiv`, `createSpan`, `addClass`, `setText` and `empty`. The 17-file subset comprises `sql`, `values`, `core-schema`, `database-inspection`, `dashboard-overview`, `nutrition`, `finance`, `medical`, `exercise`, `exercise-workload`, `engagement` and `engagement-net-flow` under read models, four domain files (`valuation`, `engagement-hierarchy`, `starter-catalog`, `exercise-muscle-overrides`) and `events.ts`. It overlaps the other counts. These numbers measure source available for reuse. They cannot establish a percentage of engineering work saved.

**A useful surprise.** [The plugin's `knownForms()`](src/main.ts) currently returns an empty list. Automatic vault discovery is retired. A standalone reader can cover much of today's experience without scanning a single Markdown note. Database drafts still matter. The [Daily loader](src/reports/assessment-loaders.ts) assembles more than a single query, and explicitly chosen notes, linked notes and inline Obsidian reports still need the host.

## Dashboard scope and differences

The [navigation registry](src/sidebar/dashboard-navigation.ts) has nine destinations. Eight have useful reading experiences. Command Center is primarily a mutation workflow. The sidebar overview makes a good independent home screen.

| Surface | Reuse and preserve | Work or deliberate limit |
| --- | --- | --- |
| [Overview](src/read-models/dashboard-overview.ts) | Recorded days, engagement count, session count and recorded minutes through today in one aggregate. | Use as the first parity check. Do not count projected time or equate days with sessions to validated days. |
| [Nutrition](src/read-models/nutrition.ts) | Recorded days, food and meal breakdowns, trends and missing coverage. | First complete dashboard. Distinguish missing observations from zero. Keep snacks in totals. |
| [Calendar](src/read-models/calendar.ts) | Session selection, optional details, overlap and compact layout. | First difficult screen. Start with recorded history. Later add labeled SQLite drafts and [commitment projections](src/commitments/projection.ts). Reproduce the extra history and scheduling inputs from [`sessionsBetween`](src/examined-human-database.ts). |
| [Daily Assessment](src/read-models/daily.ts) | Activity inference, prior-day sleep window, meals, valuation and [daily health](src/read-models/medical.ts). | Open a day from Calendar. Start with stored facts and a draft indicator. Full working previews require the [editor overlay](src/logger/daily-direct.ts). Omit entry, import and validation controls. |
| [Engagements](src/read-models/engagement.ts) | Alias search, direct or recursive scope, union of overlapping activity, milestone ownership, complete ledger and dated net flow. | Load [heatmaps](src/read-models/heatmap.ts) and linked commitments separately. Paginate detail without silently truncating totals. Vault links are unavailable. |
| [Finance](src/read-models/finance.ts) | Transfer pairing, prior balances, per-currency flows and missing rate coverage. | Forward the chosen account and reference unit. Match the plugin's `includeLegacyBudget: false`. Never sum only the visible page or treat a period flow as a balance. |
| [Exercise](src/read-models/exercise.ts) | Typed workouts, structured rows, incomplete set coverage and [workload](src/read-models/exercise-workload.ts). | Pass local today as the workload cutoff separately from the selected range end, as [the view](src/dashboards/ExerciseDashboardView.ts) does. Rebuild the interactive muscle display. |
| [Medical](src/read-models/medical.ts) | Existing 50-item report paging, selected report and daily observation counts. | Show missing schema support explicitly. Preserve recorded units and the distinction between unrecorded and explicit absence. Keep sensitive cards off the default home screen. |
| [Commitments](src/read-models/commitment-occurrences.ts) | Stored outcomes, closing dates, lifecycle, streak inheritance and unevaluated SQL cases. | Start with history. Open-period [progress](src/read-models/commitment-progress.ts) can need a [disposable projection](src/read-models/daily-commitment-projection.ts) and a separate SQL worker. Never present omitted provisional evidence as failure. |
| [Command Center](src/commands/CommandCenterView.ts) and custom reports | A future catalog browser can use [catalog queries](src/read-models/command-catalog.ts). | Defer commands, form imports, arbitrary SQL and embedded Markdown. Keep the desktop draft bridge out of the viewer. |

### Three places where numbers could disagree

- **A saved draft can replace the displayed sessions.** Both `querySessions` and `queryDailyAssessment` default to including planning. Pass `includePlanning = false` explicitly for recorded history and bound the end to today. The Calendar then needs separate import receipts and review status. Use [`readStoredDailyDrafts` and `readValidatedDailyDates`](src/logger/daily-direct.ts) as references. Return only status to the interface. A date with stored rows can still have an unvalidated replacement. Show “Saved changes not shown” where appropriate. Flag reopened commitment periods as under review even if an old outcome exists.
- **A snapshot can grow stale while the clock advances.** [Commitment occurrences](src/read-models/commitment-occurrences.ts) can infer a missed closure from an elapsed date with no result. A phone reading Friday's export on Monday must not invent weekend failures. Show stored results only in the first version. Later, anchor inferred status to a trusted snapshot cutoff and label it. File-open time, last session date and last validation date are different facts.
- **The database does not contain every preference.** Match [settings defaults](src/settings-model.ts) and let people confirm week start, sleep boundary, valuation reference, colors and projection hours locally. A different sleep cutoff or reference currency can change a correct answer. Keep calendar dates local and test midnight. Do not copy Obsidian's private settings file.

## Would it be faster?

**Most promising for repeated dashboard changes and busy taps. Uncertain for first open, memory use and scrolling.** The current plugin already does several things right.

| Interaction | What happens today | What to change and measure |
| --- | --- | --- |
| Cold launch | [sql-runtime.ts](src/sql-runtime.ts) initializes WebAssembly once per runtime. [ExaminedHumanDatabase](src/examined-human-database.ts) reads the whole SQLite file and constructs an in-memory database. | Start the viewer directly, load only the first screen and initialize one worker. Include file selection separately in the timing. A warm Obsidian tab could still win. |
| Switch dashboards or ranges | Outside a shared snapshot, each `withDatabase` operation opens and closes its database. [Medical](src/medical/MedicalDashboardView.ts) can separately request a page, a report and observations. | Reuse one open database. For that three-call path, standalone file reads and opens could fall from three to one on first visit, then zero additional opens on later visits. The three queries still cost time. |
| Tap a date or change engagement | [Daily](src/reports/assessment-loaders.ts) and [Engagements](src/engagements/EngagementDashboardView.ts) already group reads. [Explicit refresh](src/main.ts) shares a snapshot across open views. | Expect smaller incremental gains here. Draw the detail shell immediately, load visible sections first and discard replies for a previous date. Avoid refreshing an inactive screen. |
| Scroll a dense week | [TimelineView](src/calendar/TimelineView.ts) starts with 91 days and shifts 28 at a time. [The grid](src/calendar/calendar-grid.ts) mounts nearby cards with a two-day margin and retains four recent columns when possible. | Pure scrolling can be slow even with zero SQL. Compare frame times inside a loaded window and at a window shift separately. Preserve full-width overlaps and real gaps. Try a narrower **data** window only if profiling supports it. |
| Change a long range | Finance and Engagements can materialize full ledgers. Projections may need months beyond the viewport. The [heatmap](src/heatmap/windowed-rows.ts) already mounts nearby weekly rows. | Keep aggregates over the full requested period. Send visible rows in pages, delay offscreen charts and measure SQL, mapping, message transfer and rendering separately. Paging DOM alone cannot fix large query results. |

[sql.js](https://github.com/sql-js/sql.js/) keeps the database in memory. Keeping it warm trades repeated setup for higher idle memory. A worker can keep the interface responsive without reducing total CPU time. [Transferring the input buffer](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers#passing_data_by_transferring_ownership_transferable_objects) avoids one copy between threads. SQLite memory, result objects, charts and any draft scratch databases still count. A second running app alongside Obsidian may increase total device memory.

The existing [analytics limits](src/analytics/types.ts) of 128 MiB input, 5,000 rows and five seconds per query apply to custom analysis. They establish neither a safe phone limit nor a reason to truncate a ledger. If realistic snapshots exceed the phone's memory budget, benchmark file-backed native SQLite on a private snapshot. That requires an adapter for the synchronous prepared statements in [sql.ts](src/read-models/sql.ts) or a different execution layer. Do not send one native bridge message per row.

## One interface, two ways to open it

| Choice | Advantage | Cost and recommendation |
| --- | --- | --- |
| **Local browser build** | Serve only bundled static assets at loopback on the laptop. The [browser file picker](https://developer.mozilla.org/en-US/docs/Web/API/File_API/Using_files_from_web_applications) hands the selected file to local JavaScript. No database upload endpoint. | Fastest development path. Use a dedicated asset directory outside the vault. Someone must start the local launcher. File access after restart varies. |
| **Android package with the same web UI** | Opens independently of the laptop and Obsidian. Bundle HTML, CSS, JS, worker and WASM. | Recommended for regular testing. Start with a thin Android WebView host using [WebViewAssetLoader](https://developer.android.com/develop/ui/views/layout/webapps/load-local-content) and a [file chooser](https://developer.android.com/reference/android/webkit/WebChromeClient). [Capacitor](https://capacitorjs.com/docs/android) is also viable if more native functions are planned. Choose one host. Both need Android build tooling and device testing. |
| **Installable web app (PWA)** | Fits a browser-first distribution model. A manifest and cached application assets can offer home-screen launch and offline use. | [Installability requires an appropriate origin](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable). Plain HTTP on a laptop's LAN address is a poor phone installation plan. Serving trusted code and managing offline updates add work. |
| **Local service with native SQLite** | Can read database pages on demand and support an always-available laptop dashboard. | Consider if memory measurements justify it. Adds a process, API and access controls. The phone's loopback points to the phone. Remote access to the laptop is a separate networked product. |
| **Fully native Android UI** | Direct platform navigation, accessibility and profiling tools. | Highest duplicated UI effort and potential divergence from the web app. Revisit only if the shared UI fails an important device requirement. |

### How quickly could someone test it?

**First phone preview.** Once the browser build exists, use [Chrome USB port forwarding](https://developer.chrome.com/docs/devtools/remote-debugging/local-server) on a trusted development computer to open the local site in Android Chrome. Select a synthetic snapshot on the phone. This tests touch and scrolling without exposing the site on Wi-Fi. It does not test packaged WebView behavior.

**First independent install.** Build a [debug APK](https://developer.android.com/build/building-cmdline#build_apk) and install it on the owner's connected device through Android Studio or ADB. No store release is needed for that trial. Disconnect USB, stop the laptop server, enable airplane mode and reopen a synthetic snapshot. Verify Back, rotation, enlarged text, foreground resume, file replacement, denied access and recovery after process death. Use a properly signed, non-debuggable build before testing sensitive records.

The [manifest](manifest.json) enables Obsidian mobile. [Styles](styles.css) already implement narrow container layouts, touch controls, reduced motion and a mobile heatmap. [Daily](src/daily/DailyAssessmentReport.ts) and Calendar use separate mobile dimensions. The repository has **no Android build project**. No Java or ADB executable was found on the review shell's PATH, and the conventional SDK and Studio locations were absent. Allow for setup or a separate Android build machine. Device model, Android version, WebView version and available memory remain unverified.

### Shared code and customization

Keep the first experiment in this repository with a separate web entry and output directory. The [existing build](esbuild.config.mjs) targets an Obsidian CommonJS plugin with host imports. Do not load its `main.js` in a browser. Import feature modules directly and share fixtures. Avoid moving the entire source tree or copying SQL into a second repository.

1. **File selection** supplies one bounded snapshot. The database worker owns the bytes and one query-only connection. The interface sends named requests such as overview, nutrition by range or calendar by date. It never receives a database handle.
2. **Worker lifecycle** borrows request IDs, serialization, timeout and replacement behavior from [AnalyticsClient](src/analytics/client.ts). Its [existing worker](src/analytics/worker.ts) accepts analytical SQL. Give normal screens a separate typed protocol built around existing read models. Reject stale replies by snapshot and selection. Coalesce obsolete range changes before execution. Release the worker on close.
3. **Presentation** renders a single-column phone view and a wider laptop grid using the same results. Keep only a small bounded cache keyed by snapshot, dashboard, date range, relevant preferences and local day. Rollover invalidates time-dependent views. Never let a cached card from one database appear over another.
4. **Personalization** starts with a small catalog of cards. Users can pin, hide and reorder them, choose the launch screen, set per-card periods and select compact or large type. Offer buttons as well as dragging. An example phone home screen could show today's recorded time, gaps in that record and a seven-day nutrition trend. Compute gaps from the union of actual intervals, never from summed session durations or projected blocks. Label them as gaps in the snapshot when drafts or newer data could exist. On a laptop show Calendar beside Daily detail. Load visible cards first and share identical queries.

The [sidebar configuration](src/sidebar/config.ts) already describes bounded sections and the [analytics specification](src/analytics/spec.ts) handles dates and visualizations. Reuse those ideas for a versioned layout stored outside SQLite. Save layout and display preferences only. Defer user-defined SQL to a separately bounded worker if users actually need it. Keep data-quality warnings and incomplete coverage visible.

## Database safety and Syncthing

**The pilot should accept a finished export.** A picker that grants access to one file cannot establish what is in its sibling SQLite journal or write-ahead log. A valid-looking main file can miss committed work. A successful integrity check cannot prove freshness.

1. **Produce consistent snapshots.** Start with [the official schema](migrations/000_create_schema_v1.sql) and [fixture factory](test-support/database.mjs). Before personal use, provide a deliberate export that coordinates with the writer and reuses the [EH source guards](src/examined-human-database.ts). Refuse active writes, uncheckpointed WAL, unresolved journals or source changes. An alternative for a SQLite-aware producer is the [online backup API](https://sqlite.org/backup.html). Never copy a live main file on its own or delete sidecars. See [SQLite WAL](https://www.sqlite.org/wal.html) and [safe copies](https://www.sqlite.org/howtocorrupt.html). Keep exports separate from EH's Daily backup retention.
2. **Make freshness explicit.** For automatic delivery, publish a completed, versioned snapshot and a small manifest with export time, byte count and SHA-256. Accept the pair only when it matches, regardless of arrival order. Reject a partial transfer or an unexpected rollback. A checksum detects mismatches but cannot authenticate an untrusted sender. A manually selected file without trustworthy metadata should say “Export time unknown.”
3. **Validate once on open.** Bound input size before allocating, reject non-SQLite files, enable [query-only mode](https://sqlite.org/pragma.html#pragma_query_only) and run [inspection](src/read-models/database-inspection.ts). Check the [four core tables](src/read-models/core-schema.ts) and each optional feature's columns. Schema v1 has additive upgrades and draft tables can be created on demand. A missing Medical extension must leave Calendar usable. Never run migrations, repair commands or the writer in the viewer.
4. **Minimize exposure.** Give the viewer read access only to the selection through the [Android document picker](https://developer.android.com/training/data-storage/shared/documents-files). Bundle dependencies locally, block remote content and network egress, restrict [WebView bridges](https://developer.android.com/privacy-and-security/risks/insecure-webview-native-bridges), render database strings as text and apply [SQLite input precautions](https://sqlite.org/security.html). Exclude records from logs, telemetry, browser caches and [Android backups](https://developer.android.com/identity/data/autobackup). A full snapshot still contains medical, financial and draft data even when those panels are hidden.
5. **Leave sync optional.** A later experiment can use existing [Syncthing folder modes](https://docs.syncthing.net/users/foldertypes.html) with a dedicated send-only export folder and receive-only destination. Keep the viewer out of the live vault. Offer an update notice, preserve the current view until accepted and restore the selected day after replacement. Never merge conflict files or write back through sync. One-way exports also need a retention and deletion policy of their own.

## Implementation sequence for contributors

These are proposed milestones. For one developer familiar with EH, budget roughly **2–4 focused days** for a browser preview with overview and Nutrition, then **1–3 additional days** for the first offline Android package once tooling is available. These are planning estimates for a synthetic demo. Calendar, full dashboard parity, personal-data hardening and distribution are separate work. Re-estimate after the first real device trace.

| Order | Deliverable | Acceptance criterion |
| --- | --- | --- |
| 1 | Separate browser entry, worker, snapshot picker, overview and Nutrition | Open a fixture offline. Match the plugin's numerical results and missing-data states for identical ranges. Prove no runtime Obsidian, Node filesystem, MCP or guarded writer dependency enters the viewer. |
| 2 | Android test APK from the same web assets | Install, disconnect, open, change range, close and reopen on a physical phone. Verify no external requests, no source modification and no residual rows after closing or changing databases. |
| 3 | Recorded Calendar and read-only Daily detail | Demonstrate a dense week, a genuine gap, a day with a draft, a boundary crossing and rapid date changes. Compare with the plugin before porting other screens. |
| 4 | Safe export and a personal trial | Reject incomplete, inconsistent or unsupported snapshots with actionable messages. Prove an interrupted replacement cannot mix generations. A safe export and a release-signed trial build precede any private data. |
| 5 | Personalized home, Engagements, Finance, Exercise and Medical | One dashboard at a time, with comparison fixtures. Preserve full totals, missing coverage and touch navigation. Share fixes in the original read models. |
| 6 | Commitment history, optional draft previews and projections | Verify stored versus inferred outcomes and reopened days. Add provisional evidence only when it matches the plugin and fits the memory budget. Decide separately on custom analysis and automatic snapshot delivery. |

Keep the plugin's release assets separate. Preserve the [license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md) in both distributions. Keep [LoggerService](src/logger/service.ts) as the sole approved mutation boundary. Adding edits or two-way sync would require a new design review covering conflicts, validation and backup semantics.

### How to decide whether to continue

Run the plugin and companion on the **same phone**, with identical synthetic records, clock, settings, ranges, draft mode and projections. Repeat on the laptop. Start with a small fixture, a multi-year fixture and a dense stress week. Record file size, row counts, device, WebView version and build revision. Keep user data and raw SQL results out of the report.

| Measure | Procedure and proposed decision rule |
| --- | --- |
| Correctness | Compare normalized results against [domain dashboards](src/read-models/domain-dashboards.test.mjs), [Engagements](src/read-models/engagement.test.mjs), [Calendar layout](src/calendar/session-layout.test.mjs), [heatmaps](src/read-models/heatmap.test.mjs) and [commitment progress](src/read-models/commitment-progress.test.mjs). Any unexplained discrepancy in supported features blocks expansion. |
| Launch and taps | Record five cold launches and at least 30 warm switches per scenario. Separate time spent choosing the file, loading bytes, opening SQLite, computing results and painting. Report cold median and warm median/p95. Aim for visible tap feedback within 100 ms and at least 25% lower p95 time to useful content on the slowest frequent action. |
| Scrolling | Replay the same dense pan within the loaded range, across an edge and back from Daily detail. Count missed frame deadlines at the device's actual refresh rate and stalls over 100 ms. Target fewer missed frames and no repeated long freezes. Record SQL calls during the loaded pan. |
| Memory and resilience | Compare idle, peak and post-close process memory including worker/WebView processes. Repeat 20 route and snapshot changes, then background and resume. Reject steadily growing retained memory, process deaths or stale data. If memory is the blocker, compare native reads before adding caches. |

These thresholds are proposed product goals. Record actual results beside them in a follow-up PR, including regressions. **The next decision is whether the phone experience earns the cost of a separate app.** The first milestone should make that decision cheaper, while keeping EH's calculations useful in both places.
