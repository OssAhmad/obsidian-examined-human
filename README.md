# Examined Human

*For my dear RayRay.*

Examined Human is a local-first Obsidian plugin for planning, recording, and reviewing a life through one connected body of information.

Log and edit entries directly in the plugin. Examined Human connects those records to a calendar and dashboards for time, commitments, money, food, exercise, milestones, and health. Markdown is optional for exports, bulk imports, and source medical reports.

The connecting idea is an **engagement**: anything you meaningfully engage with, such as a person, relationship, course, project, practice, responsibility, hobby, or long-term goal. Sessions, transactions, milestones, and plans can all point to the same engagement.

Examined Human runs on desktop and mobile. Your notes and database remain in your vault. It does not require an account, server, Python installation, or cloud service.

**Access and privacy.** EH reads the selected database and only reads a form when you explicitly choose its note for import. It does not enumerate the vault to find forms. EH does not access the system clipboard. You can copy or paste selected text using your device's normal controls. SQLite runs locally via the bundled SQL.js WebAssembly, including the analytical worker. EH does not send vault data to an external API.

> Current release: [**0.10.2**](https://github.com/OssAhmad/obsidian-examined-human/releases/tag/0.10.2)
> Requires Obsidian **1.8.7 or newer**

This README is the user manual and feature reference. See [CHANGELOG.md](CHANGELOG.md) for the release history and upgrade notes.

The [standalone Android preview](android/README.md) is another way to quickly log sessions, transactions, and other daily entries when you are away from your laptop. It works offline without opening Obsidian and does not provide automatic sync.

## Daily Assessment: save now, validate later

**Save** keeps entries as database drafts, even if a time or engagement is missing. Valid entries appear in their usual sections. Rows that need fixing appear at the top. **Validate Day** finalizes the entries and evaluates commitments that close on that date. No Markdown note is needed.

Past unvalidated dates are red, today is blue until validated, and validated days are faint green. Select a future date with the calendar. It stays pinned above today as a bright green card once you save a draft; an empty future date appears only while selected.

**Bulk Edit** opens the selected day's working Markdown for editing and normal copy/paste. **Import Daily Form** reviews and merges a chosen note into the draft. It never validates the day.

## Find your way

- [Install](#installation) and [complete first-time setup](#first-time-setup-from-installation-to-a-working-plugin)
- [Log, import, and correct a day](#how-information-moves-from-a-note-into-the-plugin)
- [Set up health catalogs and import Medical Forms](#health-records)
- [Look up health catalog command formats](#health-admin-event-reference)
- [Switch dashboards and understand what they show](#dashboard-guide)
- [Keep or remove imported forms](#what-to-do-with-forms-after-importing)
- [Troubleshoot setup and health features](#troubleshooting-the-first-setup)
- [Ready-to-use report examples](docs/EXAMPLE-REPORTS.md) and [analytics reference](docs/ANALYTICS.md)
- [Developer documentation](DEVELOPMENT.md)

## What you can do with it

1. Create an engagement in Command Center, such as a project, course, or habit. Add a commitment there when you want to plan ahead.
2. Open **Daily Assessment** and save what happened. Use **Add Snippet** for entries you repeat.
3. Use **Validate Day** when you're done logging, then review the Calendar and dashboards. **Bulk Edit** opens the working Markdown, which you can select and copy.
4. Use **Import Daily Form** only if you want to bring entries in from Markdown.

Editing a Markdown note never silently changes the database. Import merges into a draft, and only Validate Day finalizes it. Future commitment projections are planning only. Historical Weekly and Budget records remain available for read-only analysis.

## Installation

### Install from Community plugins

Install [Examined Human from the Obsidian Community directory](https://community.obsidian.md/plugins/examined-human), or use these steps in Obsidian:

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

To log your first session, create or connect a database, add an engagement in Command Center, then open Daily Assessment. The Markdown and practice steps below are optional.

### 1. Choose or create your database

Open **Settings → Community plugins → Examined Human**.

In **Database path**, enter the location of the database relative to the root of your vault. For example:

- `EH.db` puts it at the vault root.
- `data/EH.db` puts it inside a `data` folder.

Do not enter a Windows drive path, an absolute path, or a path outside the vault.

Then choose one route:

- **New user:** enter the path you want and select **Create Schema v1 database**.
- **Existing user:** enter the vault-relative path of your existing compatible `.db` file.

Select **Test connection**. New databases include a small starter catalog of foods and exercises with default muscle mappings. Existing databases are not reseeded. You still create your own engagements and accounts.

If you are connecting an older pre-1.0 database and Settings offers an upgrade, make an independent copy first, preview the upgrade, read the confirmation carefully, and then decide whether to proceed.

### 2. Open Daily Assessment

Open **Daily Assessment** from the Examined Human sidebar or the command palette. Select a date and use **+** or **Edit** beside a section. **Save** keeps your entries as a draft without a note. When it's ready, select **Validate Day**, then open Calendar to find the recorded session.

### 3. Optional Markdown forms

Use **Bulk Edit** in Daily Assessment to edit or copy the working Markdown. Apply merges it straight into the selected day's draft, leaves omitted rows alone, and reports any replaced lines above the button. The plugin does not search for forms or access the clipboard. Open the chosen note and run **Examined Human: Import Daily Form** or **Examined Human: Import Medical Form from Current Note**.

### 4. Use Markdown templates if needed

Use the active Daily and Medical templates:

| Active form | Explained | Minimal |
| --- | --- | --- |
| Daily | [Daily Form with explanations](<EH Forms/the daily form with explanations.md>) | [Minimal Daily Form](<EH Forms/the minimal daily form.md>) |
| Medical | [Medical Form with explanations](<EH Forms/the medical form with explanations.md>) | [Minimal Medical Form](<EH Forms/the minimal medical form.md>) |

The Daily templates include manual commitment confirmations. Command Center creates commitments and hierarchical engagements. Neither commitments nor engagements require a separate form. The deprecated dietary-regime fields have been omitted; recorded food and nutrient observations are still supported.

**Deprecated in 0.9.9 — historical reference only.** These files retain their old structure and have `EH form: false` as historical metadata. Do not use them for new imports.

| Retired form | Historical explained template | Historical minimal template |
| --- | --- | --- |
| Weekly | [Deprecated Weekly Form](<EH Forms/the weekly form with explanations.md>) | [Deprecated minimal Weekly Form](<EH Forms/the minimal weekly form.md>) |
| Budget | [Deprecated Budget Form](<EH Forms/the budget form with explanantions.md>) | [Deprecated minimal Budget Form](<EH Forms/the minimal budget form.md>) |

The templates, including historical Weekly/Budget examples, also have [Persian versions and a Persian usage guide](<EH Forms/fa/README.md>). Persian names, notes, explanations, and examples are supported. Parser keywords, section headings, command/type codes, weekday labels, and numeric date/time syntax remain unchanged; the Persian guide explains these boundaries. This translates the templates, not the plugin interface or its calendar system.

The Daily templates group Medication and Symptoms under Medical, and Transactions and Valuation Rates under Financial. Existing databases need the confirmed **Settings → Examined Human → Tools and maintenance → Update to schema v1** action before importing health entries. Read [Health records](#health-records) for catalog setup, Medical import/reimport, and the plain records dashboard.

Start with the explained forms. Use the minimal forms after the entry formats feel familiar.

Paste a form into a note or use an Obsidian template. Replace template expressions with the actual ISO date before importing. Frontmatter does not control imports.

Keep these structural elements unchanged:

- the `#### EH Daily Form` or `#### EH Medical Form` heading;
- the date fields inside the form;
- the section headings and required `ENTRIES:` markers;
- the closing `#### END` marker.

A note may contain one form of each kind. The form's internal dates determine what it represents; the filename alone does not.

The current Daily templates intentionally omit `sleep_hours`, `calories`, `protein_g`, `studied`, `worked`, and `exercised`. Those values are calculated during assessment and import, displayed in the report, and stored in the database without requiring duplicate manual entries.

### 5. Create the minimum personal vocabulary

An empty database knows the allowed general types, but it does not know the names from your life. Before logging sessions, create at least one engagement. Add the other kinds of records only when you intend to use their sections:

- an **engagement** is required for sessions, commitments, milestones, and transactions;
- an **account** is required for transactions;
- a **food** is required for meal rows;
- an **exercise** is required for structured Exercise Details;
- a **medication** with a dose unit or a **symptom** is required for the corresponding Daily health row;
- a **measurement** with a value type (and a unit for numbers), or a **procedure**, is required for the corresponding Medical Form row.

Create the first records in **Command Center**, or paste commands into **Batch**, review the preview, and choose **Apply to database**. For example:

```text
ENGAGEMENT_CREATE | Learning Examined Human | practice | active |
ACCOUNT_CREATE | Cash | cash | USD |
EXERCISE_CREATE | Walking | cardio
FOOD_CREATE | Oats | grain | 389 | 16.9 | 66.3 | 6.9 | 0.01 | 10.6 | 0 | plain oats | [oatmeal]
```

To begin tracking time, create an engagement. Use trusted nutritional values for real foods. After confirmation, the records are available to Daily and Medical imports.

### 6. Optional: learn in a temporary database

After you create your initial records, you may want to explore immediately without filling your real history with experiments.

1. Write down your real **Database path** exactly.
2. Change it to a clearly temporary vault-relative path, such as `sandbox/EH-demo.db`.
3. Select **Create Schema v1 database**, then **Test connection**.
4. Copy a Daily Form and use a past date that is only for the demo.
5. Repeat the minimum seed with obviously fictional names, such as `Demo Project`, `Demo Cash`, `Demo Meal`, and `Demo Exercise`.
6. Add several dummy sessions, a meal, a transaction, exercise sets, and a milestone.
7. Import the form into the demo day's draft, review the entries, then select **Validate Day** before opening the other dashboards.
8. Create a fictional commitment in Command Center, confirm the write, and inspect its progress and Calendar projections.
9. When finished, restore the original Database path and select **Test connection** before returning to real notes.

For health practice, follow the [fictional health examples](<docs/examples/health/00 Start here.md>) or the [combined Medical/Daily review set](<docs/examples/medical-dashboard-review/00 Start here.md>). First create and confirm the required catalog definitions in Command Center with the temporary database selected; then import the example forms yourself. Do not import fictional health records into your real history. Switching databases does not change the open note. Import only the intended demo notes.

The demo database is independent. Nothing seeded in your real database is automatically copied into it. You may keep the demo for later practice or delete it after switching back to the real database and verifying the connection.

### 7. Check the important preferences

Before regular use, review these settings:

- **Planning:** choose your first day of the week and the hours available to automatic commitment projections.
- **Backup retention:** `0` keeps all Daily import backups. A positive whole number keeps that many newest Daily import backups. Legacy backups created by other features are outside this retention limit.
- **Default dashboard period:** controls the initial date range in analytical dashboards.
- **Valuation:** choose the display label and reference asset class only if you want converted net-worth views.
- **Calendar:** choose the initial hour, desktop day width, mobile day width, and session colors.

On Obsidian 1.13 and later, Examined Human preferences are organized into searchable General, Nutrition, Financial, Styling, and Exercise pages. Older supported Obsidian versions render the same preferences as a single categorized page.

## How information moves from a note into the plugin

Most days do not need a form. Add or edit entries in **Daily Assessment** and choose **Save**, or use the editor's delete action. These changes remain drafts until you select **Validate Day**. Calendar, Finance, Nutrition, Exercise, and Medical use the same editors where they offer entry controls. **Add Snippet** lets you search your saved templates by partial name or initials and open a prefilled editor. In a snippet with both Sessions and Exercise Details, `session: #N` refers to the Nth session in the snippet itself.

### Coach: log by typing

Run **Coach: log by typing** to open the coach in the side panel. Type what you did, in your own words: “worked on the acme job 11 to 3, wrote the onboarding docs”, “squats 3x5 at 100kg”, “paid 12.50 for lunch, acme”. Clear entries are saved to that day's draft at once, with **Undo**. Uncertain names show a card to pick from, and removing entries or adding catalog items always asks first. It never validates a day.

The coach can also open dashboards (“finance for last month”) and, if you allow it, answer questions from your validated records. It needs an API key from a model provider. Add it in **Settings → Examined Human → Coach**; until then, only opening screens and “undo” work. The key stays on this device, in Obsidian's keychain where available, and never in your vault or plugin data. See `docs/COACH-AGENT.md` for everything the coach can do.

### Bulk Edit and AI-assisted logging

Use the ordinary entry editors for routine logging. The optional Daily Form is mainly a portable Markdown format for editing several entries at once, especially with an LLM.

1. Select the date in **Daily Assessment → Bulk Edit**. The editor opens with that day's working form.
2. Edit it directly, or copy it with your device's normal controls and share only the data the LLM needs. Ask for the complete raw form back, with the same date, headings, row order, and references. Incomplete rows are fine; don't let the LLM invent missing facts.
3. Paste back and select **Apply**. Unambiguous matches replace existing rows (with a red line above Apply); new or ambiguous rows are added separately. Omission does not delete a row. Changing a session's start time can create a separate row instead of editing the original, so use the row editor for that correction.
4. Check the result in Daily Assessment. **Validate Day** separately when ready. Future dates stay as drafts.

### Import a Daily Form from a note

Open the Markdown note and run **Examined Human: Import Daily Form**. The form's date, not the filename or selected dashboard date, determines the target. Review the entries and confirm **Import into draft**. New rows are added, unchanged rows are skipped, and proposed replacements show the current row and the incoming row. Rows absent from the form are kept. Resolve ambiguous matches in the review.

Only the draft changes. Open that date in **Daily Assessment** and select **Validate Day** to finalize it. Today and past dates can be validated; future dates can only be drafted. Import leaves the source note unchanged.

### Correcting a validated day

Edit individual entries in Daily Assessment and validate again. For several changes, use **Bulk Edit** and click **Apply** to update the draft without creating a note. To delete a row, delete it in Daily Assessment rather than omitting it from the form.

Some legacy sections, including Valuation Rates and Milestones, do not merge into an existing day. The review names the sections it will leave untouched. An empty day can accept a complete legacy form into its draft; review any full-form replacement warning in Daily Assessment before validating.

If a day contains details Bulk Edit cannot represent, such as a saved milestone note, use the individual entry editors. Those edits preserve related records.

### Historical Weekly and Budget Forms

The native import commands and planning dashboards have been retired. Existing Weekly and Budget tables, notes and templates are preserved. Use commitments to plan ahead, or read the old records through SQL and historical weekly inline reports.

### Command Center and other staging actions

Command Center previews catalog, alias, and commitment changes and saves them directly when you choose **Apply to database**. No Daily Form is needed for these definitions. A complete Daily Form for an empty day can carry dated **Valuation Rates**; those rows do not merge into an existing day's draft.

The Financial Dashboard uses the same direct editor for dated transactions, including opening balances and reconciliations.

## Health records

Record daily medication and symptoms directly in **Daily Assessment** or through the Medical dashboard’s entry controls. For source reports, use **Import Medical Form from Current Note** and review the preview. If an older database needs the health schema, go to **Settings → Examined Human → Tools and maintenance → Update to schema v1**. The plugin never migrates a database automatically.

Each vault represents one owner; use separate vaults for different people's records. There is no People catalog or person field to set up.

Open **Command Center → Health** to search and manage measurements, symptoms, medications, procedures, units, value types, and aliases. Choose **Add** or **Edit**, review the proposed change, and choose **Apply to database**. New records are then available to Daily and Medical Forms.

| Catalog | Required fields | Optional fields |
| --- | --- | --- |
| Measurement | Canonical name; value type `number`, `qualitative`, or `text`; unit for `number` only | Aliases |
| Medication | Canonical product name; dose unit | Aliases |
| Symptom | Canonical name | Aliases |
| Procedure | Canonical name | Aliases |

The editor accepts one alias per line. Use equivalent spellings for the same record, not different medicines, strengths, body sites, or tests. Names cannot contain a pipe or line break; editor aliases also cannot contain commas or square brackets. Names and aliases resolve case-insensitively within their catalog. A health UPDATE replaces the complete alias list: retain every alias you still want; leaving it empty clears the list. There is no Health delete action in this build.

A measurement requires a name and a `number`, `qualitative`, or `text` value type. Numeric measurements and medications also require a canonical unit; qualitative/text measurements have no numeric unit. Symptoms and procedures need only a canonical name. Aliases are optional, one per line in the editor; an update replaces the complete alias list shown. The importer resolves names and aliases; it does not infer units or convert quantities. Previously imported unit/type snapshots remain unchanged. Existing review databases need the Settings medical migration once to remove the old owner fields; new databases already use this single-owner setup.

### Health Admin Event reference

Command Center generates these rows for you. For manual entry, paste these commands into **Command Center → Batch**. Names below are placeholders, not a ready-made catalog.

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

Use Command Center for catalog changes. Before importing a legacy Daily Form, run any required catalog changes explicitly and remove the legacy Admin Events from the form.

### Import and correct a Medical report

Open a source note and run **Import Medical Form from Current Note**. The preview shows its title, dates, section states, measurements, units, notes, and procedures. Confirmation saves the report and retains its source form. Reimport from the same source note replaces that report after an explicit acknowledgement. Omitted measurements and procedures are deleted; other reports and shared catalogs are retained. The preview counts the old rows being replaced. Changed source text, a stale database snapshot, or uncheckpointed WAL blocks persistence.

The source note path identifies an imported report. To move the note, obtain its ID from **Medical Dashboard** and add `report id: ID` to its header before reimporting from the new path. The ID must identify an existing native import. Reusing a source document already attached to another native report is refused; reports are never matched merely by title or date.

A Medical report does not require a Daily Form for its report date, a session, or an engagement. Its catalog definitions must already exist. Keep exactly one Medical Form per source note; that note may also contain a Daily Form; each active form has its own import action. Completing only the Daily import does not import the report. Medical source forms are always retained automatically.

**Medical Dashboard** lists imported **EH Medical Forms only** in a left-hand navigator. Select a report to see its measurements and procedures in imported order. Long report names wrap; the navigator scrolls vertically only. There are no charts or laboratory-category groupings. The list is newest first and paginated at 50 reports. Daily medication and symptoms stay in Daily Assessment and the Calendar's Daily Log view. Refresh rebuilds the shared database boundary and preserves the selected report and scroll positions; background updates show a notice until you refresh.

Four fictional [manual-import examples and catalog setup instructions](<docs/examples/health/00 Start here.md>) cover a laboratory report, an imaging report, a Daily Form with medication/symptoms, and a Daily Form with explicit `none`. Use a disposable database for those examples.

The [Medical Dashboard review set](<docs/examples/medical-dashboard-review/00 Start here.md>) contains five unimported source notes dated October 20–25, 2026. Each note pairs a Daily Form with a Medical Form so both dashboards can be reviewed, including explicit `none`, unrecorded sections, repeated results, and imaging findings.

The collection workflow has two parts:

- **During an ordinary day**, use Daily Assessment to record doses actually taken and symptoms actually experienced. Save them as drafts, then validate the day. A complete legacy Daily Form can distinguish `none` from unrecorded.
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

The symptom catalog groups equivalent symptom names while retaining each entry's original notes. Headaches, runny nose, abdominal pain, drowsiness, brain fog, and everyday allergic symptoms or reactions belong here. A clinician's documented finding belongs in the Medical Form for that report. Repeated occurrences can have separate timestamped rows. Use **Command Center → Health** to add and confirm canonical health records and aliases.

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

Imports leave source notes untouched. Keep a Daily Form as an archive or edit it later for another explicit bulk import. The database, not that note, drives the dashboards. Medical source notes are also retained, and remain useful for tracing attached reports.

## Dashboard guide

Select the **Stoic portico icon** in Obsidian's right sidebar to open the **Examined Human** dashboard navigator. It is added when the plugin loads; the matching ribbon icon and **Examined Human: Open dashboard navigator** command also reveal it.

Each dashboard has a simple Lucide line icon and a colored selection accent. Select its name to replace the dashboard in the current EH tab. If the main tab contains a note, another plugin, or a pinned dashboard, EH opens a new tab instead. Selecting the dashboard already visible keeps its current display.

To open an additional tab, **Ctrl-click** on Windows/Linux or **Cmd-click** on macOS, middle-click, or use the **↗ button** beside the dashboard name. The same ↗ button is always available on mobile. The mobile sidebar closes after a selection so you can see the dashboard.

Open **This day so far** or **This week so far** for activity and commitments. Open **Dashboards** for navigation. All three folds remember their open/closed state and begin collapsed. The all-time activity summary is at the bottom. Background changes show an update notice. The refresh button rereads the selected database and refreshes all open EH views.

Dashboard commands remain available in the Obsidian command palette, prefixed with `Examined Human:`. Each dashboard-opening command opens a separate tab, even when that dashboard is already open.

### Calendar dashboard

The Calendar shows recorded sessions in a scrollable day grid. Concurrent sessions share horizontal space. **Show projections** displays dashed commitment blocks and untimed reminders for planning only. Open a session for its time, duration, type, notes, and available details.

Use the **+** in a Calendar date header to add an actual session for today or an earlier date. Open an existing session and choose **Edit session** to update it. Dashed commitment projections are read-only and do not become evidence.

Use it to answer: **When did I spend time, and what did I spend it on?**

Click a date heading to open its **Daily Log** popup with the shared Daily Assessment report. It does not import notes. Closing it returns to the same Calendar position.

### Daily Assessment

On wider desktop panes, the day timeline uses the Calendar's configured desktop day width, with only the Time by engagement/session type summary on the right. Long time summaries scroll within that section. Foods, finance, exercises, medical entries, and notes remain full width below. Narrow panes and phones retain the full-width stacked report.

The time chart can switch between **Time by engagement** and **Time by session type**, both here and in the active-file import preview. Session-type grouping uses the explicit session type, falling back to the engagement type when blank. Related types are combined: academic/course/certification/exam time becomes Study; career/startup time becomes Work; authorship/article/book/speech time becomes Writing; fitness becomes Exercise; relationship becomes Social; and Chore joins Maintenance. Reading, Research, Thinking, Practice, Meditation, and Leisure stay separate. An engagement named exactly Sleep always has its own Sleep category. This changes only the chart, not stored records or the inferred daily activity flags; totals use `hh:mm`.

Daily Assessment shows the selected date's draft or validated entries. Use the calendar icon to jump to any date. **Bulk Edit** lets you edit or manually copy the day's Markdown; **Import Daily Form** reviews a note for merging into the draft.

Use **+** and **Edit** to manage saved entries. Catalog choices accept canonical names and aliases; create missing references in Command Center. For bulk imports, the current-note preview shows validation problems before allowing a save. Embedded reports remain read-only.

Use it to answer: **What happened on this day, and what do I need to record or correct?**

### Historical Weekly Assessment

The active dashboard has been replaced by Commitments. Historical Weekly assessments remain available through the read-only weekly inline report.

### Commitments

Commitments are intentions associated with one or more canonical engagements, not separate check groups or synchronized Markdown settings notes. Enable the schema in **Settings → Examined Human → Tools and maintenance → Update to schema v1** after reviewing the migration preview. An engagement may have one parent; recursive scopes include that parent and all descendants without changing ownership of any facts. For batch administration, use **Command Center → Batch**:

```text
ENGAGEMENT_UPDATE | Linear Algebra | parent=Mathematics | color=#2563EB | emoji=📐
COMMITMENT_CREATE | Math weekly | 2026-11-28.. | recursive(Mathematics) | weekly | sessions.duration >= 10h
COMMITMENT_CREATE | Read | 2026-11-28.. | Reading | daily | manual @ 1900-2200
COMMITMENT_CREATE | Birthday | 2026-12-15..2026-12-15 | Friendships | once | manual
```

#### Finance and exercise rules

Finance rules track spending, income, or net flow in the selected currency, such as `transactions.outflow.USD <= 100`. Exercise rules can count linked workout sets or reps, sum logged set duration (minutes) or distance (km), or total weight × reps. Use `exercise.reps("Squat") >= 30` for one exercise or omit the name to include all exercises in linked engagements. Valid saved draft transactions and sets update these targets before Validate Day. A spending cap goes red when breached, while a minimum goes green when reached.

#### Condition syntax reference

Every `COMMITMENT_CREATE` and `COMMITMENT_SUPERSEDE` condition accepts the following predicates, combined with `AND`, `OR`, and parentheses `(...)` (except `sql(...)`, which must be the entire condition):

| Domain | Syntax | Notes |
| :--- | :--- | :--- |
| **Manual** | `manual` or `manual @ HH:mm-HH:mm` | Optional same-day confirmation window. |
| **Sessions** | `sessions.duration[(opts)] <op> <N>h\|m [@ HH:mm-HH:mm]`<br>`sessions.count[(opts)] <op> <N> [@ HH:mm-HH:mm]`<br>`sessions.distinct_days[(opts)] <op> <N> [@ HH:mm-HH:mm]` | `duration` requires `h` or `m`; counts require integers. `opts`: `session_type="code"`, `scope=all\|linked`. |
| **Finance** | `transactions.<outflow\|inflow\|net>.<CURRENCY> <op> <N>` | Currency code is required and normalized to uppercase (e.g., `USD`, `TOMAN`). `outflow` is a positive spending magnitude (`-amount`). |
| **Exercise** | `exercise.<reps\|sets\|duration\|distance\|volume>[("Name")] <op> <N>` | Units: `reps`, `sets`, `min`, `km`, `kg-reps`. Omit `("Name")` to sum all linked exercises. |
| **Daily metrics** | `daily.<sleep_hours\|mood\|energy\|stress\|weight_kg> <op> <N>` | Compares against period totals (`sleep_hours` in hours). |
| **Nutrition** | `nutrition.<calories\|protein\|carbs\|fat\|salt\|fiber\|cholesterol> <op> <N>` | Period totals (`kcal`, `g`; `cholesterol` in `mg`). |
| **Medication** | `medication.count("<name>") <op> <N> [@ HH:mm-HH:mm]` | Counts confirmed doses in the catalog unit. |
| **Milestones** | `milestones.exists("<name>")`<br>`milestones.count("<name>") <op> <N> [@ HH:mm-HH:mm]` | Matches milestone name case-insensitively. |
| **Advanced SQL** | `sql("<read-only SELECT/WITH/VALUES>")` | Returns `1` (pass), `0` (fail), or `NULL` (no data). See [Advanced SQL commitment rules](docs/ADVANCED-COMMITMENT-SQL.md). |

Supported comparison operators `<op>`: `>=`, `<=`, `>`, `<`, `=`, `!=`.

`COMMITMENT_CREATE` format and optional `key=value` arguments:

```text
COMMITMENT_CREATE | name | YYYY-MM-DD..[YYYY-MM-DD] | scope | schedule | condition [| key=value ...]
```

Supported optional keys: `week_start=<Mon..Sun>`, `planned_start=<HH:mm>`, `planned_end=<HH:mm>`, `fixed_slots=<Day HH:mm-HH:mm, ...>`, `color=<#RRGGBB>`, `emoji=<emoji>`, `notes=<text>`, `streak_enabled=<true|false|auto>`.

#### Session-type rules

Use a canonical session type code to count only explicitly typed sessions. For example, this commitment is attached to Leisure, but measures the selected type across all engagements:

```text
COMMITMENT_CREATE | Limit distracting sessions | 2026-12-09.. | Leisure | daily | sessions.duration(session_type="kos gav", scope=all) < 35m
```

Replace the example date, engagement, and type with your own. The rule builder offers **Session type** and **Evidence scope**. The same options work for `sessions.count` and `sessions.distinct_days`. Omit `scope=all` (or use `scope=linked`) to keep the commitment's existing direct or recursive engagement scope. Typeless sessions never match a session-type rule. The scope controls what counts as evidence, not where the commitment is filed. These rules measure recorded or eligible draft sessions; they do not generate Calendar allocations.

#### Fixed weekly sessions

To reserve repeating class or meeting times and still project the rest of a weekly study target, choose weekly cadence in **Command Center → Commitments** and fill in **Fixed weekly sessions**, or use **Batch**:

```text
COMMITMENT_CREATE | Linear algebra weekly | 2026-12-09.. | Linear Algebra | weekly | sessions.duration >= 12h | fixed_slots=Mon 09:00-10:00, Wed 09:00-10:00, Fri 09:00-10:00
```

For a 12-hour weekly minimum, three valid one-hour reservations leave nine hours to place automatically. Fixed reservations also reduce the planner’s remaining weekly cap budget; the actual cap counts logged work once, not reserved time. Explicit slots keep their times outside automatic planning hours. When a fixed slot crosses midnight, Calendar shows both parts as one reservation. To change the slots on an active commitment, use **Set succession**.

#### Editing and reviewing commitments

In **Command Center → Engagements**, edit fields such as parent, linked note, color, and emoji. Use **Commitments** to create, edit, discontinue, or supersede a commitment. The rule builder supports structured conditions and raw syntax; presentation settings include a HEX color picker. Confirm the preview to save. Omitted fields keep their current values and `null` clears an optional field. Supersede active commitments to change their evaluation rules.

Named updates preserve omitted fields; `null` clears an optional value, and JSON-style quotes protect delimiters in text values. The old positional catalog commands remain supported. Commitments support `once`, `daily`, `every Mon, Wed, Fri`, `weekly`, `monthly`, `seasonal` (calendar quarters), `yearly` (whole calendar year), and `yearly on MM-DD` (annual anniversary), inclusive date bounds and a blank end for indefinite recurrence. Weekly schedules capture the default first day of week (Monday unless changed in Settings); append `week_start=Sat` to override it. One-off commitments replace separate appointments; optional `planned_start=09:00 | planned_end=10:00` identifies a planned time, not logged activity.

Use the manual check control for routine logging. When exchanging Markdown, a confirmation can also appear in the form:

```md
##### Commitments
ENTRIES:
Read | 21:35
```

**Validate Day** evaluates commitments that close on the selected date, including today. A weekly rule evaluates at the close of its week. Validating an unrelated later date does not rewrite stored results. To correct a longer-period result, validate the corrected days and then validate the period's closing date again. Financial commitment conditions still need valuation coverage for scoped transactions.

Active semantic definitions cannot change in place. In Command Center → Batch, preview and apply `COMMITMENT_DISCONTINUE | name | YYYY-MM-DD` or `COMMITMENT_SUPERSEDE | [old name] | inherit=true | new name | YYYY-MM-DD.. | scope | schedule | condition` when intentions change; purely presentational attributes may be changed with `COMMITMENT_UPDATE`. Set `streak_enabled=false` (or `true` / `auto`) on creation or update to control native streak presentation; bounded runs, anniversaries and one-offs do not display automatic streaks. Historical counters remain available in SQL. Past outcomes remain stored, and streak inheritance uses completed calendar durations.

The sidebar and Commitments dashboard share stored outcomes and provisional evidence. The heatmap shows the occurrence history. Expand **Evidence** to see how sessions by engagement or nutrition by food contributed, and open a group to review its rows. Click a manual commitment's check control to add or remove a draft confirmation. The checkmark reflects the draft immediately; if the current time falls outside the rule window, enter the actual time. Only **Validate Day** records the final outcome. Advanced rules can use a read-only SQL query. Use **Preview SQL rule** before saving; a query error, timeout, or missing result does not count as a failed commitment.
#### Calendar projections

Automatic projections use remaining session duration, count, or distinct-day targets (unambiguous lower bounds, including AND conditions). They avoid recorded sessions, use each applicable condition's time window and the configured available hours, and share allocations across overlapping scopes. Count estimates sample prior session lengths or a stable pseudo-random 10–120 minute estimate when no history exists. A fixed timed commitment has a dashed block unless it conflicts with a session. Untimed one-off and annual date reminders appear above the day. When concurrent forecasts or insufficient capacity prevent a sequential schedule, EH displays a warning. The planner is a bounded heuristic, not a guarantee that the workload is feasible; it never writes projected events to the database or a form.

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

Search for a canonical engagement name or alias in the toolbar. Choose **Past days**, **All time**, or **Custom dates**. The activity heatmap uses the engagement's own color when configured, otherwise its type color from Settings. It scales intensity to that engagement and highlights the selected period. Parent engagement reports include descendants by default; switch to direct facts to exclude descendants. Sessions retain their canonical owners. Hover or select a square for the logged time, use arrow keys to move between focused cells, and switch between **Day** and **Week** at the top of the card. Day mode displays a whole civil year (365 or 366 days), aligned to the configured first weekday, with a selector for years containing imported dates. Week mode displays 52 columns by 100 rows (5,200 consecutive weeks), with optional birthday anchoring in Settings and a scrollable viewport. Click a square for its exact date or week and recorded activity; dates without observations say so. Today uses a gentle blue glow, selected ranges white, engagement start/target dates green, and completion dates red.

The milestone timeline follows the selected range, with alternating callouts above and below its common horizontal line. Open a milestone for its notes, measurements, and owner session. In Settings → Examined Human → Styling, choose a **Milestone timeline color** or reset to your theme accent. The **Sessions** list starts in chronological order and supports grouping by session type and sorting by duration. Long lists are paginated.

The **Transactions** ledger lets you page through linked transactions in the selected period. Currency totals and Net Flow cover the whole selected period, not just the visible page. **Net Flow** converts each amount into the configured reference currency using the latest rate on or before its transaction date. The card reports transactions with missing conversion rates.

#### Appointments

Appointments are now represented by one-off commitments (see the Commitments section). The former appointment command and table are retired; planned events remain distinct from logged sessions. The Calendar renders eligible future commitments as display-only projections.

Use it to answer: **What is the complete story of this project, relationship, practice, course, or goal?**

### Financial Dashboard

The Financial Dashboard shows balances as of a selected date, account and net-worth history, period inflow and outflow, financial activity by engagement, recent transactions, and neutral cash-flow and balance trends. You can inspect one account or all accounts and use native units or your configured valuation view when rates are available.

Opening balances and reconciliations use dated transactions. A period's net flow is activity during that period; it is not the same thing as an account balance.

Use it to answer: **What do my accounts show, how did money move, over the selected period?**

### Nutrition Dashboard

The Nutrition Dashboard shows recorded nutrient trends, meal and food breakdowns, and data coverage. No prescribed dietary regime is shown.

Use it to answer: **What did I eat, how complete is the evidence, over the selected period?**

### Exercise Dashboard

Select a workout by date and engagement to review its exercises, sets, and optional notes at both levels. Add exercise details to the intended session if there are several workouts on one day. When importing Markdown, use `| session: #N` to identify the numbered Sessions row. Resistance sets accept optional duration, for example `[18x8@45s, BWx9@0.75min]`. Endurance sets use duration, distance, or both, for example `[30min, 5km]`.

The front/back muscle maps show which muscles were trained and estimate workload relative to comparable recent workouts. Hover, tap, or focus a group to see its name and highlight it. **My Muscles Today** combines today and the previous two days, with more weight on recent training. It is not a measure of fatigue, soreness, or readiness. Missing history or muscle mappings are called out rather than guessed.

Use it to answer: **What did I train, and how does that workload compare with my recent training?**

### Command Center

The Command Center applies confirmed catalog and commitment changes directly. Use **Batch** to maintain type vocabularies with `SESSION_TYPE_ADD`, `SESSION_TYPE_REMOVE`, `ENGAGEMENT_TYPE_ADD`, and `ENGAGEMENT_TYPE_REMOVE`. Removing a type deactivates it for new input and preserves historical references.

Use it to answer: **What canonical names does my system know, and what correction should I stage next?**

### Medical Dashboard

Choose **Medical** in the EH sidebar or run **Examined Human: Medical Dashboard**. The left-hand navigator lists only imported EH Medical Forms, newest first, with up to 50 reports per page and vertical-only scrolling. On narrow screens the navigator moves above the details. Select an item to replace its details in place; this does not open a separate tab.

A report shows its report ID, dates, recording states, measurements, raw values, original units, notes, and procedures. A Daily medical log shows actual medication intakes, dose units, symptom occurrences, and the distinction between `none` and unrecorded. Rows retain their imported order rather than being alphabetically regrouped. **Open source note** opens the source note; **Refresh** reloads all EH views while preserving selection and scroll positions. Unimported source forms do not appear as imported records, and the dashboard does not currently provide trends, charts, laboratory categories, or medical interpretation.

Use it to answer: **What did this report or Daily medical log actually record, and where is its source?**

## A practical daily and weekly routine

1. Save entries from Daily Assessment or Calendar. Review the working day, then use **Validate Day** in Daily Assessment to finalize them.
2. Use commitments to plan; dashed Calendar projections are not evidence.
3. Review the stored facts. Use **Bulk Edit** to edit the draft or manually copy it as an archive.
4. Review the coming week and stored commitment outcomes in the relevant dashboards.

Use **Examined Human: Reload EH.db and refresh all dashboards** whenever you want every open view to reread the selected database immediately.

## Troubleshooting the first setup

### The plugin does not appear

For a manual installation, confirm that `.obsidian/plugins/examined-human/` contains `main.js`, `manifest.json`, and `styles.css` directly—not inside another nested folder. Reload Obsidian and check that the plugin is enabled under Community plugins.

### Test connection fails

Confirm that the Database path ends in `.db`, is relative to the vault root, and points to the database you intended. For a new installation, create the database before testing it. For an existing database, make sure the file is actually inside this vault.

### The current note does not import

Open the note containing the form and use **Import Daily Form** or **Import Medical Form from Current Note**. Keep the form's exact heading and closing marker, and use an ISO date for Daily Forms. No discovery scan or frontmatter marker is required.

### Import reports an unknown name

Sessions and plans need a known engagement; transactions also need a known account; meals need a known food; structured exercise rows need a known exercise. Correct a misspelling, use an existing alias, or create the missing canonical record through Daily Assessment or Command Center, then revalidate.

Create or repair the missing record in Command Center, then review the Daily Form again.

### A typeless session is rejected or missing from the Calendar

Use three fields for an ordinary session: `interval | engagement | notes`. Use four fields only when you need an explicit session type: `interval | type | engagement | notes`. Typeless sessions inherit the engagement type for calendar color. The older blank-type form, `interval | | engagement | notes`, is also accepted.

### A future draft cannot be validated

You can save entries or import a form into a future date's draft. Validate them when that date arrives.

### The database reports unfinished external changes

Close or finish the write in the other SQLite application, then use **Examined Human: Reload EH.db and refresh all dashboards**. Do not replace the database file while another application still has unfinished changes.

### Health says a migration is required, although the connection test passes

The general connection test and the optional health feature have different requirements. Run **Settings → Examined Human → Tools and maintenance → Update to schema v1** for the selected database, review and confirm, then refresh. Earlier medical review databases also need this action to remove their old People fields. New databases need no separate health upgrade. The current Daily templates contain Medical sections, so an older database requires the upgrade even when those sections have no entries. If the action says the database is already current but Health still fails, check the selected database path and reload the plugin.

### A health record is missing or import says “Unknown”

In **Command Center → Health**, verify the canonical name or alias, confirm **Apply to database** for any new definition, and revalidate the form. Make sure the catalog and the form use the same database. Save doses and symptoms directly in Daily Assessment, or confirm an explicit Markdown import.

### How can I add an entry without a note?

Open **Daily Assessment** and select the date. Use **+** to add an entry or **Edit** to correct one. **Save** keeps the change in the database draft. Use **Validate Day** to finalize it.

### What belongs in a report, and what belongs in the Daily Form?

Use Daily Medication for actual doses taken and Daily Symptoms for experiences such as a headache or reaction. Use one Medical Form for one source report or consultation, including all of that report's findings and performed procedures. A panel with many results is still one report; a written imaging impression is a text-valued measurement. Define the appropriate catalog records through Command Center first. Do not use blank or `none` to invent a negative finding, and do not enter prescriptions as actual doses taken.

### Will changing a catalog unit change my old health records?

No automatic conversion or rewriting occurs. Imported measurements keep their unit and value-type snapshots; medication intakes keep their dose-unit snapshots. Catalog names and aliases are shared, so renaming a canonical record can change its displayed name on older entries. For a genuinely different medicine, strength, formulation, test, or unit convention, prefer a distinct canonical record rather than relabeling one identity. Review the unit before entering or reimporting any amount.

### Why is a day or report missing from Medical Dashboard?

Refresh and check the selected database. Daily medication and symptoms are separate from imported source reports. Open the appropriate date in Daily Assessment to see its saved entries; a source report appears only after importing the Medical Form itself. Use **Older** and **Newer** to page through reports.

### Where are Manage health catalogs and the People selector?

The **Health catalogs** command now opens **Command Center → Health**; review the preview and confirm there to save catalog changes. People selection has been removed. Each vault represents one owner; keep another person's records in a separate vault.

### How do I open a second dashboard on a phone or read the update notes again?

Use the **↗ button** beside a dashboard in the EH sidebar to open a new tab on mobile or desktop. Normal selection reuses an unpinned EH dashboard tab. Update notes appear after a changed review-build notice and can also be opened from Settings. The notice is width-limited on laptops and scrollable on smaller screens; dismissing it does not change any records.

## Data ownership and safety

- Your notes and database remain in your vault.
- Examined Human does not upload your data or fetch market prices.
- Importing a Daily Form requires confirmation but updates only the draft. **Validate Day** is separate from saving or importing rows.
- Confirmed whole-form validation and legacy full Daily imports create a verified pre-write backup. Ordinary draft saves and merges do not. Retention applies only to EH's Daily import backups.
- The plugin refuses unsafe paths and avoids overwriting another program's unfinished database changes.
- Vault synchronization is your choice and is not provided by the plugin.

Keep independent vault backups, especially before connecting or upgrading an existing database.

## Current boundaries

Examined Human does not provide reminders, notifications, automatic exchange rates, market-price fetching, recurring transactions, external calendar synchronization, or automatic repair of ambiguous old data. Sessions that cross midnight must be split across two dates.

Medical import supports recorded findings and procedures; it does not provide clinical interpretation, automated unit conversion, OCR, or image analysis.

These limits keep the system focused on deliberate recording, reviewable plans, and evidence you control.

## For developers

Build instructions, validation commands, repository structure, database and import architecture, safety invariants, and release guidance are in [DEVELOPMENT.md](DEVELOPMENT.md). User-visible release history is in [CHANGELOG.md](CHANGELOG.md).

## Fork attribution and license

This project began as a fork of [seonggoos/obsidian-schedule-calendar](https://github.com/seonggoos/obsidian-schedule-calendar). Its Obsidian view scaffolding and overlap-layout foundation were adapted for a different data source and interaction model.

[MIT](LICENSE) — Copyright (c) 2026 seonggoos and Copyright (c) 2026 OssAhmad.
