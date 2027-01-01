---
EH form: <% "unimported" %>
---

# Examined Human Daily Form

> [!info] Using this template
> This template is optional. For routine logging, save entries in **Daily Assessment** without a note. To use this template, set an ISO date (`YYYY-MM-DD`); the Templater default uses the note title. Keep `#### EH Daily Form`, the section headings, the `ENTRIES:` markers, and `#### END` unchanged. Run **Examined Human: Import Daily Form**, check the row changes, then confirm **Import into draft**. Existing rows omitted from the form are kept. Finish in Daily Assessment with **Validate Day** on today or a past date. Import does not edit the source note.

> [!info] Medication and Symptoms
> Use **Command Center → Health** to create or edit catalog records. Older databases may need **Settings → Examined Human → General → Tools and maintenance → Update to schema v1**. Confirm the change before recording those names. A blank section is unrecorded; a complete legacy Daily Form can use standalone `none` to record an explicit absence. See the [README Health guide](../README.md#health-records).

> [!info] Daily Form: bulk editing and AI assistance
> Routine logging uses Daily Assessment. This optional Markdown form is primarily for editing several rows at once, by hand or with an LLM. Copy it from **Bulk Edit**, paste back the revised form for the same date, and select **Apply**. Apply saves a draft immediately. Check the result in Daily Assessment, then use **Validate Day** separately (today or earlier only). For a form in an existing note, use **Import Daily Form** and confirm **Import into draft** instead.
> **For the LLM:** Return the complete raw form, without code fences or added commentary. Keep the date, form boundaries, section headings, `ENTRIES:` markers, row order, and any `session: #N` references intact. Edit only what was requested. Do not invent times, names, doses, amounts, or other missing facts; leave uncertain entries incomplete. Do not add Admin Events. When returning a complete Bulk Edit form, omissions delete entries from the working draft; Import Daily Form from a note instead keeps omissions.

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

Use an existing canonical engagement name or one of its aliases. Omit the type column for an ordinary session; its engagement type supplies the calendar color. Use the four-field form only when the session needs a more specific active type, especially `exercise` when the form contains Exercise Details. The list above is the built-in starting vocabulary; active custom types added through Command Center are valid too. The older four-field form with a blank type (`interval | | engagement | notes`) remains valid. Overlapping sessions are allowed but reported as a warning. Sessions cannot cross midnight; split them between the two dates.

ENTRIES:


##### Meals

FORMAT:
`food | amount_g`

EXAMPLES (do not copy these below `ENTRIES:` unless they are real):
`Eggs | 150`
`Rice | 200 g`

Use an existing Food Library name or alias. Examined Human derives calories, protein, carbohydrates, fat, salt, fiber, and cholesterol from the food's per-100-g record. Create missing foods or aliases in Command Center before importing the Daily Form.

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

Record doses actually taken, one row per intake. All four fields are required, and the amount must be positive. Use a 24-hour `HH:mm` time and the medication's canonical name or an alias. Each medication needs a catalog definition with a required dose unit, such as `tablet`, `mL`, or `mg`. Aliases point to that same record. Its identity also distinguishes the product's strength and formulation. Product strength is distinct from the amount taken. The example below assumes `Example medicine 10 mg tablet` has a dose unit of `tablet`; an amount of `1` means one tablet, not one mg. Create medications and aliases in **Command Center → Health** before importing their intake rows.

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

Supported set tokens are `weightxreps`, `+weightxreps`, `BWxreps`, `minutesmin`, and `distancekm`. Resistance sets may include duration, for example `40x8@45s`. Add `| session: #N` after the notes to select the Nth Sessions row when there is more than one workout. Without that field, the exercise uses the sole session explicitly typed `exercise`. Use an existing exercise name or alias.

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

#### END
