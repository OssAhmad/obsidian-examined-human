// Reference pages the coach reads on demand (read_reference), so the system prompt stays short and
// cacheable. Facts here follow docs/ANALYTICS.md and the installed schema; keep them in step.

export type ReferenceTopic = 'dashboards' | 'database' | 'logging' | 'screens';
export const REFERENCE_TOPICS: readonly ReferenceTopic[] = ['dashboards', 'database', 'logging', 'screens'];

const DASHBOARDS = `# Custom dashboard blocks (eh-analysis)
A block is optional YAML lines, then a line with exactly ---, then ONE read-only SQL query (SELECT, WITH or VALUES). Without YAML the block is just the query and renders a table.
YAML keys: title; render (table | metric | line | bar | stacked | scatter | heatmap | progress | commitments | tree | graph); x, y, series, value, label, target, status, id, parent (name SQL output columns); format (duration = minutes shown as hh:mm | number | text); unit; height (120-800); range (today, yesterday, this-week, last-week, this-month, last-month, this-year, last-year, past-30-days, past-4-weeks, next-7-days, all-time) or from/to (YYYY-MM-DD); params (named values); colors ("#RRGGBB").
Binds: :from and :to come from range or from/to and are NOT applied automatically - filter with WHERE date BETWEEN :from AND :to. :today is today's date.
Shapes: bar/line = one numeric y per x (optional series); stacked = value per x and series; scatter = numeric x,y; heatmap = x, y and value; metric = one value (optional label); progress = value and target; tree/graph = id, parent, label.
Rules: alias every output column (AS name); durations are minutes, use format: duration; order rows in SQL; do not add amounts in different currencies; joining sessions to exercise sets repeats session minutes.
Example - hours per engagement this month:
title: Time by engagement
render: bar
range: this-month
x: engagement
y: minutes
format: duration
---
SELECT e.name AS engagement, SUM(s.duration_minutes) AS minutes
FROM sessions s JOIN engagements e ON e.id = s.engagement_id
WHERE s.date BETWEEN :from AND :to
GROUP BY e.id ORDER BY minutes DESC
Example - weekly squat volume (kg x reps) as a line:
title: Squat volume
render: line
range: past-30-days
x: week
y: volume
---
SELECT strftime('%Y-W%W', s.date) AS week, SUM(es.weight * es.reps) AS volume
FROM exercise_sets es JOIN session_exercises se ON se.id = es.session_exercise_id
JOIN sessions s ON s.id = se.session_id JOIN exercises x ON x.id = se.exercise_id
WHERE x.name LIKE '%squat%' AND s.date BETWEEN :from AND :to
GROUP BY week ORDER BY week
A "log graph" means a line chart over time unless the person says logarithmic.`;

const DATABASE = `# Database tables (validated data only; drafts are not in SQL)
Dates are TEXT YYYY-MM-DD, times TEXT HH:MM, durations INTEGER minutes. Names live in catalog tables; join by id.
engagements(id, name, parent_id, type_id->engagement_types.id, status_id->engagement_statuses.id, start_date, target_date, completion_date, notes); engagement_aliases(engagement_id, alias); engagement_types/engagement_statuses(id, code, label)
sessions(id, engagement_id, date, start_time, end_time, duration_minutes, session_type_id->session_types.id (nullable), notes); session_types(id, code, label). Overlapping sessions double-count when summed.
exercises(id, name, category); exercise_aliases; session_exercises(id, session_id, exercise_id, order_index, notes); exercise_sets(id, session_exercise_id, set_number, weight (kg, NULL = bodyweight), reps, distance (km), duration_minutes, duration_seconds, pain_level, notes); muscles(id, name, body_region); exercise_muscles(exercise_id, muscle_id, role)
transactions(id, account_id, date, amount (signed: negative = spent, in the account currency), category, description). category holds the engagement id as text: JOIN engagements e ON CAST(e.id AS TEXT) = TRIM(CAST(t.category AS TEXT)). accounts(id, name, type, currency, address); account_aliases
meal_events(id, day, meal_type, notes); daily_meals(id, day, meal_event_id, food_id, food, amount_g, calories, protein_g, carbs_g, fat_g, fiber_g, salt_g, cholesterol_mg); foods(id, name, category, calories_kcal_per_100g, protein_g_per_100g, ...); food_aliases
daily_metrics(date, mood, energy, stress (-2..2), weight_kg, sleep_hours, calories, protein_g, notes). NULL means not recorded.
medications(id, name, unit); medication_intakes(id, date, time, medication_id, amount, notes); symptoms(id, name); symptom_entries(id, date, time, symptom_id, notes); markers(id, name, unit); measurements(report_id, marker_id, value, value_text, flag); reports(id, report_timestamp, report_type, title)
commitments(id, name, start_date, end_date, schedule JSON, condition JSON, discontinued_on, local_streak, longest_streak); commitment_engagements(commitment_id, engagement_id, recursive); commitment_results(commitment_id, period_start, period_end, passed 0/1, evidence JSON); commitment_confirmations(commitment_id, date, time)
engagement_milestones(id, engagement_id, name, date, notes, session_id); engagement_measurements(milestone_id, metric_name, metric_value, measurement_date)
imported_notes(note_date): days that were validated.
Child engagements: WITH RECURSIVE tree(id) AS (SELECT id FROM engagements WHERE name = 'X' UNION ALL SELECT e.id FROM engagements e JOIN tree ON e.parent_id = tree.id) ...
Limits: one statement, read-only, 5 seconds, 5,000 rows.`;

const LOGGING = `# What can be logged (all go to the day's working draft; nothing is final until the person taps Validate Day)
Sessions: start-end, engagement, optional session type, notes. No overnight sessions: split at midnight. Overlaps are allowed.
Exercise sets: belong to a workout session the same day (sets x reps x kg, bodyweight, holds in seconds, minutes, km).
Meals: food and grams under breakfast, lunch, dinner or snack. Foods come from the food library.
Transactions: signed amount, account, engagement it was for, description. Amounts stay in the account's currency.
Medication: time, medication, amount, notes. Symptoms: time, symptom, notes.
Commitments with a manual condition are checked off with a time; others are judged from logged entries.
Daily metrics: mood, energy and stress from -2 to 2, weight in kg, and a day note.
Future days cannot be logged. Validating a day is the person's own action in the Daily screen.`;

const SCREENS = `# Screens (open_screen)
daily: Daily Assessment, the home screen with the day's draft; takes date.
calendar: sessions on a calendar; takes date.
engagements: engagement dashboard (time, milestones, money per engagement); takes range and engagement.
commitments, nutrition, exercise, medical, finance: dashboards; take range.
dashboards: all native dashboards. custom: Custom dashboards, where analysis blocks render.
catalog: Command Center for engagements, exercises, foods, accounts, aliases and types.
practice: the coach's streak and practice. settings, imports: app settings and Markdown imports.`;

export const REFERENCE: Readonly<Record<ReferenceTopic, string>> = { dashboards: DASHBOARDS, database: DATABASE, logging: LOGGING, screens: SCREENS };
