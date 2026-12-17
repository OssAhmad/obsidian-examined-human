// The coach's tools. Each takes the person's own words ("acme job", "yesterday", "11 to 3"),
// resolves them in code against the catalog, and then either stages a draft row (a clear match),
// returns a card for the person (a guess, a choice, a deletion or a catalog change), or reads data
// back for the model. Writes are saved together after the model's step; see loop.ts.
import { failure, text, type AgentTool, type ToolOutcome } from './mcp.ts';
import { rankNames, resolveName, type Ranked } from './match.ts';
import { closest, type Schema } from './schema.ts';
import { describeDay, resolveDate, resolveSpan, resolveTime, hhmm } from './when.ts';
import {
  clockText, commitmentRow, doseIn, encodeSets, exerciseRow, field, hhmmDuration, mealRow, medicationRow,
  MEAL_SECTIONS, sessionRow, sessionTimes, symptomRow, transactionRow, trimNumber,
} from './rows.ts';
import { REFERENCE, REFERENCE_TOPICS, type ReferenceTopic } from './reference.ts';
import {
  ALL_SCREENS, DAILY_SECTIONS, RANGES, SCREENS, SCREEN_TITLES, supportedRequest,
  type AgentCatalog, type AgentHost, type DailySection, type DayView, type MetricKey, type Named, type OpenRequest, type Range, type Screen, type ScreenSupport,
} from './host.ts';

export interface StagedRow {
  date: string;
  section: DailySection;
  line: string;
  /** Plain words for the reply and the undo list. */
  summary: string;
  /** Exercise rows: the session that owns the sets. */
  owner?: { kind: 'staged'; row: StagedRow } | { kind: 'day'; ordinal: number };
}

export interface CardOption {
  label: string;
  /** Runs a tool again with names the person picked. */
  rerun?: { tool: string; args: Record<string, unknown> };
  /** Canonical catalog commands to apply first. */
  admin?: string[];
  /** Deletes one draft row. */
  remove?: { date: string; section: DailySection; key: string; text: string };
  /** Calls that waited for this choice, such as exercise sets for a workout session being confirmed. */
  then?: Array<{ tool: string; args: Record<string, unknown> }>;
  primary?: boolean;
}
export interface Card {
  id: string;
  title: string;
  detail?: string;
  options: CardOption[];
  /** Offers to save the person's word as an alias for the record they pick (rerun.args[field]). */
  alias?: { kind: AliasKind; phrase: string; field: string };
}
export type AliasKind = 'engagement' | 'exercise' | 'account' | 'food';
export type MetricValues = Partial<Record<MetricKey, string>>;
export type Effect =
  | { kind: 'stage'; rows: StagedRow[] }
  | { kind: 'card'; card: Card }
  | { kind: 'open'; request: OpenRequest; label: string }
  | { kind: 'metrics'; date: string; values: MetricValues; previous: MetricValues; summary: string }
  | { kind: 'undo' }
  | { kind: 'read' }
  /** Exercise sets with no workout session yet on that date. */
  | { kind: 'needs-session'; date: string };

export interface ToolContext {
  host: AgentHost;
  catalog: AgentCatalog;
  today: string;
  now: string;
  /** The date entries default to: the Daily screen's day, otherwise today. */
  focus: string;
  day(date: string): Promise<DayView>;
  /** Rows staged by earlier calls in the same step. */
  staged: StagedRow[];
  askData: boolean;
  /** Drops cached day views after a save. */
  forget(): void;
}

type Tool = AgentTool<ToolContext>;
type Args = Record<string, unknown>;
const str = (value: unknown) => typeof value === 'string' ? value.trim() : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
let cardCount = 0;
const cardId = () => `card-${Date.now().toString(36)}-${++cardCount}`;
const effect = (result: ReturnType<typeof text>, value: Effect): ToolOutcome => ({ result, effect: value as unknown as ToolOutcome['effect'] });
const WAIT = 'Shown to the person as a card. Wait for their answer; do not call this tool again for it.';

// ---------------------------------------------------------------- shared resolution

function dateOf(context: ToolContext, phrase: unknown, allowFuture = false): { value: string } | { error: string } {
  const said = str(phrase);
  if (!said) return { value: context.focus };
  const resolved = resolveDate(said, context.today);
  if (resolved.error !== undefined) return { error: resolved.error };
  if (!allowFuture && resolved.value > context.today) return { error: `${describeDay(resolved.value)} is in the future. Entries can be logged up to today (${context.today}).` };
  return { value: resolved.value };
}

const usageOf = (context: ToolContext, kind: string) => (item: Named) => ({ ...item, uses: context.catalog.usage?.[`${kind}:${item.id}`] ?? 0 });

type Pick<T> = { item: T; sure: boolean; via: string; phrase: string } | { outcome: ToolOutcome };

/**
 * One record for the person's words. A guess is returned with sure=false so the tool can show the
 * whole entry on a confirmation card; several close names or none become a choice card.
 */
function pick<T extends Named>(context: ToolContext, kind: string, label: string, phrase: string, items: readonly T[], rerun: { tool: string; args: Args; field: string }, extra: CardOption[] = []): Pick<T> {
  if (!phrase) return { outcome: { result: failure(`${rerun.tool} needs ${rerun.field}. Ask the person which ${label} they mean.`) } };
  if (!items.length) return { outcome: { result: failure(`There are no ${label}s in the catalog yet. Ask the person to add one in Command Center, or use create_item.`) } };
  const resolution = resolveName(phrase, items.map(usageOf(context, kind)) as unknown as T[]);
  const option = (ranked: Ranked<T>, primary = false): CardOption => ({
    label: ranked.item.name, primary, rerun: { tool: rerun.tool, args: { ...rerun.args, [rerun.field]: ranked.item.name } },
  });
  if (resolution.kind === 'one') {
    const item = items.find(candidate => candidate.id === resolution.match.item.id)!;
    return { item, sure: resolution.confidence !== 'guess', via: resolution.match.matched, phrase };
  }
  const aliasKind = (['engagement', 'exercise', 'account', 'food'] as string[]).includes(kind) ? kind as AliasKind : undefined;
  if (resolution.kind === 'ambiguous') {
    const card: Card = {
      id: cardId(), title: `Which ${label} did you mean by "${phrase}"?`,
      options: [...resolution.options.map(ranked => option(ranked)), { label: 'Cancel' }],
      ...(aliasKind ? { alias: { kind: aliasKind, phrase, field: rerun.field } } : {}),
    };
    return { outcome: effect(text(`Several ${label}s match "${phrase}": ${resolution.options.map(item => item.item.name).join(', ')}. ${WAIT}`), { kind: 'card', card }) };
  }
  const card: Card = {
    id: cardId(), title: `No ${label} is called "${phrase}"`,
    detail: resolution.suggestions.length ? 'Pick the one you meant:' : undefined,
    options: [...resolution.suggestions.map(ranked => option(ranked)), ...extra, { label: 'Cancel' }],
    ...(aliasKind && resolution.suggestions.length ? { alias: { kind: aliasKind, phrase, field: rerun.field } } : {}),
  };
  return { outcome: effect(text(`No ${label} matches "${phrase}"${resolution.suggestions.length ? ` (closest: ${resolution.suggestions.map(item => item.item.name).join(', ')})` : ''}. ${WAIT}`), { kind: 'card', card }) };
}

