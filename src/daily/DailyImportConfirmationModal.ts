import { App, Modal } from 'obsidian';
import type { DailyInspection } from '../logger/daily-note.ts';
import { renderDailyAssessmentReport, reportFromInspection, reportWithDailyDiagnostics } from './DailyAssessmentReport.ts';
import type { UnresolvedReference } from '../commands/unresolved-references.ts';
import { renderDailyReplacementWarning } from './DailyReplacementWarning.ts';
import type { DailyEntryActions } from './daily-entry-ui.ts';
import type { CommitmentRecord } from '../read-models/commitment-progress.ts';

export interface DailyImportConfirmationOptions {
  title: string;
  explanation: string;
  confirmLabel: string;
  inspection: DailyInspection;
  partialInspection?: DailyInspection | null;
  dayColumnWidth?: number;
  sessionColors: Record<string, string>;
  initialScrollHour: number;
  valuationLabel: string;
  canConfirm?: boolean;
  saveDraft?: boolean;
  blockedReason?: string;
  onResolveReference?: (reference: UnresolvedReference) => void;
  entryActions?:DailyEntryActions;
  commitmentRecords?:CommitmentRecord[];
}

export function confirmDailyImport(app: App, options: DailyImportConfirmationOptions): Promise<boolean> {
  return new Promise((resolve) => {
    new DailyImportConfirmationModal(app, options, resolve).open();
  });
}

class DailyImportConfirmationModal extends Modal {
  private resolved = false;

  constructor(
    app: App,
    private options: DailyImportConfirmationOptions,
    private resolveChoice: (confirmed: boolean) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass('examined-human-daily-confirm-modal');
    this.contentEl.createEl('h2', { text: this.options.title });
    this.contentEl.createEl('p', { text: this.options.explanation });
    const replacement = this.options.inspection.replacement;
    if (replacement && !this.options.saveDraft) renderDailyReplacementWarning(this.contentEl, replacement);
    const strict = this.options.inspection;
    const partial = !strict.ready && this.options.partialInspection;
    const report = reportWithDailyDiagnostics(reportFromInspection(partial || strict), strict, Boolean(partial));
    report.commitmentRecords=this.options.commitmentRecords;
    const edit=this.options.entryActions;
    const rendered = renderDailyAssessmentReport(this.app, this.contentEl, report, {
      dayColumnWidth: this.options.dayColumnWidth,
      sessionColors: this.options.sessionColors,
      initialScrollHour: this.options.initialScrollHour,
      valuationLabel: this.options.valuationLabel,
      entryActions:edit?{
        open:(section,options)=>{this.finish(false);edit.open(section,options);},
        openMetrics:()=>{this.finish(false);edit.openMetrics();},
        manual:(id,name,condition)=>{this.finish(false);return edit.manual(id,name,condition);},
        create:()=>{this.finish(false);edit.create();},
      }:undefined,
      onResolveReference: this.options.onResolveReference
        ? (reference) => {
          this.finish(false);
          this.options.onResolveReference?.(reference);
        }
        : undefined,
    });

    if (this.options.blockedReason) {
      const blocked = this.contentEl.createDiv({ cls: 'examined-human-daily-validation-callout is-warning' });
      blocked.createEl('strong', { text: 'Import unavailable' });
      blocked.createDiv({ text: this.options.blockedReason });
    } else if (!this.options.saveDraft && rendered && this.options.inspection.ready) {
      const warning = this.contentEl.createEl('p', { cls: 'examined-human-daily-confirm-warning' });
      warning.createEl('strong', { text: replacement ? 'The old day has not been changed. ' : 'Nothing has been imported yet. ' });
      warning.appendText('Confirm only after reviewing the complete assessment above.');
    }

    const canConfirm = this.options.canConfirm !== false
      && (this.options.saveDraft || (rendered && this.options.inspection.ready))
      && !this.options.blockedReason;
    const needsAck=Boolean(replacement && !this.options.saveDraft);
    let acknowledged = !needsAck;
    let checkbox: HTMLInputElement | null = null;
    if (canConfirm && needsAck && replacement) {
      const label = this.contentEl.createEl('label', { cls: 'examined-human-daily-replacement-acknowledgement' });
      checkbox = label.createEl('input', { type: 'checkbox' });
      label.createSpan({ text: `I understand: all old daily records for ${replacement.date} will be deleted and replaced, not merged.` });
    }
    const actions = this.contentEl.createDiv({ cls: 'modal-button-container' });
    actions.createEl('button', { text: 'Close' }).addEventListener('click', () => this.finish(false));
    if (canConfirm) {
      const confirm = actions.createEl('button', {
        text: replacement && needsAck ? `Delete and reimport ${replacement.date}` : this.options.confirmLabel,
        cls: needsAck ? 'mod-warning' : 'mod-cta',
      });
      confirm.disabled = !acknowledged;
      checkbox?.addEventListener('change', () => {
        acknowledged = checkbox?.checked === true;
        confirm.disabled = !acknowledged;
      });
      confirm.addEventListener('click', () => {
        if (acknowledged) this.finish(true);
      });
    }
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.resolved) this.resolveChoice(false);
  }

  private finish(confirmed: boolean): void {
    if (this.resolved) return;
    this.resolved = true;
    this.resolveChoice(confirmed);
    this.close();
  }
}
