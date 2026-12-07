import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  entryLines,
  findAllEhForms,
  findEhForm,
  findEntriesMarker,
  findFormSection,
  formSections,
  lineEndingFor,
  requireEhForm,
} from './form-document.ts';
import { buildEhForm } from '../../test-support/forms.mjs';

const note = [
  'Private preface',
  '##### Sessions',
  'ENTRIES:',
  'outside | form',
  '',
  '#### EH Daily Form',
  'date: 2026-09-10',
  '',
  '##### Sessions',
  'ENTRIES:',
  '07:00-08:00 | study | Project | inside',
  '',
  '##### Meals',
  '###### Breakfast',
  'ENTRIES:',
  'Eggs | 100',
  '#### END',
  'Private suffix',
].join('\r\n');

test('bounds form and sections without consuming private note text or nested headings', () => {
  const form = requireEhForm(note, 'daily');
  assert.equal(form.body.includes('inside'), true);
  assert.equal(form.body.includes('outside | form'), false);
  assert.equal(form.body.includes('Private suffix'), false);
  assert.deepEqual([...formSections(form.body).keys()], ['sessions', 'meals']);
  const sessions = findFormSection(form.body, 'Sessions');
  assert.deepEqual(entryLines(sessions.content), ['07:00-08:00 | study | Project | inside']);
});

test('extracts multiple complete forms in source order', () => {
  const budget = buildEhForm('budget', { fields: { 'period start': '2026-09-01', 'period end': '2026-09-30' } });
  const forms = findAllEhForms(`${note}\n${budget}`);
  assert.deepEqual(forms.map((form) => form.kind), ['daily', 'budget']);
  assert.equal(forms[0].text.endsWith('#### END'), true);
});

test('canonical fixture builder can generate active Medical and nested Daily sections', () => {
  const medical = buildEhForm('medical', { fields: { report: 'Example' } });
  assert.match(requireEhForm(medical, 'medical').body, /report: Example/);
  const daily = buildEhForm('daily', { fields: { date: '2026-01-01' }, sections: [
    { name: 'Financial' }, { name: 'Transactions', level: 6, entries: true, lines: ['1 | Cash | Work | Example'] },
  ] });
  assert.match(requireEhForm(daily, 'daily').body, /###### Transactions\nENTRIES:/);
  assert.throws(() => buildEhForm('unknown'), /Unknown test form kind/);
});

test('preserves CRLF detection and locates a complete-line ENTRIES marker', () => {
  assert.equal(lineEndingFor(note), '\r\n');
  assert.deepEqual(findEntriesMarker('instructional ENTRIES: text\nENTRIES:\nrow'), { start: 28, end: 36 });
});

test('reports missing headings and unmatched form endings separately', () => {
  assert.equal(findEhForm('plain note', 'daily'), null);
  assert.throws(() => requireEhForm('#### EH Daily Form\ndate: 2026-09-10', 'daily'), /no matching #### END/);
});

test('repository EH Form templates retain active and historical grammar with distinct discovery markers', async () => {
  const templates = [
    ['daily', 'the daily form with explanations.md'],
    ['daily', 'the minimal daily form.md'],
    ['weekly', 'the weekly form with explanations.md'],
    ['weekly', 'the minimal weekly form.md'],
    ['budget', 'the budget form with explanantions.md'],
    ['budget', 'the minimal budget form.md'],
    ['medical', 'the minimal medical form.md'],
    ['medical', 'the medical form with explanations.md'],
  ];

  for (const [kind, fileName] of templates) {
    const text = await readFile(new URL(`../../EH Forms/${fileName}`, import.meta.url), 'utf8');
    const form = requireEhForm(text, kind);
    assert.equal(form.text.trimEnd().endsWith('#### END'), true, fileName);
    if (kind === 'weekly' || kind === 'budget') {
      assert.match(text, /^EH form: false\r?$/m, fileName);
      assert.match(text, /Deprecated in 0\.9\.9/, fileName);
    } else {
      assert.match(text, /EH form:\s*<% "unimported" %>/, fileName);
    }
  }

  for (const fileName of ['the daily form with explanations.md', 'the minimal daily form.md']) {
    const text = await readFile(new URL(`../../EH Forms/${fileName}`, import.meta.url), 'utf8');
    assert.match(text, /interval \| engagement \| notes/, fileName);
    assert.match(text, /interval \| type \| engagement \| notes/, fileName);
    for (const calculated of ['sleep_hours', 'calories', 'protein_g', 'studied', 'worked', 'exercised']) {
      assert.doesNotMatch(text, new RegExp(`^${calculated}:`, 'm'), `${fileName}: ${calculated}`);
    }
  }
});

test('README documents health commands and current Daily templates omit Admin Events', async () => {
  const commands = ['MEASUREMENT_CREATE', 'MEASUREMENT_UPDATE', 'MEDICATION_CREATE', 'MEDICATION_UPDATE',
    'SYMPTOM_CREATE', 'SYMPTOM_UPDATE', 'PROCEDURE_CREATE', 'PROCEDURE_UPDATE'];
  for (const path of ['README.md', 'EH Forms/the daily form with explanations.md', 'EH Forms/the minimal daily form.md']) {
    const text = await readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
    if (path === 'README.md') for (const command of commands) assert.ok(text.includes(`${command} |`), `${path}: ${command}`);
    else assert.doesNotMatch(text, /^##### Admin Events$/m, path);
    assert.doesNotMatch(text, /^person:/mi, path);
  }
});

test('minimal health templates contain formats and empty entry areas, not examples or explanatory callouts', async () => {
  for (const [kind, fileName] of [['daily', 'the minimal daily form.md'], ['medical', 'the minimal medical form.md']]) {
    const text = await readFile(new URL(`../../EH Forms/${fileName}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /> \[!info\]|EXAMPLES?\s*\(|^Use a canonical|^person:/mi, fileName);
    const form = requireEhForm(text, kind);
    for (const content of form.body.split(/^#{5,6} .+$/m)) {
      if (findEntriesMarker(content)) assert.deepEqual(entryLines(content), [], fileName);
    }
  }
});