/** Stages rows, or puts them on a confirmation card when a name was guessed. */
function stageOrConfirm(context: ToolContext, rows: StagedRow[], guess: { tool: string; args: Args; field: string; name: string; phrase: string; kind?: AliasKind; label: string } | undefined): ToolOutcome {
  if (guess) {
    const card: Card = {
      id: cardId(), title: `"${guess.phrase}" means ${guess.name}?`, detail: rows.map(row => row.summary).join('\n'),
      options: [{ label: `Yes, ${guess.name}`, primary: true, rerun: { tool: guess.tool, args: { ...guess.args, [guess.field]: guess.name } } }, { label: 'Cancel' }],
      ...(guess.kind ? { alias: { kind: guess.kind, phrase: guess.phrase, field: guess.field } } : {}),
    };
    return effect(text(`Guessed ${guess.label} "${guess.name}" for "${guess.phrase}". ${WAIT}`), { kind: 'card', card });
  }
  context.staged.push(...rows);
  return effect(text(`Staged: ${rows.map(row => row.summary).join('; ')}`), { kind: 'stage', rows });
}

export const squashRow = (line: string) => line.toLowerCase().replace(/\s+/g, ' ').replace(/\s*\|\s*/g, '|').replace(/\|session: #\d+/, '').replace(/\|+$/, '').trim();

/** An identical row already in the draft or staged in this step. */
async function duplicate(context: ToolContext, date: string, section: DailySection, line: string): Promise<string | undefined> {
  const wanted = squashRow(line);
  if (context.staged.some(row => row.date === date && row.section === section && squashRow(row.line) === wanted)) return 'staged';
  const day = await context.day(date);
  return day.sections[section].some(row => squashRow(row.text) === wanted) ? 'draft' : undefined;
}

function dayNote(day: DayView): string {
  return day.validated ? ' (this validated day becomes a working draft again until it is validated)' : '';
}

const DAY = { type: 'string', description: 'The day as said: "today", "yesterday", "monday", "15 dec", or YYYY-MM-DD. Leave out for the day in focus.' } as const;

// ---------------------------------------------------------------- tools

type Screens = Readonly<Partial<Record<Screen, ScreenSupport>>>;
const SCREEN_HINTS: Readonly<Record<Screen, string>> = {
  daily: 'daily = Daily Assessment (the day\'s entries)', calendar: 'calendar', engagements: 'engagements = engagement dashboard',
  commitments: 'commitments', nutrition: 'nutrition', exercise: 'exercise', medical: 'medical', finance: 'finance',
  dashboards: 'dashboards = all dashboards', custom: 'custom = Custom dashboards',
  catalog: 'catalog = Command Center (engagements, exercises, foods, accounts)', practice: 'practice', settings: 'settings', imports: 'imports',
};
const SCREEN_NOTES: Readonly<Record<Screen, string>> = {
  daily: 'Daily Assessment, the day\'s draft', calendar: 'sessions on a calendar', engagements: 'engagement dashboard (time, milestones, money per engagement)',
  commitments: 'commitments dashboard', nutrition: 'nutrition dashboard', exercise: 'exercise dashboard', medical: 'medical dashboard',
  finance: 'finance dashboard', dashboards: 'all native dashboards', custom: 'Custom dashboards, where analysis blocks render',
  catalog: 'Command Center for engagements, exercises, foods, accounts, aliases and types', practice: 'the coach\'s streak and practice',
  settings: 'app settings', imports: 'Markdown imports',
};
const screenList = (screens: Screens) => SCREENS.filter(screen => screens[screen]);

/** The screens reference for one app: only its own screens, and only what each takes. */
function screensReference(screens: Screens): string {
  return ['# Screens (open_screen)', ...screenList(screens).map(screen => {
    const support = screens[screen] ?? {};
    const takes = [support.date && 'date', support.range && 'range', support.engagement && 'engagement'].filter(Boolean);
    return `${screen}: ${SCREEN_NOTES[screen]}${takes.length ? `; takes ${takes.join(' and ')}` : ''}.`;
  })].join('\n');
}

function openScreenTool(screens: Screens): Tool {
  const names = screenList(screens);
  const any = (key: keyof ScreenSupport) => names.filter(screen => screens[screen]?.[key]);
  const properties: Record<string, Schema> = { screen: { type: 'string', enum: names } };
  if (any('date').length) properties.date = { type: 'string', description: `For ${any('date').join(' and ')}: the day to show, as said.` };
  if (any('range').length) properties.range = { type: 'string', enum: RANGES, description: `For ${any('range').join(', ')}: the period to show, if the person named one.` };
  if (any('engagement').length) properties.engagement = { type: 'string', description: 'For engagements: one engagement to show, if named.' };
  return {
    name: 'open_screen',
    title: 'Open a screen',
    description: `Opens a screen of the app. Use for "open/show/go to ...". ${names.map(screen => SCREEN_HINTS[screen]).join('; ')}.`,
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: 'object', additionalProperties: false, required: ['screen'], properties },
    synonyms: { tab: 'screen', page: 'screen', view: 'screen', dashboard: 'screen', period: 'range', day: 'date' },
    async run(args, context) {
      const screen = args.screen as Screen;
      const support = screens[screen];
      if (!support) return { result: failure(`This app has no ${SCREEN_TITLES[screen] ?? String(screen)} screen. Screens: ${names.join(', ')}.`) };
      const request: OpenRequest = { screen };
      if (args.date !== undefined && support.date) {
        const date = dateOf(context, args.date, screen === 'calendar');
        if ('error' in date) return { result: failure(date.error) };
        request.date = date.value;
      }
      if (args.range !== undefined && support.range) request.range = args.range as Range;
      if (str(args.engagement) && support.engagement) {
        const found = pick(context, 'engagement', 'engagement', str(args.engagement), context.catalog.engagements, { tool: 'open_screen', args, field: 'engagement' });
        if ('outcome' in found) return found.outcome;
        request.engagementId = found.item.id;
      }
      const opened = supportedRequest(request, screens) ?? request;
      const label = SCREEN_TITLES[screen] + (opened.range ? ` (${opened.range.replace(/-/g, ' ')})` : '') + (opened.date ? ` for ${describeDay(opened.date)}` : '')
        + (opened.engagementId !== undefined ? ` · ${context.catalog.engagements.find(item => item.id === opened.engagementId)?.name}` : '');
      return effect(text(`Opened ${label}.`), { kind: 'open', request: opened, label });
    },
  };
}

