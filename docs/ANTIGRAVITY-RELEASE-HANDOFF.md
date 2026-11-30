# Examined Human — Community review and performance handoff

**Date:** 2026-11-30  
**Audience:** AntiGravity / next engineering agent  
**Scope:** Finish the release-readiness review with evidence. Do not implement unrelated features.

## 1. Start here

Read AGENTS.md, docs/ARCHITECTURE.md, docs/COMMUNITY-REVIEW.md, docs/RELEASING.md and DEVELOPMENT.md; inspect Git status and preserve every existing change. The checkout contains unreleased 0.9.9 work even though manifest/package version is still 0.9.8. Do not infer a public release from the local build.

The owner's public listing is [Examined Human](https://community.obsidian.md/plugins/examined-human). Open the Scorecard tab in a live browser (the static listing snapshot may be stale). The owner can sign in and claim/manage the entry if required. Do not change ownership, publish, contact anyone, or request an external review on the owner's behalf without explicit authorization.

The code must retain:
- Desktop and mobile support, vault-relative paths, no runtime Node filesystem/process access.
- Read-only dashboard queries. LoggerService alone handles authorized writes with backups, transaction integrity, checksum/conflict/WAL checks, explicit confirmation. Do not weaken the isolated analytical worker or raw SQL read-only boundary.
- Strict past-date Daily imports, complete replacement semantics, forgiving valid-row previews and visible blockers. No migration, personal data inspection, note edits or live database mutation for this audit.
- The full 365/366-day heatmap, 100×52-week heatmap, first day of week, birthday alignment, selected range and marker colors, stored commitment outcomes, and preserved scroll position.
- MIT LICENSE and both copyright lines. Existing user changes must survive.

## 2. Live scorecard baseline (observed in Zen, 30 November 2026)

The public scorecard said **Health: Excellent**, **Review: Risks**, on released version **0.9.8**. The scorecard describes itself as work in progress. It reported 608 issues, comprising 604 warnings and 4 other observations. This is not a claim of 608 exploitable vulnerabilities.

| Finding from published scan | Count | Priority / action |
| --- | ---: | --- |
| Unsafe member access | 231 | P1: rerun on current typed source; strengthen actual boundaries |
| Unsafe call | 167 | P1 |
| Unsafe assignment | 130 | P1 |
| Unsafe argument | 43 | P1 |
| Unsafe return | 19 | P1 |
| CSS important overrides | 8 | P2: audit theme selectors and specificity |
| Duplicate max-height declarations | 2 | P2: check deliberate responsive fallbacks |
| Partial support: CSS display contents | 1 | P2: compatibility/a11y review |
| Partial support: multicolumn | 1 | P2: examine which selector was flagged; grid column-gap isn't multicolumn layout |
| Duplicate background declaration | 1 | P2: confirm fallback, not a contradiction |
| Rebuilt output differs from released main.js | 1 | **P0: release provenance / deterministic build** |
| Missing GitHub artifact attestations for released assets | 2 | P1: attested CI artifact production |
| Vault enumeration | 1 | P1: justify/narrow file access and disclose |
| Clipboard access | 1 | P1: verify explicit copy-only use and disclose |

Other disclosure/pass categories observed: four passes (vault read, vault write, no dependency vulnerabilities found, no obfuscation detected); six disclosures (number of network request calls, unrecognized WASM references, exported WASM linear memory, malware scan unavailable, network scan unavailable, build verification unavailable). A missing scan is unknown, not a pass. The scorecard's hygiene section also says contributing guide missing.

Record a fresh scorecard screenshot and actual release/version before comparing results. Don't conflate scan findings against 0.9.8 with current source.

## 3. Already addressed locally in this pass

