import { Notice } from 'obsidian';

const FEEDBACK_TIMEOUT_MS = 3800;

export function stagedDraftMessage(label: string, fileName: string, removed = false): string {
  return removed
    ? `Removed staged row from Daily Form (${fileName} — draft only, EH.db unchanged).`
    : `Staged to Daily Form (${label} draft in ${fileName} — not yet imported to EH.db).`;
}

export function stagedCommitmentMessage(name: string, fileName: string, removed: boolean): string {
  return removed
    ? `Removed draft check for "${name}" in ${fileName} (draft only).`
    : `Staged draft check for "${name}" in ${fileName} (not yet imported).`;
}

/**
 * Brief, accessible acknowledgment of draft staging or commitment updates.
 * Uses a polite live region when mounted in a host element and a short Notice
 * so feedback stays calm, respects reduced motion, and preserves draft vs import clarity.
 */
export function announceStagingFeedback(message: string, host?: HTMLElement | null): void {
  if (host?.isConnected) {
    const existing = host.querySelectorAll('.eh-staging-feedback');
    for (const node of Array.from(existing)) node.remove();
    const banner = host.createDiv({
      cls: 'eh-staging-feedback',
      text: message,
      attr: { role: 'status', 'aria-live': 'polite' },
    });
    window.setTimeout(() => {
      if (banner.isConnected) banner.remove();
    }, FEEDBACK_TIMEOUT_MS);
  }
  new Notice(message, FEEDBACK_TIMEOUT_MS);
}
