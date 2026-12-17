// Messages the app answers on its own, without a model call: "open engagements", "finance last
// month", "undo". Only a message made entirely of such words matches, so anything more goes to the
// model. These work with no API key and no connection.
import { ALL_SCREENS, supportedRequest, type OpenRequest, type Range, type Screen, type ScreenSupport } from './host.ts';
import { resolveDate } from './when.ts';

const SCREEN_WORDS: ReadonlyArray<[RegExp, Screen]> = [
  [/^(?:daily(?: assessment)?|today|home|draft|my day|day)$/, 'daily'],
  [/^(?:calendar|schedule|agenda)$/, 'calendar'],
  [/^(?:engagements?|projects?)$/, 'engagements'],
  [/^(?:commitments?|habits?|goals?|streaks?)$/, 'commitments'],
  [/^(?:nutrition|food|foods|meals?|diet|calories)$/, 'nutrition'],
  [/^(?:exercise|exercises|workouts?|training|gym|fitness)$/, 'exercise'],
  [/^(?:medical|health|medication|medications|symptoms?)$/, 'medical'],
  [/^(?:finance|finances|money|transactions?|budget|spending)$/, 'finance'],
  [/^(?:all dashboards|dashboards|reports?)$/, 'dashboards'],
  [/^(?:custom(?: dashboards?)?|my dashboards?)$/, 'custom'],
  [/^(?:command cent(?:er|re)|catalog(?:ue)?|library)$/, 'catalog'],
  [/^(?:settings|preferences|options)$/, 'settings'],
  [/^(?:imports?|import notes?)$/, 'imports'],
  [/^(?:practice|coach(?:es)?|stoic practice)$/, 'practice'],
];

const RANGE_WORDS: ReadonlyArray<[RegExp, Range]> = [
  [/^today$/, 'today'], [/^this week$/, 'this-week'], [/^last week$/, 'last-week'], [/^this month$/, 'this-month'],
  [/^last month$/, 'last-month'], [/^this year$/, 'this-year'], [/^last year$/, 'last-year'],
  [/^(?:the )?(?:past|last) (?:7 days|week of days)$/, 'past-7-days'], [/^(?:the )?(?:past|last) (?:14 days|two weeks|2 weeks)$/, 'past-14-days'],
  [/^(?:the )?(?:past|last) (?:30 days)$/, 'past-30-days'], [/^(?:the )?(?:past|last) (?:90 days|three months|3 months)$/, 'past-90-days'],
  [/^(?:the )?(?:past|last) (?:365 days|12 months|twelve months)$/, 'past-365-days'], [/^(?:all time|everything|ever)$/, 'all-time'],
];

export type LocalAction = { kind: 'open'; request: OpenRequest } | { kind: 'missing'; screen: Screen } | { kind: 'undo' };

/** `screens` is what this app has (every screen when left out): others are reported missing, and a
 * period or day a screen cannot show is left out of the request. */
export function matchLocal(message: string, today: string, screens: Readonly<Partial<Record<Screen, ScreenSupport>>> = ALL_SCREENS): LocalAction | undefined {
  const action = matchCommand(message, today);
  if (action?.kind !== 'open') return action;
  const request = supportedRequest(action.request, screens);
  return request ? { kind: 'open', request } : { kind: 'missing', screen: action.request.screen };
}

function matchCommand(message: string, today: string): LocalAction | undefined {
  const text = message.toLowerCase().normalize('NFKC').replace(/[.!?]+$/, '').replace(/\s+/g, ' ').trim();
  if (/^(?:undo|undo (?:that|it|the last (?:one|entry|change))|scratch that|revert that)$/.test(text)) return { kind: 'undo' };
  const command = /^(?:please )?(?:open|show(?: me)?|go to|take me to|view|switch to|bring up)\s+(.+)$/.exec(text);
  if (!command) return undefined;
  let rest = command[1].replace(/^(?:the|my)\s+/, '');
  // "finance for last month", "engagements this week", "daily for yesterday"
  let range: Range | undefined;
  let date: string | undefined;
  const tail = /^(.+?)\s+(?:for|from|in|over)?\s*((?:the )?(?:this|last|past) [\w ]+|today|yesterday|all time|everything|ever|\d{4}-\d{2}-\d{2})$/.exec(rest);
  if (tail) {
    const period = tail[2].trim();
    const matched = RANGE_WORDS.find(([pattern]) => pattern.test(period));
    if (matched) { range = matched[1]; rest = tail[1]; }
    else {
      const day = resolveDate(period, today);
      if (day.value && day.value <= today) { date = day.value; rest = tail[1]; }
      else return undefined;
    }
  }
  rest = rest.replace(/\s+(?:dashboard|screen|page|tab|view)$/, '').replace(/^(?:the|my)\s+/, '').trim();
  const screen = SCREEN_WORDS.find(([pattern]) => pattern.test(rest))?.[1];
  if (!screen) return undefined;
  if (date && screen !== 'daily' && screen !== 'calendar') return undefined;
  if (range && (screen === 'daily' || screen === 'calendar' || screen === 'settings' || screen === 'catalog' || screen === 'imports' || screen === 'practice' || screen === 'custom')) {
    if (range === 'today' && (screen === 'daily' || screen === 'calendar')) return { kind: 'open', request: { screen, date: today } };
    return undefined;
  }
  return { kind: 'open', request: { screen, ...(range ? { range } : {}), ...(date ? { date } : {}) } };
}
