import type { Database } from 'sql.js';
import upgradeV5ToSchemaV1Sql from '../../migrations/001_upgrade_v5_to_schema_v1.sql';
import financeFoundationSql from '../../migrations/002_add_finance_foundation_schema_v1.sql';
import valuationHistorySql from '../../migrations/003_add_valuation_history_schema_v1.sql';
import mutableBudgetSql from '../../migrations/004_make_budget_plans_mutable_schema_v1.sql';
import optionalSessionTypeSql from '../../migrations/005_make_session_type_optional_schema_v1.sql';
import medicalUpgradeSql from '../../migrations/006_add_medical_forms_schema_v1.sql';
import singleOwnerSql from '../../migrations/007_remove_people.sql';
import commitmentsSql from '../../migrations/010_engagement_commitments.sql';
import streakPreferenceSql from '../../migrations/011_commitment_streak_preference.sql';
import exerciseNotesSql from '../../migrations/012_exercise_notes.sql';
import {
  applyV5ToOfficialSchemaV1,
  previewSchemaV1Upgrade,
  type SchemaV1UpgradePreview,
} from './schema-upgrade-core.ts';

export { previewSchemaV1Upgrade, type SchemaV1UpgradePreview };

export function upgradeV5ToOfficialSchemaV1(db: Database): SchemaV1UpgradePreview {
  return applyV5ToOfficialSchemaV1(
    db,
    upgradeV5ToSchemaV1Sql,
    financeFoundationSql,
    valuationHistorySql,
    mutableBudgetSql,
    optionalSessionTypeSql,
    medicalUpgradeSql,
    singleOwnerSql,
    commitmentsSql,
    streakPreferenceSql,
    exerciseNotesSql,
  );
}
