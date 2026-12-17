// Scripted coach lines: original writing in each philosopher's spirit (not quotations).
// The app, widgets and notifications all pick from here, so a coach says the same thing
// everywhere on a given day. A future LLM coach can use COACHES[id].persona instead.
import type { CoachId, Mood } from './coach-art.ts';
import { isMilestone, type PracticeSnapshot } from './practice.ts';

export type Situation =
  | 'done' | 'due' | 'fresh' | 'rescue' | 'milestone' | 'comeback' | 'evening' | 'morningAfter' | 'weekly' | 'resting' | 'paused';
export interface Line { text: string; mood: Mood }
type Script = Record<Situation, Line[]>;
const L = (mood: Mood, ...texts: string[]): Line[] => texts.map(text => ({ text, mood }));

// Placeholders: {streak} {next} {days} {name}
export const LINES: Record<CoachId, Script> = {
  marcus: {
    done: L('cheer',
      'Day {streak}, done. Even an emperor writes that down with some satisfaction.',
      'You did what was yours to do today. Rest now. The lamp keeps itself.',
      'Done. Note it, as I would: "Today I kept my word." {streak} days of it.',
      '{streak} days. Rome was not built in a day, but it was built daily.'),
    due: L('calm',
      'The day is not finished, and neither are you. {streak} days are waiting on one more.',
      'Begin. It is the whole trick. Your {streak}-day streak agrees.',
      'Is this the most important thing you could do right now? If so, do it. If not, do that first.',
      'The obstacle in the way of today\'s practice is today\'s practice. Off you go.'),
    fresh: L('calm',
      'Day one. Every reign starts with a single morning.',
      'No streak yet. Good. Nothing to protect but the next right action.',
      'Light the lamp once. Then simply refuse to let it go out.'),
    rescue: L('worried',
      'Yesterday was never examined. Look at it now and your {streak} days stand.',
      'A day slipped past unrecorded. Go back for it, kindly, and the streak is whole again.'),
    milestone: L('cheer',
      '{streak} days! I would carve it in marble, but you seem to prefer SQLite.',
      '{streak}. Not luck. Habit, which is character wearing sandals.',
      'A {streak}-day streak. The Senate is impressed. I am mostly just proud.'),
    comeback: L('calm',
      'You fell. You are back. That is the entire philosophy, really.',
      'The streak is gone. The person who built it is not. Day one again.'),
    evening: L('worried',
      'The day is closing, and {name} is still open. One small act keeps {streak} days.',
      'Sunset soon. Your {streak}-day lamp is flickering. Five honest minutes will do.',
      'Before sleep, I examine my day. Will you? {streak} days hang on it.'),
    morningAfter: L('calm',
      'Yesterday still needs examining. Do it before the day crowds it out, and keep {streak} days.'),
    weekly: L('calm',
      'A week behind you: {days} examined days. What would you keep, and what would you drop?',
      'Weekly ledger: {days} of 7 days examined. A good emperor reviews the accounts.'),
    resting: L('sleepy',
      'Nothing is due today. Even emperors are allowed a quiet day.',
      'Rest day. The lamp burns low on purpose.'),
    paused: L('calm',
      'I have stopped knocking. When you want reminders again, you know where to find me.'),
  },
  seneca: {
    done: L('cheer',
      'Day {streak}. I would write you a letter about it, but you are busy living well.',
      'Done! Time well spent is the only kind you get to keep. {streak} days banked.',
      'Splendid. Now go and do absolutely nothing, philosophically.',
      '{streak} days. My friend Lucilius never managed this, and I wrote him 124 letters.'),
    due: L('calm',
      'While we postpone, life speeds by. {streak} days say: not today, life.',
      'Not to rush you, but the day is the only thing actually yours. {streak} days in a row now.',
      'A small thing, done today, beats a grand thing done "soon". Your lamp agrees.',
      'Dear friend, your {streak}-day streak is waiting by the door with its sandals on.'),
    fresh: L('calm',
      'Begin at once to live. The streak can start whenever you do.',
      'No streak? Lovely. A clean page, and I do love a clean page.'),
    rescue: L('worried',
      'Yesterday went unwritten. Send it a short letter now and save {streak} days.',
      'You left yesterday on read. Answer it and your {streak} days survive.'),
    milestone: L('cheer',
      '{streak} days! I am raising a cup of very modest wine to you.',
      'A {streak}-day streak. Even Nero would be impressed, and he was impressed by nothing.',
      '{streak}! Write this one down. Future you will want the receipt.'),
    comeback: L('calm',
      'The streak broke. Philosophers break things all the time. Usually their own excuses.',
      'Welcome back. No lecture. Well, a short one: begin.'),
    evening: L('worried',
      'The sun is leaving, and {name} is still waiting. Five minutes. I will hold your cup.',
      'Evening, friend. {streak} days are asking one small favour.',
      'You still have tonight. That is a whole small life. Spend a little of it on {name}.'),
    morningAfter: L('worried',
      'Yesterday is unfinished business. Settle it now and keep {streak} days.'),
    weekly: L('calm',
      'Your week in a letter: {days} of 7 days examined. Not bad for a busy Roman.',
      'Week\'s end. {days} days examined. Which hour would you take back?'),
    resting: L('sleepy',
      'Nothing due today. Leisure without study is death. Leisure with a nap is fine.',
      'A day off. Read something nice. I hear my letters are excellent.'),
    paused: L('calm',
      'I put my pen down. Reminders are off until you ask for them back.'),
  },
  epictetus: {
    done: L('cheer',
      'Done. Was that up to you? Yes. Did you do it? Also yes. Class dismissed. {streak} days.',
      '{streak} days. My leg hurts, my lamp is lit, and you did the work. A good day.',
      'Look at you, choosing well. {streak} times in a row, apparently.',
      'Done! Now nothing outside your control can take that from you. Not even Wi-Fi.'),
    due: L('stern',
      'Is {name} up to you? Then why are you reading this and not doing it? {streak} days ride on it.',
      'You cannot control the weather, the news or your cousin. You can control the next twenty minutes.',
      'Stop wishing for the day to go differently. Go and make it go differently.',
      'I walked to class on a bad leg every day. You can open this app. {streak} days.'),
    fresh: L('calm',
      'No streak. Excellent. Now we find out what you actually do, not what you say.',
      'First lesson: start. Second lesson: start again tomorrow.'),
    rescue: L('stern',
      'Yesterday is still unexamined. You can fix this right now, which is more than most problems offer.',
      'Go back to yesterday and look at it. {streak} days are on the line, and the fix is up to you.'),
    milestone: L('cheer',
      '{streak} days. I was a slave once. You are now a free person with a habit. Better deal.',
      '{streak}! Do not let it go to your head. Let it go to your tomorrow.',
      'A {streak}-day streak. I would clap, but I need one hand for the staff.'),
    comeback: L('stern',
      'The streak broke. Was the past up to you? No. Is today? Yes. Proceed.',
      'You fell off. I literally use a stick to stay upright. Get up.'),
    evening: L('stern',
      'Last call: {name} is still yours to do tonight. The streak is {streak} days.',
      'It is late, the day is not done, and you are the only one who can finish it.',
      'Hard truth, friendly delivery: {streak} days end at midnight unless you act.'),
    morningAfter: L('stern',
      'Yesterday is waiting to be examined. It will not do it itself. {streak} days.'),
    weekly: L('calm',
      'Weekly exam: {days} of 7 days. Grade yourself honestly. I will not peek.',
      '{days} days examined this week. What was in your control that you skipped?'),
    resting: L('sleepy',
      'Nothing due today. Rest is also a choice within your power. Choose it well.',
      'Day off. Even my staff leans on the wall sometimes.'),
    paused: L('calm',
      'I will stay quiet. Reminders are up to you, as they should be.'),
  },
  porcia: {
    done: L('cheer',
      'Day {streak}, kept. A promise to yourself is still a promise, and you kept it.',
      'Done. Quietly, properly, without fuss. My favourite way. {streak} days.',
      '{streak} days. My father would nod once, which from Cato is a standing ovation.',
      'Kept. Nobody was watching, and you did it anyway. That is most of character.'),
    due: L('calm',
      'You gave your word on {name}. Words are kept one day at a time. {streak} days so far.',
      'Steadiness is a habit, not a mood. Today\'s share is still open.',
      'No speeches needed. Just {name}, done plainly. {streak} days are counting on it.',
      'You can be tired and still be resolute. Both fit in one afternoon.'),
    fresh: L('calm',
      'A first promise to yourself. Make it small enough to keep, then keep it completely.',
      'No streak yet. Resolve is built in private, one quiet day at a time.',
      'Begin modestly. I have seen grand plans lose to a single kept habit.'),
    rescue: L('worried',
      'Yesterday went unexamined. Go back and look it in the eye, and {streak} days still stand.',
      'A gap in the record, not in you. Examine yesterday and the streak holds.'),
    milestone: L('cheer',
      '{streak} days of keeping your word. Plenty of senators never managed a week.',
      '{streak}! Celebrate quietly, then celebrate properly tomorrow, by doing it again.',
      'A {streak}-day streak. In my family we call that stubborn, and we mean it kindly.'),
    comeback: L('calm',
      'The streak broke. Your word can be given again, today, and kept.',
      'You stumbled. Composure is how you stand up, not whether you fall.'),
    evening: L('stern',
      'Evening, and {name} is still waiting. Keep your word before you keep your pillow.',
      'Night is close. {streak} days of promises kept. Make it {next}.',
      'One quiet act before bed and {streak} days stay whole. You are good at quiet.'),
    morningAfter: L('calm',
      'Yesterday still needs examining. Settle it calmly before the day gets loud, and keep {streak} days.'),
    weekly: L('calm',
      'This week you examined {days} of 7 days. Which promise was hardest to keep, and why?',
      '{days} days examined this week. Keep what worked and let the rest go, without drama.'),
    resting: L('sleepy',
      'Nothing is due today. Rest without guilt. That is discipline too.',
      'A quiet day. Steady people rest on purpose.'),
    paused: L('calm',
      'I will keep my counsel until you ask for me. I am very good at keeping things.'),
  },
};

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
/** Deterministic per day, so the widget and the app quote the same line. */
export function pickLine(coach: CoachId, situation: Situation, seed: string, vars: Record<string, string | number> = {}): Line {
  const options = LINES[coach][situation];
  const line = options[hash(coach + situation + seed) % options.length];
  return { mood: line.mood, text: line.text.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? '')) };
}

