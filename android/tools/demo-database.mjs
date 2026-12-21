// Builds a synthetic demo database for emulator QA and screenshots.
// Usage: node android/tools/demo-database.mjs <output.db> [today=YYYY-MM-DD]
// Every record is invented. Never point this at, or mix it with, a real person's database.
import '../../test-support/plugin-module-hooks.mjs';
import { writeFile } from 'node:fs/promises';
import { persistenceVault } from '../../test-support/persistence-vault.mjs';
import { addIsoDays } from '../../src/domain/date.ts';
const { LoggerService } = await import('../../src/logger/service.ts');

const out = process.argv[2];
if (!out) throw new Error('Usage: node android/tools/demo-database.mjs <output.db> [today]');
const today = process.argv[3] ?? new Date().toISOString().slice(0, 10);
const DAYS = 75;
const first = addIsoDays(today, -DAYS);
const thresholds = { mealCalorieLimitKcal: 0, dailyCalorieLimitKcal: 0, minimumProteinG: 0 };

const { app, state } = persistenceVault({ original: null, filePath: 'unused.md', text: '' });
const logger = new LoggerService(app, 'demo');
await logger.createDatabase('EH.db');

const admin = async (commands, date) => logger.applyConfirmedAdminCommands(await logger.previewAdminCommands('EH.db', commands, date));
await admin([
  'ENGAGEMENT_CREATE | Stoic Reading | book | active | Letters, Meditations, Discourses',
  'ENGAGEMENT_CREATE | Spanish | course | active | Conversational Spanish',
  'ENGAGEMENT_CREATE | Strength | fitness | active | Barbell basics',
  'ENGAGEMENT_CREATE | Deep Work | career | active | Focused project time',
  'ENGAGEMENT_CREATE | Stillness | practice | active | Morning meditation',
], first);
const start = addIsoDays(first, 1);
await admin([
  `COMMITMENT_CREATE | Read 20 minutes | ${start}.. | Stoic Reading | daily | sessions.duration >= 20m`,
  `COMMITMENT_CREATE | Spanish every day | ${start}.. | Spanish | daily | sessions.duration >= 15m`,
  `COMMITMENT_CREATE | Lift three times | ${start}.. | Strength | weekly | sessions.count >= 3`,
  `COMMITMENT_CREATE | Two hours of deep work | ${start}.. | Deep Work | every Mon, Tue, Wed, Thu, Fri | sessions.duration >= 2h`,
  `COMMITMENT_CREATE | Sit in stillness | ${start}.. | Stillness | daily | manual`,
], first);

// Deterministic "life": a few lapses so streaks, records and recoveries are all visible.
const skip = {
  read: new Set([DAYS - 23, DAYS - 50]),
  spanish: new Set([DAYS - 44]),
  still: new Set([DAYS - 10, DAYS - 11, DAYS - 42]),
  deep: new Set([1, DAYS - 30]),
};
const dow = date => new Date(date + 'T12:00:00Z').getUTCDay();
for (let offset = DAYS - 1; offset >= 1; offset--) {
  const date = addIsoDays(today, -offset);
  const sessions = [], checks = [];
  if (!skip.read.has(offset)) sessions.push(`06:40-${offset % 3 ? '07:05' : '07:20'} | Stoic Reading | ${['Letters', 'Meditations', 'Enchiridion'][offset % 3]}`);
  if (!skip.spanish.has(offset)) sessions.push('12:30-12:50 | Spanish | Conversation drills');
  if ([1, 3, 5].includes(dow(date)) && offset !== DAYS - 37) sessions.push('18:00-19:00 | exercise | Strength | Squat, press, deadlift');
  if (dow(date) >= 1 && dow(date) <= 5 && !skip.deep.has(offset)) sessions.push(`09:00-${offset % 4 ? '11:15' : '11:45'} | work | Deep Work | Project`);
  if (!skip.still.has(offset)) checks.push('#5 | 06:20');
  let editor = await logger.readDailyEditor('EH.db', date);
  const entries = [{ section: 'Sessions', lines: sessions }];
  if (checks.length) entries.push({ section: 'Commitments', lines: checks });
  await logger.saveDailySnippetEntries('EH.db', editor.checksum, date, today, entries);
  editor = await logger.readDailyEditor('EH.db', date);
  await logger.validateDailyDay('EH.db', editor.checksum, date, today, thresholds);
}
// Today stays open: reading is already drafted, the rest is still to do.
const editor = await logger.readDailyEditor('EH.db', today);
await logger.saveDailySnippetEntries('EH.db', editor.checksum, today, today,
  [{ section: 'Sessions', lines: ['06:40-07:10 | Stoic Reading | Meditations, Book II'] }]);
await writeFile(out, state.bytes);
console.log(`Wrote ${out} (${state.bytes.length} bytes), ${DAYS} days ending ${today}.`);
