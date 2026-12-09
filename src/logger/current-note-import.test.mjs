import assert from 'node:assert/strict';
import test from 'node:test';
import { replacementDatabase, replacementInput } from '../../test-support/daily-reimport.mjs';
import { inspectDailyNote, writeHistoricalDailyNote } from './daily-note.ts';

test('current-note import warns on a populated day with no historical receipt and leaves no note path', () => {
  const db = replacementDatabase();
  try {
    const input = replacementInput();
    writeHistoricalDailyNote(db, input);
    db.run('DELETE FROM imported_notes');
    db.run('DELETE FROM planned_sessions');
    db.run('DELETE FROM note_sources');
    const before = db.exec('SELECT COUNT(*) FROM sessions')[0].values[0][0];
    const request = { ...input, replaceExisting: true, activeMarkdownOnly: true };
    const inspected = inspectDailyNote(db, request);
    assert.ok(inspected.ready, inspected.errors.join('\n'));
    assert.equal(inspected.replacement.records.sessions, before);
    assert.equal(db.exec('SELECT COUNT(*) FROM sessions')[0].values[0][0], before, 'preview is rollback-only');
    assert.equal(writeHistoricalDailyNote(db, request).replaced, true);
    assert.equal(db.exec('SELECT COUNT(*) FROM note_sources')[0].values[0][0], 0);
    const paths = db.exec('SELECT file_path AS path FROM imported_notes UNION SELECT source_file_path FROM note_import_components')[0].values.flat();
    assert.deepEqual(paths, ['@eh/days/' + input.noteDate]);
  } finally { db.close(); }
});
