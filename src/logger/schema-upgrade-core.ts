import type { Database } from 'sql.js';
import { queryRows as rows } from '../read-models/sql.ts';
import {
  assertFinanceFoundationSchema,
  assertOptionalSessionTypeSchema,
  assertSchemaV1,
  assertValuationHistorySchema,
  hasFinanceFoundationSchema,
  hasOptionalSessionTypeSchema,
  hasRetiredSingleBudgetSchema,
  hasValuationHistorySchema,
} from './database-utils.ts';
import { assertMealImportSchema } from './meal-import.ts';
import { assertMedicalSchema, hasMedicalFoundation, hasMedicalSchema } from '../read-models/medical.ts';
import { hasTableColumns } from '../read-models/sql.ts';
import { hasEngagementHierarchy } from '../domain/engagement-hierarchy.ts';

export interface SchemaV1UpgradePreview {
  currentSchemaVersion: number;
  targetSchemaVersion: 1;
  migrationEntryCount: number;
  needsFoodDictionary: boolean;
  needsFinanceFoundation: boolean;
  needsValuationHistory: boolean;
  needsMutableBudgets: boolean;
  needsOptionalSessionTypes: boolean;
  needsMedicalFoundation: boolean;
  needsSingleOwnerMedical: boolean;
  needsCommitments: boolean;
  needsStreakPreference: boolean;
  needsExerciseNotes: boolean;
  needed: boolean;
}

export function previewSchemaV1Upgrade(db: Database): SchemaV1UpgradePreview {
  const currentSchemaVersion = Number(rows(db, 'PRAGMA user_version')[0]?.user_version ?? 0);
  const migrationEntryCount = Number(rows(db, 'SELECT COUNT(*) AS count FROM schema_migrations')[0]?.count ?? 0);
  const medical = {
    needsMedicalFoundation: !hasMedicalFoundation(db),
    needsSingleOwnerMedical: hasTableColumns(db, 'reports', ['person_id']),
  };
  const needsCommitments = !hasEngagementHierarchy(db) || !hasTableColumns(db, 'commitment_results', ['period_end', 'evidence']);
  const needsStreakPreference = needsCommitments || !hasTableColumns(db, 'commitments', ['streak_enabled']);
  const needsExerciseNotes = !hasTableColumns(db, 'session_exercises', ['notes']);
  if (currentSchemaVersion === 5) {
    return {
      currentSchemaVersion,
      targetSchemaVersion: 1,
      migrationEntryCount,
      needsFoodDictionary: true,
      needsFinanceFoundation: true,
      needsValuationHistory: true,
      needsMutableBudgets: true,
      needsOptionalSessionTypes: true,
      ...medical,
      needsCommitments,
      needsStreakPreference,
      needsExerciseNotes,
      needed: true,
    };
  }
  if (currentSchemaVersion === 1) {
    return {
      currentSchemaVersion,
      targetSchemaVersion: 1,
      migrationEntryCount,
      needsFoodDictionary: false,
      needsFinanceFoundation: !hasFinanceFoundationSchema(db) && !hasRetiredSingleBudgetSchema(db),
      needsValuationHistory: !hasValuationHistorySchema(db),
      needsMutableBudgets: !hasFinanceFoundationSchema(db),
      needsOptionalSessionTypes: !hasOptionalSessionTypeSchema(db),
      ...medical,
      needsCommitments,
      needsStreakPreference,
      needsExerciseNotes,
      needed: !hasFinanceFoundationSchema(db) || !hasValuationHistorySchema(db)
        || !hasOptionalSessionTypeSchema(db) || !hasMedicalSchema(db) || needsCommitments || needsStreakPreference || needsExerciseNotes,
    };
  }
  {
    throw new Error(
      `This update supports official Schema v1 and the retired v5 database; this database reports v${currentSchemaVersion}.`,
    );
  }
}

export function applyV5ToOfficialSchemaV1(
  db: Database,
  foodUpgradeSql: string,
  financeUpgradeSql: string,
  valuationUpgradeSql: string,
  mutableBudgetUpgradeSql: string,
  optionalSessionTypeUpgradeSql: string,
  medicalUpgradeSql: string,
  singleOwnerSql: string,
  commitmentsSql: string,
  streakPreferenceSql: string,
  exerciseNotesSql: string,
): SchemaV1UpgradePreview {
  const preview = previewSchemaV1Upgrade(db);
  if (preview.needsFoodDictionary) db.run(foodUpgradeSql);
  if (preview.needsFinanceFoundation) db.run(financeUpgradeSql);
  if (preview.needsValuationHistory) db.run(valuationUpgradeSql);
  if (preview.needsMutableBudgets) db.run(mutableBudgetUpgradeSql);
  if (preview.needsOptionalSessionTypes) db.run(optionalSessionTypeUpgradeSql);
  if (preview.needsMedicalFoundation) db.run(medicalUpgradeSql);
  if (preview.needsSingleOwnerMedical) {
    const known = new Set(['id', 'person_id', 'report_timestamp', 'report_type', 'provider', 'title', 'relative_path']);
    if (rows(db, 'PRAGMA table_info(reports)').some(column => !known.has(String(column.name)))) {
      throw new Error('The reports table contains additional columns. Update was stopped to preserve them.');
    }
    const objects = rows(db, "SELECT sql FROM sqlite_master WHERE tbl_name='reports' AND type IN ('index','trigger') AND sql IS NOT NULL AND name<>'idx_reports_timestamp'");
    const sequence = Number(rows(db, "SELECT seq FROM sqlite_sequence WHERE name='reports'")[0]?.seq ?? 0);
    db.run(singleOwnerSql);
    for (const object of objects) db.run(String(object.sql));
    db.run("UPDATE sqlite_sequence SET seq=MAX(seq, ?) WHERE name='reports'", [sequence]);
  }
  if (preview.needsCommitments) {
    // The published baseline never shipped migrations 008 and 009. Do not
    // silently discard a database that unexpectedly contains prototype data.
    const obsolete = ['commitment_check_results', 'commitment_checks', 'commitment_engagements', 'commitments', 'engagement_appointments'];
    for (const table of obsolete) {
      if (rows(db, "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", [table]).length
        && rows(db, `SELECT 1 FROM ${table} LIMIT 1`).length) {
        throw new Error('This database contains obsolete prototype commitments or appointments. Review and export those records before updating.');
      }
    }
    for (const table of obsolete) db.run(`DROP TABLE IF EXISTS ${table}`);
    db.run(commitmentsSql);
  }
  if (preview.needsStreakPreference) db.run(streakPreferenceSql);
  if (preview.needsExerciseNotes) db.run(exerciseNotesSql);
  if (!hasTableColumns(db, 'session_exercises', ['notes'])) throw new Error('Exercise note schema verification failed.');
  assertSchemaV1(db);
  assertMealImportSchema(db);
  assertFinanceFoundationSchema(db);
  assertValuationHistorySchema(db);
  assertOptionalSessionTypeSchema(db);
  assertMedicalSchema(db);
  if (!hasEngagementHierarchy(db) || !hasTableColumns(db, 'commitment_results', ['period_end', 'evidence'])) throw new Error('Commitment schema verification failed.');
  if (!hasTableColumns(db, 'commitments', ['streak_enabled'])) throw new Error('Commitment streak preference schema verification failed.');
  return preview;
}