const logSession: Tool = {
  name: 'log_session',
  title: 'Log a session',
  description: 'Logs time spent on an engagement (a job, project or activity) to the day\'s draft. Pass the person\'s words; the app matches names and times. Needs the engagement and two of start, end and duration (only today can end "now"). Call once per session.',
  annotations: { idempotentHint: false, destructiveHint: false, openWorldHint: false },
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['engagement'],
    properties: {
      engagement: { type: 'string', description: 'The engagement in the person\'s words, e.g. "acme job".' },
      start: { type: 'string', description: 'Start time as said: "11", "11am", "11:30", "noon".' },
      end: { type: 'string', description: 'End time as said: "3", "3pm", "15:00".' },
      duration: { type: 'string', description: 'Length, when a time is missing: "90 min", "1h30", "2 hours".' },
      date: DAY,
      type: { type: 'string', description: 'Session type code, only if the person named one (work, study, exercise, reading, ...).' },
      notes: { type: 'string', description: 'Notes the person dictated for this session, in their words.' },
    },
  },
  synonyms: { project: 'engagement', job: 'engagement', activity: 'engagement', task: 'engagement', from: 'start', starttime: 'start', begin: 'start', to: 'end', until: 'end', endtime: 'end', length: 'duration', minutes: 'duration', hours: 'duration', day: 'date', note: 'notes', description: 'notes', sessiontype: 'type', kind: 'type' },
  async run(args, context) {
    const date = dateOf(context, args.date);
    if ('error' in date) return { result: failure(date.error) };
    let start = str(args.start), end = str(args.end);
    const duration = str(args.duration);
    let endedNow = false;
    if (!start && !end) {
      if (!duration) return { result: failure('log_session did NOT run: no time given. Ask the person when the session started and ended (or how long it lasted and when it ended).') };
      if (date.value !== context.today) return { result: failure(`log_session did NOT run: only a duration was given for ${describeDay(date.value)}. Ask the person when it started or ended.`) };
      end = context.now;
      endedNow = true;
    }
    const span = resolveSpan({ start: start || undefined, end: end || undefined, duration: duration || undefined });
    if (span.error !== undefined) return { result: failure(`log_session did NOT run: ${span.error}`) };
    if (date.value === context.today && !endedNow && toMinutes(span.value.end) > toMinutes(context.now) + 5) {
      return { result: failure(`log_session did NOT run: it ends at ${span.value.end}, later than now (${context.now}). Log sessions once they are done; ask the person for the real end time or the right day.`) };
    }
    let type = '';
    if (str(args.type)) {
      const match = closest(str(args.type), context.catalog.sessionTypes);
      if (!match) return { result: failure(`Unknown session type "${str(args.type)}". Use one of: ${context.catalog.sessionTypes.join(', ')}, or leave type out.`) };
      type = match;
    }
    start = span.value.start;
    end = span.value.end;
    const created = createOption(context, str(args.engagement), type, { tool: 'log_session', args });
    const found = pick(context, 'engagement', 'engagement', str(args.engagement), context.catalog.engagements, { tool: 'log_session', args, field: 'engagement' }, created ? [created] : []);
    if ('outcome' in found) return found.outcome;
    const notes = str(args.notes);
    const line = sessionRow(start, end, found.item.name, type, notes);
    const where = await duplicate(context, date.value, 'Sessions', line);
    if (where) return { result: text(`Already in the ${where === 'draft' ? 'draft' : 'reply'}: ${line}. Nothing was added.`) };
    const day = await context.day(date.value);
    const overlaps = day.sections.Sessions.map(row => sessionTimes(row.text)).filter((row): row is NonNullable<typeof row> => Boolean(row))
      .filter(row => row.start < toMinutes(end) && toMinutes(start) < row.end);
    const extras = [
      span.value.assumed ? `read as ${start}-${end}` : '', endedNow ? 'ending now' : '',
      overlaps.length ? `overlaps ${overlaps.map(row => `${clockText(row.start)}-${clockText(row.end)}`).join(', ')}` : '',
    ].filter(Boolean);
    const summary = `Session ${start}-${end} (${hhmmDuration(span.value.minutes)}) · ${found.item.name}${type ? ` · ${type}` : ''}${notes ? ` · “${field(notes)}”` : ''} · ${describeDay(date.value)}${extras.length ? ` (${extras.join('; ')})` : ''}${dayNote(day)}`;
    return stageOrConfirm(context, [{ date: date.value, section: 'Sessions', line, summary }],
      found.sure ? undefined : { tool: 'log_session', args, field: 'engagement', name: found.item.name, phrase: found.phrase, kind: 'engagement', label: 'engagement' });
  },
};

/**
 * One time of day. Without am/pm an hour from 1 to 6 is the afternoon, as in session ranges; for
 * today a time later than now is refused. Leaving the time out means now, which only today has.
 */
function clockFor(context: ToolContext, date: string, phrase: unknown): { time: string; assumed: boolean } | { error: string } {
  if (!str(phrase)) return date === context.today ? { time: context.now, assumed: false } : { error: `give the time for ${describeDay(date)}.` };
  const parsed = resolveTime(str(phrase));
  if (parsed.error !== undefined) return { error: parsed.error };
  let minutes = parsed.value.minutes;
  let assumed = false;
  if (!parsed.value.explicit && minutes >= 60 && minutes < 420) { minutes += 720; assumed = true; }
  if (date === context.today && minutes > toMinutes(context.now) + 5) {
    if (assumed && minutes - 720 <= toMinutes(context.now)) { minutes -= 720; assumed = false; }
    else return { error: `${hhmm(minutes)} is later than now (${context.now}). Ask the person for the right time.` };
  }
  return { time: hhmm(Math.min(minutes, 1439)), assumed };
}

const toMinutes = (clock: string) => { const [h, m] = clock.split(':').map(Number); return h * 60 + m + (clock === '23:59' ? 1 : 0); };

/** "Create engagement X" for a name that matched nothing, with a type the person gave or the most common one. */
function createOption(context: ToolContext, name: string, type: string, rerun: { tool: string; args: Args }): CardOption | undefined {
  const clean = field(name);
  if (!clean || context.catalog.engagements.some(item => item.name.toLowerCase() === clean.toLowerCase())) return undefined;
  const types = context.catalog.engagementTypes;
  const counts = new Map<string, number>();
  for (const item of context.catalog.engagements) counts.set(item.type, (counts.get(item.type) ?? 0) + 1);
  const engagementType = (type && closest(type, types)) || [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || types[0];
  if (!engagementType) return undefined;
  const status = context.catalog.engagementStatuses.includes('active') ? 'active' : context.catalog.engagementStatuses[0] ?? 'active';
  return { label: `Create “${clean}” (${engagementType})`, admin: [`ENGAGEMENT_CREATE | ${clean} | ${engagementType} | ${status} | `], rerun: { tool: rerun.tool, args: { ...rerun.args, engagement: clean } } };
}

interface DaySession { ordinal: number; start: number; end: number; type: string; engagement: string; text: string }
function daySessions(day: DayView): DaySession[] {
  return day.sections.Sessions.flatMap((row, index) => {
    const times = sessionTimes(row.text);
    if (!times) return [];
    const [type, engagement] = times.rest.length >= 3 ? [times.rest[0], times.rest[1]] : ['', times.rest[0] ?? ''];
    return [{ ordinal: index + 1, start: times.start, end: times.end, type: type.toLowerCase(), engagement, text: row.text }];
  });
}

const logExercise: Tool = {
  name: 'log_exercise',
  title: 'Log exercise sets',
  description: 'Logs sets of one exercise to a workout session the same day. Use sets/reps/weight for strength, hold_seconds for holds, minutes and distance_km for cardio, or set_list for varied sets. Call once per exercise. If the workout session is new, call log_session (type exercise) in the same reply.',
  annotations: { destructiveHint: false, openWorldHint: false },
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['exercise'],
    properties: {
      exercise: { type: 'string', description: 'The exercise in the person\'s words, e.g. "squats".' },
      sets: { type: 'integer', minimum: 1, description: 'Number of identical sets.' },
      reps: { type: 'integer', minimum: 1, description: 'Repetitions per set.' },
      weight: { type: 'number', minimum: 0, description: 'Weight per rep; leave out for bodyweight.' },
      unit: { type: 'string', enum: ['kg', 'lb'], description: 'Weight unit, kg unless the person said pounds.' },
      hold_seconds: { type: 'number', minimum: 1, description: 'Seconds held per set (planks, hangs).' },
      minutes: { type: 'number', minimum: 0, description: 'Minutes, for cardio.' },
      distance_km: { type: 'number', minimum: 0, description: 'Kilometres, for cardio.' },
      set_list: { type: 'string', description: 'Varied sets as kg x reps: "80x8, 85x6, 90x4", "BWx12", "30min", "5km".' },
      notes: { type: 'string', description: 'Notes the person dictated about this exercise.' },
      date: DAY,
      session: { type: 'string', description: 'Which workout session, only when the day has several: its start time or engagement.' },
    },
  },
  synonyms: { name: 'exercise', movement: 'exercise', repetitions: 'reps', rep: 'reps', weightkg: 'weight', kg: 'weight', load: 'weight', time: 'minutes', duration: 'minutes', distance: 'distance_km', km: 'distance_km', seconds: 'hold_seconds', hold: 'hold_seconds', setlist: 'set_list', note: 'notes', day: 'date', workout: 'session' },
  async run(args, context) {
    const date = dateOf(context, args.date);
    if ('error' in date) return { result: failure(date.error) };
    const sets = encodeSets({
      sets: num(args.sets), reps: num(args.reps), weight: num(args.weight), unit: args.unit as 'kg' | 'lb' | undefined,
      hold_seconds: num(args.hold_seconds), minutes: num(args.minutes), distance_km: num(args.distance_km), set_list: str(args.set_list),
    });
    if ('error' in sets) return { result: failure(`log_exercise did NOT run: ${sets.error}`) };
    const found = pick(context, 'exercise', 'exercise', str(args.exercise), context.catalog.exercises, { tool: 'log_exercise', args, field: 'exercise' });
    if ('outcome' in found) return found.outcome;
    const owner = await ownerSession(context, date.value, str(args.session), args);
    if ('outcome' in owner) return owner.outcome;
    const notes = str(args.notes);
    const line = exerciseRow(found.item.name, sets.sets, notes, owner.value.kind === 'day' ? owner.value.ordinal : undefined);
    const where = await duplicate(context, date.value, 'Exercise Details', line);
    if (where) return { result: text(`Already logged: ${line}. Nothing was added.`) };
    const day = await context.day(date.value);
    const summary = `${found.item.name} [${sets.sets}]${notes ? ` · “${field(notes)}”` : ''} · ${owner.label} · ${describeDay(date.value)}${dayNote(day)}`;
    return stageOrConfirm(context, [{ date: date.value, section: 'Exercise Details', line, summary, owner: owner.value }],
      found.sure ? undefined : { tool: 'log_exercise', args, field: 'exercise', name: found.item.name, phrase: found.phrase, kind: 'exercise', label: 'exercise' });
  },
};

