import { setIcon } from 'obsidian';
import type { DashboardServices } from '../plugin-services.ts';

export function renderDismissibleWarning(
  container: HTMLElement,
  plugin: Pick<DashboardServices, 'saveSettings' | 'settings'>,
  key: string,
  message: string,
  className: string,
  onDismiss?: (permanent: boolean) => void,
): HTMLElement | null {
  if (plugin.settings.dismissedWarningKeys.includes(key)) return null;

  const warning = container.createDiv({
    cls: `${className} examined-human-dismissible-warning`,
    attr: { role: 'note' },
  });
  warning.createDiv({ cls: 'examined-human-dismissible-warning-message', text: message });
  const actions = warning.createDiv({ cls: 'examined-human-dismissible-warning-actions' });
  actions.createEl('button', {
    cls: 'examined-human-dismissible-warning-never',
    text: "Don't show again",
    attr: { 'aria-label': `Don't show this warning again` },
  }).addEventListener('click', () => {
    void (async () => {
      if (!plugin.settings.dismissedWarningKeys.includes(key)) {
        plugin.settings.dismissedWarningKeys.push(key);
        await plugin.saveSettings();
      }
      warning.remove();
      onDismiss?.(true);
    })();
  });
  const close = actions.createEl('button', {
    cls: 'clickable-icon examined-human-dismissible-warning-close',
    attr: { 'aria-label': 'Close warning', title: 'Close warning' },
  });
  setIcon(close, 'x');
  close.addEventListener('click', () => { warning.remove(); onDismiss?.(false); });
  return warning;
}
