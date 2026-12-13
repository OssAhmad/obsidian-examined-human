import type { Database } from 'sql.js';
import { normalizeValuationUnit } from '../domain/valuation.ts';
import { hasTableColumns, queryRows } from './sql.ts';

/** Reuse the dated lookup for all rows in a single day's report or preview. */
export function dailyValuationRates(db: Database, date: string): (unit: string) => number | null {
  const rates = new Map<string, number | null>();
  let hasRates: boolean | undefined;
  return unit => {
    hasRates ??= hasTableColumns(db, 'valuation_rate_sets', ['id', 'rate_date'])
      && hasTableColumns(db, 'valuation_rates', ['id', 'rate_set_id', 'unit_key', 'value']);
    if (!hasRates) return null;
    const key = normalizeValuationUnit(unit);
    const cached = rates.get(key);
    if (cached !== undefined) return cached;
    const row = queryRows(db, `
      SELECT rate.value
      FROM valuation_rates AS rate
      JOIN valuation_rate_sets AS rate_set ON rate_set.id = rate.rate_set_id
      WHERE rate.unit_key = ? AND rate_set.rate_date <= ?
      ORDER BY rate_set.rate_date DESC, rate.id DESC
      LIMIT 1
    `, [key, date])[0];
    const rate = row == null ? null : Number(row.value);
    rates.set(key, rate);
    return rate;
  };
}