async function ownerSession(context: ToolContext, date: string, said: string, args: Args):
  Promise<{ value: NonNullable<StagedRow['owner']>; label: string } | { outcome: ToolOutcome }> {
  const fitness = new Set(context.catalog.engagements.filter(item => /exercis|fitness|sport|training|workout|gym/i.test(item.type)).map(item => item.name.toLowerCase()));
  const isWorkout = (item: { type: string; engagement: string }) => item.type === 'exercise' || fitness.has(item.engagement.toLowerCase());
  const matches = (item: { start: number; type: string; engagement: string }) => {
    const time = resolveTime(said);
    if (time.value && (time.value.minutes === item.start || time.value.minutes + 720 === item.start)) return true;
    const words = said.toLowerCase();
    const engagement = item.engagement.toLowerCase();
    return Boolean(engagement) && (engagement.includes(words) || words.includes(engagement)) || (item.type !== '' && words.includes(item.type));
  };
  type Candidate = { owner: NonNullable<StagedRow['owner']>; start: number; end: number; type: string; engagement: string };
  const staged: Candidate[] = context.staged.filter(row => row.date === date && row.section === 'Sessions').map(row => {
    const times = sessionTimes(row.line)!;
    const [type, engagement] = times.rest.length >= 3 ? [times.rest[0], times.rest[1]] : ['', times.rest[0] ?? ''];
    return { owner: { kind: 'staged', row }, start: times.start, end: times.end, type: type.toLowerCase(), engagement };
  });
  const saved: Candidate[] = daySessions(await context.day(date))
    .map(item => ({ owner: { kind: 'day', ordinal: item.ordinal }, start: item.start, end: item.end, type: item.type, engagement: item.engagement }));
  const found = (item: Candidate) => ({ value: item.owner, label: `in ${clockText(item.start)}-${clockText(item.end)} ${item.engagement}` });
  const choose = (items: Candidate[]): { outcome: ToolOutcome } => {
    const card: Card = {
      id: cardId(), title: 'Which workout were these sets in?',
      options: [...items.map(item => ({ label: `${clockText(item.start)}-${clockText(item.end)} ${item.engagement}`, rerun: { tool: 'log_exercise', args: { ...args, session: clockText(item.start) } } })), { label: 'Cancel' }],
    };
    return { outcome: effect(text(`Several sessions on ${describeDay(date)} could own these sets. ${WAIT}`), { kind: 'card', card }) };
  };
  if (said) {
    // The person named the session: one from this reply, else one already in the day.
    const named = staged.filter(matches);
    const pool = named.length ? named : saved.filter(matches);
    if (pool.length === 1) return found(pool[0]);
    if (pool.length > 1) return choose(pool);
  } else {
    // A workout logged in this reply, else the day's workout, else this reply's only session.
    const stagedWorkouts = staged.filter(isWorkout);
    if (stagedWorkouts.length === 1) return found(stagedWorkouts[0]);
    if (stagedWorkouts.length > 1) return choose(stagedWorkouts);
    const workouts = saved.filter(isWorkout);
    if (workouts.length === 1) return found(workouts[0]);
    if (workouts.length > 1) return choose(workouts);
    if (staged.length === 1) return found(staged[0]);
  }
  return { outcome: { result: failure(`log_exercise did NOT run: no workout session on ${describeDay(date)}${said ? ` matches "${said}"` : ''}. Sets belong to a session. Ask the person when the workout was, then call log_session (type exercise) and log_exercise together.`), effect: { kind: 'needs-session', date } } };
}

const logMeal: Tool = {
  name: 'log_meal',
  title: 'Log food',
  description: 'Logs one food and its weight in grams to a meal. Call once per food. When the person gave pieces or cups instead of grams, estimate the grams.',
  annotations: { destructiveHint: false, openWorldHint: false },
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['food', 'grams'],
    properties: {
      food: { type: 'string', description: 'The food in the person\'s words.' },
      grams: { type: 'number', minimum: 0, description: 'Weight eaten in grams.' },
      meal: { type: 'string', enum: ['breakfast', 'lunch', 'dinner', 'snack'], description: 'Leave out to use the time of day.' },
      date: DAY,
    },
  },
  synonyms: { item: 'food', name: 'food', amount: 'grams', weight: 'grams', g: 'grams', amountg: 'grams', quantity: 'grams', mealtype: 'meal', day: 'date' },
  async run(args, context) {
    const date = dateOf(context, args.date);
    if ('error' in date) return { result: failure(date.error) };
    const grams = num(args.grams);
    if (grams === undefined || grams <= 0) return { result: failure('log_meal did NOT run: grams must be a positive number.') };
    let meal = str(args.meal);
    let byClock = false;
    if (!meal) {
      const minutes = toMinutes(context.now);
      meal = minutes < 630 ? 'breakfast' : minutes < 900 ? 'lunch' : minutes < 1260 ? 'dinner' : 'snack';
      byClock = true;
    }
    const section = MEAL_SECTIONS[meal];
    const phrase = str(args.food);
    const anyway: CardOption = { label: `Log “${field(phrase)}” anyway`, rerun: { tool: 'log_meal', args: { ...args, meal, food: `!${field(phrase)}` } } };
    let name: string, sure = true, via = phrase;
    if (phrase.startsWith('!')) name = field(phrase.slice(1));
    else {
      const found = pick(context, 'food', 'food', phrase, context.catalog.foods, { tool: 'log_meal', args: { ...args, meal }, field: 'food' }, [anyway]);
      if ('outcome' in found) return found.outcome;
      name = found.item.name; sure = found.sure; via = found.phrase;
    }
    const line = mealRow(name, grams);
    const where = await duplicate(context, date.value, section, line);
    if (where) return { result: text(`Already logged: ${line} under ${section}. Nothing was added.`) };
    const day = await context.day(date.value);
    const unknown = phrase.startsWith('!') ? ' (not in the food library yet; add it before validating)' : '';
    const summary = `${section}: ${name} ${trimNumber(grams)} g${byClock ? ' (by the time of day)' : ''} · ${describeDay(date.value)}${unknown}${dayNote(day)}`;
    return stageOrConfirm(context, [{ date: date.value, section, line, summary }],
      sure ? undefined : { tool: 'log_meal', args: { ...args, meal }, field: 'food', name, phrase: via, kind: 'food', label: 'food' });
  },
};

