import { App, Modal } from 'obsidian';
import type { DailyInspection } from '../logger/daily-note.ts';
import { addDraftImportRow, type DraftImportChoices, type DraftImportPlan } from '../logger/daily-draft-import.ts';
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
  draftMerge?: { plan: DraftImportPlan; choices: DraftImportChoices };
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
    const syncMergeChoices=this.renderDraftMerge();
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
        if (acknowledged && (!syncMergeChoices||syncMergeChoices())) this.finish(true);
      });
    }
  }

  private renderDraftMerge(): (()=>boolean)|undefined {
    const merge=this.options.draftMerge;
    if(!merge)return;
    if(merge.plan.unchangedOnMerge.length)this.contentEl.createDiv({cls:'examined-human-daily-validation-callout is-warning',
      text:'Not included in this merge: '+merge.plan.unchangedOnMerge.join(', ')+'. Those sections in the note and database are left unchanged.'});
    const pending=merge.plan.rows.filter(row=>!row.unchangedKey);
    const changed=pending.filter(row=>row.candidates.length);
    const metricChanges=merge.plan.metrics.filter(metric=>metric.before);
    const status=this.contentEl.createDiv({attr:{role:'status'}});
    if(changed.length||metricChanges.length){
      const section=this.contentEl.createEl('section',{cls:'examined-human-daily-validation'});
      section.createEl('h3',{text:'Rows that would change'});
      for(const row of changed){
        const block=section.createDiv({cls:'examined-human-daily-validation-note'});
        block.createEl('strong',{text:row.section});
        const list=block.createEl('ul');
        for(const candidate of row.candidates)list.createEl('li',{text:'Current: '+candidate.text});
        block.createDiv({text:'From this form: '+row.line});
        const overlapping=pending.some(other=>other!==row&&other.section===row.section&&
          other.candidates.some(a=>row.candidates.some(b=>a.key===b.key)));
        if(row.candidates.length===1&&!overlapping){merge.choices[row.id]=row.candidates[0].key;continue;}
        const select=block.createEl('select',{attr:{'aria-label':'Choose how to import '+row.id}});
        select.createEl('option',{text:'Choose a row to replace or add separately',value:''});
        for(const candidate of row.candidates)select.createEl('option',{text:'Replace: '+candidate.text,value:candidate.key});
        select.createEl('option',{text:'Add as a separate row',value:addDraftImportRow});
        select.addEventListener('change',()=>{merge.choices[row.id]=select.value;status.setText('');});
      }
      for(const metric of metricChanges){
        section.createDiv({text:'Current '+metric.field+': '+metric.before});
        section.createDiv({text:'From this form: '+metric.after});
      }
    }
    const added=pending.length-changed.length+merge.plan.metrics.length-metricChanges.length;
    this.contentEl.createEl('p',{text:added+' new · '+changed.length+' row changes to review · '+(merge.plan.rows.length-pending.length)+' unchanged'});
    return ()=>{
      if(changed.some(row=>!merge.choices[row.id])){status.setText('Choose what to do for each matching row.');return false;}
      const replaced=changed.flatMap(row=>merge.choices[row.id]===addDraftImportRow?[]:[row.section+':'+merge.choices[row.id]]);
      if(new Set(replaced).size!==replaced.length){status.setText('Two rows target the same record; choose a different target or add one separately.');return false;}
      return true;
    };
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