- Added all five TypeScript ESLint no-unsafe rules to the real lint gate. Before the change, an explicit run of those rules across 148 current TypeScript lint targets produced **0 errors and 0 warnings**. Reconfirm after every edit. This is not a public scanner rerun; investigate any discrepancies with the actual branch preview rather than introducing broad suppressions.
- Added CONTRIBUTING.md and README access/privacy information: vault discovery, staged/confirmed writes, explicit copy buttons, locally supplied bundled SQL.js WASM, no intentional remote services.
- Windowed weekly heatmap rendering: 100 row placeholders maintain responsive scroll geometry; an IntersectionObserver mounts nearby cell buttons and removes distant ones; focused cells survive until focus moves; arrow navigation can materialize a new row. Observers are released on mode change, dashboard redraw/unload, and collapsed commitment details. Older unsupported webviews use the full rendering fallback.
- Stream engagement heatmap session rows instead of first materializing a session-row array; aggregate only dates with observations; preserve overlapping recursive interval union. Commitment heatmap skips out-of-lifetime cells and reuses equivalent status values. The WASM initialization copy happens once.
- CSS and mobile toolbar fixes (30 Nov 2026): replaced `display: contents` on `.examined-human-toolbar-warning-host` with normal flex layout, replaced `column-gap`/`row-gap` on `.examined-human-event` with `gap`, moved `color-mix()` and `100dvh` overrides into `@supports` while keeping fallbacks, prevented `.examined-human-toolbar` flex-shrinking/stacking behind sticky calendar headers on narrow screens (`EH-0035`), and reduced `!important` declarations in `styles.css` from 14 to 1 via scoped specificity (retaining only the documented modal textarea override).
- Offline WASM & clipboard hardening (30 Nov 2026): added `.catch()` handling to `DailyAssessmentView` clipboard copy, configured `locateFile: () => ''` alongside local `wasmBinary` in `src/sql-runtime.ts` and `src/analytics/worker.ts`, and added offline `fetch`/`XMLHttpRequest` assertions to `scripts/verify-analytics-worker.mjs`.
- Reproducible build & CI attestation scaffolding (30 Nov 2026): normalized embedded `.sql` and `THIRD_PARTY_NOTICES.md` line endings in `esbuild.config.mjs`, added pinned read-only `.github/workflows/ci.yml` and `.github/workflows/release-artifacts.yml` (with `actions/attest-build-provenance` and exact 3-artifact upload), and updated `docs/RELEASING.md`. Hosted CI execution, attestation generation, fork-permission evidence, and physical mobile profiling remain pending.
- No physical mobile memory/CPU benchmark or milestone virtualization is complete. Do not claim otherwise.

### Local reproduction

PowerShell, from the repo:

    npm ci
    npm run lint
    npm run typecheck
    npm test
    npm run build
    node scripts/check-release.mjs
    node scripts/verify-analytics-worker.mjs
    git diff --check

Use npm ci in an isolated clean checkout when checking release reproducibility; do not disrupt an active collaborator's node_modules. The installed ESLint and tsconfig already exercise the five directory-style rules. Compare the exact rule IDs and compiler options if the remote branch preview still reports problems. Do not turn those rules off or cast arbitrary data to trusted types simply to achieve a green score. Validate untrusted YAML, SQLite results, file metadata and external values at their actual typed boundary.

## 4. P0: Public release integrity (do before publication)

