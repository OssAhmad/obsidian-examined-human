import type { Database } from 'sql.js';
import { queryRows, hasTableColumns } from '../read-models/sql.ts';
export interface EngagementScope {
  id: number;
  recursive: boolean;
}
export function hasEngagementHierarchy(db: Database): boolean {
  return hasTableColumns(db, 'engagements', ['parent_id', 'color', 'emoji', 'linked_note_path']);
}
export function engagementScopeIds(db: Database, scopes: readonly EngagementScope[]): number[] {
  const ids = new Set<number>();
  for (const scope of scopes) {
    ids.add(scope.id);
    if (scope.recursive && hasEngagementHierarchy(db)) {
      const rows = queryRows(db, `WITH RECURSIVE descendants(id) AS (
    SELECT id FROM engagements WHERE id = ?
    UNION SELECT e.id FROM engagements e JOIN descendants d ON e.parent_id = d.id
   ) SELECT id FROM descendants`, [scope.id]);
      for (const row of rows)
        ids.add(Number(row.id));
    }
  }
  return [...ids];
}
export function validateParent(db: Database, id: number, parent: number | null): void {
  if (parent !== null && engagementScopeIds(db, [{ id, recursive: true }]).includes(parent)) {
    throw new Error('An engagement cannot become its own ancestor.');
  }
}
