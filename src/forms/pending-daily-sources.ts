import { TFile, type App } from 'obsidian';
import type { DiscoveredEhForm } from './form-discovery.ts';

/** A null source records an ambiguous or unavailable day. */
export type PendingDailySources = ReadonlyMap<string, string | null>;

export async function readPendingDailySources(
  app: App,
  forms: ReadonlyArray<Omit<DiscoveredEhForm, 'formText'>>,
  startDate: string,
  endDate: string,
  dates?: ReadonlySet<string>,
  freshDate?: string,
): Promise<PendingDailySources> {
  const paths = new Map<string, string | null>();
  for (const form of forms) {
    if (form.kind !== 'daily' || !form.date || form.date < startDate || form.date > endDate) continue;
    if (dates && !dates.has(form.date)) continue;
    paths.set(form.date, paths.has(form.date) ? null : form.filePath);
  }
  return new Map(await Promise.all([...paths].map(async ([date, path]) => {
    const file = path && app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return [date, null] as const;
    try {
      return [date, await (date === freshDate ? app.vault.read(file) : app.vault.cachedRead(file))] as const;
    } catch {
      return [date, null] as const;
    }
  })));
}
