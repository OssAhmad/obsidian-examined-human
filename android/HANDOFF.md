# Android coach and streaks: handoff (2026-12-17)

Goal: "Duolingo for everything". Engagements and commitments get streaks, home-screen widgets, a few intentional nudges, and Stoic coach characters who can later be backed by an LLM.

## 0.2.5: the coach does things for you

Branch `android-coach-agent` (on top of `android-overhaul`). Not yet committed or proposed; the owner tests it first.

- **Typing coach.** The coach's panel has a message box. One agent (`src/agent/`, no dependencies) turns messages into draft rows, opened screens and answers through 16 typed tools. Sure entries are saved at once with Undo; guesses, removals and catalog changes wait on cards. Plain navigation and undo run without a model. Full catalog: `docs/COACH-AGENT.md`.
- **Setup lives only in Settings → Coach** (`web/coach-settings.ts`): provider, model, address, key, Fast replies, Strict tool schemas (DeepSeek), Let the coach read my records, Send my catalog names, Let the coach build Custom dashboards, and extra JSON. No other screen has setup UI.
- **Keys** (`kotlin/.../CoachAgent.kt`): entered in a native dialog, sealed with a non-exportable Keystore AES-GCM key bound to the provider's https origin, attached natively, never visible to the page. Requests: POST only, no redirects, 15 s connect and 90 s read timeouts, SSE relayed by stream id over the message port. The WebView stays offline.
- **Quick capture:** the Quick log widget (`QuickLogWidget` in `Widgets.kt`), a dynamic **Log with coach** shortcut, and a **Tell the coach** share target. Shared text is placed in the message box, unsent. Routes `coach` and `share:<text>`.
- **Custom dashboards** (`web/custom-dashboards.ts`): paste `eh-analysis` code and see it rendered by the plugin's own renderer (`src/analytics/render.ts`, made portable). The code lasts for the app session. **Save as note…** writes Markdown next to the database (never overwriting) or anywhere through the system picker. The chart code loads lazily as `analysis.js`.
- **The same coach in Obsidian** (`src/coach/`), as a side panel with settings in the plugin tab.
- New host actions: `agent-state`, `agent-key`, `agent-forget`, `agent-send`, `agent-cancel`, `note-save`, `note-save-as`. New permission: `INTERNET` (coach only).

Status: preview 0.2.0 is built, signed and checked on the Pixel_8 emulator (Android 16, API 36), in both the debug (QA) and the signed release build. The work is on the branch `android-overhaul`, proposed to `OssAhmad/obsidian-examined-human` as a pull request.

A second pass made the rest of the app match the Practice screen and made saving fast: Daily Assessment is the home again, the coach became a floating button, the Calendar was rebuilt, and buttons, pickers and redraws were reworked. See "Speed, Daily home, Calendar and controls" below.

## What is built

**Build system.** The Android shell builds with Gradle: the 9.9.4 wrapper, AGP 9.5.3 with built-in Kotlin, the Compose compiler plugin 2.5.0 and Glance 1.2.0. The shared TypeScript engine and WebView UI are unchanged. `web-build.mjs` runs as a Gradle task and also generates the coach and lamp VectorDrawables (`build/generated-res`) and `coach-lines.json`. `build.ps1` runs the storage tests, the Android typecheck and the web tests, then `gradlew assembleRelease` with the DPAPI-protected preview key, and verifies the signature, permissions and SHA-256.

**Practice screen** ("Streaks and guides"), opened from the coach button or the sidebar:
- the coach medallion with a typewriter speech bubble;
- the examined-days streak as a Roman oil lamp, with count-up, a "best" figure and a seven-day strip of lamps;
- **Examine today**, or **Examine yesterday** while a missed day can still be saved;
- commitment streak cards with progress rings;
- the coach picker and an entry to Nudges;
- a laurel celebration, bigger at milestones.

Files: `web/practice*.ts`, `web/coach-view.ts`, `web/practice.css`. Every animation collapses to its final state under reduced motion.

**Four coaches.**

| Coach | Title | Accent |
|---|---|---|
| Marcus Aurelius | The Emperor | purple |
| Seneca | The Statesman | red |
| Epictetus | The Teacher | gold |
| Porcia Catonis | The Steadfast | teal |

- Art lives only in `web/coach-art.ts`: five moods per coach, inline SVG in the app and compiled to Android drawables.
- Lines are original writing in `web/coach-lines.ts`: 11 situations per coach, picked by an FNV-1a hash so the app, widget and notification say the same line that day.
- Each coach has a `persona` string for a future LLM coach. Porcia's tells the model never to refer to her death or injury.

