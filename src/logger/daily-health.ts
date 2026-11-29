import type { Database } from 'sql.js';
import { dailyFormSections } from '../forms/form-document.ts';
import { normalizeInputTime } from '../domain/time.ts';
import { assertMedicalSchema, hasMedicalSchema } from '../read-models/medical.ts';
import { healthSection, healthFields, resolveHealth } from './medical.ts';
import { rowError, type RowDiagnostics, type RowLocation } from '../forms/row-diagnostics.ts';

export function inspectDailyHealth(db: Database, body: string, reviewErrors?: string[], diagnostics?: RowDiagnostics) {
  const sections = dailyFormSections(body, diagnostics ? [] : reviewErrors);
  const tryRead = <T>(read: () => T, location?: RowLocation): T | undefined => {
    try {
      return read();
    } catch (error) {
      if (!reviewErrors) throw error;
      reviewErrors.push(rowError(location, error instanceof Error ? error.message : String(error)));
      return undefined;
    }
  };
  const hasSections = sections.has('medication') || sections.has('symptoms');
  const schemaReady = !hasSections || tryRead(() => {
    assertMedicalSchema(db);
    return true;
  });
  const readSection = (name: string) => {
    const section = sections.get(name);
    if (!schemaReady) return undefined;
    const rows = diagnostics?.entries(section);
    const result = tryRead(() => healthSection(section?.content), section && diagnostics?.line(section.name, section.headingStart));
    if (result || !rows) return result;
    // When 'none' conflicts with entries, still validate the independent rows.
    return { state: 'recorded' as const, lines: rows.map(row => row.text.trim()) };
  };
  const medication = readSection('medication');
  const symptoms = readSection('symptoms');
  const medicationRows = diagnostics?.entries(sections.get('medication'));
  const symptomRows = diagnostics?.entries(sections.get('symptoms'));
  function time(value: string): string {
    const normalized = normalizeInputTime(value);
    if (!normalized) throw new Error(`Health time must be HH:mm or HHmm: ${value}`);
    return normalized;
  }
  const intakes = (medication?.lines ?? []).map((line, index) => tryRead(() => {
    const [rawTime, name, rawAmount, notes] = healthFields(line, 4);
    const medication = resolveHealth(db, 'medication', name);
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(rawAmount) || !Number.isFinite(Number(rawAmount)) || Number(rawAmount) <= 0) throw new Error('Medication amount must be a positive number in its canonical dose unit.');
    return { time: time(rawTime), medicationId: medication.id, name: medication.name, amount: Number(rawAmount), unit: medication.unit, notes };
  }, medicationRows?.[index])).filter(row => row !== undefined);
  const occurrences = (symptoms?.lines ?? []).map((line, index) => tryRead(() => {
    const [rawTime, name, notes] = healthFields(line, 3);
    const symptom = resolveHealth(db, 'symptom', name);
    return { time: time(rawTime), symptomId: symptom.id, name: symptom.name, notes };
  }, symptomRows?.[index])).filter(row => row !== undefined);
  return {
    medicationState: intakes.length ? 'recorded' as const : medication?.state === 'none' ? 'none' as const : 'unrecorded' as const,
    symptomsState: occurrences.length ? 'recorded' as const : symptoms?.state === 'none' ? 'none' as const : 'unrecorded' as const,
    intakes, occurrences,
  };
}
export type DailyHealth = ReturnType<typeof inspectDailyHealth>;
export function writeDailyHealth(db: Database, date: string, health: DailyHealth): void {
  if (!hasMedicalSchema(db)) return;
  db.run('INSERT INTO daily_health (date,medication_state,symptoms_state) VALUES (?,?,?)', [date, health.medicationState, health.symptomsState]);
  health.intakes.forEach((i, ordinal) => db.run(`INSERT INTO medication_intakes
    (date,time,medication_id,amount,unit_at_time,notes,source_ordinal) VALUES (?,?,?,?,?,?,?)`, [date, i.time, i.medicationId, i.amount, i.unit, i.notes, ordinal]));
  health.occurrences.forEach((s, ordinal) => db.run('INSERT INTO symptom_entries (date,time,symptom_id,notes,source_ordinal) VALUES (?,?,?,?,?)', [date, s.time, s.symptomId, s.notes, ordinal]));
}
