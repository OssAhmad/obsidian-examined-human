import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_DAILY_NOTE_NAME_FORMAT,
  formatDailyNoteRelativePath,
  normalizeDailyNoteNameFormat,
} from './daily-note-name.ts';

test('EH-0038: daily note naming convention validates tokens, blocks traversal, and formats relative paths', () => {
  assert.equal(normalizeDailyNoteNameFormat(''), DEFAULT_DAILY_NOTE_NAME_FORMAT);
  assert.equal(
    formatDailyNoteRelativePath('Oss Ahmad Journal', '', '2026-12-06'),
    'Oss Ahmad Journal/2026-12-06.md',
  );
  assert.equal(
    formatDailyNoteRelativePath('Journal', 'YYYY/MM/YYYY-MM-DD [Daily]', '2026-12-06'),
    'Journal/2026/12/2026-12-06 Daily.md',
  );
  assert.equal(
    formatDailyNoteRelativePath('', 'YYYY-MM-DD.md', '2026-12-06'),
    '2026-12-06.md',
  );
  assert.throws(() => normalizeDailyNoteNameFormat('../YYYY-MM-DD'), /"\.\."/);
  assert.throws(() => normalizeDailyNoteNameFormat('/YYYY-MM-DD'), /Absolute/);
  assert.throws(() => normalizeDailyNoteNameFormat('YYYY-MM'), /unique note name/);
  assert.throws(() => normalizeDailyNoteNameFormat('YYYY*MM?DD'), /cannot contain/);
});


test('literal formatting cannot expand to a parent-folder segment', () => {
  assert.throws(() => normalizeDailyNoteNameFormat('[..]/YYYY-MM-DD'), /segments/);
  assert.throws(() => formatDailyNoteRelativePath('Journal', 'YYYY/[..]/MM/DD', '2026-12-07'), /segments/);
});
