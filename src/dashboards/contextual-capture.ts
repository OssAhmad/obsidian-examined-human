import { moment, Notice, type App } from 'obsidian';
import type { DashboardServices, FormWorkflowServices } from '../plugin-services.ts';
import { openDailyEntryEditor } from '../daily/daily-entry-ui.ts';
import type { DailyEditSection } from '../logger/daily-row-edit.ts';

export type ContextualDashboardServices = DashboardServices & Pick<FormWorkflowServices, 'knownForms'>;
type CaptureOptions = NonNullable<Parameters<typeof openDailyEntryEditor>[3]>;
export interface CaptureAction {
  section: DailyEditSection;
  label: string;
}

export const mealCaptureActions: readonly CaptureAction[] = [
  { section: 'Breakfast', label: 'Breakfast' },
  { section: 'Lunch', label: 'Lunch' },
  { section: 'Dinner', label: 'Dinner' },
  { section: 'Snacks', label: 'Snacks' },
];

export function openDashboardEntry(app: App, plugin: ContextualDashboardServices, date: string, section: DailyEditSection, options?: CaptureOptions): void {
  if (!moment(date, 'YYYY-MM-DD', true).isValid() || date > moment().format('YYYY-MM-DD')) {
    new Notice('Select a recorded date no later than today.');
    return;
  }
  void openDailyEntryEditor({
    app, database: plugin.database, settings: plugin.settings, logger: plugin.logger,
    knownForms: () => plugin.knownForms(), refreshDraftViews: change => plugin.refreshDraftViews(change),
    refreshViews: () => plugin.refreshViews(),
  }, date, section, options);
}

/** Date selection is independent of analytics ranges. Opening an editor
 * never modifies or navigates away from the dashboard. */
export function renderDashboardCapture(
  parent: HTMLElement, app: App, plugin: ContextualDashboardServices,
  config: { noun: string; actions: readonly CaptureAction[]; fixedDate?: string; add?: boolean; edit?: boolean; prefill?: readonly string[] },
): void {
  const block = parent.createDiv({ cls: 'eh-command-inline-controls' });
  const today = moment().format('YYYY-MM-DD');
  const dateInput = config.fixedDate == null ? block.createEl('input', {
    type: 'date', value: today, attr: { max: today, 'aria-label': config.noun + ' date' },
  }) : undefined;
  const section = config.actions.length > 1 ? block.createEl('select', {
    cls: 'dropdown', attr: { 'aria-label': config.noun + ' entry type' },
  }) : undefined;
  for (const action of config.actions) section?.createEl('option', { text: action.label, value: action.section });
  const open = (choose: boolean) => {
    const action = section ? config.actions.find(candidate => candidate.section === section.value) : config.actions[0];
    if (!action) { new Notice('Select an entry type.'); return; }
    openDashboardEntry(app, plugin, config.fixedDate ?? dateInput?.value ?? '', action.section,
      choose ? { choose: true } : { prefill: config.prefill });
  };
  if (config.add !== false) block.createEl('button', { type: 'button', text: 'Add ' + config.noun })
    .addEventListener('click', () => open(false));
  if (config.edit) block.createEl('button', { type: 'button', text: 'Edit ' + config.noun })
    .addEventListener('click', () => open(true));
}
