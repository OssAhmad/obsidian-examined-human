# Examined Human

*For my dear RayRay.*

Examined Human is a local-first Obsidian plugin for planning, recording, and reviewing a life through one connected body of information.

You write ordinary Markdown forms. Examined Human validates them, asks for confirmation before importing them, and turns the resulting history into a calendar and a set of dashboards for time, commitments, money, food, exercise, milestones, and health records.

The connecting idea is an **engagement**: anything you meaningfully engage with, such as a person, relationship, course, project, practice, responsibility, hobby, or long-term goal. Sessions, transactions, milestones, and plans can all point to the same engagement.

Examined Human runs on desktop and mobile. Your notes and database remain in your vault. It does not require an account, server, Python installation, or cloud service.

**Access and privacy.** EH discovers opted-in Markdown forms using Obsidian’s vault file index and reads eligible forms; the optional Journal-folder mode searches that folder. It writes only within the vault through the guarded workflows described below. Copy buttons write their displayed diagnostics or configuration to the system clipboard only when clicked. SQLite runs via bundled SQL.js WebAssembly (with in-memory linear memory); the binary is supplied locally, including to the isolated analytical worker. EH does not intentionally send vault data over the network or depend on a remote API.

> Manifest version: **0.9.9**
> Requires Obsidian **1.8.7 or newer**

This README is the user manual and feature reference. See [CHANGELOG.md](CHANGELOG.md) for the release history and upgrade notes.

## Find your way

