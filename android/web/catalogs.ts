import { renderCommandTabs, renderCommandBatch, renderCommandCatalogRow, type CommandCenterTab } from '../../src/commands/command-center-presentation.ts';
import type { Page } from './app.ts';
import { formatNamedCommand } from '../../src/forms/command-fields.ts';
import { formatConditionSyntax } from '../../src/commitments/conditions.ts';
import { formatWeeklyFixedSlots } from '../../src/commitments/fixed-slots.ts';
import { WEEKDAYS } from '../../src/commitments/schedule.ts';
import { buildCommitmentCommand, scheduleCommandText, scopeCommandText, type CommitmentOperation } from '../../src/commands/commitment-command.ts';
import type { CommitmentDefinition } from '../../src/commitments/definitions.ts';
import type { QueryResult } from './model.ts';
import { area, box, button, card, confirm, el, field, fold, grid, input, label, muted, pages, pair, report, row,
  select, sheet, small, suggest, title, type Child } from './ui.ts';

type Catalog=QueryResult<'catalog'>;
const nutrition=['calories_kcal_per_100g','protein_g_per_100g','carbs_g_per_100g','fat_g_per_100g','salt_g_per_100g','fiber_g_per_100g','cholesterol_mg_per_100g'];
const definitions={
  engagement:['type','status','start_date','target_date','completion_date','parent','color','emoji','linked_note_path','notes'],
  commitment:[],account:['type','currency','address'],exercise:['category'],food:['category',...nutrition,'notes'],
  measurement:['value_type','unit'],medication:['unit'],procedure:[],symptom:[],
};
type Kind=keyof typeof definitions;
const caption=(key:string)=>key.charAt(0).toUpperCase()+key.slice(1).replaceAll('_',' ');
async function review(page:Page,commands:string[]){
  const preview=await page.db.query('commands',commands);
  confirm('Review commands',box(muted('Save these changes directly to '+page.db.name+' with effective date '+preview.date+'?'),
    ...preview.commands.map(line=>el('p','code',line)),
    ...preview.changes.map(c=>pair(c.entity+' · '+c.field,(c.before??'—')+' → '+(c.after??'—')))),
    ()=>page.save({kind:'admin',commands:[...preview.commands]},'Catalog updated'),'Save changes');
}
async function muscles(page:Page,id:number){
  const item=await page.db.query('muscles',id);
  const text=area(item.ownMappings.map(m=>[m.muscleName,m.bodyRegion,m.role].join(' | ')).join('\n'));
  const save=(reset:boolean)=>{
    const mappings=reset?null:text.value.split(/\r?\n/).filter(v=>v.trim()).map(line=>{
      const [muscleName,bodyRegion,role]=line.split('|').map(v=>v.trim());
      if(role!=='primary'&&role!=='secondary')throw new Error('Use primary or secondary for each muscle.');
      return {muscleName,bodyRegion,role} as const;
    });
    confirm('Update muscles?',muted(reset?'Restore the reference mapping.':text.value||'Remove all mappings.'),
      ()=>page.save({kind:'muscles',edit:{exerciseId:id,mappings}},'Muscles updated'),'Save');
  };
  sheet('Muscle mapping',title(item.name),muted('One per line · Muscle | Region | primary or secondary'),text,
    grid(button('Reset',()=>save(true)),button('Review',()=>save(false),'primary')));
}
function commitment(page:Page,catalog:Catalog,item?:CommitmentDefinition){
  const date=page.ctx().date;
  const previous:Record<string,string>=item?{
    name:item.name,scope:scopeCommandText(item.scopes,catalog),schedule:scheduleCommandText(item.schedule),
    condition:formatConditionSyntax(item.condition),start_date:item.start,end_date:item.end??'',week_start:WEEKDAYS[item.weekStart],
    planned_start:item.plannedStart??'',planned_end:item.plannedEnd??'',notes:item.notes??'',emoji:item.emoji??'',color:item.color??'',
    fixed_slots:item.schedule.kind==='weekly'&&item.schedule.fixedSlots?formatWeeklyFixedSlots(item.schedule.fixedSlots):'',streak_enabled:item.streakEnabled==null?'auto':String(item.streakEnabled),
  }:{schedule:'daily',condition:'manual',start_date:date};
  const fields:Record<string,HTMLInputElement>={};
  function control(key:string,choices?:string[]){
    const node=fields[key]=input(previous[key]??'',key.endsWith('_date')?'date':'text');
    return field(caption(key),choices?suggest(node,choices):node);
  }
  const op=select(item?['update','discontinue','supersede']:['create']);
  const swap=box();
  const reset=()=>{
    swap.replaceChildren();
    if(op.value==='discontinue')swap.append(control('date'));
    if(op.value==='supersede')swap.append(control('predecessors'),control('inherit',['true','false']),muted('Enter a distinct successor name and start date. Additional predecessors use comma-separated #IDs.'));
  };
  op.onchange=reset;reset();
  function submit() {
    const operation=op.value as CommitmentOperation;
    const values:Record<string,string>={};
    for(const [key,node] of Object.entries(fields)){
      if(!node.isConnected) continue;
      const text=node.value.trim();
      if(operation==='update'){
        if(text!==(previous[key]??''))values[key]=text||'null';
      }else values[key]=text;
    }
    if(operation==='create'||operation==='supersede')values.lifetime=values.start_date+'..'+values.end_date;
    return review(page,[buildCommitmentCommand(operation,values,item?.id)]);
  }
  sheet(item?'Manage commitment':'New commitment',field('Action',op),swap,control('name'),
    grid(control('start_date'),control('end_date')),control('scope',catalog.engagements.map(e=>e.name)),
    control('schedule',['daily','weekly','monthly','yearly','once','every Mon, Wed']),
    control('condition',['manual','sessions.duration >= 30m','sessions.count >= 1']),
    muted('Use manual for a checkoff, or enter an EH condition. Example: sessions.duration >= 30m'),
    fold('Schedule and appearance',control('week_start',WEEKDAYS),control('fixed_slots'),grid(control('planned_start'),control('planned_end')),
      control('streak_enabled',['true','false','auto']),control('color'),control('emoji'),control('notes')),
    button('Review command',submit,'primary'));
}

