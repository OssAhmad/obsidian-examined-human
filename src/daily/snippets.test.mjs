import test from 'node:test';
import assert from 'node:assert/strict';
import { readDailySnippets, snippetPrefill, validateSnippet } from './snippets.ts';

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
