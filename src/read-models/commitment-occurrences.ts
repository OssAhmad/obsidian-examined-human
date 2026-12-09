import type { Database } from 'sql.js';
import { definitions, hasCommitmentSchema, streakEligible } from '../commitments/definitions.ts';
import { calendarPeriod, closingPeriod, type Period } from '../commitments/schedule.ts';
import { previewInheritedStreak } from '../commitments/streaks.ts';
import { engagementScopeIds } from '../domain/engagement-hierarchy.ts';
import { addIsoDays, requireIsoDate } from '../domain/date.ts';
import { queryRows } from './sql.ts';
import { evidenceDomains } from '../commitments/conditions.ts';
/** Elapsed missing typed results are failures; SQL rules without a valid decision stay unevaluated. */
export function queryCommitmentOccurrences(db: Database, from: string, through: string, today: string, engagementId?: number, commitmentId?:number) {
  requireIsoDate(from, 'First date');
  requireIsoDate(through, 'Last date');
  requireIsoDate(today, 'Today');
  if (from > through || Date.parse(through) - Date.parse(from) > 3660 * 86400000)
    throw new Error('Use a valid date range of at most ten years.');
  if (!hasCommitmentSchema(db))
    return [];
  const rows = queryRows(db, 'SELECT * FROM commitment_results WHERE period_start<=? AND period_end>=? AND (? IS NULL OR commitment_id=?)', [through, from,commitmentId??null,commitmentId??null]);
  const resultByKey = new Map(rows.map(r => [`${String(r.commitment_id)}:${String(r.period_start)}:${String(r.period_end)}`, r]));
  return definitions(db).filter(def => (commitmentId===undefined||def.id===commitmentId)&&(engagementId === undefined || engagementScopeIds(db, def.scopes).includes(engagementId))).map(def => {
    const periods = new Map<string, Period>();
    for (let date = from; date <= through; date = addIsoDays(date, 1)) {
      const period = calendarPeriod(def.schedule, date, def.weekStart, def);
      if (!period || !closingPeriod(def.schedule, period.end, def.weekStart, def.start, def.end, def.discontinued))
        continue;
      periods.set(period.start, period);
    }
    const outcomes = [...periods.values()].map(period => {
      const stored = resultByKey.get(`${def.id}:${period.start}:${period.end}`);
      const state = stored ? (Number(stored.passed) === 1 ? 'passed' : 'failed') : period.end < today ? (def.condition.kind === 'sql' ? 'unevaluated' : 'failed') : period.start > today ? 'upcoming' : 'open';
      return { ...period, state, recorded: !!stored, evidence: stored ? JSON.parse(String(stored.evidence)) as unknown : null };
    });
    const streak = queryRows(db, 'SELECT local_streak,longest_streak,inherited_streak,continuous_streak FROM commitments WHERE id=?', [def.id])[0];
    const latest = queryRows(db, 'SELECT MAX(period_end) AS last_end FROM commitment_results WHERE commitment_id=?', [def.id])[0]?.last_end;
    let missed = false;
    const lastApplicable = [today,def.end?addIsoDays(def.end,1):today,def.discontinued??today].sort()[0];
    for (let date = latest ? addIsoDays(String(latest), 1) : def.start; date < lastApplicable; date = addIsoDays(date, 1)) {
      if (closingPeriod(def.schedule, date, def.weekStart, def.start, def.end, def.discontinued)) {
        missed = true;
        break;
      }
    }
    const lifecycle = def.start>today?'scheduled':def.discontinued&&def.discontinued<=today
      ? def.successor?'superseded':'discontinued':def.end&&def.end<today?'expired':'active';
    const inherited = !latest && def.start <= today ? previewInheritedStreak(db, def).count : Number(streak.inherited_streak);
    const local = missed ? 0 : Number(streak.local_streak);
    const continuous = missed ? 0 : (!latest && def.start <= today ? inherited : Number(streak.continuous_streak));
    return { ...def, lifecycle, domains: evidenceDomains(def.condition), streakEligible: streakEligible(def), scopeIds: engagementScopeIds(db, def.scopes), outcomes, streak: { local,
        longest: Number(streak.longest_streak), inherited, continuous } };
  });
}
