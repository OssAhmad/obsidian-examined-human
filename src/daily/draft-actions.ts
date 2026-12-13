import { moment, Notice, type App } from 'obsidian';
import type { FormWorkflowServices } from '../plugin-services.ts';
import { BulkDailyEditModal } from './BulkDailyEditModal.ts';
import { dailyNutritionThresholds } from './request.ts';

type DraftActionContext = {
  date: string;
  isCurrent: () => boolean;
};

interface ValidateDayOptions extends DraftActionContext {
  today: string;
  imported: boolean;
  editor: () => { checksum: string; validated: boolean; hasMarkdownDraft: boolean } | null;
  onValidated?: () => void;
  onError: (message: string, checksum: string) => void | Promise<void>;
}

export function renderValidateDayButton(
  host: HTMLElement, plugin: FormWorkflowServices, options: ValidateDayOptions,
): void {
  const { date, today, imported, editor, isCurrent, onValidated, onError } = options;
  const databasePath = plugin.settings.databasePath;
  const button = host.createEl('button', {
    text: 'Validate Day', cls: 'examined-human-toolbar-button eh-daily-validate-button', attr: { type: 'button' },
  });
  const canValidate = () => {
    const current = editor();
    return current !== null && !current.validated && date <= today;
  };
  button.disabled = !canValidate();

  const validate = async (checksum: string) => {
    if (button.disabled || !isCurrent() || !canValidate()) return;
    const settings = plugin.settings;
    if (settings.databasePath !== databasePath || editor()?.checksum !== checksum) {
      new Notice('The draft or database changed. Refresh the day and review it before validating.');
      return;
    }
    button.disabled = true;
    try {
      await plugin.logger.validateDailyDay(databasePath, checksum, date, moment().format('YYYY-MM-DD'),
        dailyNutritionThresholds(settings), settings.valuationReferenceUnit, settings.sleepDayBoundaryHour);
      onValidated?.();
      await plugin.refreshViews();
      new Notice('Day validated.');
    } catch (error) {
      button.disabled = !canValidate();
      await onError(error instanceof Error ? error.message : String(error), checksum);
    }
  };

  button.addEventListener('click', () => {
    const current = editor();
    if (!current || button.disabled || !isCurrent()) return;
    if (!imported || !current.hasMarkdownDraft) {
      void validate(current.checksum);
      return;
    }
    if (host.querySelector('.eh-validate-replacement')) return;
    const warning = host.createDiv({
      cls: 'eh-validate-replacement examined-human-daily-validation-callout is-warning', attr: { role: 'alert' },
    });
    warning.createEl('p', { text: `This Markdown draft will replace finalized entries for ${date}. Entries omitted from the draft will be removed. Review before continuing.` });
    warning.createEl('button', { text: 'Cancel', attr: { type: 'button' } }).addEventListener('click', () => warning.remove());
    warning.createEl('button', { text: 'Validate and replace', cls: 'mod-warning', attr: { type: 'button' } }).addEventListener('click', () => {
      warning.remove();
      void validate(current.checksum);
    });
  });
}

export function renderBulkEditButton(
  host: HTMLElement, app: App, plugin: FormWorkflowServices, context: DraftActionContext, inlineErrors = false,
): void {
  const { date, isCurrent } = context;
  const databasePath = plugin.settings.databasePath;
  const button = host.createEl('button', {
    text: 'Bulk Edit', cls: 'examined-human-toolbar-button', attr: { type: 'button' },
  });
  const status = inlineErrors ? host.createDiv({ cls: 'eh-bulk-edit-status is-warning', attr: { role: 'status' } }) : null;
  const showError = (message: string) => {
    if (status) status.setText(message);
    else new Notice(message, 8000);
  };
  button.addEventListener('click', () => {
    if (button.disabled || !isCurrent()) return;
    if (plugin.settings.databasePath !== databasePath) {
      showError('The database changed. Refresh the day before opening Bulk Edit.');
      return;
    }
    button.disabled = true;
    status?.setText('');
    void plugin.logger.readBulkDailyDraft(databasePath, date).then(snapshot => {
      if (!isCurrent()) return;
      if (plugin.settings.databasePath !== databasePath) showError('The database changed. Refresh the day before opening Bulk Edit.');
      else new BulkDailyEditModal(app, plugin, date, databasePath, snapshot).open();
    }).catch((error: unknown) => {
      if (!isCurrent()) return;
      showError(error instanceof Error ? error.message : String(error));
    }).finally(() => { button.disabled = false; });
  });
}