const logTransaction: Tool = {
  name: 'log_transaction',
  title: 'Log money',
  description: 'Logs money spent or received. Needs the amount, direction, the engagement it was for, and a short description. The account is matched or chosen by the app when not named.',
  annotations: { destructiveHint: false, openWorldHint: false },
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['amount', 'direction', 'engagement', 'description'],
    properties: {
      amount: { type: 'number', minimum: 0, description: 'The amount as a positive number.' },
      direction: { type: 'string', enum: ['spent', 'received'] },
      engagement: { type: 'string', description: 'The engagement it was for, in the person\'s words.' },
      description: { type: 'string', description: 'What it was, in a few words.' },
      account: { type: 'string', description: 'The account or card, if named.' },
      currency: { type: 'string', description: 'Currency code if the person said one, e.g. EUR.' },
      date: DAY,
    },
  },
  synonyms: { value: 'amount', sum: 'amount', price: 'amount', cost: 'amount', type: 'direction', kind: 'direction', project: 'engagement', for: 'engagement', note: 'description', notes: 'description', what: 'description', card: 'account', wallet: 'account', day: 'date' },
  async run(args, context) {
    const date = dateOf(context, args.date);
    if ('error' in date) return { result: failure(date.error) };
    const amount = num(args.amount);
    if (amount === undefined || amount <= 0) return { result: failure('log_transaction did NOT run: amount must be a positive number; direction says spent or received.') };
    const description = str(args.description);
    if (!description) return { result: failure('log_transaction did NOT run: add a short description of what it was.') };
    const engagement = pick(context, 'engagement', 'engagement', str(args.engagement), context.catalog.engagements, { tool: 'log_transaction', args, field: 'engagement' });
    if ('outcome' in engagement) return engagement.outcome;
    const accounts = context.catalog.accounts;
    if (!accounts.length) return { result: failure('There are no accounts yet. Ask the person to add one in Command Center (or use create_item).') };
    let account = accounts[0], accountSure = true, accountGuess = false;
    const currency = str(args.currency).toUpperCase();
    if (str(args.account)) {
      const found = pick(context, 'account', 'account', str(args.account), accounts, { tool: 'log_transaction', args, field: 'account' });
      if ('outcome' in found) return found.outcome;
      account = found.item; accountSure = found.sure;
    } else if (accounts.length > 1) {
      const pool = currency ? accounts.filter(item => (item.currency ?? '').toUpperCase() === currency) : accounts;
      const ranked = [...(pool.length ? pool : accounts)].sort((a, b) => (context.catalog.usage?.[`account:${b.id}`] ?? 0) - (context.catalog.usage?.[`account:${a.id}`] ?? 0));
      account = ranked[0];
      const uses = (item: typeof account | undefined) => item ? context.catalog.usage?.[`account:${item.id}`] ?? 0 : 0;
      // One account that carries most of the history is a safe default; otherwise the person picks.
      accountGuess = ranked.length > 1 && !(uses(ranked[0]) >= 5 && uses(ranked[0]) >= 3 * uses(ranked[1]));
    }
    const signed = args.direction === 'received' ? amount : -amount;
    const line = transactionRow(signed, account.name, engagement.item.name, description);
    const where = await duplicate(context, date.value, 'Transactions', line);
    if (where) return { result: text(`Already logged: ${line}. Nothing was added.`) };
    const day = await context.day(date.value);
    const mismatch = currency && account.currency && account.currency.toUpperCase() !== currency ? ` (${account.name} is in ${account.currency}, not ${currency})` : '';
    const summary = `${signed < 0 ? 'Spent' : 'Received'} ${trimNumber(amount)} ${account.currency ?? ''} · ${account.name} · ${engagement.item.name} · “${field(description)}” · ${describeDay(date.value)}${mismatch}${dayNote(day)}`.replace(/  +/g, ' ');
    const rows = [{ date: date.value, section: 'Transactions' as const, line, summary }];
    if (!engagement.sure) return stageOrConfirm(context, rows, { tool: 'log_transaction', args, field: 'engagement', name: engagement.item.name, phrase: engagement.phrase, kind: 'engagement', label: 'engagement' });
    if (!accountSure || accountGuess || mismatch) {
      const card: Card = {
        id: cardId(), title: accountGuess ? `Which account? I picked ${account.name}.` : `Use ${account.name}?`, detail: summary,
        options: [
          ...[account, ...accounts.filter(item => item.id !== account.id)].slice(0, 5).map((item, index) => ({
            label: `${item.name}${item.currency ? ` (${item.currency})` : ''}`, primary: index === 0, rerun: { tool: 'log_transaction', args: { ...args, account: item.name, currency: undefined } },
          })),
          { label: 'Cancel' },
        ],
        ...(str(args.account) && !accountSure ? { alias: { kind: 'account' as const, phrase: str(args.account), field: 'account' } } : {}),
      };
      return effect(text(`Asked the person to confirm the account. ${WAIT}`), { kind: 'card', card });
    }
    return stageOrConfirm(context, rows, undefined);
  },
};