Official guide: [Manage your plugin or theme](https://docs.obsidian.md/community-directory/manage-entry). The directory compares release assets and rebuilt source; a local build alone does not clear the published result.

1. Ask owner which release/tag SHA was actually used for 0.9.8. Compare the manifest/package/lockfile/versions.json at that tag to released assets. Don't replace old assets silently.
2. Build exact tagged code in two independent clean checkouts using the committed lockfile, pinned Node version, npm ci and npm run build. Capture SHA-256 of main.js, manifest.json, styles.css. Use only synthetic fixtures and no vault contents. Inspect deterministic differences if hashes diverge: generated source paths, embedded SQL files/line endings, banner/license text, esbuild and Node versions, worker/WASM packaging. Normalize only inputs where semantically safe. Do not hash or package personal files.
3. For the future release, add a GitHub Actions workflow that runs lint/typecheck/tests/build from the selected versioned commit/tag, validates matching version and assets, and uploads the *exact same three* verified files as artifacts. Pin actions to verified trusted revisions, minimize permissions, use read-only repository access and job-scoped id-token/attestation permissions. Keep publishing a separate explicit owner-approved action. Do not add untrusted secrets or any personal DB to the workflow.
4. Generate build provenance for the three exact artifacts via the official [GitHub artifact attestation guide](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations). Verify the attestation and hashes of the actual release assets. A workflow file existing locally is not an attestation; only the executed hosted build can produce one.
5. Before release, let the owner run the Community management **Review branch / Run preview scan** against the reviewed branch/tag/SHA. Resolve genuine blocking errors; document warranted warnings. After explicit owner publication, Check for new releases / Request review if necessary, and verify the updated public scorecard. Keep the old published entry separate from the new scan.

Acceptance: source tag, build provenance, and release assets agree byte-for-byte. No unexplained mismatched build. No claim about scanner score until a new scan is observed.

## 5. P0: Fork policy — owner decision and evidence

The README explicitly attributes [seonggoos/obsidian-schedule-calendar](https://github.com/seonggoos/obsidian-schedule-calendar) as the source of the original calendar scaffold. MIT license and attribution are necessary but do NOT establish the separate [Obsidian developer fork policy](https://docs.obsidian.md/community-directory/developer-policies).

- Public searches in this pass did not yield a verifiable author approval. This is **not** proof that approval does not exist. Ask the owner for the original publicly verifiable permission (issue, PR comment or other public record) and confirm it covers EH. Link it in the developer documentation and credit the author as contributor on the directory if not already done.
- If permission is absent, the owner should contact the original author and obtain publicly verifiable explicit approval. Do not send an issue/message for the owner unasked. The alternative unreachable-maintainer exception requires evidence of at least six months without updates, documented contact after that period and a 30-day public response window; check these conditions from actual dates, do not assume them.
- Do not solve this by removing attribution or labeling the same inherited code as a fresh project. If neither criterion is satisfied, escalate to the owner/Obsidian for the legitimate path forward. Do not claim listing approval or compliance on the strength of the current public listing.

Acceptance: a verifiable approval/exception and contributor attribution are recorded, or an explicit owner-resolved blocker remains. EH-0037 remains open until then.

## 6. P1: Network/WASM/access scan evidence

Review authored TypeScript and build inputs; inspect flagged source locations from the branch preview. Verify that sql-runtime.ts imports sql-wasm.wasm and supplies bytes to initSqlJs, analytics/client.ts bundles a blob-based isolated worker and transfers the embedded WASM/snapshot to it, and analytics/worker.ts supplies bytes, closes old DB snapshots, and runs read-only queries. Third-party SQL.js may contain generic network-capable fallback code, but do not assume that explains every flagged call. Capture an offline launch and ordinary read-only workflow showing no attempted external network traffic; if any actual external request exists, identify and remove unnecessary use or disclose justified use. No telemetry or remote database access is needed.

WASM is a SQLite execution dependency. Exported linear memory is normal for this runtime; document provenance and version/licenses, keep browser build working offline, verify the local binary and worker smoke test. Do not hide the binary or obfuscate the bundle to silence tooling. No real vault data in screenshots, logs or external services.

Check vault enumeration in form discovery: keep cached metadata/path lists, respect opted-in form markers and Journal folder scope, avoid reading unrelated Markdown; never sacrifice discovery semantics simply to suppress a permission disclosure. Clipboard should only perform user-clicked explicit writes of displayed diagnostics/configuration; confirm errors are handled and no automatic reads occur. Read and write disclosures are inherent to EH's approved workflows and should be transparent.

No-vulnerability result applies only to scanned version. Review locked dependency changes through standard maintenance; prioritize real issues, avoid blind upgrades. Keep THIRD_PARTY_NOTICES.md current and preserve the LICENSE.

## 7. P2: CSS and mobile compatibility

- Locate the current style blocks behind each remote finding. The old release's duplicate background declaration and max-height pairs may be intentional fallbacks for color-mix and dvh. Move conditional overrides into @supports if warranted, retain fallback behavior and verify on mobile.
- Audit important declarations individually against the actual theme's button/view rules; replace with appropriately scoped specificity or Obsidian CSS variables only where resulting style stays correct. Do not remove all important rules blindly. Check default light/dark theme and the owner's theme.
- Identify the Calendar warning-host display: contents usage and ensure a replacement wrapper does not affect toolbar overflow/spacing, narrow phone widths or accessibility. The scanner's multicolumn detection could be a grid column-gap false positive; inspect actual source locations rather than changing every column gap. Confirm actual minimum supported app/browser, not just the scan's generic baseline.
- Use no undeclared compatibility assumptions. Export a before/after screenshot and acceptance tests for actual controls.

## 8. P1 performance follow-up (EH-0158)

The reported lag concerns very large milestone timelines and the 100-year weekly heatmap. RAM pressure is a hypothesis. Do not claim device improvement without measuring.

Build a **synthetic disposable database** with thousands of dated milestones, multiple same-day milestones, owner sessions, long notes and measurements, 5–10 years of sessions and multiple commitments. Profile both a typical and stress fixture on mobile and desktop. Measure time to interactive, scroll jank, retained DOM elements, memory/heap, file-size and query/SQLite allocation costs. Capture baseline, after-change, and after closing/reopening several views. Do not use or print the owner's private DB.

Current weekly heatmap has 5,200 logical cells, but windowed renderer should keep materially fewer live buttons (viewport-dependent). Test real browser scroll to first/current/last row, switch modes, custom year selection, birthday aligned weeks, configured first day, current/period/deadline/start/target/completion marker precedence, click/keyboard selection and refresh/scroll retention. Test many expanded commitment cards and collapse/filter/unload them; ensure observers cannot retain detached grids. Existing windowed-rows tests simulate visibility and disposal; test real layout as well.

Remaining highest-value optimizations:
1. **Large milestone timelines**: src/engagements/engagement-panels.ts eagerly constructs each date node and tag; src/read-models/engagement.ts eagerly joins measurements. Profile. Prefer windowed horizontal timeline with stable endpoint/date geometry or bounded pages for unusually large datasets with a clear count, keeping all milestones accessible and click details intact. Fetch large note/measurement payload lazily by stable milestone ID, within the report source/version boundary. Preserve range and recursive scope, ownership, chronological order, undated compatibility and no writes. Include many milestones on one day.
2. Sessions and financial ledger render every row in scroll boxes; commitment occurrence history also creates all selected rows upon expand. Consider shared bounded list paging/virtualization, preserving sort/group/filter, totals and date ranges. Do not indiscriminately truncate records or change calculations.
3. src/examined-human-database.ts loads SQL.js whole-file bytes per read model. Profile simultaneous dashboard/heatmap queries, duplicate byte copies, JS/WASM heap retention and analytics worker lifetime. Coalesce only safe overlapping read snapshots or serialize/batch as warranted; retain source freshness, checksum, WAL boundary, read-only separation and explicit refresh. Never keep an unbounded database cache or pool of entire SQLite copies; close all DB handles and terminate workers as appropriate.
4. If many heatmaps are expanded a 100-year logical status map is still generated; optimize bounded aggregates against actual stored outcomes without re-evaluating historical evidence, preserve every status. Measure before adopting further complexity.

Acceptance: actual measurements show improvements on a representative phone, no sustained growth on view cycling, no date/marker/status/scroll regressions, no dropped facts.

## 9. Handoff boundaries

- Do not deploy to main vault, modify vault settings, migrate a database, commit, tag, push, publish or contact original author without explicit authorization.
- Standard gates must all pass. If a combined gate stalls run each separately; report unresolved failures honestly. Test generated release assets plus mobile smoke test before calling the work release-ready. The owner can separately authorize copying only the three built artifacts into WaxVault.
- Update EH-0037 and EH-0158 with actual evidence and unresolved findings, not an unconditional completion. The scorecard may present documented necessary capabilities as disclosures even after legitimate fixes.
- Report the new scan version, exact counts and dispositions, deterministic hashes/attestation verification, device observations, and remaining decisions.

The previous public rating is a baseline, not the objective in itself. Do the work necessary to make the real plugin safe, reproducible, transparent and efficient rather than gaming scanner heuristics.
