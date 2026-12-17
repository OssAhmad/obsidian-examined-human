// The coach's test world: one seeded database and a host that saves through the app's own Daily draft
// writer. Shared by src/agent/agent-loop.test.mjs and scripts/coach-eval.mjs.
import { createSchemaV1Database, SQL } from './database.mjs';
import { readDirectDaily, saveDailyDraft, saveDailyMetricsDraft, saveDailySnippetBatch } from '../src/logger/daily-direct.ts';
import { applyAdminEvents } from '../src/logger/admin/command-handlers.ts';
import { splitAdminFields } from '../src/forms/command-fields.ts';
import { runAnalysisQuery } from '../src/analytics/query.ts';
import { createCommitment } from '../src/commitments/definitions.ts';
import { readAgentCatalog, readAgentDay } from '../src/agent/database.ts';

export const TODAY = '2026-12-17';
export const YESTERDAY = '2026-12-16';
export const thresholds = { mealCalorieLimitKcal: 0, dailyCalorieLimitKcal: 0, minimumProteinG: 0, databasePath: 'Example.db', dailySnippets: [], sidebarConfiguration: 'test' };

/** Five engagements, four exercises with aliases, two accounts, three foods, a medication, a symptom and a
 * manual daily commitment: the catalog the coach's tests and the live check talk about. */
export function seed() {
  const db = createSchemaV1Database();
  const type = code => `(SELECT id FROM engagement_types WHERE code='${code}')`;
  const active = "(SELECT id FROM engagement_statuses WHERE code='active')";
  for (const [id, name, kind] of [[1, 'Acme Consulting', 'career'], [2, 'Gym', 'fitness'], [3, 'Reading', 'leisure'], [4, 'Thesis', 'authorship'], [5, 'Reading Club', 'leisure']]) {
    db.run(`INSERT INTO engagements(id,name,type_id,status_id) VALUES(${id},'${name}',${type(kind)},${active})`);
  }
  db.run("INSERT INTO engagement_aliases(engagement_id,alias) VALUES(1,'acme')");
  db.run("INSERT INTO exercises(id,name,category) VALUES(1,'Back Squat','strength'),(2,'Push-up','strength'),(3,'Stationary Bike','cardio'),(4,'Plank','core')");
  db.run("INSERT INTO exercise_aliases(exercise_id,alias) VALUES(1,'squats'),(3,'bike')");
  db.run("INSERT INTO accounts(id,name,type,currency) VALUES(1,'Checking','bank','USD'),(2,'Visa Card','card','USD')");
  db.run(`INSERT INTO foods(name,calories_kcal_per_100g,protein_g_per_100g,carbs_g_per_100g,fat_g_per_100g,salt_g_per_100g)
    VALUES('Rice',130,2.7,28,0.3,0),('Chicken breast',165,31,0,3.6,0.2),('Oats',370,12,70,6,0)`);
  db.run("INSERT INTO medications(id,name,unit) VALUES(1,'Ibuprofen','mg')");
  db.run("INSERT INTO symptoms(id,name) VALUES(1,'Headache')");
  createCommitment(db, ['Meditate', '2026-12-01..', 'Reading', 'daily', 'manual']);
  return db;
}

/** A host over one in-memory database, saving through the same functions as the app. */
export function sqliteHost(db, options = {}) {
  const log = { opened: [], appends: 0, dashboards: [], admin: [] };
  const host = {
    today: () => TODAY,
    now: () => options.now ?? '16:20',
    focusDay: () => options.focus,
    catalog: async () => readAgentCatalog(db, TODAY),
    day: async date => readAgentDay(db, date),
    append: async (date, entries) => { log.appends++; saveDailySnippetBatch(db, date, TODAY, entries); },
    removeRow: async (date, section, key) => saveDailyDraft(db, { date, today: TODAY, section, key, line: null, thresholds }),
    setMetrics: async (date, values) => {
      const current = readDirectDaily(db, date).metrics;
      saveDailyMetricsDraft(db, date, TODAY, { ...current, ...values });
    },
    open: async request => { log.opened.push(request); },
    showDashboard: async code => { log.dashboards.push(code); return /---/.test(code) ? { ok: true, rows: 3 } : { ok: false, error: 'missing ---' }; },
    sql: async sql => {
      const copy = new SQL.Database(db.export());
      try { return runAnalysisQuery(copy, { sql, params: {} }); } finally { copy.close(); }
    },
    admin: async commands => {
      log.admin.push(...commands);
      for (const raw of commands) {
        const [command, ...args] = splitAdminFields(raw);
        const errors = [];
        applyAdminEvents(db, [{ raw, command, args }], TODAY, errors, 1, TODAY);
        if (errors.length) throw new Error(errors.join('\n'));
      }
    },
  };
  return { host, log };
}

/** The draft rows of one section on one day, as text. */
export const dayRows = (db, date, section) => readDirectDaily(db, date).sections[section].map(row => row.text);
