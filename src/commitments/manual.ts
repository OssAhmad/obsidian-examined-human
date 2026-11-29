import type { Database } from 'sql.js';
import { normalizeInputTime } from '../domain/time.ts';
import { splitQuotedFields } from '../forms/command-fields.ts';
import { calendarPeriod } from './schedule.ts';
import { ensureSchema, definitions, resolveCommitment, hasManualCondition, hasCommitmentSchema } from './definitions.ts';
export interface Confirmation {
  id: number;
  time: string;
}
export function parseConfirmations(db: Database, lines: readonly string[], date: string, onError?: (index: number, message: string) => void): Confirmation[] {
  if (!lines.length)
    return [];
  ensureSchema(db);
  const defs = definitions(db);
  const result: Confirmation[] = [];
  const seen = new Set<string>();
  for (const [index, line] of lines.entries()) {
    try {
      const parts = splitQuotedFields(line, '|');
      if (parts.length !== 2)
        throw new Error(`Invalid commitment confirmation '${line}'; use commitment | HH:mm.`);
      const id = resolveCommitment(db, parts[0]), time = normalizeInputTime(parts[1]);
      const def = defs.find(d => d.id === id)!;
      if (!hasManualCondition(def.condition))
        throw new Error(`Commitment '${def.name}' has no manual condition.`);
      if (!time)
        throw new Error(`Invalid confirmation time: ${parts[1]}`);
      if (date < def.start || (def.end && date > def.end) || (def.discontinued && date >= def.discontinued)
        || !calendarPeriod(def.schedule, date, def.weekStart, def))
        throw new Error(`Commitment '${def.name}' is not scheduled for ${date}.`);
      const key = id + ':' + time;
      if (seen.has(key))
        throw new Error(`Duplicate manual confirmation: ${line}`);
      seen.add(key);
      result.push({ id, time });
    }
    catch (error) {
      if (!onError)
        throw error;
      onError(index, error instanceof Error ? error.message : String(error));
    }
  }
  return result;
}
export function writeConfirmations(db: Database, date: string, confirmations: readonly Confirmation[]): void {
  if (!hasCommitmentSchema(db))
    return;
  db.run('DELETE FROM commitment_confirmations WHERE date=?', [date]);
  for (const row of confirmations)
    db.run('INSERT INTO commitment_confirmations VALUES(?,?,?)', [row.id, date, row.time]);
}
