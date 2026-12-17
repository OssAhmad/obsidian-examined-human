# Examined Human for Android

The standalone Android app gives you a quicker way to log sessions, transactions, and other daily entries when you are away from your laptop. Open the app directly, save entries as drafts in Daily, and validate when you are ready. You do not need to open Obsidian.

This preview opens and edits a local Examined Human SQLite database. It has no accounts, server, sync client, ads or telemetry. It does not request broad storage permissions. It requests Internet access only for the optional typing coach, and nothing goes online until you add an API key for it in **Settings → Coach**. Reports run in a local WebView worker. Only device preferences, the chosen folder and database name, and the streak summary that widgets display persist in app storage. Android asks for notification permission only if you switch on nudges. App info also lists **run at startup**, which restores your nudge times after a restart, and **prevent phone from sleeping**, which the widget library uses briefly while it refreshes.

## What’s new in v0.2.5

- **Type to your coach.** Open the coach's panel and type what you did: "worked on the acme job 11 to 3, wrote the onboarding docs", "squats 3x5 at 100kg", "paid 12.50 for lunch", "took 400mg ibuprofen at 9". Clear entries go straight into the day's draft, with **Undo**. When a name is a guess, the coach shows a card so you can pick the right one, and it can remember your word for next time. Nothing is final until you select **Validate Day**.
- **Open screens and ask questions.** "Open engagements for this month" or "show finance for last month" opens the screen. "How many hours did I work this week?" is answered from your records if you allow it. Opening screens and "undo" work even without a key.
- **Set it up in Settings → Coach.** Choose a provider (DeepSeek by default; OpenAI, Claude, Mistral, Groq, Cerebras, Gemini, OpenRouter or any compatible service), then add your API key in Android's own dialog. The key is encrypted with the Android Keystore and sent only to that provider's address. The coach is off until you add one.
- **Quick capture.** Add the **Quick log** widget, long-press the app icon and choose **Log with coach**, or share text from another app to **Tell the coach**. Shared text waits in the message box until you send it. For voice, use your keyboard's dictation.
- **Custom dashboards** (Dashboards → Custom dashboards). Paste any `eh-analysis` code from the Obsidian plugin and see it as charts and tables, or ask the coach to make one. It stays while the app is open; **Save as note…** keeps it as Markdown next to your database or anywhere you choose.

## What’s new in v0.2.0

- **Daily Assessment** stays the home screen, with a week strip for choosing the day. Your coach waits in a round button in the bottom-right corner: tap it for the day's line or another short Stoic thought, or open **Streaks and guides**.
- **Practice** (Streaks and guides) shows the examined-days streak as an oil lamp beside the last seven days, and each commitment's streak and how far its current period has come. Tap **Examine today** to open Daily Assessment, or **Examine yesterday** while a missed day can still be saved. Milestones get a laurel.
- Saving is much faster. An ordinary draft edit shows at once and saves in the background. If a save fails, the screen returns to what is saved and lists what was not saved. Switching days and screens reuses work and no longer blanks the page.
- **Calendar** is rebuilt for phones. Day headers and a slim hour column stay in place while the grid scrolls; swipe between days. Tap the month title to choose **Day**, **3 days** or **Week**, or to jump to any date. Tap an empty slot to start a session there.
- Engagement, food and exercise fields suggest matches as you type, with recent choices first, right below the field.
- Buttons, chips and controls look and respond the same way on every screen.
- Choose your coach: **Marcus Aurelius**, **Seneca**, **Epictetus** or **Porcia Catonis**. Their lines are short and original, and the app, widgets and notifications use the same line on the same day.
- Add two home-screen widgets. **Coach** shows your coach, the lamp and today’s line; make it taller to add the week and your top streaks. **Streak board** lists every streak and what is due today. Both refresh at midnight and whenever the app saves.
- **Nudges** stay off until you switch them on in **Practice → Nudges** (also in **Settings**). The evening guard speaks only when a streak you chose is actually at risk. The morning rescue and weekly letter are optional. You get at most one nudge a day (two if you allow it), none in quiet hours (22:00–08:00 by default), and three ignored nudges pause them until you resume.
- **Settings → Privacy and notifications** gathers everything optional, all off until you turn it on: **Screen lock** (also hides the app’s recent-apps preview), **Block screenshots** (blocks screenshots and that preview), **Hide names outside the app** (widgets and nudges show streaks without commitment names) and **Nudges**. Screenshots are now allowed by default; earlier previews always blocked them.
- Dashboards keep their Obsidian layout with phone-friendly touches: date-range chips, labelled filters, one main action per screen and gentle motion. Android’s remove-animations setting turns the motion off.