- [Install](#installation) and [complete first-time setup](#first-time-setup-from-installation-to-a-working-plugin)
- [Understand staging, importing, and correcting a day](#how-information-moves-from-a-note-into-the-plugin)
- [Set up health catalogs and import Medical Forms](#health-records)
- [Look up health Admin Event formats](#health-admin-event-reference)
- [Switch dashboards and understand what they show](#dashboard-guide)
- [Keep or remove imported forms](#what-to-do-with-forms-after-importing)
- [Troubleshoot setup and health features](#troubleshooting-the-first-setup)
- [Ready-to-use report examples](docs/EXAMPLE-REPORTS.md) and [analytics reference](docs/ANALYTICS.md)
- [Developer documentation](DEVELOPMENT.md)

## What you can do with it

The usual rhythm is:

1. Define commitments through staged Daily Admin Events and review the calendar projections.
2. Record what actually happened in a Daily Form.
3. Preview and validate the form.
4. Confirm the import.
5. Review the result in the calendar and dashboards.
6. Improve your canonical lists of engagements, foods, exercises, accounts, health records, and aliases as your life changes.

Daily history acts like a receipt: changing a note does not silently change its imported data. You can explicitly reimport a complete Daily Form for a past date after reviewing a red replacement warning and confirming deletion of the old day. Today and future Daily Forms can be reviewed but cannot be imported. The former Weekly and Budget workflows are retired; their historical records remain available for read-only analysis.

If you are new, the shortest useful path is: create and test an empty database, copy the explained Daily Form into your journal workflow, seed one engagement through its Admin Events section, and import that form. You can add foods, accounts, exercises, and commitments only when you need them.

## Installation

### Install from Community plugins

When Examined Human is available in the Obsidian Community plugins directory:

1. Open **Settings → Community plugins**.
2. Select **Browse**.
3. Search for **Examined Human**.
4. Install the plugin and enable it.

### Install manually

1. Download `main.js`, `manifest.json`, and `styles.css` from the same [Examined Human release](https://github.com/OssAhmad/obsidian-examined-human/releases).
2. In your vault, create `.obsidian/plugins/examined-human/`.
3. Copy the three downloaded files into that folder.
4. Reload Obsidian.
5. Open **Settings → Community plugins** and enable **Examined Human**.

Do not copy `data.json` from another vault. It contains settings that belong to that vault.

## First-time setup: from installation to a working plugin

Complete these steps in order. The first six establish a real, usable installation. Step 7 is an optional disposable practice run; step 8 covers regular-use preferences.

### 1. Choose or create your database

Open **Settings → Community plugins → Examined Human**.

In **Database path**, enter the location of the database relative to the root of your vault. For example:

- `EH.db` puts it at the vault root.
- `data/EH.db` puts it inside a `data` folder.

Do not enter a Windows drive path, an absolute path, or a path outside the vault.

Then choose one route:

- **New user:** enter the path you want and select **Create Schema v1 database**.
- **Existing user:** enter the vault-relative path of your existing compatible `.db` file.

Select **Test connection**. Continue only after Obsidian reports that the Examined Human database is OK.

If you are connecting an older pre-1.0 database and Settings offers an upgrade, make an independent copy first, preview the upgrade, read the confirmation carefully, and then decide whether to proceed.

### 2. Set the Journal folder

In the same settings page, set **Journal folder** to the vault-relative folder that contains your Daily Notes. Examined Human searches its subfolders too, so a value such as `Journal` can cover folders like `Journal/2026/daily`.

Leave the field blank only if you intentionally want the vault root to be the Journal folder. The recommended Daily Note filename is `YYYY-MM-DD.md`.

### 3. Choose how forms are discovered

The recommended **Form discovery** option is **Only unimported EH Form notes**. It lets you explicitly tell Examined Human which notes to inspect and avoids scanning unrelated Markdown.

The alternative, **Every note in Journal folder**, also considers unmarked notes in the Journal folder. It can be useful during migration, but it is broader and may be slower in a large vault.

### 4. Add `EH form` to note metadata

For the recommended discovery mode, put this YAML frontmatter at the very top of every note that contains a form:

```yaml
---
EH form: unimported
---
```

`EH form: true` is also accepted. Matching is case-insensitive.

The marker tells the plugin that the note is ready to be discovered:

- `unimported` or `true`: inspect this note.
- `imported`: its importable Daily and Medical Forms are complete.
- `false`: deliberately ignore this note.

After its past Daily and Medical Forms are imported, Examined Human normally changes the marker to `imported`. Weekly and Budget notes are historical compatibility material.

### 5. Put the forms into your note workflow

Use the active Daily and Medical templates for 0.9.9:

| Active form | Explained | Minimal |
| --- | --- | --- |
| Daily | [Daily Form with explanations](<EH Forms/the daily form with explanations.md>) | [Minimal Daily Form](<EH Forms/the minimal daily form.md>) |
| Medical | [Medical Form with explanations](<EH Forms/the medical form with explanations.md>) | [Minimal Medical Form](<EH Forms/the minimal medical form.md>) |

The Daily templates include manual commitment confirmations and Admin Events for creating commitments and hierarchical engagements. Neither commitments nor engagements require a separate form. The deprecated dietary-regime fields have been omitted; recorded food and nutrient observations are still supported.

**Deprecated in 0.9.9 — historical reference only.** These files retain their old structure and have `EH form: false` to prevent active discovery. Do not use them for new imports.

| Retired form | Historical explained template | Historical minimal template |
| --- | --- | --- |
| Weekly | [Deprecated Weekly Form](<EH Forms/the weekly form with explanations.md>) | [Deprecated minimal Weekly Form](<EH Forms/the minimal weekly form.md>) |
| Budget | [Deprecated Budget Form](<EH Forms/the budget form with explanantions.md>) | [Deprecated minimal Budget Form](<EH Forms/the minimal budget form.md>) |

The templates, including historical Weekly/Budget examples, also have [Persian versions and a Persian usage guide](<EH Forms/fa/README.md>). Persian names, notes, explanations, and examples are supported. Parser keywords, section headings, command/type codes, weekday labels, and numeric date/time syntax remain unchanged; the Persian guide explains these boundaries. This translates the templates, not the plugin interface or its calendar system.

The Daily templates group Medication and Symptoms under Medical, and Transactions and Valuation Rates under Financial. Existing databases need the confirmed **Settings → Examined Human → General → Tools and maintenance → Update to schema v1** action before importing health entries. Read [Health records](#health-records) for catalog setup, Medical import/reimport, and the plain records dashboard.

Start with the explained forms. Use the minimal forms after the entry formats feel familiar.

Copy the forms into your Obsidian template system or paste them into notes manually. If you do not use the Templater community plugin, replace `EH form: <% "unimported" %>` with `EH form: unimported`, and replace date expressions such as `<% tp.file.title %>` with the real ISO date yourself.

Keep these structural elements unchanged:

- the `#### EH Daily Form` or `#### EH Medical Form` heading;
- the date fields inside the form;
- the section headings and required `ENTRIES:` markers;
- the closing `#### END` marker.

A note may contain one form of each kind. The form's internal dates determine what it represents; the filename alone does not.

The current Daily templates intentionally omit `sleep_hours`, `calories`, `protein_g`, `studied`, `worked`, and `exercised`. Those values are calculated during assessment and import, displayed in the report, and stored in the database without requiring duplicate manual entries.

### 6. Import the minimum personal vocabulary

An empty database knows the allowed general types, but it does not know the names from your life. Before logging sessions, create at least one engagement. Add the other kinds of records only when you intend to use their sections:

- an **engagement** is required for sessions, commitments, milestones, and transactions;
- an **account** is required for transactions;
- a **food** is required for meal rows;
- an **exercise** is required for structured Exercise Details;
- a **medication** with a dose unit or a **symptom** is required for the corresponding Daily health row;
- a **measurement** with a value type (and a unit for numbers), or a **procedure**, is required for the corresponding Medical Form row.

The quickest first seed is a Daily Form dated yesterday or earlier. Leave its ordinary sections blank and put your creation commands under **Admin Events → ENTRIES:**. For example, replacing these names and values with real ones:

```text
ENGAGEMENT_CREATE | Learning Examined Human | practice | active |
ACCOUNT_CREATE | Cash | cash | USD |
EXERCISE_CREATE | Walking | cardio
FOOD_CREATE | Oats | grain | 389 | 16.9 | 66.3 | 6.9 | 0.01 | 10.6 | 0 | plain oats | [oatmeal]
```

If you only want to begin tracking time, the engagement row is enough. Do not invent nutrition figures for real foods; use values you trust.

Open the seed note, run **Examined Human: Import Daily Form from Active File**, review the validation preview, and confirm the import. Creation rows are staged evidence until this import succeeds.

The full Daily validator stages Admin Events in a disposable copy before resolving the rest of the form. This means the same form may create an engagement, food, account, exercise, medication, symptom, type, or alias and then use it in that day's entries. Import a setup Daily Form before importing a separate Medical Form that uses its new measurements or procedures. The real database is still changed only after confirmation.

You can later use the **Command Center** to prepare new records and aliases through forms instead of typing commands manually.

### 7. Optional: learn in a temporary database

After your minimum seed import succeeds, you may want to explore immediately without filling your real history with experiments.

1. Write down your real **Database path** exactly.
2. Change it to a clearly temporary vault-relative path, such as `sandbox/EH-demo.db`.
3. Select **Create Schema v1 database**, then **Test connection**.
4. Copy a Daily Form and use a past date that is only for the demo.
5. Repeat the minimum seed with obviously fictional names, such as `Demo Project`, `Demo Cash`, `Demo Meal`, and `Demo Exercise`.
6. Add several dummy sessions, a meal, a transaction, exercise sets, and a milestone.
7. Import the form and open every dashboard described below.
8. Stage a fictional commitment, import its definition, and inspect its progress and Calendar projections.
9. When finished, restore the original Database path and select **Test connection** before returning to real notes.

For health practice, follow the [fictional health examples](<docs/examples/health/00 Start here.md>) or the [combined Medical/Daily review set](<docs/examples/medical-dashboard-review/00 Start here.md>). First stage and import the required catalog definitions in the temporary database; then import the example forms yourself. Do not import fictional health records into your real history. Your Journal folder and discovered notes do not become isolated just because you switch databases, so select only the intended demo notes.

The demo database is independent. Nothing seeded in your real database is automatically copied into it. You may keep the demo for later practice or delete it after switching back to the real database and verifying the connection.

### 8. Check the important preferences

Before regular use, review these settings:

- **Planning:** choose your first day of the week and the hours available to automatic commitment projections.
- **Backup retention:** `0` keeps every Examined Human backup; a positive whole number keeps that many newest backups.
- **Default dashboard period:** controls the initial date range in analytical dashboards.
- **Valuation:** choose the display label and reference asset class only if you want converted net-worth views.
- **Calendar:** choose the initial hour, desktop day width, mobile day width, and session colors.
- **Form cleanup after import:** the Daily switch is disabled by default. When enabled, only the exact form block that was validated is removed after its database import succeeds; surrounding note text and other forms remain.

On Obsidian 1.13 and later, Examined Human preferences are organized into searchable General, Nutrition, Financial, Styling, and Exercise pages. Older supported Obsidian versions render the same preferences as a single categorized page.

## How information moves from a note into the plugin

Examined Human deliberately separates preparation from import:

1. **Discover:** the plugin finds a note through its `EH form` marker or the broader Journal-folder mode.
2. **Stage:** you write entries directly, or a dashboard/Command Center adds proposed rows to an unimported Daily Form.
3. **Review the note:** the Markdown remains the readable source you can inspect and correct.
4. **Preview and validate:** the plugin checks dates, formats, names, aliases, and references and shows what it found.
5. **Confirm:** only an explicit confirmation applies the validated change.
6. **Review the result:** refresh and inspect the relevant dashboard.

Dashboard buttons that say **Stage** do not finish an import. They add reviewable text to a chosen unimported Daily Form, which may be past, today, or future. A future form can receive staged changes, but cannot be finalized until its date has ended. The database changes only when the appropriate form import later succeeds.

### Daily Forms

A Daily Form can contain observed metrics, a general daily note, sessions, meals, medication, symptoms, transactions, valuation rates, exercise details, milestones, Stoicism notes, and Admin Events.

Session rows use either `interval | engagement | notes` for a typeless session or `interval | type | engagement | notes` when an explicit session type is needed. The four-field form may also leave the type field blank. Typeless sessions inherit their engagement type for calendar color. If the form contains Exercise Details, exactly one session must use type `exercise`; all of that form's exercises and sets attach to that session.

- For **today**, opening or refreshing the Calendar projects the eligible Daily Form's Sessions for display without finalizing the day. You may validate and stage today's complete form, but canonical import is disabled until the date has ended.
- For a **future date**, the assessment can be reviewed, but canonical Daily import is refused until that date has ended. Future Calendar sessions may be reviewed from valid rows in the unimported Daily Form, without importing it.
- For a **past date**, importing creates the canonical historical record after validation and confirmation.
- Once a Daily Form is finalized, further edits require an explicit full-day reimport with a replacement warning and acknowledgement.

Calories and protein are calculated from every structured food row, including snacks, and are displayed to two decimal places. The plugin also derives `studied`, `worked`, and `exercised` from session/engagement types: `study` or `course` counts as study, `work` counts as work, and `exercise` or `fitness` plus structured exercise rows count as exercise. Sleep is calculated from matching sleep sessions during a configurable 24-hour assessment window, defaulting to 21:00 on the previous date through 21:00 on the assessed date; a session type, engagement type, or canonical engagement name of `sleep` qualifies. Split an overnight sleep into one session ending at `23:59` and another beginning at `00:00` on the next date.

Meals are part of the full Daily import. The separate **Import Meals** action has been retired; stage or edit food rows in the Daily Form and import the complete day after it ends. Same-form food definitions and aliases are resolved before the food rows. **Fasted** and **Dieted** are no longer Daily Metrics; use commitments for personal intentions. Older explicitly recorded values remain readable through SQLite, and new forms do not invent false flags.

Use **Examined Human: Import Daily Form from Active File** while the note is open, or work from **Daily Assessment**.

### Correcting an imported day

Edit the **complete EH Daily Form** for the date, then run **Import Daily Form from Active File** again or select the imported date in **Daily Assessment** and choose **Reimport…**. Both routes show the same red warning, the counts of old rows to remove, and the new assessment. Check the acknowledgement and choose **Delete and reimport [date]** only when the complete form is ready.

> **Reimport deletes all old daily records for the selected date and fills them anew from the new form. This is a complete replacement, not a merge. Anything missing from the form will be removed, including records added through another tool. A database backup is created first.**

Replacement covers daily metrics, sessions and their exercise sets, transactions, meals and nutrition assessments, Stoicism entries, the day's milestones and measurements, valuation rates, Medication/Symptoms entries and recording states, and daily import/projection records. Separately imported Medical reports are retained. Old row IDs are discarded. Blank optional sections remove the corresponding old entries; the normal required form sections and validation rules still apply. Other dates are left alone.

Shared foods, engagements, accounts, exercises, aliases, and Weekly/Budget plans are retained. **The Admin Events section must be empty during reimport.** Remove previously executed commands before trying again: deleting those commands from the note does not undo their earlier shared changes. Apply new catalog changes through a separate, not-yet-imported Daily Form. If a milestone belonging to this day has measurements from another or unknown date, or another cross-date link is inconsistent, replacement is blocked until those links are resolved. Changing or removing a dated valuation rate can change financial displays for later dates that carry that rate forward.

The plugin validates the replacement in memory, creates a backup, and performs deletion and reinsertion together. Validation, stale-preview, WAL, or backup failures leave the old records intact. If the note or database changes after preview, review it again before confirming. Repeating a successful reimport replaces the day again rather than accumulating duplicate sessions, transactions, meals, or other entries.

If automatic cleanup removed the source form, restore it from your note history or write a complete replacement form before reimporting. Imported days remain available in Daily Assessment even when the note is marked `EH form: imported`; the active-file command also works without changing that marker. If the note has moved, mark its replacement `unimported` and use **Discover forms**, or use the active-file command directly.

### Historical Weekly and Budget Forms

The native import commands and planning dashboards have been retired. Existing Weekly and Budget tables, notes and templates are preserved. Use commitments to plan ahead, or read the old records through SQL and historical weekly inline reports.

### Command Center and other staging actions

The Command Center manages your canonical foods, engagements, exercises, accounts, health catalogs, aliases, and valuation rates. Its actions are intentionally staged into a selected unimported Daily Form so you can read the exact change before importing it.

The Financial Dashboard uses the same pattern for opening balances and reconciliations: it stages a normal, clearly marked transaction in a Daily Form. The Daily Form import is the step that applies it.

## Health records

Medical Forms and Daily Medication/Symptoms use the plugin's normal review-and-confirm import workflow. New databases are ready for them. For an older database or an earlier medical review build, open **Settings → Examined Human → General → Tools and maintenance → Update to schema v1**, review the upgrade, and confirm. It creates a verified backup and enables the current health features, including removal of the old People setup. Loading an updated plugin does not upgrade your database automatically. Technical migration details are in [DEVELOPMENT.md](DEVELOPMENT.md#medical-schema-and-single-owner-upgrade).

Each vault represents one owner; use separate vaults for different people's records. There is no People catalog or person field to set up.

Open **Command Center → Health** to inspect existing measurements, symptoms, medications, procedures, units, value types, and aliases. Search by name, alias, unit, or measurement type. Choose **Add** or **Edit and stage**, fill the required fields, then review and stage the command into an unimported Daily Form. Finally import that Daily Form and confirm its preview to apply the catalog change with a backup. Staging alone does not change the database. New medications and symptoms may be used elsewhere in that same Daily Form. An already-imported Daily Form must have empty Admin Events for reimport; stage new catalog changes in an unimported form instead.

### Set up and use Health, step by step

1. Select and test the intended database in Settings. If Health asks for the medical migration, complete that separately confirmed Settings action first.
2. Create or choose an unimported Daily Form dated before today. Keep its `EH form: unimported` metadata and its **Admin Events → ENTRIES:** area. A setup-only Daily Form may leave its ordinary entries blank.
3. Open the sidebar's **Command Center**, then **Health**, or run **Examined Human: Health catalogs**. Choose Measurements, Symptoms, Medications, or Procedures and search before creating a duplicate.
4. Choose **Add measurement**, **Add symptom**, **Add medication**, or **Add procedure**. For an existing record, choose **Edit and stage**. Fill in the fields in the table below.
5. Choose **Review and stage creation** or **Review and stage update**. If more than one unimported Daily Form is available, choose the destination. Read the exact proposed command and choose **Stage command**.
6. Open that Daily Form and inspect its Admin Events. To log a new medication or symptom on the same date, add its actual intake or occurrence in the Medical section now. Use **Import Daily Form from Active File** or Daily Assessment, review the preview, and confirm.
7. Refresh Command Center. Its lists show records actually in the selected database, not pending commands in notes. For a Medical report, import its source note only after the separate catalog-setup Daily import succeeds.

| Catalog | Required fields | Optional fields |
| --- | --- | --- |
| Measurement | Canonical name; value type `number`, `qualitative`, or `text`; unit for `number` only | Aliases |
| Medication | Canonical product name; dose unit | Aliases |
| Symptom | Canonical name | Aliases |
| Procedure | Canonical name | Aliases |

The editor accepts one alias per line. Use equivalent spellings for the same record, not different medicines, strengths, body sites, or tests. Names cannot contain a pipe or line break; editor aliases also cannot contain commas or square brackets. Names and aliases resolve case-insensitively within their catalog. A health UPDATE replaces the complete alias list: retain every alias you still want; leaving it empty clears the list. There is no Health delete action in this build.

A measurement requires a name and a `number`, `qualitative`, or `text` value type. Numeric measurements and medications also require a canonical unit; qualitative/text measurements have no numeric unit. Symptoms and procedures need only a canonical name. Aliases are optional, one per line in the editor; an update replaces the complete alias list shown. The importer resolves names and aliases; it does not infer units or convert quantities. Previously imported unit/type snapshots remain unchanged. Existing review databases need the Settings medical migration once to remove the old owner fields; new databases already use this single-owner setup.

### Health Admin Event reference

Command Center generates these rows for you. For manual entry or Batch staging, put them below **Admin Events → ENTRIES:** in a Daily Form, not in the Medical Form. Names below are placeholders, not a ready-made catalog.

```text
MEASUREMENT_CREATE | name | value_type | unit | [aliases]
MEASUREMENT_UPDATE | existing measurement | new_name | value_type | unit | [aliases]
MEDICATION_CREATE | name | dose_unit | [aliases]
MEDICATION_UPDATE | existing medication | new_name | dose_unit | [aliases]
SYMPTOM_CREATE | name | [aliases]
SYMPTOM_UPDATE | existing symptom | new_name | [aliases]
PROCEDURE_CREATE | name | [aliases]
PROCEDURE_UPDATE | existing procedure | new_name | [aliases]
```

For UPDATE, the existing name may be a canonical name or a unique alias. Keep all fields, including blank units for qualitative/text measurements and the final alias field. Use `[alias one, alias two]` in command rows; an empty alias field or `[]` means no aliases. CREATE also accepts omission of its final alias field. There are no People commands.

These fictional setup commands illustrate the empty fields. Import them only in a disposable database:

```text
MEASUREMENT_CREATE | Demo glucose | number | mg/dL | [Demo blood sugar]
MEASUREMENT_CREATE | Demo imaging impression | text | | []
MEDICATION_CREATE | Demo medicine 10 mg tablet | tablet | []
SYMPTOM_CREATE | Demo headache | [Demo head pain]
PROCEDURE_CREATE | Demo ultrasound | []
```

Full Daily validation applies these commands before resolving that form's health rows. They are not applied by a Medical import or the Calendar's session projection. After a successful Daily import, remove already-executed Admin Events before any full-day reimport; their catalog changes remain in place. Stage later changes in another unimported Daily Form.

### Import and correct a Medical report

Open a source note and run **Import or reimport Medical Form from Active File**. The preview shows its title, dates, section states, measurements, units, notes, and procedures. Confirmation creates a durable import with a backup; the Markdown form is retained. Reimport from the same source note replaces that report after an explicit acknowledgement. Omitted measurements and procedures are deleted; other reports and shared catalogs are retained. The preview counts the old rows being replaced. Changed source text, a stale database snapshot, uncheckpointed WAL, or backup failure blocks persistence.

The source note path identifies an imported report. To move the note, obtain its ID from **Medical Dashboard** and add `report id: ID` to its header before reimporting from the new path. The ID must identify an existing native import. Reusing a source document already attached to another native report is refused; reports are never matched merely by title or date.

A Medical report does not require a Daily Form for its report date, a session, or an engagement. Its catalog definitions must already exist. Keep exactly one Medical Form per source note; that note may also contain a Daily Form; each active form has its own import action. Completing only the Daily import does not import the report. Medical source forms are always retained automatically.

**Medical Dashboard** lists imported **EH Medical Forms only** in a left-hand navigator. Select a report to see its measurements and procedures in imported order. Long report names wrap; the navigator scrolls vertically only. There are no charts or laboratory-category groupings. The list is newest first and paginated at 50 reports. Daily medication and symptoms stay in Daily Assessment and the Calendar's Daily Log view. Refresh rebuilds the shared database boundary and preserves the selected report and scroll positions; background updates show a notice until you refresh.

Four fictional [manual-import examples and catalog setup instructions](<docs/examples/health/00 Start here.md>) cover a laboratory report, an imaging report, a Daily Form with medication/symptoms, and a Daily Form with explicit `none`. Use a disposable database for those examples.

The [Medical Dashboard review set](<docs/examples/medical-dashboard-review/00 Start here.md>) contains five unimported source notes dated October 20–25, 2026. Each note pairs a Daily Form with a Medical Form so both dashboards can be reviewed, including explicit `none`, unrecorded sections, repeated results, and imaging findings.

The collection workflow has two parts:

- **During an ordinary day**, a person or agent records doses actually taken and symptoms actually experienced in that day's Daily Form. Blank sections remain unrecorded; an explicit `none` records an absence.
- **When a medical report is available**, a person or agent retains the source document and transcribes it into one Medical Form, using compact Measurements and Procedures rows. A laboratory report with 34 results is one form. A hospital discharge summary describing several days of treatment is also one form. Each separate report has its own form; do not create a separate form per result or maintain one growing form for an entire medical episode.

The scope is high-quality collection: preserve identities, observations, context, dates, and source material. Report generation and interpretation are outside this collection design.

### Daily Medication and Symptoms

Current Daily Forms group their entries as follows. Older flat `##### Medication`, `##### Symptoms`, `##### Transactions`, and `##### Valuation Rates` headings remain readable, but do not duplicate a section in both formats.

```markdown
##### Medical
###### Medication
ENTRIES:

###### Symptoms
ENTRIES:

##### Financial
###### Transactions
ENTRIES:

###### Valuation Rates
ENTRIES:
```

The sections appear in both [Daily Form templates](<EH Forms/the daily form with explanations.md>):

| Section | Entry format | Meaning |
| --- | --- | --- |
| Medication | `time (hh:mm) \| medication \| amount \| notes` | One dose actually taken; its canonical medication definition supplies the amount's unit. |
| Symptoms | `time (hh:mm) \| symptom \| notes` | One symptom occurrence, with its context in the person's own words. |

Every field in these rows is required. Times use 24-hour `HH:mm`; medication amounts must be positive numbers; names can be canonical names or aliases. Notes hold context such as route for medication, or onset, duration, severity, and interference with work for symptoms. There is no separate symptom severity field and no optional-column variant. Use `none` in a notes field when there is no additional context. Missing facts must not be filled with guessed times, identities, or amounts.

Medication must be defined in the **Medications catalog with a dose unit**. Each canonical record requires a name and one dose unit, such as `tablet`, `mL`, or `mg`, and identifies the product's strength and formulation where relevant. Aliases point to the same canonical medication record. A bare medication name without a defined unit is insufficient for recording an amount.

For a product named `Example medicine 10 mg tablet` with dose unit `tablet`, an amount of `1` means one tablet, not one mg. An alias must identify the same product, not silently combine different strengths or formulations. The entering person or agent checks the canonical unit, converts only when the conversion is established, and retains the original amount and unit in notes when converted. Resolve missing catalog records or units instead of guessing. The stored intake record retains the unit used at entry so a later catalog edit cannot relabel historical doses. Prescriptions, planned doses, and skipped doses do not belong in Medication.

The symptom catalog groups equivalent symptom names while retaining each entry's original notes. Headaches, runny nose, abdominal pain, drowsiness, brain fog, and everyday allergic symptoms or reactions belong here. A clinician's documented finding belongs in the Medical Form for that report. Repeated occurrences can have separate timestamped rows. Use **Command Center → Health** to stage canonical health records and aliases as Daily Admin Events, then confirm a full Daily import.

For example, these are symptom rows:

```text
10:30 | Headache | Started while working; distracting, but I continued.
14:15 | Brain fog | Felt fuzzy and struggled to follow my reading.
```

To explicitly record a symptom-free day, write:

```markdown
##### Medical

###### Symptoms

ENTRIES:
none
```

The same standalone `none` in Medication means no medication was taken that day. It must be the only entry in that section. An empty or omitted section means **unrecorded**, never `none`, zero, or a negative observation. The two sections are independent. A `none` used inside a row's notes field means only that there are no additional notes.

### Medical Form: one source report

Use the [explained Medical Form](<EH Forms/the medical form with explanations.md>) or the [minimal Medical Form](<EH Forms/the minimal medical form.md>). It begins with `#### EH Medical Form`, has one Measurements section and one Procedures section, and ends with `#### END`. There are no separate sections for Vital Signs, Conditions, or Allergies.

The header records shared context once:

| Field | Definition |
| --- | --- |
| `report` | Required: a descriptive title for this source report or consultation record. |
| `performed` | Sample collection, examination, or treatment date; use `YYYY-MM-DD`, optionally followed by `HH:mm`. A report covering several days can use `YYYY-MM-DD to YYYY-MM-DD`. |
| `reported` | Date the report was issued or the clinician documented the findings, optionally followed by `HH:mm`; distinct from when it was received or entered. |
| `report id` | Blank on initial import; use the stored report ID when reimporting a moved source note. |
| `source` | Vault-relative path to the original report or consultation note. |

Unknown header dates or an unavailable source path stay blank. A filename is not evidence of when a sample was collected. When a hospital summary or another complex report contains entries from different dates, preserve each known date, time, page, or location in the relevant row's notes. Do not assign the report's issue or discharge date to every measurement or procedure. Keep the source document available for details that are not extracted.

### Measurements, values, and units

Measurements use `measurement | value | notes`. A measurement is the thing observed; its catalog definition supplies a canonical name, aliases, accepted value type, and a unit when applicable. A value is the result recorded for this observation. The word **value** includes qualitative and textual results as well as amounts.

| Example measurement | Example value | Intended value type |
| --- | --- | --- |
| Systolic blood pressure | `118` | Numeric, in the catalog unit. |
| Blood in urine | `no` | Qualitative. |
| Urine protein | `trace` | Qualitative. |
| A laboratory measurement | `<0.01` | Numeric with its comparison operator preserved. |
| Chest X-ray impression | Written conclusion from the report | Text. |
| Clinician assessment | The clinician's recorded assessment | Text. |

The examples describe entry shapes, not facts about a user. Accepted values depend on the measurement. `No`, `negative`, `trace`, `indeterminate`, and `not performed` must retain their distinct meanings where applicable; do not force them into numeric zero or infer them from a missing result.

For numeric measurements, the entering person or agent converts the source value into the catalog's unit when the conversion is established. Preserve the original value and unit in notes when converting, and retain the source report's reference range and flag when supplied. Resolve uncertain conversions instead of guessing. The database record snapshots the unit used at import so later catalog edits cannot relabel historical values. A bare number alone cannot prove that a conversion was correct.

Use separate rows for each component result of a panel such as a CBC. Preserve distinctions such as left/right or specimen when they identify different measurements; aliases must not collapse different measurements. Multiple observations of the same measurement in one report remain separate rows, with their dates and context in notes.

X-ray, ultrasound, endoscopy, and other narrative findings fit the same format: extract clearly identifiable measurements and preserve useful written findings or the report's impression as text-valued rows. Do not force every sentence into a number or yes/no answer. Long text may wrap visually in the editor; retain the original report for the full narrative. Keep each row on one physical line. Encode a literal pipe as `\|`, a line break inside a field as `\n`, and a literal backslash as `\\`. All row fields must be nonempty; `none` in a notes field means no additional context.

### Procedures

Procedures use `procedure | notes`. The canonical procedure name or alias identifies what was done; notes retain its known date, time, site, laterality, and other context. Examples include chest tube insertion, chest tube removal, endoscopy, and ultrasound. Findings from those procedures belong in Measurements in the same form. A recommendation or order must not be entered as though the procedure was performed.

Leave an unrecorded Medical section blank. A standalone `none` is an explicit assertion of no entries for that section and must not be mixed with rows. A negative value in one measurement row applies only to that measurement. Further sections and additional columns are unnecessary for the agreed collection workflow.

## Refreshing without losing your place

Examined Human checks for database changes in the background. These checks leave the page you are reading in place. If the database or the note being assessed changes, the tab shows **Updated data available** (or **Source note updated**) with a **Refresh** button. You can finish reading before loading the changes. Unchanged checks stay invisible.

Choosing **Refresh** reloads the database and all open EH tabs while preserving their scroll positions, including assessment timelines and sidebars. The Calendar also keeps its exact horizontal position. Your own confirmed import actions still refresh the open tabs when they finish. A source notice concerning a WAL checkpoint means you must first close or checkpoint the external database writer before refreshing.

## What to do with forms after importing

After an import succeeds, you have three valid choices:

- **Keep the note.** This is recommended when you want a permanent, human-readable record of what happened, what you planned, and what was submitted to the plugin.
- **Remove only the imported form automatically.** Enable the Daily cleanup switch in Settings. After a confirmed database import, Examined Human removes the exact validated form block while preserving surrounding journal text and other forms.
- **Delete or edit the source manually.** Imported information remains in the database, so the form is not required for ordinary dashboard display.

Medical Forms have no automatic cleanup switch: import always retains them. You may remove a Medical source note manually, but its dashboard link will no longer reach the original note and you will need to reconstruct the complete form to reimport it. Keep the original attached report independently.

Remove source material only after confirming that the import succeeded and the information appears correctly. Deleting an unimported form also discards staged changes that have not yet been applied. If automatic cleanup notices that the form changed after validation or cannot identify one exact block, it safely leaves the note untouched; the completed database import is not falsely reported as failed.

## Dashboard guide

Select the **Stoic portico icon** in Obsidian's right sidebar to open the **Examined Human** dashboard navigator. It is added when the plugin loads; the matching ribbon icon and **Examined Human: Open dashboard navigator** command also reveal it.

Each dashboard has a simple Lucide line icon and a colored selection accent. Select its name to replace the dashboard in the current EH tab. If the main tab contains a note, another plugin, or a pinned dashboard, EH opens a new tab instead. Selecting the dashboard already visible keeps its current display.

To open an additional tab, **Ctrl-click** on Windows/Linux or **Cmd-click** on macOS, middle-click, or use the **↗ button** beside the dashboard name. The same ↗ button is always available on mobile. The mobile sidebar closes after a selection so you can see the dashboard.

Open **This day so far** or **This week so far** for activity and commitments. Open **Dashboards** for navigation. All three folds remember their open/closed state and begin collapsed. The all-time activity summary is at the bottom. Background changes show an update notice. The refresh button rereads the selected database and refreshes all open EH views.

Dashboard commands remain available in the Obsidian command palette, prefixed with `Examined Human:`. Each dashboard-opening command opens a separate tab, even when that dashboard is already open.

### Calendar dashboard

The calendar shows sessions on a horizontally scrollable sequence of days and a vertical 24-hour timeline. Past, current, and future dates can show valid sessions from a discovered, unimported Daily Form as solid cards. Overdue unimported dates are marked in red; canonical data takes precedence. The optional **Show projections** control displays dashed virtual commitment blocks and untimed date-specific reminders. Click a session for its exact time, duration, type, notes, and available details.

Use it to answer: **When did I spend time, and what did I spend it on?**

Click a date heading such as **SAT Oct 24** to open its **Daily Log** in a pop-up over the Calendar. It uses the same Daily Assessment report, including medication and symptoms, with no import or reimport controls. Unimported forms can be edited through the shared staging controls. The bottom note directs imports to Daily Assessment. Imported days show stored records; pending Daily Forms show their validated preview. The requested date is retained even outside the recent-note list. Closing the pop-up returns to the unchanged Calendar and its scroll position.

### Daily Assessment

On wider desktop panes, the day timeline uses the Calendar's configured desktop day width, with only the Time by engagement/session type summary on the right. Long time summaries scroll within that section. Foods, finance, exercises, medical entries, and notes remain full width below. Narrow panes and phones retain the full-width stacked report.

The time chart can switch between **Time by engagement** and **Time by session type**, both here and in the active-file import preview. Session-type grouping uses the explicit session type, falling back to the engagement type when blank. Related types are combined: academic/course/certification/exam time becomes Study; career/startup time becomes Work; authorship/article/book/speech time becomes Writing; fitness becomes Exercise; relationship becomes Social; and Chore joins Maintenance. Reading, Research, Thinking, Practice, Meditation, and Leisure stay separate. An engagement named exactly Sleep always has its own Sleep category. This changes only the chart, not stored records or the inferred daily activity flags; totals use `hh:mm`.

Daily Assessment lists discovered forms and imported days, newest first. It previews and validates Daily Forms, imports past dates only, and offers explicit full-day reimport for imported dates. A form that fails validation can still show a partial assessment of valid rows and metrics. The import error log lists blockers and offers any available resolution actions. Import and reimport confirmations still require the complete strict validation.

When a form refers to an unknown engagement, food, exercise, or account, Daily Assessment can help stage the missing canonical record or alias into that unimported note. Revalidate after staging.

For an unimported date, use **Create Daily Form** when none exists, or the **+** buttons to stage sessions, food, transactions, exercises, medication and symptoms. Click or drag an empty part of the timeline to prefill the session interval. Select existing rows to edit or delete their exact source lines. Catalog suggestions include canonical names and aliases; an unknown name remains a draft and blocks strict import until resolved. Manual commitment confirmations are staged under the Daily Form's Commitments section. If the note changes after the report or dialog opens, refresh instead of overwriting it. Imported dates are read-only here; a full confirmed reimport is required to correct canonical facts. Embedded reports remain read-only.

Staging a row revalidates the matching Daily draft and updates its report while preserving date navigation and scroll position. It does not reload unrelated dashboards, synchronize Calendar planning, or import anything into the database.

The shared **Validation errors** card lists every strict parser/import diagnostic in numbered order, with a copy button. It appears in the Daily Assessment dashboard, the Calendar Daily Log, active-file assessment confirmation and inline Daily reports. Valid draft rows can still be reviewed; a partial preview never authorizes import.

Use it to answer: **Is this day ready to import, and what exactly happened that day?**

### Historical Weekly Assessment

The active dashboard has been replaced by Commitments. Historical Weekly assessments remain available through the read-only weekly inline report.

### Commitments

Commitments are intentions associated with one or more canonical engagements, not separate check groups or synchronized Markdown settings notes. Enable the schema in **Settings → Examined Human → General → Tools and maintenance → Update to schema v1** after reviewing the migration preview and backup. An engagement may have one parent; recursive scopes include that parent and all descendants without changing ownership of any facts. Stage administration in an unimported Daily Form:

```md
##### Admin Events
ENTRIES:
ENGAGEMENT_UPDATE | Linear Algebra | parent=Mathematics | color=#2563EB | emoji=📐
COMMITMENT_CREATE | Math weekly | 2026-11-28.. | recursive(Mathematics) | weekly | sessions.duration >= 10h
COMMITMENT_CREATE | Read | 2026-11-28.. | Reading | daily | manual @ 1900-2200
COMMITMENT_CREATE | Birthday | 2026-12-15..2026-12-15 | Friendships | once | manual
```

In **Command Center → Engagements**, use the existing editor to stage a parent, optional linked Markdown note path, color or emoji alongside ordinary engagement attributes. In **Command Center → Commitments**, search for an existing commitment, expand its definition, and stage an update, discontinuation or succession; the Create button stages a new definition. Enter only changed fields for updates (use `null` to clear an optional attribute). These actions preview and confirm Markdown Admin Events; nothing is canonical until a valid full Daily import. Active semantic commitments must be superseded rather than rewritten.

Named updates preserve omitted fields; `null` clears an optional value, and JSON-style quotes protect delimiters in text values. The old positional catalog commands remain supported. Commitments support `once`, `daily`, `every Mon, Wed, Fri`, `weekly`, `monthly`, `seasonal` (calendar quarters), `yearly` (whole calendar year), and `yearly on MM-DD` (annual anniversary), inclusive date bounds and a blank end for indefinite recurrence. Weekly schedules capture the default first day of week (Monday unless changed in Settings); append `week_start=Sat` to override it. One-off commitments replace separate appointments; optional `planned_start=09:00 | planned_end=10:00` identifies a planned time, not logged activity.

Manual confirmations are ordinary rows inside the relevant Daily Form:

```md
##### Commitments
ENTRIES:
Read | 21:35
```

Only past dates can be canonically imported or reimported. At confirmed import, EH evaluates daily and longer-period commitments that close on that date, in the same transaction as the facts. Missing closing-day imports are failed until the user imports them; a weekly occurrence evaluates the whole normal week even if created on the last day. An unrelated later import does not rewrite a stored result. To correct a longer-period result, correct the relevant Daily Forms and reimport the closing date. Financial commitment conditions convert all scoped transactions, including transfers; missing conversion coverage is an import blocker. Supply the necessary rate in the closing Daily Form's Valuation Rates section and preview again.

Active semantic definitions cannot change in place. Stage `COMMITMENT_DISCONTINUE | name | YYYY-MM-DD` or `COMMITMENT_SUPERSEDE | [old name] | inherit=true | new name | YYYY-MM-DD.. | scope | schedule | condition` when intentions change; purely presentational attributes may be changed with `COMMITMENT_UPDATE`. Set `streak_enabled=false` (or `true` / `auto`) on creation or update to control native streak presentation; bounded runs, anniversaries and one-offs do not display automatic streaks. Historical counters remain available in SQL. Past outcomes remain stored, and streak inheritance uses completed calendar durations.

The sidebar and Commitments dashboard share the same stored outcomes and provisional evidence. Use the portfolio search, lifecycle/cadence/domain filters, expandable occurrence history, progress and eligible streaks. The same annual and lifetime weekly heatmaps show the date and stored result of each occurrence. In weekly view, a daily or selected-weekday commitment passes only when every applicable day passed; incomplete periods stay neutral. A green tick with Draft identifies provisional success based on unimported facts; it is not a finalized result. Click the circle beside a manual commitment to stage or remove its confirmation in today's Markdown; if the current time is outside the rule window, enter the actual confirmation time. Mixed conditions become green only when all required conditions pass. No result is written to SQLite until confirmed import. Closing-date import previews show proposed evaluations before any write.
#### Calendar projections

Automatic projections use remaining session duration, count, or distinct-day targets (unambiguous lower bounds, including AND conditions). They avoid recorded and valid staged sessions, use each applicable condition's time window and the configured available hours, and share allocations across overlapping scopes. Count estimates sample prior session lengths or a stable pseudo-random 10–120 minute estimate when no history exists. A fixed timed commitment has a dashed block unless it conflicts with a session. Untimed one-off and annual date reminders appear above the day. When concurrent forecasts or insufficient capacity prevent a sequential schedule, EH displays a warning. The planner is a bounded heuristic, not a guarantee that the workload is feasible; it never writes projected events to the database or a form.

#### Programmable sidebar

Settings includes a **Programmable sidebar** editor with a YAML outline preview, validation, reset and copy. The default needs no configuration. An example:

```yaml
version: 1
sections:
  - id: week-focus
    title: Mathematics
    blocks:
      - type: commitments
        range: this-week
        engagement: Mathematics
        recursive: true
      - type: analysis
        render: metric
        title: Canonical sessions
        sql: SELECT COUNT(*) AS value FROM sessions
  - id: navigation
    title: Dashboards
    blocks:
      - type: navigation
```

Native block types are activity, commitments, calendar (date links), file, navigation and lifetime. Analysis blocks accept the same SQL and presentation options as eh-analysis. Native blocks use bounded relative/absolute date ranges; commitments can filter by cadence, evidence domain, engagement, and recursive scope. SQL sees the read-only database, not draft forms. Invalid configuration falls back to the default; navigation remains available if the custom layout omits it.

### Inline assessment reports

Use a fenced `eh-report` block in any note. Daily reports accept a date. Weekly reports accept a date within the week or an ISO week number. The ISO week form uses the configured first day of that week (Monday by default).

```eh-report
daily 2026-11-24
```

```eh-report
weekly 2026-W36
```

Daily blocks render the shared read-only assessment. Legacy weekly blocks review imported historical data only; no new Weekly plan workflow is exposed. Use `calendar 2026-11-23..2026-11-29`, `engagement #12 past-30-days`, or `commitments this-week` in the same block type for more native reports.

### Programmable inline analysis

Use an `eh-analysis` code block for custom reports over the actual SQLite data. SQL-only blocks render a table; optional YAML presentation settings before a `---` line select charts, metrics, heatmaps, progress, commitment lists, and hierarchy/graph renderers. Optional quoted hex `color`, `colors`, `color_column`, `background`, and `text_color` settings customize visual accents and text without affecting the query. Nothing is parsed from unimported Markdown.

```eh-analysis
render: bar
title: Logged sessions this week
range: this-week
x: date
y: minutes
format: duration
---
SELECT date, SUM(duration_minutes) AS minutes
FROM sessions
WHERE date BETWEEN :from AND :to
GROUP BY date ORDER BY date;
```

Each inline block has a **Refresh** control. Background changes show an update notice without rebuilding its content. Read the [complete inline analytics guide](docs/ANALYTICS.md) for renderer column roles, raw schema discovery, canonical-vs-provisional records, date presets, limits, and examples suitable for users and agents.

### Engagement Dashboard

Search for a canonical engagement name or alias in the toolbar. Choose **Past days**, **All time**, or **Custom dates**. The activity heatmap uses the engagement's own color when configured, otherwise its type color from Settings. It scales intensity to that engagement and highlights the selected period. Parent engagement reports include descendants by default; switch to direct facts to exclude descendants. Sessions retain their canonical owners. Hover or select a square for the logged time, and switch between **Day** and **Week** at the top of the card. Day mode displays a whole civil year (365 or 366 days), aligned to the configured first weekday, with a selector for years containing imported dates. Week mode displays 52 columns by 100 rows (5,200 consecutive weeks), with optional birthday anchoring in Settings and a scrollable viewport. Click a square for its exact date or week and recorded activity; dates without observations say so. Today uses a gentle blue glow, selected ranges white, engagement start/target dates green, and completion dates red.

The milestone timeline follows the selected range, with alternating callouts above and below its common horizontal line. Open a milestone for its notes, measurements, and owner session. In Settings → Examined Human → Styling, choose a **Milestone timeline color** or reset to your theme accent. The **Sessions** list starts in chronological order and supports grouping by session type and sorting by duration.

The **Transactions** ledger shows every linked transaction in the selected period and totals by native currency. **Net Flow** converts each amount into the configured reference currency using the latest rate on or before its transaction date. The card reports transactions with missing conversion rates.

#### Appointments

Appointments are now represented by one-off commitments (see the Commitments section). The former appointment command and table are retired; planned events remain distinct from logged sessions. The Calendar renders eligible future commitments as display-only projections.

Use it to answer: **What is the complete story of this project, relationship, practice, course, or goal?**

### Financial Dashboard

The Financial Dashboard shows balances as of a selected date, account and net-worth history, period inflow and outflow, financial activity by engagement, recent transactions, and neutral cash-flow and balance trends. You can inspect one account or all accounts and use native units or your configured valuation view when rates are available.

It can also stage an opening balance or reconciliation into a Daily Form. A period's net flow is activity during that period; it is not the same thing as an account balance.

Use it to answer: **What do my accounts show, how did money move, over the selected period?**

### Nutrition Dashboard

The Nutrition Dashboard shows recorded nutrient trends, meal and food breakdowns, and data coverage. No prescribed dietary regime is shown.

Use it to answer: **What did I eat, how complete is the evidence, over the selected period?**

### Exercise Dashboard

The Exercise Dashboard shows training days, workout time, detail coverage, exercise volume, performance maxima, distance, measured duration, muscle exposure, and recent workouts. Ordinary exercise sessions still appear even when you did not record structured sets.

Use it to answer: **How consistently am I training, and what does the recorded performance show?**

### Command Center

The Command Center is the maintenance workspace for engagements, foods, exercises, accounts, health catalogs, aliases, valuation rates, and batches of Admin Events. Search existing records, prepare changes, choose an unimported Daily Form, review the proposed rows, and stage them. Its **Health** tab lists measurements, symptoms, medications, and procedures with their names, units, types, and aliases. Add or edit there to stage the corresponding Daily Admin Events. Raw Admin Events can also maintain the type vocabularies with `SESSION_TYPE_ADD`, `SESSION_TYPE_REMOVE`, `ENGAGEMENT_TYPE_ADD`, and `ENGAGEMENT_TYPE_REMOVE`; removal deactivates a type for new input without deleting historical references.

Use it to answer: **What canonical names does my system know, and what correction should I stage next?**

### Medical Dashboard

Choose **Medical** in the EH sidebar or run **Examined Human: Medical Dashboard**. The left-hand navigator lists only imported EH Medical Forms, newest first, with up to 50 reports per page and vertical-only scrolling. On narrow screens the navigator moves above the details. Select an item to replace its details in place; this does not open a separate tab.

A report shows its report ID, dates, recording states, measurements, raw values, original units, notes, and procedures. A Daily medical log shows actual medication intakes, dose units, symptom occurrences, and the distinction between `none` and unrecorded. Rows retain their imported order rather than being alphabetically regrouped. **Open source note** opens the source note; **Refresh** reloads all EH views while preserving selection and scroll positions. Unimported source forms do not appear as imported records, and the dashboard does not currently provide trends, charts, laboratory categories, or medical interpretation.

Use it to answer: **What did this report or Daily medical log actually record, and where is its source?**

## A practical daily and weekly routine

1. Create today's Daily Form with `EH form: unimported` in its frontmatter.
2. Use commitments for planning. Add or edit actual or anticipated rows in unimported Daily Forms when useful; virtual Calendar projections never stage rows.
3. During or after the day, fill in what actually happened.
4. Validate the complete form and import it after its date has ended. Today and future-dated Daily Forms remain review-only.
5. Keep the form as part of the readable journal, remove it manually, or enable the matching post-import cleanup switch.
6. At the start of a week, review your commitments and their remaining projected workload.
7. Review stored closing-date commitment outcomes and use inline analysis for personal reports.

Use **Examined Human: Reload EH.db and refresh all dashboards** whenever you want every open view to reread the selected database immediately.

## Troubleshooting the first setup

### The plugin does not appear

For a manual installation, confirm that `.obsidian/plugins/examined-human/` contains `main.js`, `manifest.json`, and `styles.css` directly—not inside another nested folder. Reload Obsidian and check that the plugin is enabled under Community plugins.

### Test connection fails

Confirm that the Database path ends in `.db`, is relative to the vault root, and points to the database you intended. For a new installation, create the database before testing it. For an existing database, make sure the file is actually inside this vault.

### A form is not discovered

Check all four boundaries:

1. the note has `EH form: unimported` or `EH form: true` at the top;
2. the selected discovery mode includes that note;
3. the form begins with the exact EH Form heading and contains a valid date;
4. the form ends with `#### END`.

If you chose Journal-folder discovery, also verify the configured Journal folder. If you chose the recommended marker-based mode, the form can be anywhere in the vault.

### Import reports an unknown name

Sessions and plans need a known engagement; transactions also need a known account; meals need a known food; structured exercise rows need a known exercise. Correct a misspelling, use an existing alias, or stage the missing canonical record through Daily Assessment or Command Center, then revalidate.

A full Daily Form may create the missing record or alias under Admin Events and use it elsewhere in that same form. A full Daily import commits the canonical food and its meal records together.

### A typeless session is rejected or missing from the Calendar

Use three fields for an ordinary session: `interval | engagement | notes`. Use four fields only when you need an explicit session type: `interval | type | engagement | notes`. Typeless sessions inherit the engagement type for calendar color. The older blank-type form, `interval | | engagement | notes`, is also accepted.

### A future Daily Form will not import

That is expected. A Daily Form can be finalized only for a past date. Today and future dates are review-only; wait until the date has ended before importing it as canonical fact.

### The database reports unfinished external changes

Close or finish the write in the other SQLite application, then use **Examined Human: Reload EH.db and refresh all dashboards**. Do not replace the database file while another application still has unfinished changes.

### Health says a migration is required, although the connection test passes

The general connection test and the optional health feature have different requirements. Run **Settings → Examined Human → General → Tools and maintenance → Update to schema v1** for the selected database, review and confirm, then refresh. Earlier medical review databases also need this action to remove their old People fields. New databases need no separate health upgrade. The current Daily templates contain Medical sections, so an older database requires the upgrade even when those sections have no entries. If the action says the database is already current but Health still fails, check the selected database path and reload the plugin.

### I staged a health record, but it is missing or import still says “Unknown”

Staging changes only the selected note. Open that Daily Form and complete its confirmed Daily import, then refresh Command Center. A new medication or symptom can be defined and used in that same Daily import. A separate Medical Form must wait until its setup Daily Form is imported. Future-dated setup forms cannot be finalized yet; use an unimported form dated before today if the definition is needed now. Check that setup and report imports use the same selected database.

### There is no Daily Form available for staging

Create one from the Daily template, set a valid date and `EH form: unimported`, and ensure the discovery mode includes its location. Use **Discover forms** if needed. Keep an Admin Events section with a standalone `ENTRIES:` marker. An already-imported day is not a target for new Admin Events; use a different unimported day. The picker also omits unimported dates earlier than your earliest imported day; use a suitable later date (today works if it has not been finalized).

### What belongs in a report, and what belongs in the Daily Form?

Use Daily Medication for actual doses taken and Daily Symptoms for experiences such as a headache or reaction. Use one Medical Form for one source report or consultation, including all of that report's findings and performed procedures. A panel with many results is still one report; a written imaging impression is a text-valued measurement. Define the appropriate catalog records through Command Center first. Do not use blank or `none` to invent a negative finding, and do not enter prescriptions as actual doses taken.

### Will changing a catalog unit change my old health records?

No automatic conversion or rewriting occurs. Imported measurements keep their unit and value-type snapshots; medication intakes keep their dose-unit snapshots. Catalog names and aliases are shared, so renaming a canonical record can change its displayed name on older entries. For a genuinely different medicine, strength, formulation, test, or unit convention, prefer a distinct canonical record rather than relabeling one identity. Review the unit before entering or reimporting any amount.

### Why is a day or report missing from Medical Dashboard?

Refresh and check the selected database. A Daily medical log appears only after the full Daily Form is imported and at least one health section contains rows or explicit `none`; a day with both sections unrecorded has no entry in this list. A Medical Form requires its own separate import even when its source note also contains an imported Daily Form. Use **Older** and **Newer** when more than 50 records are available. Staged catalog definitions and unimported notes are not imported medical records.

### Where are Manage health catalogs and the People selector?

The **Health catalogs** command now opens **Command Center → Health**; the old direct-save dialog has been replaced by normal Daily staging. People selection has been removed. Each vault represents one owner; keep another person's records in a separate vault.

### How do I open a second dashboard on a phone or read the update notes again?

Use the **↗ button** beside a dashboard in the EH sidebar to open a new tab on mobile or desktop. Normal selection reuses an unpinned EH dashboard tab. Update notes appear after a changed review-build notice and can also be opened from Settings. The notice is width-limited on laptops and scrollable on smaller screens; dismissing it does not change any records.

## Data ownership and safety

- Your notes and database remain in your vault.
- Examined Human does not upload your data or fetch market prices.
- Imports and staged changes require review and confirmation.
- Finalized writes create backups according to your retention setting.
- The plugin refuses unsafe paths and avoids overwriting another program's unfinished database changes.
- Vault synchronization is your choice and is not provided by the plugin.

Keep independent vault backups, especially before connecting or upgrading an existing database.

## Current boundaries

Examined Human does not provide reminders, notifications, automatic exchange rates, market-price fetching, recurring transactions, recurrence rules, calendar synchronization, or automatic repair of ambiguous old data. Sessions that cross midnight must be split across two dates.

Medical import supports recorded findings and procedures; it does not provide clinical interpretation, automated unit conversion, OCR, or image analysis.

These limits keep the system focused on deliberate recording, reviewable plans, and evidence you control.

## For developers

Build instructions, validation commands, repository structure, database and import architecture, safety invariants, and release guidance are in [DEVELOPMENT.md](DEVELOPMENT.md). User-visible release history is in [CHANGELOG.md](CHANGELOG.md).

## Fork attribution and license

This project began as a fork of [seonggoos/obsidian-schedule-calendar](https://github.com/seonggoos/obsidian-schedule-calendar). Its Obsidian view scaffolding and overlap-layout foundation were adapted for a different data source and interaction model.

[MIT](LICENSE) — Copyright (c) 2026 seonggoos and Copyright (c) 2026 OssAhmad.
