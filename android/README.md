# Examined Human for Android

The standalone Android app gives you a quicker way to log sessions, transactions, and other daily entries when you are away from your laptop. Open the app directly, save entries as drafts in Daily, and validate when you are ready. You do not need to open Obsidian.

This offline preview opens and edits a local Examined Human SQLite database. It has no accounts, server, sync client, ads or telemetry. The app does not request Android's Internet or broad storage permissions. Reports run in a local WebView worker. Only device preferences and the chosen folder and database name persist in app storage.

## What’s new in v0.1.3

- Set Birthday (optional) under Settings → Day and valuation to anchor weekly engagement and commitment heatmaps to your birth week. Clear it to return to a rolling view.
- Add and edit milestones and use Bulk Edit to replace the entire working daily draft; Validate Day remains separate.

## What’s new in v0.1.2

- On the Exercise dashboard, choose **Both**, **Front** or **Back** and tap a muscle to see its workload. Select a workout and filter by exercise to see what each movement contributed. The map uses the same workload calculations as Obsidian. Switching exercises reuses the loaded history.
- Use **Edit muscle mappings** next to an exercise to change its groups across all workouts. Review the primary, secondary and stabilizer roles before saving. Stabilizers retain the same workload weighting as secondary muscles. **Use bundled defaults** removes a saved override. Saving an empty list disables tracking for that exercise. Groups without a matching shape remain visible in text.
- **Edit workout**, **Add exercise** and **Edit sets** write to the selected day’s draft. Enter resistance or endurance sets and individual notes. If a day is already a Markdown draft, choose the exact row or session when prompted. Validate the day in Daily Assessment to update the recorded workout and map.
- Nutrition, Finance and Medical have dated entry controls. Each dashboard remembers its own date range. Medical includes undated reports when **all time** is selected.
- **Settings → Database** includes **Close database** and **Forget folder**. Closing returns to the file list and keeps the remembered database. Forgetting releases the folder permission and clears that selection. Both leave the database and backups in place.

## Updating from a previous preview

Back up the database separately. Open **Examined-Human-0.1.3.apk** and choose **Update**. The update uses the existing preview signing identity. If Android rejects the update, keep the installed version and verify that both builds came from the same signer.

## Changes in v0.1.1

- Black-and-red Light and Dark themes, plus a programmable sidebar that remembers open sections.
- Daily Assessment opens on today; Calendar scrolls backward and forward in bounded windows.
- Android shares the plugin’s dashboard renderers. File actions, editor dialogs, and some vault-specific controls remain platform-specific.
- The app reopens the last database, and routine saves no longer ask for a pre-save acknowledgment. Storage conflict and integrity checks still run.

## Navigation and sidebar

Once a database opens, the app starts in **Daily Assessment** on today. Open the **EH sidebar** from the top left to switch to Calendar, Command Center, or another dashboard. **Settings → Programmable sidebar** uses the same YAML format as the Obsidian plugin; validate or reset the text there and choose **Save preferences** to apply it. Obsidian vault links are not available in the standalone app.

Choose **Dark** or **Light** in **Settings → Appearance**. Both use a black-and-red palette, and your choice is saved on the device.

## First use

