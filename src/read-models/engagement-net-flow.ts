import type { Database } from 'sql.js';
import { normalizeValuationUnit } from '../domain/valuation.ts';
import type { EngagementDashboardQueryResult, EngagementTransactionRecord } from './engagement.ts';
import { hasTableColumns, queryRows } from './sql.ts';

export function engagementNetFlow(db: Database, transactions: EngagementTransactionRecord[], referenceUnit: string): EngagementDashboardQueryResult['netFlow'] {
  const unit = normalizeValuationUnit(referenceUnit) || 'USD';
  const available = hasTableColumns(db, 'valuation_rate_sets', ['id', 'rate_date'])
    && hasTableColumns(db, 'valuation_rates', ['id', 'rate_set_id', 'unit_key', 'value']);
  const rates = new Map<string, number | null>();
  let value = 0;
  let missingCount = 0;
  for (const transaction of transactions) {
    if (!transaction.amount) continue;
    const currency = normalizeValuationUnit(transaction.currency);
    if (currency === unit) {
      value += transaction.amount;
      continue;
    }
    const key = `${currency}\u0000${transaction.date}`;
    if (!rates.has(key)) {
      const row = available ? queryRows(db, `
        SELECT r.value FROM valuation_rates AS r JOIN valuation_rate_sets AS s ON s.id = r.rate_set_id
        WHERE r.unit_key = ? AND s.rate_date <= ?
        ORDER BY s.rate_date DESC, r.id DESC LIMIT 1
      `, [currency, transaction.date])[0] : undefined;
      rates.set(key, row == null ? null : Number(row.value));
    }
    const rate = rates.get(key);
    if (rate == null || !Number.isFinite(rate) || rate <= 0) missingCount++;
    else value += rate * transaction.amount;
  }
  return { value, unit, missingCount };
}