**Widgets** (`kotlin/.../Widgets.kt`, Glance):
- **Coach:** sized from the real cell size. Small shows a lamp tile; medium shows the coach with a speech bubble; large adds the week of lamps and the top streaks.
- **Streak board:** every streak with what is due today.
- Both refresh when the app publishes a snapshot or the coach changes, at midnight, and after boot or an update. On Android 15+ the widget picker shows generated previews with the person's own coach and streaks.

**Nudges** (`Nudges.kt`, `web/nudges-view.ts`). Off by default; set up in Practice → Nudges, also linked from Settings.
- At most 1 a day by default, 2 at most. Quiet hours default to 22:00–08:00.
- The evening guard fires only when a streak the person chose to guard is actually at risk. The rescue nudge and the weekly letter are optional; the letter skips weeks with no examined day.
- Three ignored nudges in a row pause them; the pause shows in the app, never as another notification.
- Inexact alarms (no exact-alarm permission). Actions are **Open** and **Not now**, with the coach's portrait.

**Privacy and notifications** (Settings). All optional and off by default:
- **Screen lock** asks for the phone's screen credential. On Android 13+ it also hides the app's recent-apps preview.
- **Block screenshots** sets `FLAG_SECURE`. It is off by default. Earlier previews always blocked screenshots, and the build-time switch is gone. While it is on, the welcome screen offers it too, so it can be undone without opening a database.
- **Hide names outside the app** makes widgets, picker previews and nudges say "Daily promise" or "today’s promise" instead of commitment names.
- **Nudges** opens the same sheet as Practice.
- Notifications are always `VISIBILITY_PRIVATE`, with a public version that names only the coach.

**Dashboards.** An Android-only layer over the plugin's renderers (`web/dashboards.css`, `web/dashboard-polish.ts`), so the layout still mirrors Obsidian. It adds quick range chips, labelled filters, one primary action per screen, one card style, swipeable workout chips, and motion (cards settle, numbers count up, bars grow, heatmap cells ripple). The Obsidian plugin's CSS and code are untouched.

**Speed, Daily home, Calendar and controls** (second pass; details in `docs/ARCHITECTURE.md`, "Android saves and screen switching"):
- *Saving.* Ordinary draft edits (rows, metrics, snippets) are speculative: the worker applies them, the screen redraws at once, and Android saves them in order in the background. A failed save rolls back to the last confirmed bytes and opens a "Change not saved" sheet listing the rows. Other writes still wait for Android's verified save. Bytes travel as one binary `transfer/<token>` response when opening and as raw Base64 `chunk:` messages when saving. Android's file fingerprint lets it skip the early content check and spares the page a re-read. On the emulator an edit shows in 140–240 ms (it was 1.3–2.1 s) and is saved within about 1.1 s.
- *Switching.* Reports are cached per checksum, Calendar included. A same-screen redraw holds an inert still frame until the new content is ready, so the page never blanks or jumps. Cards animate only when a screen opens.
- *Daily home.* Daily Assessment is the home screen and the fallback for Back. A week strip (`web/day-strip.ts`) replaces the old date row.
- *Coach button.* `web/coach-dock.ts` shows the coach in the bottom-right corner on every screen but Practice. It hides while a sheet is open or a field is focused. Tapping it opens the day's line, typed out, then "Another thought" (original maxims in `coach-lines.ts`) and "Streaks and guides".
- *Calendar.* `web/calendar-view.ts` and `web/calendar.css`: one scroller, sticky day headers, a 32 px hour gutter, horizontal snap, and Day, 3 days or Week (remembered). The month title in the app bar opens a jump sheet with a month grid. A Today button and a notices count sit in the app bar. Tapping an empty slot adds a session at that quarter hour. The position survives saves, Refresh and Back.
- *Controls.* `web/controls.css` is one button system: raised buttons with a press-down, flat quiet and icon buttons, pill chips, and a busy spinner only after 250 ms. Catalog fields use an inline ranked picker (`suggest` in `web/ui.ts`) with aliases, recents and keyboard support. It renders in the sheet's flow, so it never covers other fields.
- *Shared plugin change.* Trend charts draw a day with nothing recorded as a faint baseline (`src/dashboards/dashboard-render.ts`, `styles.css`), so it no longer looks like a small value.

