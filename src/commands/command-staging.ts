import { moment, Notice, TFile } from 'obsidian';
import { chooseAdminEventStageTarget, confirmAdminEventStage } from './AdminEventStageModal.ts';
import { buildDailyNoteList, type DailyNoteListItem } from '../daily/daily-note-index.ts';
import type { NoteStagingServices } from '../plugin-services.ts';
import { announceStagingFeedback } from '../ui/staging-feedback.ts';

export interface StageCommandsOptions {
  plugin: NoteStagingServices;
  commands: string[];
  preferredTarget?: DailyNoteListItem | null;
  latestTargetDate?: string;
}

export async function chooseUnimportedDailyNote(
  plugin: NoteStagingServices,
  preferredTarget: DailyNoteListItem | null | undefined,
  latestDate?: string,
): Promise<DailyNoteListItem | null> {
  if (preferredTarget && preferredTarget.status !== 'imported' && (!latestDate || preferredTarget.date <= latestDate)) return preferredTarget;
  const today = moment().format('YYYY-MM-DD');
  const index = await plugin.database.dailyNoteIndex(plugin.settings.databasePath);
  const candidates = (await buildDailyNoteList(
    plugin.app,
    index,
    today,
    plugin.knownForms(),
  )).filter((item) => item.status !== 'imported' && (!latestDate || item.date <= latestDate));
  if (candidates.length === 0) {
    new Notice(latestDate ? `Use an unimported EH Daily Form dated ${latestDate} or earlier.`
      : 'There are no unimported EH Daily Notes available to receive this command.');
    return null;
  }
  if (candidates.length === 1) return candidates[0];
  return chooseAdminEventStageTarget(plugin.app, candidates);
}

export async function stageAdminCommands(options: StageCommandsOptions): Promise<DailyNoteListItem | null> {
  const commands = options.commands.map((command) => command.trim()).filter(Boolean);
  if (commands.length === 0) throw new Error('No Admin Event commands were supplied.');
  const target = await chooseUnimportedDailyNote(options.plugin, options.preferredTarget, options.latestTargetDate);
  if (!target) return null;
  const file = options.plugin.app.vault.getAbstractFileByPath(target.filePath);
  if (!(file instanceof TFile)) throw new Error(`Daily Note not found: ${target.filePath}`);
  const preview = await options.plugin.logger.previewAdminEventStage({
    noteDate: target.date,
    fileName: target.fileName,
    filePath: target.filePath,
    sourceText: await options.plugin.app.vault.read(file),
    commands,
  });
  if (!await confirmAdminEventStage(options.plugin.app, preview)) return null;
  await options.plugin.logger.stageAdminEvent(preview);
  announceStagingFeedback(
    `${commands.length === 1 ? 'Staged draft command' : `Staged ${commands.length} draft commands`} in ${target.fileName} (not yet imported to EH.db).`,
  );
  return target;
}