const logHealth: Tool = {
  name: 'log_health',
  title: 'Log medication or a symptom',
  description: 'Logs a medication taken (with its dose) or a symptom felt, with the time. Time defaults to now for today. Call once per medication or symptom.',
  annotations: { destructiveHint: false, openWorldHint: false },
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['name'],
    properties: {
      kind: { type: 'string', enum: ['medication', 'symptom'] },
      name: { type: 'string', description: 'The medication or symptom in the person\'s words.' },
      time: { type: 'string', description: 'When, as said: "9", "9am", "21:30".' },
      amount: { type: 'string', description: 'Medication dose as said, e.g. "400 mg", "2 tablets".' },
      notes: { type: 'string', description: 'Notes the person dictated.' },
      date: DAY,
    },
  },
  synonyms: { medication: 'name', medicine: 'name', drug: 'name', symptom: 'name', type: 'kind', dose: 'amount', dosage: 'amount', quantity: 'amount', at: 'time', note: 'notes', day: 'date' },
  async run(args, context) {
    const date = dateOf(context, args.date);
    if ('error' in date) return { result: failure(date.error) };
    const phrase = str(args.name);
    const unknown = phrase.startsWith('!');
    let kind = args.kind as 'medication' | 'symptom' | undefined;
    if (!kind) {
      if (str(args.amount)) kind = 'medication';
      else if (!unknown) {
        const score = (items: readonly Named[]) => rankNames(phrase, items, 1)[0]?.score ?? 0;
        const [medication, symptom] = [score(context.catalog.medications), score(context.catalog.symptoms)];
        if (Math.max(medication, symptom) >= 0.85 && medication !== symptom) kind = medication > symptom ? 'medication' : 'symptom';
      }
      if (!kind) {
        const card: Card = {
          id: cardId(), title: `Is “${field(phrase)}” a medication or a symptom?`,
          options: [
            { label: 'Medication', rerun: { tool: 'log_health', args: { ...args, kind: 'medication' } } },
            { label: 'Symptom', rerun: { tool: 'log_health', args: { ...args, kind: 'symptom' } } },
            { label: 'Cancel' },
          ],
        };
        return effect(text(`Asked the person whether it is a medication or a symptom. ${WAIT}`), { kind: 'card', card });
      }
    }
    const clock = clockFor(context, date.value, args.time);
    if ('error' in clock) return { result: failure(`log_health did NOT run: ${clock.error}`) };
    const time = clock.time;
    const medication = kind === 'medication';
    const label = medication ? 'medication' : 'symptom';
    let name: string, sure = true, via = phrase;
    let unit: string | undefined;
    let usual: number | null | undefined;
    if (unknown) name = field(phrase.slice(1));
    else {
      const anyway: CardOption = { label: `Log “${field(phrase)}” anyway`, rerun: { tool: 'log_health', args: { ...args, kind, name: `!${field(phrase)}` } } };
      const items: readonly Named[] = medication ? context.catalog.medications : context.catalog.symptoms;
      const found = pick(context, label, label, phrase, items, { tool: 'log_health', args: { ...args, kind }, field: 'name' }, [anyway]);
      if ('outcome' in found) return found.outcome;
      name = found.item.name; sure = found.sure; via = found.phrase;
      if (medication) ({ unit, usualDose: usual } = context.catalog.medications.find(item => item.id === found.item.id)!);
    }
    const section: DailySection = medication ? 'Medication' : 'Symptoms';
    const notes = str(args.notes);
    let dose: { value: number; said?: string } | undefined;
    if (medication) {
      const said = str(args.amount);
      if (!said) {
        if (unit && usual && usual > 0) {
          const card: Card = {
            id: cardId(), title: `${name} ${trimNumber(usual)} ${unit}, your usual dose?`, detail: `${time} · ${describeDay(date.value)}`,
            options: [{ label: `Log ${trimNumber(usual)} ${unit}`, primary: true, rerun: { tool: 'log_health', args: { ...args, kind, name, amount: String(usual) } } }, { label: 'Cancel' }],
          };
          return effect(text(`No dose was given, so the person was offered their usual dose. ${WAIT}`), { kind: 'card', card });
        }
        return { result: failure(`log_health did NOT run: the dose is missing. Ask the person how much ${name} they took${unit ? ` (in ${unit})` : ''}.`) };
      }
      const parsed = unit ? doseIn(unit, said) : doseIn('', said.replace(/[^\d.,/\s]+$/, '').trim() || said);
      if ('error' in parsed) return { result: failure(`log_health did NOT run: ${parsed.error}`) };
      dose = parsed;
    }
    const line = medication ? medicationRow(time, name, dose!.value, notes) : symptomRow(time, name, notes);
    const where = await duplicate(context, date.value, section, line);
    if (where) return { result: text(`Already logged: ${line}. Nothing was added.`) };
    const day = await context.day(date.value);
    const doseText = dose ? ` · ${trimNumber(dose.value)}${unit ? ` ${unit}` : ''}${dose.said ? ` (${field(dose.said)})` : ''}` : '';
    const missing = unknown ? ` (not in the ${label} list yet; add it${medication ? ' with its dose unit' : ''} in Command Center before validating)` : '';
    const summary = `${medication ? 'Medication' : 'Symptom'} ${time}${clock.assumed ? ' (read as afternoon)' : ''} · ${name}${doseText}${notes ? ` · “${field(notes)}”` : ''} · ${describeDay(date.value)}${missing}${dayNote(day)}`;
    return stageOrConfirm(context, [{ date: date.value, section, line, summary }],
      sure ? undefined : { tool: 'log_health', args: { ...args, kind }, field: 'name', name, phrase: via, label });
  },
};

const checkCommitment: Tool = {
  name: 'check_commitment',
  title: 'Check off a commitment',
  description: 'Marks a commitment with a manual condition as done at a time. Commitments judged from logged entries need no check-off.',
  annotations: { destructiveHint: false, openWorldHint: false },
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['commitment'],
    properties: {
      commitment: { type: 'string', description: 'The commitment in the person\'s words.' },
      time: { type: 'string', description: 'When it was done, as said. Defaults to now for today.' },
      date: DAY,
    },
  },
  synonyms: { name: 'commitment', habit: 'commitment', goal: 'commitment', at: 'time', day: 'date' },
  async run(args, context) {
    const date = dateOf(context, args.date);
    if ('error' in date) return { result: failure(date.error) };
    const found = pick(context, 'commitment', 'commitment', str(args.commitment), context.catalog.commitments, { tool: 'check_commitment', args, field: 'commitment' });
    if ('outcome' in found) return found.outcome;
    if (!found.item.manual) return { result: text(`${found.item.name} is judged from logged entries; it needs no check-off. Nothing was added.`) };
    const clock = clockFor(context, date.value, args.time);
    if ('error' in clock) return { result: failure(`check_commitment did NOT run: ${clock.error}`) };
    const time = clock.time;
    const scheduled = (await context.day(date.value)).commitments;
    if (scheduled && !scheduled.some(item => item.id === found.item.id)) {
      return { result: failure(`${found.item.name} is not scheduled on ${describeDay(date.value)}, so it cannot be checked off there.${scheduled.length ? ` Scheduled that day: ${scheduled.map(item => item.name).join(', ')}.` : ''}`) };
    }
    const line = commitmentRow(found.item.name, time);
    const where = await duplicate(context, date.value, 'Commitments', line);
    if (where) return { result: text(`Already checked off: ${line}. Nothing was added.`) };
    const day = await context.day(date.value);
    return stageOrConfirm(context, [{ date: date.value, section: 'Commitments', line, summary: `Checked off ${found.item.name} at ${time} · ${describeDay(date.value)}${dayNote(day)}` }],
      found.sure ? undefined : { tool: 'check_commitment', args, field: 'commitment', name: found.item.name, phrase: found.phrase, label: 'commitment' });
  },
};

const setDayMetrics: Tool = {
  name: 'set_day_metrics',
  title: 'Set mood, energy, stress, weight or the day note',
  description: 'Records the day\'s mood, energy and stress (each -2 to 2), body weight, or adds to the day note.',
  annotations: { destructiveHint: false, openWorldHint: false },
  inputSchema: {
    type: 'object', additionalProperties: false,
    properties: {
      mood: { type: 'integer', minimum: -2, maximum: 2 },
      energy: { type: 'integer', minimum: -2, maximum: 2 },
      stress: { type: 'integer', minimum: -2, maximum: 2 },
      weight: { type: 'number', minimum: 0, description: 'Body weight.' },
      unit: { type: 'string', enum: ['kg', 'lb'], description: 'kg unless the person said pounds.' },
      note: { type: 'string', description: 'Text to add to the day note, in the person\'s words.' },
      date: DAY,
    },
  },
  synonyms: { weightkg: 'weight', bodyweight: 'weight', notes: 'note', daynote: 'note', journal: 'note', day: 'date' },
  async run(args, context) {
    const date = dateOf(context, args.date);
    if ('error' in date) return { result: failure(date.error) };
    const day = await context.day(date.value);
    const values: MetricValues = {};
    const parts: string[] = [];
    for (const key of ['mood', 'energy', 'stress'] as const) {
      const value = num(args[key]);
      if (value === undefined) continue;
      if (!Number.isInteger(value) || value < -2 || value > 2) return { result: failure(`${key} must be a whole number from -2 to 2.`) };
      values[key] = String(value);
      parts.push(`${key} ${value > 0 ? '+' : ''}${value}`);
    }
    const weight = num(args.weight);
    if (weight !== undefined) {
      if (weight <= 0) return { result: failure('weight must be positive.') };
      const kg = args.unit === 'lb' ? weight * 0.45359237 : weight;
      values.weight_kg = trimNumber(Math.round(kg * 10) / 10);
      parts.push(`weight ${values.weight_kg} kg`);
    }
    const note = field(args.note);
    if (note) {
      const existing = day.metrics.notes?.trim();
      if (existing && existing.toLowerCase().includes(note.toLowerCase())) parts.push('note already there');
      else { values.notes = existing ? `${existing} · ${note}` : note; parts.push(`note “${note}”`); }
    }
    if (!Object.keys(values).length) return { result: failure(parts.length ? 'Nothing new to record.' : 'set_day_metrics needs mood, energy, stress, weight or note.') };
    const previous: MetricValues = {};
    for (const key of Object.keys(values) as MetricKey[]) previous[key] = day.metrics[key] ?? '';
    const summary = `${parts.join(', ')} · ${describeDay(date.value)}${dayNote(day)}`;
    return effect(text(`Staged: ${summary}`), { kind: 'metrics', date: date.value, values, previous, summary });
  },
};