## What’s new in v0.1.2

- On the Exercise dashboard, choose **Both**, **Front** or **Back** and tap a muscle to see its workload. Select a workout and filter by exercise to see what each movement contributed. The map uses the same workload calculations as Obsidian. Switching exercises reuses the loaded history.
- Use **Edit muscle mappings** next to an exercise to change its groups across all workouts. Review the primary, secondary and stabilizer roles before saving. Stabilizers retain the same workload weighting as secondary muscles. **Use bundled defaults** removes a saved override. Saving an empty list disables tracking for that exercise. Groups without a matching shape remain visible in text.
- **Edit workout**, **Add exercise** and **Edit sets** write to the selected day’s draft. Enter resistance or endurance sets and individual notes. If a day is already a Markdown draft, choose the exact row or session when prompted. Validate the day in Daily Assessment to update the recorded workout and map.
- Nutrition, Finance and Medical have dated entry controls. Each dashboard remembers its own date range. Medical includes undated reports when **all time** is selected.
- **Settings → Database** includes **Close database** and **Forget folder**. Closing returns to the file list and keeps the remembered database. Forgetting releases the folder permission and clears that selection. Both leave the database and backups in place.

## Updating from a previous preview

Back up the database separately. Open **Examined-Human-0.2.0.apk** and choose **Update**. The update uses the existing preview signing identity. If Android rejects the update, keep the installed version and verify that both builds came from the same signer.

## Changes in v0.1.1

- Black-and-red Light and Dark themes, plus a programmable sidebar that remembers open sections.
- Daily Assessment opens on today; Calendar scrolls backward and forward in bounded windows.
- Android shares the plugin’s dashboard renderers. File actions, editor dialogs, and some vault-specific controls remain platform-specific.
- The app reopens the last database, and routine saves no longer ask for a pre-save acknowledgment. Storage conflict and integrity checks still run.

## Navigation and sidebar

Once a database opens, the app starts in **Daily Assessment**. Open the **EH sidebar** from the top left to switch to Daily Assessment, Calendar, Command Center, or another dashboard. **Settings → Programmable sidebar** uses the same YAML format as the Obsidian plugin; validate or reset the text there and choose **Save preferences** to apply it. Obsidian vault links are not available in the standalone app.

Choose **Dark** or **Light** in **Settings → Appearance**. Both use a black-and-red palette, and your choice is saved on the device.

## First use

1. Transfer only **Examined-Human-0.2.0.apk** to the phone. Open the APK in the phone's Files app and allow installation from that source if prompted. Android 8 or later and an up-to-date Android System WebView are required. The JavaScript build targets Chromium 100 or later.
2. Start with **Documents/EH** or a similar dedicated local subfolder. Choose the folder in the Android picker and allow access. Android gives the app access to that folder, so keep unrelated private files elsewhere. The picker accepts the system's internal storage and removable volumes. Cloud providers and virtual files are excluded.
3. Pick an existing **.db** file or choose **Create database**. A new database comes with EH's food and exercise catalogs and no personal history. Add your first engagement in **EH sidebar → Dashboards → Command Center**. The first launch on another person's phone has no connection to your records.
4. Save observations in **Daily Assessment**, then use **Validate Day** to finalize them. **EH sidebar → Import Markdown** previews one local Daily or Medical Form. The normal Daily import merges into a draft. Whole-day import is a separate historical operation that can remove omitted facts. Source notes stay unchanged. A Medical Form outside the selected folder receives a device-local source identifier. Use its report ID to associate a moved source with an existing report.
5. Under **EH sidebar → Settings**, configure the sidebar and overview cards, sleep cutoff, currency reference, projection hours and backup retention. **Settings → Privacy and notifications** has three optional protections, each off until you turn it on. **Screen lock** asks for your existing Android screen credential and hides the app’s recent-apps preview (Android 13+); you can also turn it on from the initial screen. **Block screenshots** blocks screenshots and the recent-apps preview. **Hide names outside the app** keeps commitment names off widgets and notifications. **Nudges** opens the same switches as Practice → Nudges, off by default. The lock protects this app's UI. Anyone with separate access to the database or backups can still read them.
6. The app remembers the folder and database and reopens them on launch. Change either from **Settings → Database**. If Android revokes access or a file is moved, the app offers setup again. Changing folders does not delete any files.