**Demo database.** `node android/tools/demo-database.mjs <out.db> [today]` builds 75 days of synthetic data through `LoggerService`: five engagements and five commitments.

## Data flow

See `docs/ARCHITECTURE.md`, section "Android practice, coaches, widgets and nudges". In short:
- The WebView derives a `PracticeSnapshot`, which contains derived numbers and names only.
- It sends the snapshot to Kotlin with `coach-snapshot`.
- `CoachStore` keeps it.
- `DbProbe` re-reads validated dates from a private read-only copy before a nudge, skipping whenever `-wal` or `-journal` is nonempty.

Host actions:
- coach: `coach`, `coach-launch`, `coach-set`, `coach-snapshot`, `coach-permission`, `coach-test`;
- device: `secure`, `hide-names`, `lock`.

Release permissions:
- `POST_NOTIFICATIONS`, asked only when nudges are switched on;
- `RECEIVE_BOOT_COMPLETED`;
- `WAKE_LOCK`;
- the library's `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`.

WorkManager's `ACCESS_NETWORK_STATE` and `FOREGROUND_SERVICE` are removed in the manifest.

## Build, run and test

```powershell
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
cd android
.\build.ps1             # tests, then the signed APK at build\Examined-Human-0.2.5.apk
.\build.ps1 -TestOnly   # tests and the web bundle only
.\gradlew assembleDebug # QA build: org.examinedhuman.app.qa, debuggable, installs beside the release app
```

Smoke test (offline Chromium against the bundled page): run `node web-build.mjs`, then `node smoke.mjs` with `EH_PLAYWRIGHT` pointing at a `playwright-core` folder and `EH_CHROMIUM` at a Chrome executable.

On the emulator, the demo database is at `/sdcard/Documents/EH/EH.db`; pick that folder in the app.

## Verification on 2026-12-17

