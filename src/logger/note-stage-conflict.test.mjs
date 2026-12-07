import '../../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { TFile } from '../../test-support/obsidian-stub.mjs';
import { sha256Text } from './checksum.ts';
const { LoggerService } = await import('./service.ts');

test('shared staging rejects a concurrent edit at the atomic write boundary', async () => {
  const file = new TFile('Daily.md');
  const initial = 'original form';
  let current = initial;
  let race = true;
  const logger = new LoggerService({ vault: {
    getAbstractFileByPath: () => file,
    read: async () => current,
    process: async (_file, transform) => {
      if (race) current = 'a concurrent user edit';
      current = transform(current);
    },
  } }, 'test');
  const preview = { filePath: file.path, fileName: file.name, sourceChecksum: await sha256Text(initial), updatedText: 'staged form', lines: [] };
  await assert.rejects(logger.stageValuationRates(preview), /changed during preview/);
  assert.equal(current, 'a concurrent user edit');
  current = initial; race = false;
  await logger.stageValuationRates(preview);
  assert.equal(current, 'staged form');
});
