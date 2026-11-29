import { Modal,moment,Notice,type App } from 'obsidian';
import type ExaminedHumanPlugin from '../main.ts';
import { DEFAULT_SIDEBAR_CONFIGURATION,parseSidebarConfiguration } from './config.ts';

export class SidebarConfigurationModal extends Modal {
  constructor(app:App,private plugin:ExaminedHumanPlugin){super(app);}
  onOpen():void{
    this.contentEl.createEl('h2',{text:'Programmable sidebar'});
    this.contentEl.createEl('p',{text:'The ordinary default sidebar needs no configuration. Advanced users may compose native and SQL analysis blocks in YAML.'});
    const input=this.contentEl.createEl('textarea',{cls:'eh-sidebar-config-editor',value:this.plugin.settings.sidebarConfiguration||DEFAULT_SIDEBAR_CONFIGURATION});
    const status=this.contentEl.createDiv({cls:'eh-inline-status'});
    const preview=this.contentEl.createDiv();
    const validate=()=>{
      const sections=parseSidebarConfiguration(input.value,moment().format('YYYY-MM-DD'),this.plugin.settings.firstDayOfWeek);
      preview.empty();
      for(const section of sections){
        const fold=preview.createEl('details');fold.open=true;fold.createEl('summary',{text:section.title});
        for(const block of section.blocks)fold.createDiv({text:block.type+('range' in block?' · '+block.range:'')});
      }
      status.setText('Valid configuration. The outline above previews the sections and components.');
      return sections;
    };
    const actions=this.contentEl.createDiv({cls:'modal-button-container'});
    actions.createEl('button',{text:'Validate / Preview'}).addEventListener('click',()=>{try{validate();}catch(e){status.setText(String(e));}});
    actions.createEl('button',{text:'Reset to default'}).addEventListener('click',()=>{input.value=DEFAULT_SIDEBAR_CONFIGURATION;validate();});
    actions.createEl('button',{text:'Copy YAML'}).addEventListener('click',()=>{void navigator.clipboard.writeText(input.value).then(()=>new Notice('Copied sidebar configuration')).catch(e=>status.setText(String(e)));});
    actions.createEl('button',{text:'Apply',cls:'mod-cta'}).addEventListener('click',()=>{
      try{validate();this.plugin.settings.sidebarConfiguration=input.value;void this.plugin.saveSettings().then(()=>this.plugin.refreshViews()).then(()=>this.close()).catch(e=>status.setText(String(e)));}
      catch(e){status.setText(String(e));}
    });
  }
}
