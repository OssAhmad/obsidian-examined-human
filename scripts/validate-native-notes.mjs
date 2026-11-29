import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { createRequire } from 'node:module';
import initSqlJs from 'sql.js';
import { findAllEhForms } from '../src/forms/form-document.ts';
import { labeledValue } from '../src/forms/fields.ts';
import { invalidRowsFromErrors } from '../src/forms/row-diagnostics.ts';
import { inspectDailyNote } from '../src/logger/daily-note.ts';
import { inspectWeeklyPlan } from '../src/logger/legacy/weekly.ts';

const [databasePath, ...notePaths] = process.argv.slice(2);
if (!databasePath || notePaths.length === 0) {
  throw new Error('Usage: node scripts/validate-native-notes.mjs EH.db NOTE.md [...]');
}

const require = createRequire(import.meta.url);
const wasmBinary = await readFile(require.resolve('sql.js/dist/sql-wasm.wasm'));
const SQL = await initSqlJs({ wasmBinary });
const databaseBytes = await readFile(databasePath);
const todayDate = new Date().toISOString().slice(0, 10);

const results = [];
for (const notePath of notePaths) {
  const fileName = basename(notePath);
  const db = new SQL.Database(databaseBytes);
  try {
    const sourceText = await readFile(notePath, 'utf8');
    const forms = findAllEhForms(sourceText).filter(form => form.kind === 'daily' || form.kind === 'weekly');
    if (forms.length === 0) throw new Error('No complete EH Daily or Weekly Form found.');
    db.run('PRAGMA foreign_keys = ON');
    for (const form of forms) {
      const firstLine = sourceText.slice(0, form.headingStart).split('\n').length;
      // Keep whole-file line numbers while validating this specific form.
      const text = '\n'.repeat(firstLine - 1) + form.text;
      const noteDate = labeledValue(form.body, form.kind === 'daily' ? 'date' : 'start date') ?? '';
      const result = { notePath, noteDate, kind: form.kind, formLine: firstLine };
      try {
        const input = { fileName, filePath: notePath, sourceText: text, sourceChecksum: 'read-only-validation' };
        if (form.kind === 'weekly') {
          const counts = inspectWeeklyPlan(db, { ...input, weekStartDate: noteDate });
          results.push({ ...result, ready: true, errorCount: 0, warningCount: 0, counts, errors: [], warnings: [] });
          continue;
        }
        const inspection = inspectDailyNote(db, {
          ...input, noteDate, todayDate, pluginVersion: 'validation',
          nutritionThresholds: { mealCalorieLimitKcal: 0, dailyCalorieLimitKcal: 1850, minimumProteinG: 0 },
        });
        results.push({ ...result, ready: inspection.ready, counts: inspection.completeness,
          errorCount: inspection.errors.length, warningCount: inspection.warnings.length,
          errors: inspection.errors, warnings: inspection.warnings });
      } catch (error) {
        const errors = (error instanceof Error ? error.message : String(error)).split('\n\n');
        results.push({ ...result, ready: false, errorCount: errors.length, warningCount: 0, errors, warnings: [] });
      }
    }
  } catch (error) {
    results.push({ notePath, ready: false, errorCount: 1, warningCount: 0, errors: [error.message], warnings: [] });
  } finally {
    db.close();
  }
}

console.log(JSON.stringify(results.map(result => ({
  ...result, invalidRows: invalidRowsFromErrors(result.errors),
})), null, 2));
if (results.some(result => !result.ready)) process.exitCode = 1;
