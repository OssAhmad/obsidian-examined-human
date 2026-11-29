---
EH form: <% "unimported" %>
---

# Examined Human Daily Form

> [!info] Using this template
> Create the note through Templater so `EH form` becomes `unimported`. The date must be an ISO date (`YYYY-MM-DD`); the default below expects the note title to be that date. Keep the `#### EH Daily Form`, section headings, `ENTRIES:` markers, and final `#### END` unchanged. Daily Assessment can review past, current and future dates; only dates strictly before today can be imported after confirmation. Use the + controls and staged-row editor to edit unimported forms without writing to SQLite. Full reimport removes and replaces all facts for that date, never merges them; Admin Events must be empty. If source cleanup is enabled in Settings, a successful import removes only this bounded form block and preserves the rest of the note.

> [!info] Medication and Symptoms
> These sections are included in full Daily import and reimport. Existing databases need **Settings → Examined Human → General → Tools and maintenance → Update to schema v1** first, even when the Medical sections are empty. New databases are ready. Use **Command Center → Health** to inspect the selected database's records and stage medication/symptom creation or edits into this form's Admin Events; the full Daily import applies them before resolving the health rows. Staging does not itself change the database. One vault represents one owner; there is no People setup. Blank means unrecorded; standalone `none` means explicitly none. See the [README Health guide](../README.md#health-records).

#### EH Daily Form
date: <% tp.file.title %>

##### Daily Metrics

Enter only observations you actually measured. Mood, energy, and stress accept values from `-2` through `2`; weight cannot be negative.

Examined Human calculates and stores `sleep_hours`, `calories`, `protein_g`, `studied`, `worked`, and `exercised`; they do not need fields in the form. Calories and protein come from the food rows below. Study, work, and exercise come from session and engagement evidence. Sleep comes from matching sleep sessions inside the whole-hour window configured in Settings, including the previous day's portion of an overnight sleep split into two sessions. A session qualifies as sleep when its explicit type, its engagement type, or its canonical engagement name is `sleep`.

mood:
energy:
stress:

weight_kg:
notes:

##### Sessions

FORMAT:

- Typeless: `interval | engagement | notes`
- Explicit type: `interval | type | engagement | notes`

EXAMPLES (do not copy these below `ENTRIES:` unless they are real):
`09:00-10:30 | Jannach German for Reading | studied Kapitel 4`
`14:00-15:30 | work | Mensonaut Paper | wrote related zettels`
`18:00-19:30 | exercise | Body | lifting session that owns the Exercise Details below`

BUILT-IN SESSION TYPES:
`authorship, chore, exercise, leisure, maintenance, meditation, reading, research, social, study, thinking, work, writing`

Use an existing canonical engagement name or one of its aliases. Omit the type column for an ordinary session; its engagement type supplies the calendar color. Use the four-field form only when the session needs a more specific active type, especially `exercise` when the form contains Exercise Details. The list above is the built-in starting vocabulary; active custom types added through Admin Events are valid too. The older four-field form with a blank type (`interval | | engagement | notes`) remains valid. Overlapping sessions are allowed but reported as a warning. Sessions cannot cross midnight; split them between the two dates.

ENTRIES:


##### Meals

FORMAT:
`food | amount_g`

EXAMPLES (do not copy these below `ENTRIES:` unless they are real):
`Eggs | 150`
`Rice | 200 g`

Use an existing Food Library name or alias. Examined Human derives calories, protein, carbohydrates, fat, salt, fiber, and cholesterol from the food's per-100-g record. A full Daily import may create a food or alias in Admin Events and use it in Meals in the same form. A separate Meals-only import cannot commit that new definition, so use the full Daily import in that case.

Record only the foods and amounts actually consumed. The nutrition dashboard reports observations; legacy diet and leisure-meal flags are not required.

###### Breakfast
ENTRIES:


###### Lunch
ENTRIES:


###### Dinner
ENTRIES:


###### Snacks
ENTRIES:


##### Medical

###### Medication

FORMAT:
`time (hh:mm) | medication | amount | notes`

Record doses actually taken, one row per intake. All four fields are required, and the amount must be positive. Use a 24-hour `HH:mm` time and the medication's canonical name or an alias. Each medication needs a catalog definition with a required dose unit, such as `tablet`, `mL`, or `mg`. Aliases point to that same record. Its identity also distinguishes the product's strength and formulation. Product strength is distinct from the amount taken. The example below assumes `Example medicine 10 mg tablet` has a dose unit of `tablet`; an amount of `1` means one tablet, not one mg. Use **Command Center → Health** to stage medications and aliases; a definition in this form's Admin Events can be used by its Medication rows in the same full Daily import.

EXAMPLE (illustrative only; do not copy below `ENTRIES:` unless it is real):
`08:30 | Example medicine 10 mg tablet | 1 | Taken with breakfast; oral.`

Record the route and other context in notes when useful. This section does not contain prescriptions, scheduled doses, or skipped doses. If the actual time, medication identity, or amount is unknown, resolve the gap with the user rather than inventing a value. Use `none` in the notes field if there is no additional context.

Before recording an amount, the person or agent must check the canonical medication's unit and convert only when the conversion is established. Preserve the original amount and unit in notes if converted. If the medication or its unit is not defined, resolve that catalog gap instead of guessing. The stored intake record retains the unit used at entry so a later catalog edit cannot relabel historical doses.

Leave the section blank when medication use has not been recorded. To explicitly record that no medication was taken that day, enter the single line `none` below `ENTRIES:`. Do not mix a standalone `none` with intake rows. A missing intake row does not establish that a medication was not taken.

ENTRIES:


###### Symptoms

FORMAT:
`time (hh:mm) | symptom | notes`

All three fields are required. Use a 24-hour `HH:mm` time and a canonical symptom name or alias. The symptom catalog keeps equivalent names together; use **Command Center → Health** to stage symptoms and aliases, including definitions used in this same form. Preserve your own description in notes, including onset, duration, severity, interference with activities, or context when known. There is no separate severity field. Do not guess a time or infer a symptom from an unrelated observation.

EXAMPLES (do not copy these below `ENTRIES:` unless they are real):
`10:30 | Headache | Started while working; distracting, but I continued.`
`14:15 | Brain fog | Felt fuzzy and had trouble following the article.`
`16:00 | Runny nose | Sneezing too; feels like my usual allergy symptoms.`

Everyday allergic symptoms and reported reactions belong here. A clinician's documented allergy finding belongs in that report's Medical Form. Repeated occurrences can have separate rows. Use `none` in the notes field if there is no additional context.

Leave the section blank when symptoms have not been recorded. To explicitly record that no symptoms were experienced that day, enter the single line `none` below `ENTRIES:`. Do not mix a standalone `none` with symptom rows. Medication and Symptoms are independent: `none` in one section says nothing about the other.

ENTRIES:


##### Financial

###### Transactions

FORMAT:
`signed amount | account | engagement | description`

EXAMPLES (do not copy these below `ENTRIES:` unless they are real):
`250 | Bank | Mensonaut | article payment`
`-12.5 | Bank | Body | lunch`

Use a positive amount for inflow and a negative amount for outflow. The account and engagement must each match an existing canonical name or alias. The account's configured unit supplies the transaction unit.

ENTRIES:


###### Valuation Rates

FORMAT:
`unit | positive value in the configured reference asset class`

EXAMPLES (illustrative only; use your own observations):
`EUR | 1.08`
`TOMAN | 0.000012`
`BTC | 64000`
`APARTMENT | 2300000`

Each row means that one unit of the listed currency or asset equals the stated amount of the reference asset class configured in Examined Human settings. Unit matching is case-insensitive. A partial rate set is valid: omitted units keep using their most recent earlier rate. Rates apply from this Daily Form's date forward and never backward. A finalized date can contain only one rate set, so leave this section empty on most days. The Command Center can stage rows into this existing section; it will not create the section for you.

ENTRIES:


##### Exercise Details

FORMAT:
`exercise | [set1, set2, set3, ...] | notes`

EXAMPLES (do not copy these below `ENTRIES:` unless they are real):
`Bench Press | [80x6, 80x4, 75x6] | felt strong`
`Pull Up | [BWx8, BWx7, BWx6] | hard`
`Pull Up | [+10x6, +10x5] | first time adding 10 kg`
`Running | [30min, 5km] | zone 2`

Supported set tokens are `weightxreps`, `+weightxreps`, `BWxreps`, `minutesmin`, and `distancekm`. When Exercise Details contains rows, exactly one Sessions row must use the optional type `exercise`; every exercise and set in this form attaches to that owning session. If no session is typed `exercise`, the importer asks you to add it. Use an existing exercise name or alias.

ENTRIES:


##### Milestones

FORMAT:
`engagement | milestone | metric | value | owner session interval`

EXAMPLES (do not copy these below `ENTRIES:` unless they are real):
`Mensonaut Paper | Draft Submission | word_count | 3500 | 14:00-15:30`
`MIT Differential Equations | Exam 1 | score | 86 | 09:00-11:00`
`IELTS | Overall | band | 8.0 | 15:00-16:00`

The fifth field is mandatory and must exactly copy the interval of one same-engagement row in Sessions. Ownerless or ambiguous milestone rows are rejected.

ENTRIES:


##### Stoicism

`score` and `notes` are optional single-line fields.

score:
notes:


##### Commitments

FORMAT:
`commitment name or #ID | time (HH:mm)`

Only record an actual manual confirmation for a scheduled commitment that uses a `manual` predicate. Example: `Read before bed | 21:15`. A timed manual window must contain the actual confirmation time. Do not add rows for automatically evaluated commitments unless their condition also requires manual evidence. Use Daily Assessment to stage confirmations if preferred.

ENTRIES:

##### Admin Events

The Command Center is the easiest way to create these rows. Use the formats below for review, manual entry, or bulk staging. Canonical names and aliases are case-insensitive. Fields are pipe-separated; keep empty optional fields between their pipes. Alias lists use `[alias one, alias two]`. During full Daily validation these commands are staged in a disposable database first, so a newly created food, engagement, account, exercise, type, or alias can be used elsewhere in this same form. Nothing reaches the real database until you confirm a successful import.

COMMITMENT COMMANDS:

- `COMMITMENT_CREATE | name | YYYY-MM-DD..YYYY-MM-DD | scope | schedule | condition`
- `COMMITMENT_UPDATE | commitment | key=value`
- `COMMITMENT_DISCONTINUE | commitment | YYYY-MM-DD`
- `COMMITMENT_SUPERSEDE | [old names] | inherit=true | new name | YYYY-MM-DD..YYYY-MM-DD | scope | schedule | condition`

A lifetime can end with `..` for an indefinite recurrence; a single-day `once` can use the same start and end date. Scope is an engagement name/alias, a list such as `[Algebra, Probability]`, or `recursive(Mathematics)` to include descendants without transferring ownership. Each commitment must link to at least one engagement, even when its condition uses non-engagement observations.

Schedules: `once`, `daily`, `every Mon, Wed, Fri`, `weekly`, `monthly`, `seasonal` (calendar quarters), `yearly` (whole calendar year), and `yearly on MM-DD` (annual calendar-date recurrence).

Example definitions (illustrative only; use real names already in your catalog):

- `COMMITMENT_CREATE | Mathematics weekly | 2026-12-01.. | recursive(Mathematics) | weekly | sessions.duration >= 10h | week_start=Mon`
- `COMMITMENT_CREATE | Reading | 2026-12-01.. | Reading | daily | manual @ 19:00-22:00`
- `COMMITMENT_CREATE | Friend's birthday | 2026-12-01.. | Friendships | yearly on 12-15 | manual`
- `COMMITMENT_CREATE | Research meeting | 2026-12-10..2026-12-10 | Research | once | manual | planned_start=14:00 | planned_end=15:00`

Conditions support session duration (with `h` or `m`), count and distinct days; manual confirmation; financial inflow/outflow/net in a named currency; recorded daily and nutrition facts; medication counts and milestone existence/counts. Combine predicates using `AND`, `OR` and parentheses. Examples: `sessions.count >= 3`, `sessions.distinct_days >= 3`, `sessions.duration >= 30m @ 09:00-12:00`, `manual AND milestones.exists("Draft submitted")`, `transactions.outflow.USD <= 50`. Missing required currency rates block import; add an applicable Valuation Rates row before retrying.

Optional creation fields are `week_start`, paired `planned_start` and `planned_end`, `color` (#RRGGBB), `emoji`, `notes`, and `streak_enabled` (true, false, auto). Separate options with pipes; a single command accepts at most six optional creation fields. Use `COMMITMENT_UPDATE` for presentational metadata and pre-start definition changes; active commitment semantics are immutable. Supersede an active definition instead: `inherit=false` starts without inherited streak credit. Appointments are one-off commitments; their dashed Calendar projections never count as completed sessions or evidence.

Definitions and confirmations are applied only by a confirmed past-date Daily import. Open-period progress can use valid draft rows, but only imported facts are used for stored results. The closing date's import evaluates the full applicable period. Correcting an earlier date does not rewrite its longer-period result; reimport the closing date to reevaluate it. See the [Commitments guide](../README.md#commitments).
NAMED FIELDS AND HIERARCHY:

Prefer named fields for edits: omitted attributes remain unchanged, `null` clears an optional attribute, and `aliases=[]` clears aliases. Quote values containing a pipe or other structural punctuation with JSON-style double quotes. The positional formats below remain supported.

- `ENGAGEMENT_CREATE | Linear Algebra | type=course | status=active | parent=Mathematics | color=#16A34A | emoji=📐`
- `ENGAGEMENT_UPDATE | Linear Algebra | notes="Lecture and problem sets" | linked_note_path=Engagements/Linear Algebra.md`
- `ACCOUNT_UPDATE | Cash | address=null`
- `FOOD_UPDATE | Rice | notes="Reference catalog entry"`
- `EXERCISE_UPDATE | Cycling | category=endurance`
- `MEDICATION_UPDATE | Example medicine | aliases=[Example alias]`
- `SESSION_TYPE_UPDATE | study | label=Study`
- `ENGAGEMENT_TYPE_UPDATE | course | label=Course`
- `ENGAGEMENT_STATUS_UPDATE | active | label=Active`

An engagement may have one parent (no cycles); parents and children retain their own facts and independent statuses. A linked Markdown note is optional and its path is relative to the vault. There is no separate required Engagement or Commitment Form. Create or edit them by staging Admin Events.
HEALTH COMMANDS:

- `MEASUREMENT_CREATE | name | value_type | unit | [aliases]`
- `MEASUREMENT_UPDATE | measurement | new_name | value_type | unit | [aliases]`
- `MEDICATION_CREATE | name | dose_unit | [aliases]`
- `MEDICATION_UPDATE | medication | new_name | dose_unit | [aliases]`
- `SYMPTOM_CREATE | name | [aliases]`
- `SYMPTOM_UPDATE | symptom | new_name | [aliases]`
- `PROCEDURE_CREATE | name | [aliases]`
- `PROCEDURE_UPDATE | procedure | new_name | [aliases]`

Use **Command Center → Health** to inspect the existing records and stage these commands. Measurement value types are `number`, `qualitative`, and `text`. Numeric measurements and medications require a unit; qualitative/text measurement units must be blank. Keep the empty unit field between pipes. Symptoms and procedures need only a name. Aliases are optional; an UPDATE replaces the whole alias list (an empty list clears it). Names and aliases must identify one record uniquely. Imported observation and dose unit snapshots remain unchanged. These commands run before health rows are resolved, so a medication or symptom created here can be used in this same Daily Form. Import this Daily Form before importing a separate Medical Form that uses its new catalog records. A vault represents one owner; no owner field is needed.

ENGAGEMENT COMMANDS:

- `ENGAGEMENT_TYPE_ADD | code | label | optional description`
- `ENGAGEMENT_TYPE_REMOVE | code`

- `ENGAGEMENT_CREATE | name | type | status | notes`
- `ENGAGEMENT_COMPLETE | engagement`
- `ENGAGEMENT_PAUSE | engagement`
- `ENGAGEMENT_REOPEN | engagement`
- `ENGAGEMENT_RENAME | engagement | new_name`
- `ENGAGEMENT_UPDATE | engagement | new_name | type | status | start_date | target_date | completion_date | notes | aliases`
- `ENGAGEMENT_SET_STATUS | engagement | status`
- `ENGAGEMENT_SET_DATES | engagement | start_date | target_date`
- `ENGAGEMENT_SET_NOTES | engagement | notes`
- `ENGAGEMENT_ALIAS_ADD | engagement | [aliases]`
- `ENGAGEMENT_ALIAS_REMOVE | engagement | alias`
- `ENGAGEMENT_ALIAS_MOVE | alias | destination_engagement`

Built-in engagement types: `article, authorship, book, career, certification, course, exam, fitness, leisure, maintenance, practice, relationship, speech, startup`. Active custom types added with `ENGAGEMENT_TYPE_ADD` are valid too.

Engagement statuses: `planned, pending, active, paused, completed, abandoned`.

SESSION TYPE COMMANDS:

- `SESSION_TYPE_ADD | code | label | optional description`
- `SESSION_TYPE_REMOVE | code`

Removing a session or engagement type makes it inactive for new imports and choices; it does not delete historical rows that already reference that type. Adding an existing inactive code reactivates it and updates its label and description.

EXERCISE COMMANDS:

- `EXERCISE_CREATE | name | category`
- `EXERCISE_UPDATE | exercise | new_name | category | [aliases]`
- `EXERCISE_RENAME | exercise | new_name`
- `EXERCISE_ALIAS_ADD | exercise | [aliases]`
- `EXERCISE_ALIAS_REMOVE | exercise | alias`
- `EXERCISE_ALIAS_MOVE | alias | destination_exercise`

ACCOUNT COMMANDS:

- `ACCOUNT_CREATE | name | type | unit | address`
- `ACCOUNT_UPDATE | account | new_name | new_type | [aliases]`
- `ACCOUNT_RENAME | account | new_name`
- `ACCOUNT_SET_TYPE | account | type`
- `ACCOUNT_SET_CURRENCY | account | unit`
- `ACCOUNT_SET_ADDRESS | account | address`
- `ACCOUNT_ALIAS_ADD | account | [aliases]`
- `ACCOUNT_ALIAS_REMOVE | account | alias`
- `ACCOUNT_ALIAS_MOVE | alias | destination_account`

For `ACCOUNT_CREATE`, include all four fields after the command. The address may be blank, but keep its final pipe: `ACCOUNT_CREATE | Cash | cash | USD |`.

FOOD COMMANDS:

- `FOOD_CREATE | name | category | calories_kcal_per_100g | protein_g_per_100g | carbs_g_per_100g | fat_g_per_100g | salt_g_per_100g | fiber_g_per_100g | cholesterol_mg_per_100g | notes | [aliases]`
- `FOOD_UPDATE | food | category | calories_kcal_per_100g | protein_g_per_100g | carbs_g_per_100g | fat_g_per_100g | salt_g_per_100g | fiber_g_per_100g | cholesterol_mg_per_100g | notes`
- `FOOD_RENAME | food | new_name`
- `FOOD_DELETE | food`
- `FOOD_ALIAS_ADD | food | [aliases]`
- `FOOD_ALIAS_REMOVE | food | [aliases]`
- `FOOD_ALIAS_MOVE | [aliases] | destination_food`

Calories, protein, carbohydrates, fat, and salt are required non-negative numbers. Fiber and cholesterol are optional; leave their fields blank if unknown. `FOOD_DELETE` is permanent and should be used deliberately.

ENTRIES:


#### END
