# Community plugin readiness review

Review date: 2026-11-30. Scope: the local Examined Human working tree, not approval or a submission from the Community directory.

## Primary guidance

- [Developer policies](https://docs.obsidian.md/community-directory/developer-policies)
- [Submission requirements for plugins](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins)
- [Plugin manifest](https://docs.obsidian.md/Reference/Manifest)
- [Plugin release/submission](https://docs.obsidian.md/Plugins/Releasing/Submit%20your%20plugin)
- [Official plugin lint rules](https://github.com/obsidianmd/eslint-plugin)

EH already has [a Community directory listing](https://community.obsidian.md/plugins/examined-human). This review does not imply approval of changes not yet published.

| Area | Local evidence / disposition |
| --- | --- |
| Installation and metadata | The manifest ID and name identify EH, minimum app version is 1.8.7, desktop-only is false, and the description now concisely describes actions. Preserve the dedication in README. Match release version, versions.json and artifacts before publishing. |
| Mobile runtime | Plugin TypeScript has no direct Node filesystem/process or Electron imports. Obsidian vault APIs, browser APIs, SQL.js and a bundled browser worker are used. Build/release tooling uses Node only outside plugin runtime. Actual mobile-device smoke testing is still needed. |
| Network, tracking, paid services | No remote request API or telemetry calls were found in the plugin TypeScript search; README explains local data and no account/cloud requirement. There is no self-update mechanism. Source and dependencies are available. |
| Data and vault access | Database access is vault-relative. The read model is read-only; durable imports are guarded and confirmed through LoggerService, with backups, conflict checks and WAL safeguards. Existing binary DB/backups use the adapter intentionally. Shared staged Markdown replacements now use Vault.process with a final exact-source comparison to close the read/modify gap. |
| User experience and API | Official Obsidian ESLint rules are installed and used by npm run lint; sentence-case checking is explicitly disabled for established labels/proper names. Timers in the plugin are registered for cleanup; view and report refresh use their existing lifecycle. Review additional scorecard recommendations before submission rather than assuming lint is sufficient. |
| Third-party attribution | MIT LICENSE preserves both upstream and EH copyright lines. Source dependencies have notices in THIRD_PARTY_NOTICES.md; the build embeds these notices. README identifies the original project. |
| Release contents | Only main.js, manifest.json and styles.css are installation artifacts. Database, journals and user data.json must never be released. The existing repo tracks the compiled build for its test/release workflow; keeping generated files out of source control is a maintainability recommendation to consider separately, not a reason to silently remove artifacts now. |

## Reproduce the TypeScript checks locally

From a clean checkout with Node 22.18.0 or a newer supported version:

```sh
npm ci
npm run preflight
```

The same `preflight` command runs in PR, push, and release-artifact CI. It runs the project's ESLint policy, strict TypeScript compilation, automated tests, an independent type-safety pass, and the production build and artifact checks. `npm run scorecard:types` reruns just the independent type checks and prints a count for member access, call, assignment, argument, and return. It uses the project TypeScript file set and lockfile, ignores project ESLint overrides and inline disable comments, and fails on diagnostics or missing coverage. The project keeps the build target unchanged; TypeScript's bundler resolution and explicit DOM/ES2022 API declarations match module and platform types used by the source.

Historical report: the hosted 0.9.8 scan flagged hundreds of type-safety findings. The December 9 reproduction on current source and the npm lockfile found zero across the five families; the normal project lint had only two unrelated popup timer warnings. Strict compilation also passed while checking dependencies' declaration files. This is a local reproduction of the finding families, not proof that the hosted scanner runs the same version or source. When the local and hosted results differ, compare the scanned Git SHA, dependency lockfile, Node/TypeScript versions, and module resolution before adding a suppression. Worker responses and requests are now validated at their external type boundary instead of trusting message payloads.

Use [Review branch](https://docs.obsidian.md/community-directory/manage-entry) to preview the exact candidate commit in the directory. Recheck the published version's live Scorecard after release. Public evidence of upstream permission or an applicable documented exception is a separate manual release check.

## Owner release checklist / remaining checks

- Confirm that the existing fork has publicly verifiable original-author permission as required by the current developer policy, or that the documented unreachable-maintainer exception applies. Preserved MIT attribution is not proof of the separate Community-directory fork requirement; a prior listing does not establish that evidence was checked in this pass. No new author contact or public submission was made.
- Recheck the live directory scorecard and resolve any new mandatory findings. Local ESLint/build results are not a live scorecard or acceptance.
- On mobile hardware, smoke-test fresh installation, settings, calendar toolbar, form discovery, strict import confirmation and report rendering. EH-0158 separately tracks profiling of very large milestone lists and the 100-year weekly grid.
- Before publishing a new version, follow [RELEASING.md](RELEASING.md), including the matching version and release attachments. Do not publish private vault artifacts. Build, commit, tag, and publishing are distinct actions.

No live database, external account, or directory entry is changed by this audit.

## Live scorecard follow-up (30 November 2026)

The live Zen browser scorecard for published 0.9.8 reported Health: Excellent and Review: Risks (608 findings). See [AntiGravity release handoff](ANTIGRAVITY-RELEASE-HANDOFF.md) for the exact finding categories, release integrity, fork approval, access disclosures, and performance work. The current source passed all five no-unsafe ESLint checks in an explicit run before the new permanent lint rules were added. This is not a rescan of the published version. Added CONTRIBUTING.md and README access/privacy disclosures. Upstream written permission has not been publicly verified; EH-0037 remains open. No hosted release scan, artifact attestation or publication occurred.

Local community-review updates on 30 November 2026:
- CSS & mobile compatibility (`styles.css`, `src/calendar/session-element.ts`): replaced `display: contents` on `.examined-human-toolbar-warning-host` with standard flex layout, replaced `column-gap`/`row-gap` on `.examined-human-event` with `gap`, moved `color-mix()` and `100dvh` duplicate overrides into `@supports` blocks while keeping fallbacks, fixed Calendar toolbar flex-shrinking/z-index wrapping on narrow screens (`EH-0035`), and replaced 13 unnecessary `!important` overrides with scoped selectors (retaining only the documented modal textarea override).
- Runtime & clipboard boundaries (`src/daily/DailyAssessmentView.ts`, `src/sql-runtime.ts`, `src/analytics/worker.ts`, `scripts/verify-analytics-worker.mjs`): added explicit `.catch(...)` error handling on logger clipboard writes, passed `locateFile: () => ''` alongside local `wasmBinary` in both main and worker SQL.js loaders, and added offline `fetch`/`XMLHttpRequest` guards to the worker smoke test.
- Release provenance & deterministic build (`esbuild.config.mjs`, `.github/workflows/ci.yml`, `.github/workflows/release-artifacts.yml`, `docs/RELEASING.md`): normalized embedded `.sql` and third-party notice line endings (`\r\n` -> `\n`) for cross-OS reproducibility, and added pinned, least-privilege GitHub Actions workflows for verification, artifact upload, and `actions/attest-build-provenance` (hosted execution happens only when pushed/run on GitHub).