const SECTION_GROUPS: Readonly<Record<string, readonly DailySection[]>> = {
  sessions: ['Sessions'], meals: ['Breakfast', 'Lunch', 'Dinner', 'Snacks'], transactions: ['Transactions'], exercise: ['Exercise Details'],
  medication: ['Medication'], symptoms: ['Symptoms'], commitments: ['Commitments'],
};

function renderDay(day: DayView): string {
  const lines = [`${describeDay(day.date)}${day.validated ? ' (validated)' : ' (working draft)'}`];
  for (const section of DAILY_SECTIONS) {
    const rows = day.sections[section];
    if (rows.length) lines.push(`${section}:`, ...rows.map((row, index) => `  ${index + 1}. ${row.text}`));
  }
  const metrics = Object.entries(day.metrics).filter(([, value]) => value !== '' && value !== undefined);
  if (metrics.length) lines.push(`Metrics: ${metrics.map(([key, value]) => `${key} ${value}`).join(', ')}`);
  if (lines.length === 1) lines.push('Nothing logged yet.');
  return lines.join('\n');
}

const getDay: Tool = {
  name: 'get_day',
  title: 'Read a day',
  description: 'Returns everything logged on a day (draft or validated): sessions, meals, money, exercise, health, commitments and metrics. Use before answering about a day or before removing something.',
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: { type: 'object', additionalProperties: false, properties: { date: DAY } },
  synonyms: { day: 'date' },
  async run(args, context) {
    const date = dateOf(context, args.date);
    if ('error' in date) return { result: failure(date.error) };
    return effect(text(renderDay(await context.day(date.value))), { kind: 'read' });
  },
};

const removeEntry: Tool = {
  name: 'remove_entry',
  title: 'Remove an entry',
  description: 'Removes one entry from a day\'s draft after the person confirms on a card. Describe it with words from the entry (a time, name or amount).',
  annotations: { destructiveHint: true, openWorldHint: false },
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['section', 'match'],
    properties: {
      section: { type: 'string', enum: Object.keys(SECTION_GROUPS) },
      match: { type: 'string', description: 'Words from the entry, e.g. "11:00" or "acme" or "12.5".' },
      date: DAY,
    },
  },
  synonyms: { kind: 'section', type: 'section', text: 'match', entry: 'match', query: 'match', day: 'date' },
  async run(args, context) {
    const date = dateOf(context, args.date);
    if ('error' in date) return { result: failure(date.error) };
    const day = await context.day(date.value);
    const words = str(args.match).toLowerCase().split(/\s+/).filter(Boolean);
    const sections = SECTION_GROUPS[str(args.section)] ?? [];
    const candidates = sections.flatMap(section => day.sections[section].map(row => ({ section, row })))
      .filter(({ row }) => words.every(word => row.text.toLowerCase().includes(word)));
    if (!candidates.length) {
      const all = sections.flatMap(section => day.sections[section].map(row => `${section}: ${row.text}`));
      return { result: failure(`Nothing in ${str(args.section)} on ${describeDay(date.value)} matches "${str(args.match)}".${all.length ? ` Entries: ${all.join(' / ')}` : ' The section is empty.'}`) };
    }
    const card: Card = {
      id: cardId(), title: candidates.length === 1 ? 'Remove this entry?' : 'Which entry should go?', detail: describeDay(date.value),
      options: [...candidates.slice(0, 6).map(({ section, row }, index) => ({
        label: `${candidates.length === 1 ? 'Remove ' : ''}${row.text}`, primary: candidates.length === 1 && index === 0,
        remove: { date: date.value, section, key: row.key, text: row.text },
      })), { label: 'Keep everything' }],
    };
    return effect(text(`Asked the person to confirm removing ${candidates.length === 1 ? candidates[0].row.text : `one of ${candidates.length} entries`}. ${WAIT}`), { kind: 'card', card });
  },
};

const undoLast: Tool = {
  name: 'undo_last',
  title: 'Undo the coach\'s last change',
  description: 'Reverses the last entries the coach added or the metrics it set in this conversation, when the person says to undo or scratch that.',
  annotations: { destructiveHint: true, openWorldHint: false },
  inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  run: () => effect(text('Undoing the last change.'), { kind: 'undo' }),
};

const queryData: Tool = {
  name: 'query_data',
  title: 'Ask the data',
  description: 'Runs one read-only SQLite SELECT over validated history and returns up to 50 rows. Call read_reference with topic database first unless you know the tables.',
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: { type: 'object', additionalProperties: false, required: ['sql'], properties: { sql: { type: 'string', description: 'One SELECT or WITH query.' } } },
  synonyms: { query: 'sql', statement: 'sql' },
  async run(args, context) {
    if (!context.askData || !context.host.sql) return { result: failure('Asking the data is turned off in Settings → Coach. Use get_day for one day, or tell the person how to turn on "Let the coach read my data".') };
    const sql = str(args.sql).replace(/;\s*$/, '');
    if (!/^\s*(?:select|with|values)\b/i.test(sql) || sql.includes(';')) return { result: failure('Use exactly one SELECT, WITH or VALUES query.') };
    try {
      const result = await context.host.sql(sql);
      const shown = result.rows.slice(0, 50);
      const cell = (value: unknown) => value === null ? 'NULL' : field(typeof value === 'number' ? trimNumber(value) : value).slice(0, 80);
      const table = [result.columns.join(' | '), ...shown.map(row => row.map(cell).join(' | '))].join('\n');
      const more = result.rows.length > shown.length || result.truncated ? `\n(${result.truncated ? 'more than ' : ''}${result.rows.length} rows; showing ${shown.length})` : `\n(${result.rows.length} rows)`;
      return effect(text(table + more), { kind: 'read' });
    } catch (error) {
      return { result: failure(`The query failed: ${error instanceof Error ? error.message : String(error)}`) };
    }
  },
};

const showDashboard: Tool = {
  name: 'show_dashboard',
  title: 'Show a custom dashboard',
  description: 'Puts an analysis block on the Custom dashboards screen and opens it. Read read_reference topic dashboards first. Returns errors to fix. The block lasts until the person replaces it or closes the app.',
  annotations: { openWorldHint: false },
  inputSchema: { type: 'object', additionalProperties: false, required: ['code'], properties: { code: { type: 'string', description: 'The block: optional YAML lines, a line with ---, then one SELECT.' } } },
  synonyms: { block: 'code', yaml: 'code', sql: 'code', query: 'code' },
  async run(args, context) {
    if (!context.host.showDashboard) return { result: failure('Custom dashboards are not available here.') };
    const code = str(args.code).replace(/^```(?:eh-analysis)?\s*|\s*```$/g, '');
    const result = await context.host.showDashboard(code);
    if (!result.ok) return { result: failure(`The dashboard did not render: ${result.error ?? 'unknown error'}. Fix the block and call show_dashboard again.`) };
    return effect(text(`Rendered on Custom dashboards${result.rows !== undefined ? ` (${result.rows} rows)` : ''}.`), { kind: 'open', request: { screen: 'custom' }, label: 'Custom dashboards' });
  },
};