**0.2.5 (the coach)**
- Root: `npm run lint` (0 errors; 18 warnings, of which the 2 timer warnings in `src/agent/loop.ts` are new and deliberate, because the agent also runs outside Obsidian's windows), `npm run typecheck`, `npm test` (477 pass) and `npm run build` pass.
- Android: typecheck passes; `node --test model.test.mjs web/calendar-window.test.mjs web/practice.test.mjs` gives 19/19, including the coach's catalog and dated-write test. `smoke.mjs` passes with a scripted provider: local commands, the no-key error and **Open Settings**, **Add API key**, a saved session on the focused day with one model call, **Undo** with none, and Custom dashboards rendering and **Save next to the database**.
- Widget art: `coachShapes()` and `lampShapes()` now return shapes in the page's paint order, so the drawables layer the art as the app does. `web/coach-art.test.mjs` checks it; Android tests give 22/22, root `npm test` 480, `build.ps1 -TestOnly` and `smoke.mjs` pass. Rendered against the page, the old drawables differed only where Porcia's brows meet an eye in her calm and worried faces, by a few pixels too faint to see; the new ones match exactly.
- `build.ps1` passes: a v2-signed `Examined-Human-0.2.5.apk` with the same certificate, which installed over 0.2.0 on the emulator, opened the database and ran a coach command.
- Emulator (QA build): Custom dashboards render in about 0.5 s; the button row fits; the native key dialog follows the dark theme and Cancel saves nothing; the **Log with coach** shortcut and the **Quick log** widget open the coach with the message box focused.
- Not verified: a call to a real provider (waiting for a key; then run `npm run coach:eval`), the key dialog in the light theme, and a physical phone.

**Second pass (speed, Daily home, Calendar, controls)**
- Root: `npm run lint` (0 errors, the same 16 warnings), `npm run typecheck`, `npm test` (443 pass) and `npm run build` pass. `npm run preflight`, which CI runs on pull requests, was also run locally (see the pull request).
- Android: typecheck passes; `node --test model.test.mjs web/calendar-window.test.mjs web/practice.test.mjs` gives 18/18, including a new test for speculative saves, ordering and rollback. `smoke.mjs` passes. It now covers the Daily home and week strip, the coach button and its popover, the Calendar layout (one scroller, sticky headers, 32 px gutter, Day and 3-day spans, tap-to-add, Today), and the inline picker.
- `build.ps1` passes: storage tests, then a v2-signed release APK with the same certificate.
- Emulator: an ordinary edit shows in 140–240 ms and is saved within about 1.1 s. Switching days and Refresh hold the current frame instead of blanking, and Refresh keeps the scroll position (900 px before and after). Calendar, Daily and every dashboard were checked in the dark theme.

**First pass checks**
- Root: `npm run lint` (0 errors, 16 pre-existing warnings in `src/`), `npm run typecheck`, `npm test` (442 pass) and `npm run build` all pass. `main.js` differs from HEAD only in line endings.
- Android: typecheck passes. `node --test model.test.mjs web/calendar-window.test.mjs web/practice.test.mjs` gives 17/17. `smoke.mjs` passes, including the privacy switches, Nudges from Settings, and undoing Block screenshots from the welcome screen.
- `build.ps1` produces a v2-signed APK with certificate SHA-256 `3078ad91…669008c`.

**Nudges** (emulator, QA build)
- With nudges off by default, only the midnight widget refresh is scheduled.
- A real evening nudge fired on schedule (Porcia, private visibility). **Not now** acknowledged it.
- The daily cap held. Nothing fired in quiet hours. Auto-pause triggered after three ignored nudges.
- With a nonempty WAL, the probe was skipped; with the WAL removed, the probe read the newly validated day.
- Alarms were re-armed after a reboot and after a package update. Switching nudges off from Settings cancels the alarm.

**Privacy**
- **Block screenshots** on gives a black capture; off gives a normal one, immediately.
- **Hide names** on and off updates the Streak board widget.

**Release APK**
- It launches. This needed the R8 keep rules; see Gotchas.
- Screenshots are allowed by default. It opens the database.
- A release Coach widget renders, and the picker shows generated previews for both builds.

**Visual**
- Every screen was checked in the dark theme, and Practice, Exercise, Overview and Settings in the light theme.
- Under Android's remove-animations setting, no animation runs and text and numbers appear in their final state.

**Not verified**
- Rescue and weekly nudges firing at their own scheduled times. They share the evening path, which was tested.
- Time-zone and time-set broadcasts. They use the same receiver as boot.
- Screen lock with a real PIN. The emulator has no credential.
- A physical phone, and Android versions below 16.

## Next steps

1. Review the pull request. `main.js` is rebuilt for the shared trend-chart change.
2. Installing over a phone that has the original 0.1.2: this machine signs with its own preview key (see Gotchas), so Android will refuse the update. Uninstall first; the database in the chosen folder is untouched.
3. JVM unit tests for `Nudges.fire` and `CoachContent` (today they are verified only on the emulator).
4. LLM-backed coaches using `COACHES[id].persona`, behind the same snapshot boundary.
5. Done in 0.2.5: the coach logs what the person types, through `LoggerService` drafts (see the top of this file).

Suggested Kanban cards for Ossa (the repo board is only a mirror):
- "Android 0.2.0: practice, coaches, widgets, nudges";
- "Nudges: JVM tests for firing rules";
- "LLM coaches from personas";
- "Android: fast saves, Calendar rebuild, coach button";
- "Coach button as a logging agent (MCP/API)" (done in 0.2.5);
- "Coach: expose its typed tools over the desktop MCP bridge";
- "Coach: voice input".

## Gotchas

- **Signing:** builds on this machine use a local preview key in `%LOCALAPPDATA%\ExaminedHuman\signing`. An APK signed with it cannot update one signed with another key.
- **R8 full mode:** Glance brings WorkManager 2.7 and Room 2.2, whose keep rules miss reflective constructors. `proguard-rules.pro` restores them. Always test the signed release, not only `assembleDebug`.
- **Older WebViews:** the app supports Chromium 100. Avoid `color-mix()` and `:has()`. The coach colour variables are set from code (`coachColors`).
- **No iterable NodeLists:** the Android tsconfig has no DOM iterables. Use `forEach` or `Array.from`.
- **Glance:**
  - At most 10 children per container.
  - A live session keeps stale data unless the state version changes; `Widgets.updateAll` bumps it.
  - `setWidgetPreviews` is rate-limited, so previews republish only when the coach, the day or the name hiding changes.
- **Plugin phone CSS** sizes toolbar controls by flex-basis. The Android layer resets this, otherwise the basis turns into height in column layouts.
- **Windows PowerShell 5.1** turns redirected native stderr into errors; `Invoke-EhTool` in `build.ps1` handles it.
- **Testing by editing preferences:** stop the app process first. A running process rewrites the whole SharedPreferences file on its next save, undoing the edit.
- **Live debugging:** inspect the QA WebView through `adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>`. In Git Bash, set `MSYS_NO_PATHCONV=1` before `adb shell` commands that take paths.
