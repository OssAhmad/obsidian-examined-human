import { moment } from 'obsidian';
import { InlineReading, type InlineReadingServices } from '../refresh/inline-reading.ts';
import type { ExaminedHumanSettings } from '../settings-model.ts';
import type { AnalyticsClient } from './client.ts';
import { parseAnalysis } from './spec.ts';
import { renderAnalysis } from './render.ts';

export class InlineAnalysis extends InlineReading {
  constructor(container: HTMLElement, private plugin: InlineReadingServices & { settings: ExaminedHumanSettings },
    private source: string, private client: Pick<AnalyticsClient, 'query'>) { super(container, plugin); }

  protected render(): Promise<void> {
    return this.loadContent(async () => {
      const { settings } = this.plugin;
      const spec = parseAnalysis(this.source, moment().format('YYYY-MM-DD'), settings.firstDayOfWeek);
      const result = await this.client.query(settings.databasePath, spec);
      return () => {
        this.title.setText(spec.title ?? 'EH Analysis');
        return renderAnalysis(this.content, result, spec);
      };
    });
  }
}
