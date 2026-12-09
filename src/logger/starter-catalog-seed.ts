import type { Database } from 'sql.js';
import { STARTER_EXERCISES, STARTER_FOODS } from '../domain/starter-catalog.ts';
import { runDatabaseTransaction } from './persistence/sqlite-transaction.ts';

const FOOD_SOURCE = 'Approximate generic values from USDA FoodData Central (SR Legacy). Salt is calculated from sodium.';

function lastInsertId(db: Database): number {
  const id = db.exec('SELECT last_insert_rowid()')[0]?.values[0]?.[0];
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) {
    throw new Error('Could not resolve a new starter catalog row.');
  }
  return id;
}

/** Called only in LoggerService.createDatabase after creating the schema in a new in-memory database. */
export function seedNewDatabaseStarterCatalog(db: Database): void {
  runDatabaseTransaction(db, () => {
    const muscleIds = new Map<string, number>();
    for (const food of STARTER_FOODS) {
      db.run(`
        INSERT INTO foods (name, category, calories_kcal_per_100g,
          protein_g_per_100g, carbs_g_per_100g, fat_g_per_100g, salt_g_per_100g,
          fiber_g_per_100g, cholesterol_mg_per_100g, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [...food, FOOD_SOURCE]);
    }
    for (const exercise of STARTER_EXERCISES) {
      db.run('INSERT INTO exercises (name, category) VALUES (?, ?)', [exercise.name, 'strength']);
      const exerciseId = lastInsertId(db);
      for (const alias of exercise.aliases) {
        db.run('INSERT INTO exercise_aliases (exercise_id, alias) VALUES (?, ?)', [exerciseId, alias]);
      }
      for (const { muscleName, bodyRegion, role } of exercise.muscles) {
        let muscleId = muscleIds.get(muscleName);
        if (muscleId === undefined) {
          db.run('INSERT INTO muscles (name, body_region) VALUES (?, ?)', [muscleName, bodyRegion]);
          muscleId = lastInsertId(db);
          muscleIds.set(muscleName, muscleId);
        }
        db.run('INSERT INTO exercise_muscles (exercise_id, muscle_id, role) VALUES (?, ?, ?)',
          [exerciseId, muscleId, role]);
      }
    }
  });
}
