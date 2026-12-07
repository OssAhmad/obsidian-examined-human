import { moment, Notice } from 'obsidian';
import { chooseDailyNoteTarget } from './DailyNoteTargetModal.ts';
import { buildDailyNoteList, type DailyNoteListItem } from '../daily/daily-note-index.ts';
import type { NoteStagingServices } from '../plugin-services.ts';
import { confirmAction } from '../ui/ActionConfirmationModal.ts';
import { backupMutationOutput } from '../logger/service.ts';
import { normalizeVaultDatabasePath } from '../database-path.ts';

export async function chooseUnimportedDailyNote(plugin: NoteStagingServices): Promise<DailyNoteListItem | null> {
  const today = moment().format('YYYY-MM-DD');
  const index = await plugin.database.dailyNoteIndex(plugin.settings.databasePath);
  const candidates = (await buildDailyNoteList(
    plugin.app,
    index,
    today,
    plugin.knownForms(),
  )).filter((item) => item.status !== 'imported');
  if (candidates.length === 0) {
    new Notice('There are no unimported EH Daily Notes for valuation observations.');
    return null;
  }
  if (candidates.length === 1) return candidates[0];
  return chooseDailyNoteTarget(plugin.app, candidates);
}

export async function applyAdminCommands(options: {
  plugin: NoteStagingServices;
  commands: readonly string[];
}): Promise<boolean> {
  const { plugin, commands } = options;
  const preview = await plugin.logger.previewAdminCommands(plugin.settings.databasePath, commands, moment().format('YYYY-MM-DD'));
  const details = preview.changes.map(change => `${change.entity} · ${change.field}: ${change.before ?? 'empty'} → ${change.after ?? 'empty'}`);
  if (!await confirmAction(plugin.app, {
    title: 'Apply Command Center changes',
    explanation: `Database: ${preview.databasePath}. Default effective date: ${preview.date}.`,
    confirmLabel: 'Apply to database',
    dryRunOutput: [...preview.commands, ...details].join('\n'),
    warning: 'Confirming saves the entire batch to the database and creates a verified backup.',
  })) return false;
  if (normalizeVaultDatabasePath(plugin.settings.databasePath) !== preview.databasePath) {
    throw new Error('The configured database changed after preview. Review the commands again.');
  }
  const result = await plugin.logger.applyConfirmedAdminCommands(preview);
  new Notice(['Command Center changes saved.', ...backupMutationOutput(result)].join('\n'), 8_000);
  return true;
}