const readReference: Tool = {
  name: 'read_reference',
  title: 'Read the app reference',
  description: 'Returns reference text: dashboards (analysis block format with examples), database (tables and columns), logging (what can be logged), screens.',
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: { type: 'object', additionalProperties: false, required: ['topic'], properties: { topic: { type: 'string', enum: REFERENCE_TOPICS } } },
  synonyms: { subject: 'topic', page: 'topic' },
  run: (args, context) => effect(text(args.topic === 'screens' ? screensReference(context.host.screens ?? ALL_SCREENS) : REFERENCE[args.topic as ReferenceTopic]), { kind: 'read' }),
};

const ALIAS_COMMANDS: Readonly<Record<AliasKind, string>> = { engagement: 'ENGAGEMENT_ALIAS_ADD', exercise: 'EXERCISE_ALIAS_ADD', account: 'ACCOUNT_ALIAS_ADD', food: 'FOOD_ALIAS_ADD' };
export const aliasCommand = (kind: AliasKind, name: string, alias: string) => `${ALIAS_COMMANDS[kind]} | ${field(name)} | ${field(alias)}`;

const rememberAlias: Tool = {
  name: 'remember_alias',
  title: 'Remember another name',
  description: 'Saves the person\'s own word for an engagement, exercise, account or food, after they confirm on a card.',
  annotations: { destructiveHint: false, openWorldHint: false },
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['kind', 'name', 'alias'],
    properties: {
      kind: { type: 'string', enum: ['engagement', 'exercise', 'account', 'food'] },
      name: { type: 'string', description: 'The existing record.' },
      alias: { type: 'string', description: 'The person\'s word for it.' },
    },
  },
  synonyms: { type: 'kind', record: 'name', target: 'name', nickname: 'alias', word: 'alias' },
  async run(args, context) {
    const kind = args.kind as AliasKind;
    const items: readonly Named[] = { engagement: context.catalog.engagements, exercise: context.catalog.exercises, account: context.catalog.accounts, food: context.catalog.foods }[kind];
    const found = pick(context, kind, kind, str(args.name), items, { tool: 'remember_alias', args, field: 'name' });
    if ('outcome' in found) return found.outcome;
    const alias = field(args.alias);
    if (!alias) return { result: failure('remember_alias needs the alias.') };
    if (items.some(item => item.name.toLowerCase() === alias.toLowerCase() || item.aliases.some(existing => existing.toLowerCase() === alias.toLowerCase()))) {
      return { result: text(`"${alias}" already names a ${kind}. Nothing was changed.`) };
    }
    const card: Card = {
      id: cardId(), title: `Remember “${alias}” as ${found.item.name}?`,
      options: [{ label: 'Remember', primary: true, admin: [aliasCommand(kind, found.item.name, alias)] }, { label: 'Cancel' }],
    };
    return effect(text(`Asked the person to confirm the alias. ${WAIT}`), { kind: 'card', card });
  },
};

const createItem: Tool = {
  name: 'create_item',
  title: 'Create a catalog item',
  description: 'Creates an engagement, exercise or account after the person confirms on a card. Foods are added in Command Center (they need nutrition values).',
  annotations: { destructiveHint: false, openWorldHint: false },
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['kind', 'name'],
    properties: {
      kind: { type: 'string', enum: ['engagement', 'exercise', 'account'] },
      name: { type: 'string' },
      engagement_type: { type: 'string', description: 'For engagements: the type code.' },
      exercise_category: { type: 'string', description: 'For exercises: e.g. strength, cardio, mobility.' },
      currency: { type: 'string', description: 'For accounts: currency code, e.g. USD.' },
      account_type: { type: 'string', description: 'For accounts: e.g. bank, card, cash.' },
    },
  },
  synonyms: { type: 'kind', title: 'name', category: 'exercise_category', engagementtype: 'engagement_type' },
  run(args, context) {
    const kind = str(args.kind);
    const name = field(args.name);
    if (!name) return { result: failure('create_item needs a name.') };
    const existing = ({ engagement: context.catalog.engagements, exercise: context.catalog.exercises, account: context.catalog.accounts } as Record<string, readonly Named[]>)[kind] ?? [];
    if (existing.some(item => item.name.toLowerCase() === name.toLowerCase())) return { result: text(`A ${kind} called ${name} already exists.`) };
    let command: string, detail: string;
    if (kind === 'engagement') {
      const type = closest(str(args.engagement_type), context.catalog.engagementTypes);
      if (!type) return { result: failure(`create_item needs engagement_type, one of: ${context.catalog.engagementTypes.join(', ')}. Ask the person if unclear.`) };
      const status = context.catalog.engagementStatuses.includes('active') ? 'active' : context.catalog.engagementStatuses[0] ?? 'active';
      command = `ENGAGEMENT_CREATE | ${name} | ${type} | ${status} | `;
      detail = `Engagement · ${type} · ${status}`;
    } else if (kind === 'exercise') {
      const category = field(args.exercise_category) || 'strength';
      command = `EXERCISE_CREATE | ${name} | ${category}`;
      detail = `Exercise · ${category}`;
    } else if (kind === 'account') {
      const currency = field(args.currency).toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) return { result: failure('create_item needs the account currency as a 3-letter code. Ask the person.') };
      const type = field(args.account_type) || 'bank';
      command = `ACCOUNT_CREATE | ${name} | ${type} | ${currency}`;
      detail = `Account · ${type} · ${currency}`;
    } else return { result: failure('create_item can create an engagement, exercise or account.') };
    const card: Card = { id: cardId(), title: `Create “${name}”?`, detail, options: [{ label: 'Create', primary: true, admin: [command] }, { label: 'Cancel' }] };
    return effect(text(`Asked the person to confirm creating ${name}. ${WAIT}`), { kind: 'card', card });
  },
};

/** Every tool, in a fixed order so the tool list stays byte-identical between requests. */
export const ALL_TOOLS: readonly Tool[] = [
  openScreenTool(ALL_SCREENS), logSession, logExercise, logMeal, logTransaction, logHealth, checkCommitment, setDayMetrics,
  getDay, removeEntry, undoLast, queryData, showDashboard, readReference, rememberAlias, createItem,
];
export const READ_TOOLS: ReadonlySet<string> = new Set(['get_day', 'query_data', 'read_reference']);

/** The tools offered for one session's settings. */
export function toolsFor(options: { askData: boolean; dashboards: boolean; host?: AgentHost }): Tool[] {
  const host = options.host;
  // A tool the app cannot carry out is not offered at all, so the model never promises it.
  const offered = (tool: Tool): boolean => {
    switch (tool.name) {
      case 'query_data': return options.askData && (!host || host.sql !== undefined);
      case 'show_dashboard': return options.dashboards && (!host || host.showDashboard !== undefined);
      case 'remember_alias': case 'create_item': return !host || host.admin !== undefined;
      default: return true;
    }
  };
  return ALL_TOOLS.filter(offered).map(tool => tool.name === 'open_screen' && host?.screens ? openScreenTool(host.screens) : tool);
}

/** Undo runs first and sessions run before exercise sets in the same step, so the sets can find them. */
export function callOrder(name: string): number {
  return name === 'undo_last' ? -1 : name === 'log_session' ? 0 : name === 'log_exercise' ? 2 : 1;
}