1. Transfer only **Examined-Human-0.1.3.apk** to the phone. Open the APK in the phone's Files app and allow installation from that source if prompted. Android 8 or later and an up-to-date Android System WebView are required. The JavaScript build targets Chromium 100 or later.
2. Start with **Documents/EH** or a similar dedicated local subfolder. Choose the folder in the Android picker and allow access. Android gives the app access to that folder, so keep unrelated private files elsewhere. The picker accepts the system's internal storage and removable volumes. Cloud providers and virtual files are excluded.
3. Pick an existing **.db** file or choose **Create database**. A new database comes with EH's food and exercise catalogs and no personal history. Add your first engagement in **EH sidebar → Dashboards → Command Center**. The first launch on another person's phone has no connection to your records.
4. Save observations in **Daily Assessment**, then use **Validate Day** to finalize them. **EH sidebar → Import Markdown** previews one local Daily or Medical Form. The normal Daily import merges into a draft. Whole-day import is a separate historical operation that can remove omitted facts. Source notes stay unchanged. A Medical Form outside the selected folder receives a device-local source identifier. Use its report ID to associate a moved source with an existing report.
5. Under **EH sidebar → Settings**, configure the sidebar and overview cards, sleep cutoff, currency reference, projection hours and backup retention. Turn on the optional screen lock there or on the initial screen. Android verifies your existing screen credential. The lock protects this app's UI. Anyone with separate access to the database or backups can still read them.
6. The app remembers the folder and database and reopens them on launch. Change either from **Settings → Database**. If Android revokes access or a file is moved, the app offers setup again. Changing folders does not delete any files.

## Safe trial with existing records

Use a disposable copy for testing. Make a separate backup with the original writer closed and all SQLite changes checkpointed. Don't copy a live main file on its own or delete a WAL or journal. Keep other writers and sync paused throughout the edit session. Close the database before resuming sync. There is no conflict merging.

Android can read files up to 64 MiB in this preview. A low-memory device may require a smaller database. Markdown inputs are limited to 4 MiB. Refresh reopens the source. When a background check detects new data, the open view stays in place until you refresh. Review changes again if a save fails its checksum check.

The shared LoggerService stages transactions and checks integrity. Android checks the file and sidecars, verifies staged bytes and temporarily renames the original before promoting the new file. These two renames are **not atomic together**. If the device loses power during a save, preserve all copies, including any `.eh-…old` and `.eh-…new` files. Stop sync and compare the copies on a computer before restoring a verified file. The app refuses to continue when it detects an unfinished swap.

Validation of a whole Markdown draft and historical Daily imports create a verified pre-write backup in `.examined-human-backups`. Ordinary drafts, row-only validation, catalog changes, schema changes and Medical imports do not create retained backups. Zero keeps all Daily backups. A positive limit applies only to exact matching Daily backup names for the current database.

## Development

From the repository root with Node 22+, PowerShell 7, a JDK with keytool, Android SDK Platform 36 and Build Tools 36.0.0, set JAVA_HOME and ANDROID_HOME and run the following commands.

```powershell
npm ci
npm run check
npm run build
pwsh -File android/build.ps1
```

The Windows build runs storage tests and type checking, bundles only local resources and builds a non-debuggable APK at `android/build/Examined-Human-0.1.3.apk`. It verifies signing and prints the permissions and SHA-256. The Android package name is `org.examinedhuman.app`. Increase both `versionCode` and `versionName` in `AndroidManifest.xml` for future updates. The build takes the APK filename and in-app version label from the manifest.

The first build creates a sideload signing identity in `%LOCALAPPDATA%\ExaminedHuman\signing`. Preserve the original private key and its password securely. The password file is protected by Windows DPAPI for this Windows user. Copying that file to a different machine alone will not unlock it. Keep signing materials out of Git and out of shared downloads. Subsequent installs over this preview require the same signing identity. No Play signing or public release has been configured.

The browser smoke test uses synthetic data and a simulated Android message port. Set EH_PLAYWRIGHT to a local playwright-core package and EH_CHROMIUM to a Chromium executable, then run `node android/smoke.mjs` after building. Test the actual APK separately on Android. Tests and generated APKs are separate from the Obsidian release.

The Android interface shares the plugin’s dashboard renderers, logger, calculations, draft grammar and commitment evaluator. Obsidian note navigation, arbitrary embedded reports, desktop bridges, historical Weekly/Budget importers and automatic synchronization are outside this preview. Calendar moves its 21-day window in seven-day steps. Daily rows support field-based editing and raw EH text. Advanced catalog operations are available through Command Center batch commands.
