// The coach's reads from an open Examined Human database: the catalog it matches names against and
// one day's draft. Runs where the database lives (the Android worker, the Obsidian plugin, tests);
// it only reads, through the same read models as the screens.
import type { Database } from 'sql.js';
import { queryCommandCatalog } from '../read-models/command-catalog.ts';
import { hasTableColumns, queryRows } from '../read-models/sql.ts';
import { readDirectDaily } from '../logger/daily-direct.ts';
import { definitions, hasCommitmentSchema, hasManualCondition } from '../commitments/definitions.ts';
import { calendarPeriod } from '../commitments/schedule.ts';
import { DAILY_SECTIONS, type AgentCatalog, type CatalogCommitment, type DayView } from './host.ts';
import { addDays } from './when.ts';

const USAGE_DAYS = 120;

function usage(db: Database, since: string): Record<string, number> {
  const counts: Record<string, number> = {};
  const add = (kind: string, sql: string, required: Array<[string, string[]]>) => {
    if (!required.every(([table, columns]) => hasTableColumns(db, table, columns))) return;
    for (const row of queryRows(db, sql, [since])) if (row.id != null) counts[`${kind}:${Number(row.id)}`] = Number(row.n);
  };
  add('engagement', 'SELECT engagement_id AS id, COUNT(*) AS n FROM sessions WHERE date >= ? GROUP BY engagement_id', [['sessions', ['engagement_id', 'date']]]);
  add('exercise', `SELECT se.exercise_id AS id, COUNT(*) AS n FROM session_exercises se JOIN sessions s ON s.id = se.session_id
    WHERE s.date >= ? GROUP BY se.exercise_id`, [['session_exercises', ['exercise_id', 'session_id']], ['sessions', ['date']]]);
  add('account', 'SELECT account_id AS id, COUNT(*) AS n FROM transactions WHERE date >= ? GROUP BY account_id', [['transactions', ['account_id', 'date']]]);
  add('food', 'SELECT food_id AS id, COUNT(*) AS n FROM daily_meals WHERE day >= ? AND food_id IS NOT NULL GROUP BY food_id', [['daily_meals', ['food_id', 'day']]]);
  add('medication', 'SELECT medication_id AS id, COUNT(*) AS n FROM medication_intakes WHERE date >= ? GROUP BY medication_id', [['medication_intakes', ['medication_id', 'date']]]);
  add('symptom', 'SELECT symptom_id AS id, COUNT(*) AS n FROM symptom_entries WHERE date >= ? GROUP BY symptom_id', [['symptom_entries', ['symptom_id', 'date']]]);
  return counts;
}

/** The dose of a medication's last three intakes, when all three were the same. */
function usualDoses(db: Database): Map<number, number> {
  const doses = new Map<number, number>();
  if (!hasTableColumns(db, 'medication_intakes', ['medication_id', 'amount', 'date', 'time'])) return doses;
  const recent = new Map<number, number[]>();
  for (const row of queryRows(db, `SELECT medication_id, amount FROM (
      SELECT medication_id, amount, ROW_NUMBER() OVER (PARTITION BY medication_id ORDER BY date DESC, time DESC, id DESC) AS rank
      FROM medication_intakes) WHERE rank <= 3`)) {
    const list = recent.get(Number(row.medication_id)) ?? [];
    list.push(Number(row.amount));
    recent.set(Number(row.medication_id), list);
  }
  for (const [id, amounts] of recent) if (amounts.length === 3 && amounts.every(amount => amount === amounts[0]) && amounts[0] > 0) doses.set(id, amounts[0]);
  return doses;
}

function aliases(db: Database, table: string, owner: string): Map<number, string[]> {
  const result = new Map<number, string[]>();
  if (!hasTableColumns(db, table, [owner, 'alias'])) return result;
  for (const row of queryRows(db, `SELECT ${owner} AS id, alias FROM ${table} ORDER BY alias`)) {
    const list = result.get(Number(row.id)) ?? [];
    list.push(String(row.alias));
    result.set(Number(row.id), list);
  }
  return result;
}

export function readAgentCatalog(db: Database, today: string): AgentCatalog {
  const catalog = queryCommandCatalog(db);
  const foodAliases = aliases(db, 'food_aliases', 'food_id');
  const doses = usualDoses(db);
  const health = catalog.health.available ? catalog.health.entries : { medication: [], symptom: [] };
  const commitments: CatalogCommitment[] = (catalog.commitmentDefinitions ?? [])
    .filter(item => !(item.discontinued && item.discontinued <= today) && !(item.end && item.end < addDays(today, -7)))
    .map(item => ({ id: item.id, name: item.name, aliases: [], manual: hasManualCondition(item.condition) }));
  return {
    engagements: catalog.engagements.map(item => ({ id: item.id, name: item.name, aliases: item.aliases, type: item.type, status: item.status, parentId: item.parentId ?? null })),
    exercises: catalog.exercises.map(item => ({ id: item.id, name: item.name, aliases: item.aliases, category: item.category })),
    accounts: catalog.accounts.map(item => ({ id: item.id, name: item.name, aliases: item.aliases, currency: item.currency, type: item.type })),
    foods: catalog.foods.map(item => ({ id: item.id, name: item.name, aliases: foodAliases.get(item.id) ?? [] })),
    medications: health.medication.map(item => ({ id: item.id, name: item.name, aliases: item.aliases, unit: item.unit, usualDose: doses.get(item.id) ?? null })),
    symptoms: health.symptom.map(item => ({ id: item.id, name: item.name, aliases: item.aliases })),
    commitments,
    sessionTypes: catalog.sessionTypes ?? [],
    engagementTypes: catalog.engagementTypes,
    engagementStatuses: catalog.engagementStatuses,
    usage: usage(db, addDays(today, -USAGE_DAYS)),
  };
}

/** Manual commitments scheduled on a day, the only ones a check-off can name. */
function scheduledCommitments(db: Database, date: string): Array<{ id: number; name: string }> {
  if (!hasCommitmentSchema(db)) return [];
  return definitions(db)
    .filter(item => hasManualCondition(item.condition) && date >= item.start && (!item.end || date <= item.end)
      && !(item.discontinued && date >= item.discontinued) && calendarPeriod(item.schedule, date, item.weekStart, item))
    .map(item => ({ id: item.id, name: item.name }));
}

export function readAgentDay(db: Database, date: string): DayView {
  const day = readDirectDaily(db, date);
  const sections = Object.fromEntries(DAILY_SECTIONS.map(section => [section, day.sections[section].map(row => ({ key: row.key, text: row.text }))])) as unknown as DayView['sections'];
  return {
    date, sections, validated: day.validated && !day.hasDrafts,
    metrics: { mood: day.metrics.mood ?? '', energy: day.metrics.energy ?? '', stress: day.metrics.stress ?? '', weight_kg: day.metrics.weight_kg ?? '', notes: day.metrics.notes ?? '' },
    commitments: scheduledCommitments(db, date),
  };
}