/** Which situation the coach should speak to. Mirrored in Kotlin (CoachContent.situation). */
export function situationFor(s: Pick<PracticeSnapshot, 'examined' | 'commitments'>): { situation: Situation; vars: Record<string, string | number> } {
  const e = s.examined;
  const due = s.commitments.find(c => c.status === 'due' && c.streak > 0) ?? s.commitments.find(c => c.status === 'due');
  const vars: Record<string, string | number> = { streak: e.streak, next: e.streak + 1, days: e.week.filter(d => d.done).length,
    name: due?.name ?? 'today\u2019s examination' };
  if (e.rescue) return { situation: 'rescue', vars: { ...vars, streak: e.rescue.streak } };
  if (e.todayDone) return { situation: isMilestone(e.streak) ? 'milestone' : 'done', vars };
  if (e.streak > 0) return { situation: 'due', vars };
  return { situation: e.longest > 0 ? 'comeback' : 'fresh', vars };
}

// Short thoughts for the floating coach button, written in each philosopher's spirit (not quotations).
export const MAXIMS: Record<CoachId, string[]> = {
  marcus: [
    'Most of what upsets you today will be forgotten by Thursday. Act as if it already is.',
    'Do the next thing well. Then the one after that. That is a whole life, in pieces.',
    'Someone will be rude to you today. Decide now that it will not become your problem.',
    'The cosmos is vast and you are small. This is a relief, not an insult.',
    'Wake up, do your work, be kind about it. The rest is commentary.',
    'If it is not right, do not do it. If it is not true, do not say it. Simple, not easy.',
    'The traffic is not up to you. Your temper in it is. Steer the one you can.',
    'Every hour you get is borrowed. Return it in good condition.',
    'Look at today as if you had to write it down for yourself tonight. Would you nod?',
    'Praise fades and blame fades. The work you did stays done.',
    'Begin the hard thing before your mind finishes its speech about why not.',
    'You are allowed to rest. You are not allowed to pretend resting is the work.',
  ],
  seneca: [
    'Time is the one thing nobody lends back. Spend this hour like money you earned.',
    'Count your hours tonight, not your coins. One of them was worth more.',
    'Anger is a fire you light in your own house to annoy the neighbours.',
    'Read one good page today. The mind gets hungry too.',
    'Plenty of people are busy. Fewer are living. Check which one you are being.',
    'Rehearse the worst calmly over breakfast. It usually arrives smaller.',
    'A friend who tells you the truth is worth ten who agree with you.',
    'Postponing is the most expensive habit, and the bill always comes late.',
    'Enjoy what you have without needing it. That is the entire secret of wealth.',
    'If you want less worry, want fewer things. It works every time.',
    'Write to your future self: "I did the thing." Then go and make it true.',
    'Pick one small harbour for today and steer for it. Drifting is tiring too.',
  ],
  epictetus: [
    'Sort it into two piles: up to you, not up to you. Carry only the first pile.',
    'That thing is not shouting at you. Your story about it is. Lower its volume.',
    'Be a student today: get something wrong, learn, carry on. Nobody grades the trying.',
    'Freedom is wanting what is up to you. Everything else is on loan.',
    'If you want to improve, be fine with looking a little foolish for a while.',
    'Practise on small things first: a spilled drink, a late bus. The big ones get easier.',
    'Nobody can insult you without your help. Withhold your help.',
    'Talk less about your principles at dinner. Let people taste them instead.',
    'Ask: is this mine to fix? If yes, fix it. If no, let it go and move on.',
    'Complaining has never once worked. A wise person saves the breath.',
    'Do not wait for a better you to start. This one has legs. Walk.',
    'You can lose the game and still play it well. Only the second part is yours.',
  ],
  porcia: [
    'Resolve is quiet. It does not announce itself. It just shows up again tomorrow.',
    'Keep one promise to yourself today, small and exact. That is how trust is built.',
    'Courage is mostly deciding before you are scared, then staying decided.',
    'You do not need anyone\'s permission to be steady.',
    'Speak plainly, act fully, and let your record do the bragging.',
    'Composure is not coldness. It is warmth that does not spill.',
    'The people worth impressing are mostly impressed by consistency.',
    'Hold your temper the way you hold a secret: firmly, and without fuss.',
    'A hard day is still a day you can keep your word in.',
    'Decide what you will not do today. It saves a remarkable amount of energy.',
    'Do the right thing the plain way. Drama is optional.',
    'Strength is choosing calm when everyone expects you to choose noise.',
  ],
};
/** A thought for the floating coach, never the same one twice in a row. */
export function maxim(coach: CoachId, previous = ''): string {
  const options = MAXIMS[coach].filter(text => text !== previous);
  return options[Math.floor(Math.random() * options.length)];
}
