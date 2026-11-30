import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createSchemaV1Database } from '../../test-support/database.mjs';
import { parseAnalysis } from './spec.ts';
import { runAnalysisQuery } from './query.ts';
import { parseSidebarConfiguration } from '../sidebar/config.ts';

test('every practical analytical example runs against the official schema and the sidebar YAML parses', () => {
  const source = readFileSync(new URL('../../docs/EXAMPLE-REPORTS.md', import.meta.url), 'utf8');
  const db = createSchemaV1Database();
  try {
    const examples = [...source.matchAll(/^\x60\x60\x60eh-analysis\r?\n([\s\S]*?)^\x60\x60\x60$/gm)];
    assert.ok(examples.length >= 7);
    for (const [, body] of examples) runAnalysisQuery(db, parseAnalysis(body, '2026-11-30', 6));
    const sidebar = source.match(/^\x60\x60\x60yaml\r?\n([\s\S]*?)^\x60\x60\x60$/m);
    assert.ok(sidebar);
    assert.equal(parseSidebarConfiguration(sidebar[1], '2026-11-30', 6).length, 3);
  } finally { db.close(); }
});
