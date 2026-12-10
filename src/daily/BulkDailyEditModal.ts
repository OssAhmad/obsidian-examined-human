import { Modal, Notice, moment, type App } from 'obsidian';
import type { FormWorkflowServices } from '../plugin-services.ts';
import { dailyNutritionThresholds } from './request.ts';

export class BulkDailyEditModal extends Modal {
  private closed=false;

  constructor(app:App, private plugin:FormWorkflowServices, private date:string,
    private databasePath:string, private snapshot:{text:string;checksum:string}){
    super(app);
  }

  onOpen():void{
    this.closed=false;
    this.modalEl.addClass('eh-bulk-edit-modal');
    this.contentEl.createEl('h2',{text:'Bulk Edit · '+this.date});
    this.contentEl.createEl('p',{cls:'eh-bulk-edit-hint',text:'Edit Markdown rows, then Apply to save draft.'});
    const editor=this.contentEl.createEl('textarea',{cls:'eh-bulk-edit-source',
      attr:{'aria-label':'Daily Form Markdown',spellcheck:'false'}});
    // Obsidian's createEl options do not set a textarea's live value.
    editor.value=this.snapshot.text;
    const status=this.contentEl.createDiv({cls:'eh-bulk-edit-status',attr:{role:'status'}});
    const show=(message:string,warning=false)=>{if(warning)status.addClass('is-warning');else status.removeClass('is-warning');status.setText(message);};
    const actions=this.contentEl.createDiv({cls:'modal-button-container'});
    const select=actions.createEl('button',{text:'Select all',attr:{type:'button'}});
    select.addEventListener('click',()=>{editor.focus();editor.select();});
    const cancel=actions.createEl('button',{text:'Close',attr:{type:'button'}});
    cancel.addEventListener('click',()=>this.close());
    const save=actions.createEl('button',{text:'Apply',cls:'mod-cta',attr:{type:'button'}});
    save.addEventListener('click',()=>{
      if(save.disabled)return;
      if(editor.value===this.snapshot.text){show('No draft changes.');return;}
      if(this.databasePath!==this.plugin.settings.databasePath){
        show('The database setting changed. Keep your text and reopen Bulk Edit. Nothing was saved.',true);return;
      }
      save.disabled=true;
      cancel.disabled=true;
      editor.readOnly=true;
      show('Saving draft…');
      void this.plugin.logger.saveBulkDailyDraft(this.databasePath,this.snapshot.checksum,this.date,moment().format('YYYY-MM-DD'),
        editor.value,dailyNutritionThresholds(this.plugin.settings)).then(result=>{
        const messages:string[]=[];
        if(result.overridden)messages.push('Replaced '+result.overridden+' existing '+(result.overridden===1?'line.':'lines.'));
        if(result.ambiguous)messages.push('Ambiguous matches were added separately.');
        if(result.unchangedSections.length)messages.push('Unchanged: '+result.unchangedSections.join(', ')+'.');
        if(!messages.length)messages.push(result.saved?'Saved to draft.':'No draft changes.');
        const hasWarning=Boolean(result.overridden||result.ambiguous||result.unchangedSections.length);
        this.snapshot=result;
        if(result.saved){
          this.close();
          new Notice(messages.join(' '),hasWarning?6000:3500);
          void this.plugin.refreshDraftViews({date:this.date,databaseChecksum:result.checksum}).catch(()=>{
            new Notice(messages.join(' ')+' Refresh Daily Assessment to see it.',6000);
          });
          return;
        }
        if(!this.closed){
          editor.value=result.text;
          show(messages.join(' '),hasWarning);
        }
      }).catch((error:unknown)=>{
        if(!this.closed)show(error instanceof Error?error.message:String(error),true);
      }).finally(()=>{
        save.disabled=false;
        if(this.closed)return;
        cancel.disabled=false;
        editor.readOnly=false;
      });
    });
  }

  onClose():void{
    this.closed=true;
    this.contentEl.empty();
  }
}
