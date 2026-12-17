import assert from 'node:assert/strict';
import test from 'node:test';
import { examinedStreak, commitmentPractice, nextMilestone, isMilestone } from './practice.ts';

const days = (end, n, skip = []) => Array.from({ length: n }, (_, i) => {
  const d = new Date(end + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - i); return d.toISOString().slice(0, 10);
}).filter(d => !skip.includes(d));

test('examined streak counts through today once today is validated', () => {
  const s = examinedStreak(days('2026-12-17', 5), '2026-12-17');
  assert.equal(s.streak, 5); assert.equal(s.todayDone, true); assert.equal(s.rescue, null); assert.equal(s.longest, 5);
  assert.deepEqual(s.week.map(d => d.done), [false, false, true, true, true, true, true]);
});

test('an open today keeps yesterday\'s streak alive instead of resetting it', () => {
  const s = examinedStreak(days('2026-12-16', 4), '2026-12-17');
  assert.equal(s.streak, 4); assert.equal(s.todayDone, false); assert.equal(s.rescue, null);
});

test('a missing yesterday can still be rescued by validating it', () => {
  const s = examinedStreak(days('2026-12-15', 9), '2026-12-17');
  assert.equal(s.streak, 0);
  assert.deepEqual(s.rescue, { date: '2026-12-16', streak: 10 });
});

test('longest run, duplicates and future drafts', () => {
  const s = examinedStreak([...days('2026-12-10', 12), '2026-12-10', '2026-12-17', '2026-12-30'], '2026-12-17');
  assert.equal(s.longest, 12); assert.equal(s.streak, 1); assert.equal(s.totalDays, 13);
});

test('milestones', () => {
  assert.equal(nextMilestone(0), 3); assert.equal(nextMilestone(7), 14); assert.equal(nextMilestone(5000), null);
  assert.equal(isMilestone(30), true); assert.equal(isMilestone(31), false);
});

const record = (over) => ({
  id: 1, name: 'Read', emoji: null, color: null, schedule: { kind: 'daily' }, lifecycle: 'active', streakEligible: true,
  scopeNames: ['Reading'], streak: { local: 4, longest: 9, inherited: 0, continuous: 4 }, outcomes: [], ...over,
});
const duration = (value, target, passed) => ({ predicate: { kind: 'duration', target, compare: '>=' }, value, passed });

test('commitment status follows today\'s period and provisional drafts', () => {
  const today = '2026-12-17';
  const [due] = commitmentPractice([record({ outcomes: [{ start: today, end: today, state: 'open', progress: { passed: false, draft: false, evidence: [duration(5, 20, false)] } }] })], today);
  assert.equal(due.status, 'due'); assert.equal(due.progressText, '00:05 / 00:20'); assert.equal(due.progress, 0.25); assert.equal(due.next, 7);
  const [pending] = commitmentPractice([record({ outcomes: [{ start: today, end: today, state: 'open', progress: { passed: true, draft: true, evidence: [duration(30, 20, true)] } }] })], today);
  assert.equal(pending.status, 'pending'); assert.equal(pending.progress, 1);
  const [weekly] = commitmentPractice([record({ schedule: { kind: 'weekly' }, outcomes: [{ start: '2026-12-14', end: '2026-12-20', state: 'open' }] })], today);
  assert.equal(weekly.status, 'open'); assert.equal(weekly.unit, 'week');
  const [rest] = commitmentPractice([record({ schedule: { kind: 'weekdays', days: [1, 3] } })], today);
  assert.equal(rest.status, 'rest'); assert.equal(rest.cadence, 'Mon · Wed');
  const [missed] = commitmentPractice([record({ streak: { local: 0, longest: 9, inherited: 0, continuous: 0 }, outcomes: [{ start: '2026-12-16', end: '2026-12-16', state: 'failed' }] })], today);
  assert.equal(missed.status, 'missed');
});

test('only active, streak-eligible commitments appear', () => {
  const list = commitmentPractice([record({}), record({ id: 2, streakEligible: false }), record({ id: 3, lifecycle: 'discontinued' })], '2026-12-17');
  assert.deepEqual(list.map(c => c.id), [1]);
});

test('every coach speaks to every situation with known placeholders and complete art', async () => {
  const { LINES, pickLine } = await import('./coach-lines.ts');
  const { COACH_IDS, COACHES, MOODS, coachShapes } = await import('./coach-art.ts');
  const situations = Object.keys(LINES.marcus);
  assert.deepEqual(Object.keys(LINES).sort(), [...COACH_IDS].sort());
  for (const id of COACH_IDS) {
    assert.ok(COACHES[id].persona.length > 80, id + ' persona');
    assert.deepEqual(Object.keys(LINES[id]).sort(), [...situations].sort(), id + ' situations');
    for (const situation of situations) {
      assert.ok(LINES[id][situation].length > 0, `${id}/${situation} has lines`);
      for (const line of LINES[id][situation]) {
        assert.ok(MOODS.includes(line.mood), `${id}/${situation} mood`);
        for (const [, key] of line.text.matchAll(/\{(\w+)\}/g)) assert.ok(['streak', 'next', 'days', 'name'].includes(key), `${id}/${situation} placeholder ${key}`);
      }
    }
    for (const mood of MOODS) {
      const parts = new Set(coachShapes(id, mood).map(s => s.part));
      for (const part of ['body', 'head', 'eyes', 'brows', 'mouth']) assert.ok(parts.has(part), `${id}/${mood} draws ${part}`);
    }
  }
  const line = pickLine('porcia', 'evening', '2026-12-17', { streak: 12, next: 13, days: 5, name: 'Read 20 minutes' });
  assert.doesNotMatch(line.text, /\{|\}/);
});