type Item={id:number;name:string;aliases?:string[]};
function editor(page:Page,catalog:Catalog,kind:Kind,item?:Item) {
  if(kind==='commitment')return commitment(page,catalog,item as CommitmentDefinition|undefined);
  const record=Object.fromEntries(Object.entries(item??{}));
  const options:Record<string,string[]>={
    status:catalog.engagementStatuses,parent:catalog.engagements.map(e=>e.name),value_type:['number','text','qualitative'],
  };
  if(kind==='engagement')options.type=catalog.engagementTypes;
  const nodes:Record<string,HTMLInputElement>={},old:Record<string,string>={};
  const entries=['name',...definitions[kind],'aliases'].map(key=>{
    const prop=key.replace(/_(\w)/g,(_,s:string)=>s.toUpperCase());
    const before=key==='aliases'?item?.aliases?.join(', '):key==='parent'?
      catalog.engagements.find(e=>e.id===record.parentId)?.name:record[prop];
    const value=old[key]=String(before??'');
    const fallback:Record<string,string>={type:kind==='engagement'?'practice':'',status:'active',value_type:'number',currency:page.settings.reference};
    const node=nodes[key]=input(item?value:fallback[key]??'',key.endsWith('_date')?'date':nutrition.includes(key)?'number':'text');
    if(node.type==='number')node.step='any';
    return field(key==='aliases'?'Aliases (comma-separated)':caption(key),options[key]?suggest(node,options[key]):node);
  });
  const commands=()=>{
    const next:Record<string,string>={},changes=new Map<string,string|null>();
    for(const [key,node] of Object.entries(nodes)){
      const text=node.value.trim();
      if(/[|\r\n]/.test(text))throw new Error('Use one-line values without pipes.');
      next[key]=key==='aliases'&&text?'['+text+']':text;
      if(text!==old[key]&&(item||key!=='name'))changes.set(key,next[key]||null);
    }
    if(!next.name)throw new Error('Enter a name.');
    const command=kind.toUpperCase()+(item?'_UPDATE':'_CREATE');
    if(item||kind==='engagement'){
      if(!changes.size)throw new Error('Enter a change.');
      return [formatNamedCommand(command,item?.name??next.name,changes)];
    }
    const parts=[command,next.name,...definitions[kind].map(key=>next[key])];
    if(kind==='account'||kind==='exercise'){
      return [parts.join(' | '),...(next.aliases?[kind.toUpperCase()+'_ALIAS_ADD | '+next.name+' | '+next.aliases]:[])];
    }
    return [[...parts,next.aliases].join(' | ')];
  };
  sheet((item?'Edit ':'New ')+kind,...entries,item&&kind==='exercise'&&button('Muscle mappings',()=>muscles(page,item.id)),
    button('Review changes',()=>review(page,commands()),'primary'));
}

