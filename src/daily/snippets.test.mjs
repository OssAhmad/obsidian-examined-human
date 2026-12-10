import test from 'node:test';
import assert from 'node:assert/strict';
import { isMultiEntrySnippet, readDailySnippets, snippetEntries, snippetPrefill, snippetTemplateLines, validateSnippet } from './snippets.ts';

test('named work meeting populates only supplied fields and supports a missing endpoint', () => {
  assert.deepEqual(snippetPrefill('Sessions', '07:00- | Work | Meshlo | bring wireframes'),
    ['07:00', '', 'Work', 'Meshlo', 'bring wireframes']);
  assert.deepEqual(snippetPrefill('Sessions', '07:00-08:30 | Work | Prep'),
    ['07:00', '08:30', '', 'Work', 'Prep']);
  assert.deepEqual(snippetPrefill('Sessions', ''), ['', '', '', '', '']);
});

test('snippets only parse templates and preserve empty fields for later editing', () => {
  assert.deepEqual(snippetPrefill('Transactions', '| Checking | Cyrus Venture'), ['', 'Checking', 'Cyrus Venture', '']);
  assert.deepEqual(snippetPrefill('Lunch', 'Rice'), ['Rice', '']);
  assert.deepEqual(snippetPrefill('Exercise Details', 'Squat | [30x5] | | session: #3'), ['Squat', '[30x5]', '', '3']);
  assert.deepEqual(snippetPrefill('Medication', '| Vitamin B12'), ['', 'Vitamin B12', '', '']);
  assert.deepEqual(snippetPrefill('Symptoms', '| Headache'), ['', 'Headache', '']);
  assert.deepEqual(snippetPrefill('Commitments', 'Study | 07:00'), ['Study', '07:00']);
  assert.throws(() => snippetPrefill('Transactions', 'one\ntwo'), /one Markdown row/);
});

test('snippet names allow spaces and reject duplicates regardless of case', () => {
  const valid = { name: 'morning meeting', section: 'Sessions', template: '07:00- | Work | Meshlo |' };
  const duplicate = { ...valid, name: ' MORNING Meeting ' };
  assert.throws(() => validateSnippet(duplicate, [valid]), /already in use/);
  assert.deepEqual(readDailySnippets([valid, duplicate, { ...valid, section: 'Not a real type' }, null]), [valid]);
});

test('multi-line and multi-entry-type snippets validate all rows and round-trip through readDailySnippets', () => {
  const pushDay = validateSnippet({
    name: 'Push day',
    section: 'Exercise Details',
    template: 'Bench Press | [80x5, 80x5]\nOverhead Press | [50x8]',
  });
  assert.equal(isMultiEntrySnippet(pushDay), true);
  assert.deepEqual(snippetTemplateLines(pushDay.template), [
    'Bench Press | [80x5, 80x5]',
    'Overhead Press | [50x8]',
  ]);

  const combined = validateSnippet({
    name: 'Gym and fuel',
    section: 'Transactions',
    template: '-12 | Cash | Health | Shake\n-4 | Cash | Health | Banana',
    entries: [
      { section: 'Transactions', template: '-12 | Cash | Health | Shake\n-4 | Cash | Health | Banana' },
      { section: 'Exercise Details', template: 'Squat | [100x5]\nRomanian Deadlift | [90x8]\nCalf Raise | [60x12]' },
    ],
  });
  assert.equal(isMultiEntrySnippet(combined), true);
  assert.equal(snippetEntries(combined).length, 2);
  assert.deepEqual(readDailySnippets([pushDay, combined]), [pushDay, combined]);
  assert.throws(() => validateSnippet({
    name: 'Empty second block',
    section: 'Transactions',
    template: '-10 | Cash | Food | Tea',
    entries: [
      { section: 'Transactions', template: '-10 | Cash | Food | Tea' },
      { section: 'Exercise Details', template: '   ' },
    ],
  }), /at least one row/);
});