## Safe trial with existing records

Use a disposable copy for testing. Make a separate backup with the original writer closed and all SQLite changes checkpointed. Don't copy a live main file on its own or delete a WAL or journal. Keep other writers and sync paused throughout the edit session. Close the database before resuming sync. There is no conflict merging.

Android can read files up to 64 MiB in this preview. A low-memory device may require a smaller database. Markdown inputs are limited to 4 MiB. Refresh reopens the source. When a background check detects new data, the open view stays in place until you refresh. Review changes again if a save fails its checksum check.

The shared LoggerService stages transactions and checks integrity. Android checks the file and sidecars, verifies staged bytes and temporarily renames the original before promoting the new file. These two renames are **not atomic together**. If the device loses power during a save, preserve all copies, including any `.eh-…old` and `.eh-…new` files. Stop sync and compare the copies on a computer before restoring a verified file. The app refuses to continue when it detects an unfinished swap.

Validation of a whole Markdown draft and historical Daily imports create a verified pre-write backup in `.examined-human-backups`. Ordinary drafts, row-only validation, catalog changes, schema changes and Medical imports do not create retained backups. Zero keeps all Daily backups. A positive limit applies only to exact matching Daily backup names for the current database.

## Development

From the repository root with Node 22+, PowerShell 7, JDK 17 or newer (Android Studio’s bundled `jbr` works), Android SDK Platform 36 and Build Tools 36.0.0, set JAVA_HOME and ANDROID_HOME and run the following commands. The first build downloads Gradle, the Android Gradle Plugin, Kotlin and Glance; later builds use the Gradle cache.

```powershell
npm ci
npm run check
npm run build
pwsh -File android/build.ps1
```

The Windows build runs storage tests, type checking and the Android web tests, bundles only local resources, then runs `gradlew assembleRelease` (minified, with unused resources removed) and copies the signed APK to `android/build/Examined-Human-0.2.0.apk`. It verifies signing and prints the permissions and SHA-256. `-TestOnly` stops after the tests and web bundle.

For day-to-day work, `cd android; .\gradlew assembleDebug` builds a debuggable `org.examinedhuman.app.qa` app at `android/build/outputs/apk/debug/`. It installs beside the release app with separate data, allows WebView inspection, and must never be distributed. `node android/tools/demo-database.mjs <out.db>` writes a synthetic 75-day database for trying Practice, widgets and nudges. The Android package name is `org.examinedhuman.app`. Increase both `versionCode` and `versionName` in `AndroidManifest.xml` for future updates. The build takes the APK filename and in-app version label from the manifest.

The first build creates a sideload signing identity in `%LOCALAPPDATA%\ExaminedHuman\signing`. Preserve the original private key and its password securely. The password file is protected by Windows DPAPI for this Windows user. Copying that file to a different machine alone will not unlock it. Keep signing materials out of Git and out of shared downloads. Subsequent installs over this preview require the same signing identity. No Play signing or public release has been configured.

The browser smoke test uses synthetic data and a simulated Android message port. Set EH_PLAYWRIGHT to a local playwright-core package and EH_CHROMIUM to a Chromium executable, then run `node android/smoke.mjs` after building. Test the actual APK separately on Android. Tests and generated APKs are separate from the Obsidian release.

The Android interface shares the plugin’s dashboard renderers, logger, calculations, draft grammar and commitment evaluator. Obsidian note navigation, arbitrary embedded reports, desktop bridges, historical Weekly/Budget importers and automatic synchronization are outside this preview. Calendar moves its 21-day window in seven-day steps. Daily rows support field-based editing and raw EH text. Advanced catalog operations are available through Command Center batch commands.