export async function catalogs(page:Page) {
  const [catalog,foods] = await Promise.all([page.db.query('catalog'), page.db.query('foods')]);
  const tabs = box(), panel = box();
  const counts = { foods:foods.length, engagements:catalog.engagements.length, commitments:catalog.commitmentDefinitions?.length,
    exercises:catalog.exercises.length, accounts:catalog.accounts.length,
    health:catalog.health.available?Object.values(catalog.health.entries).reduce((total, items)=>total+items.length,0):null };
  const lookup = { foods:'food', engagements:'engagement', commitments:'commitment', exercises:'exercise', accounts:'account' } as const;
  const healthKinds = ['measurement','medication','symptom','procedure'] as const;
  let active:CommandCenterTab='foods', healthKind:typeof healthKinds[number]='measurement', generation=0;
  async function show(){
    const run=++generation;
    tabs.replaceChildren(); panel.replaceChildren();
    renderCommandTabs(tabs,active,counts,tab=>{active=tab;void show().catch(report);});
    if (active==='batch') { renderCommandBatch(panel,lines=>{void review(page,lines).catch(report);});return; }
    if (active==='valuation') {
      const result=await page.db.query('finance',null);
      if(run!==generation)return;
      panel.append(title('Valuation Rates'),muted('These are the current recorded rates. To log an observation, use Daily.'),
        ...result.accounts.map(account=>pair(account.accountName+' ('+account.currency+')',account.valuationRate==null?'Missing':String(account.valuationRate))));
      return;
    }
    const key:Kind=active==='health'?healthKind:lookup[active];
    if(active==='health'){
      if(!catalog.health.available){panel.append(muted('Health catalogs require the current database schema.'));return;}
      const kind=select(healthKinds.map(k=>[k,caption(k)]));
      kind.value=healthKind;kind.onchange=()=>{healthKind=kind.value as typeof healthKind;void show().catch(report);};
      panel.append(field('Health catalog',kind));
    }
    const search=input('','search','Search name or alias'),list=box();
    const source:Item[]=key==='food'?foods:key==='commitment'?catalog.commitmentDefinitions??[]:
      key==='engagement'?catalog.engagements:key==='account'?catalog.accounts:key==='exercise'?catalog.exercises:catalog.health.entries[key];
    function draw(){
      const q=search.value.trim().toLowerCase();
      const filtered=source.filter(s=>[s.name,...s.aliases??[]].some(name=>name.toLowerCase().includes(q)));
      list.replaceChildren(row(label(filtered.length+' records'),button('New '+key,()=>editor(page,catalog,key),'primary')),
        pages(filtered,s=>{const host=box();renderCommandCatalogRow(host,s.name,s.aliases?.join(', ') || '#'+s.id,false,()=>editor(page,catalog,key,s));return host;},20));
    }
    panel.append(search,list);search.oninput=draw;draw();
  }
  await show();
  return box(card(title('Command Center'),muted('Review and apply changes to canonical records in the database.'),tabs),card(panel));
}
