import { TFile, type App, type EventRef } from 'obsidian';
import type { CommandServices } from '../plugin-services.ts';
import { readPendingDailySources } from '../pending-daily-sources.ts';
import { commitmentPeriods, isCommitmentNote, parseCommitment, type Commitment, type CommitmentEvidence } from './rules.ts';

type DataServices = Pick<CommandServices, 'database' | 'knownForms' | 'settings'>;
export interface CommitmentNotes {
  commitments: Commitment[];
  issues: { path: string; message: string }[];
}

export function readCommitmentNotes(app: App): CommitmentNotes {
  const commitments: Commitment[] = [];
  const issues: CommitmentNotes['issues'] = [];
  for (const file of app.vault.getMarkdownFiles()) {
    const properties = app.metadataCache.getFileCache(file)?.frontmatter;
    if (!properties || !isCommitmentNote(properties)) continue;
    try {
      const commitment = parseCommitment(properties, file.path, file.basename);
      if (commitment.schedule === 'once') {
        issues.push({ path: file.path, message: 'For one-time events, stage an appointment under an engagement in Command Center.' });
      } else commitments.push(commitment);
    } catch (error) {
      issues.push({ path: file.path, message: error instanceof Error ? error.message : String(error) });
    }
  }
  commitments.sort((a, b) => a.title.localeCompare(b.title) || a.path.localeCompare(b.path));
  return { commitments, issues };
}

export function commitmentPaths(notes: CommitmentNotes): string[] {
  return [...notes.commitments.map(item => item.path), ...notes.issues.map(item => item.path)];
}

export function watchCommitmentNotes(app: App, changed: () => void): EventRef {
  return app.metadataCache.on('changed', (_file, _text, cache) => {
    if (cache.frontmatter && isCommitmentNote(cache.frontmatter)) changed();
  });
}

export function commitmentSourcePaths(
  plugin: DataServices, notes: CommitmentNotes, start: string, end: string,
): string[] {
  return [
    ...commitmentPaths(notes),
    ...plugin.knownForms().filter(form => form.kind === 'daily' && form.date && form.date >= start && form.date <= end)
      .map(form => form.filePath),
  ];
}

export async function loadCommitmentEvidence(
  app: App, plugin: DataServices, notes: CommitmentNotes, start: string, end: string,
): Promise<Map<string, CommitmentEvidence>> {
  const commitments = notes.commitments.filter(item => item.rule.mode === 'time');
  if (!commitments.length || end < start) return new Map();
  try {
    const pendingDays = await readPendingDailySources(app, plugin.knownForms(), start, end);
    return await plugin.database.commitmentEvidence(plugin.settings.databasePath, { commitments, start, end, pendingDays });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return new Map(commitments.map(item => [item.path, { recorded: new Map(), draft: new Map(), error: message }]));
  }
}

/** The host processes frontmatter atomically against the latest text and preserves the note body. */
export async function setManualCompletion(
  app: App, commitment: Commitment, periodKey: string, done: boolean, today: string,
): Promise<void> {
  const file = app.vault.getAbstractFileByPath(commitment.path);
  if (!(file instanceof TFile)) throw new Error('The commitment note no longer exists.');
  await app.fileManager.processFrontMatter(file, (properties: Record<string, unknown>) => {
    if (!isCommitmentNote(properties)) throw new Error('This note is no longer marked as a commitment.');
    const fresh = parseCommitment(properties, file.path, file.basename);
    if (fresh.rule.mode !== 'manual' || fresh.schedule !== commitment.schedule || fresh.start !== commitment.start
      || fresh.end !== commitment.end || fresh.weekdays.join() !== commitment.weekdays.join()) {
      throw new Error('This commitment changed. Refresh before checking it off.');
    }
    const period = commitmentPeriods(fresh, periodKey, today, today)[0];
    if (period?.key !== periodKey || period.state === 'upcoming') throw new Error('This period is unavailable.');
    const completed = new Set(fresh.rule.completed);
    if (done) completed.add(periodKey);
    else completed.delete(periodKey);
    properties.commitment_completed = [...completed].sort();
  });
}
