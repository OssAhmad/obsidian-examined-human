import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { formsInText } from './form-discovery.ts';

const note = { name: 'Anything.md', path: 'Projects/Anything.md' };

test('form parsing only examines the caller-selected note and respects the explicit type', () => {
  const contents = '#### EH Daily Form\ndate: 2026-09-03\n#### END\n'
    + '#### EH Medical Form\nreported: 2026-09-04\n#### END';
  assert.deepEqual(formsInText(note, contents, ['daily']).map(f => [f.kind, f.date]), [['daily', '2026-09-03']]);
  assert.deepEqual(formsInText(note, contents, ['medical']).map(f => [f.kind, f.date]), [['medical', '2026-09-04']]);
});

test('the plugin entry points contain no form discovery enumeration or startup/refresh scan', () => {
  const parser = readFileSync(new URL('./form-discovery.ts', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  for (const source of [parser, main]) assert.doesNotMatch(source, /getMarkdownFiles|getFiles\(|discoverEhForms|cachedEhForms|this\.discoverForms\(/);
});
