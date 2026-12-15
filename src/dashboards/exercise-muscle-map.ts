import { dashboardElement } from './dashboard-render.ts';
import type { WorkloadSummary } from '../read-models/exercise-workload.ts';
import { backMuscleShapes, backOutline, frontMuscleShapes, frontOutline } from './exercise-muscle-art.ts';

const NS = 'http://www.w3.org/2000/svg';
const labels = {
  neck:'Neck', chest:'Chest', abs:'Abdominals', obliques:'Obliques & serratus',
  'front-delts':'Front & side deltoids', 'rear-delts':'Rear deltoids',
  biceps:'Biceps', triceps:'Triceps', forearms:'Forearms', traps:'Trapezius', 'upper-back':'Upper back',
  lats:'Lats', 'lower-back':'Lower back', glutes:'Glutes', adductors:'Adductors',
  quads:'Quadriceps', hamstrings:'Hamstrings', calves:'Calves', shins:'Tibialis anterior',
} as const;
type MuscleGroup = keyof typeof labels;
const shapeGroups: Array<readonly [RegExp, MuscleGroup]> = [
  [/^(neck-|nape$)/,'neck'], [/^chest-/,'chest'], [/^abs-/,'abs'], [/^obliques-/,'obliques'],
  [/^shoulder-front-/,'front-delts'],
  [/^upper-back-/,'upper-back'],
  [/^deltoid-rear-/,'rear-delts'], [/^biceps-/,'biceps'], [/^triceps-/,'triceps'], [/^forearm-/,'forearms'],
  [/^traps-upper-/,'traps'], [/^traps-(mid|lower)-/,'upper-back'], [/^lats-/,'lats'], [/^lower-back-/,'lower-back'],
  [/^gluteus-/,'glutes'], [/^adductors-/,'adductors'],
  [/^quads-/,'quads'], [/^hamstrings-/,'hamstrings'], [/^calves-/,'calves'], [/^tibialis-/,'shins'],
];
export function muscleGroupForShape(id:string):MuscleGroup|undefined {
  return shapeGroups.find(([pattern])=>pattern.test(id))?.[1];
}
const aliases = new Map<string,readonly MuscleGroup[]>();
function alias(groups:readonly MuscleGroup[],...names:string[]) { for(const name of names) aliases.set(name,groups); }
for(const [id,label] of Object.entries(labels)) {
  const group=id as MuscleGroup;
  alias([group],id.replace(/-/g,' '),label.toLowerCase());
}
alias(['front-delts','rear-delts'],'deltoid','deltoids','shoulder','shoulders');
alias(['front-delts'],'front deltoid','front deltoids','anterior deltoid','anterior deltoids',
  'side deltoid','side deltoids','lateral deltoid','lateral deltoids','middle deltoids');
alias(['rear-delts'],'rear deltoid','posterior deltoid','posterior deltoids');
alias(['chest'],'pecs','pectorals','pectoralis major','upper chest','lower chest');
// The drawing shows groups, not individual deep muscle layers.
alias(['abs'],'rectus abdominis','core','abdominal','transverse abdominis','transversus abdominis');
alias(['obliques'],'external oblique','external obliques','internal obliques');
alias(['obliques'],'serratus','serratus anterior');
alias(['biceps'],'biceps brachii');
alias(['triceps'],'triceps brachii');
alias(['forearms'],'forearm','grip','forearm flexors','forearm extensors');
alias(['adductors'],'hip adductors','adductor');
alias(['quads'],'quadricep');
alias(['glutes'],'gluteals','gluteus maximus','gluteus medius','gluteus minimus');
alias(['hamstrings'],'hamstring');
alias(['calves'],'calf','gastrocnemius','soleus');
alias(['shins'],'shin','shins');
alias(['traps','upper-back'],'traps','trapezius');
alias(['traps'],'upper trapezius','upper traps');
alias(['upper-back'],'mid traps','middle trapezius','lower traps','lower trapezius','rhomboids');
alias(['lower-back'],'erector spinae','spinal erectors');
alias(['lats'],'latissimus dorsi','lat');
export function muscleGroupsForName(name:string):readonly MuscleGroup[] {
  return aliases.get(name.trim().toLowerCase().replace(/[-_\s]+/g,' ')) ?? [];
}

function svgNode<K extends keyof SVGElementTagNameMap>(parent: Element, tag: K, attrs: Record<string, string> = {}) {
  const node = parent.ownerDocument.createElementNS(NS, tag);
  for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
  parent.appendChild(node);
  return node;
}

function palette(ratio:number|null|undefined):string {
  if (ratio===undefined) return 'var(--eh-muscle-idle)';
  if (ratio===null) return 'var(--eh-muscle-target)';
  const level=Math.min(1,Math.max(0,ratio/1.6));
  return 'hsl('+Math.round(4-level*8)+' 69% '+Math.round(81-level*56)+'%)';
}

function description(ratio:number|null|undefined):string {
  if(ratio===undefined)return 'No logged workload';
  if(ratio===null)return 'Targeted · no baseline yet';
  return Math.round(ratio*100)+'% of recent baseline';
}

export function renderExerciseMuscles(host:HTMLElement,summary:WorkloadSummary):void {
  const regions=new Map<MuscleGroup,number|null>();
  const extra:string[]=[];
  for(const muscle of summary.muscles) {
    const groups=muscleGroupsForName(muscle.muscleName);
    if(!groups.length)extra.push(muscle.muscleName);
    for(const key of groups) {
      const previous=regions.get(key);
      regions.set(key,muscle.ratio==null ? previous??null : Math.max(previous??0,muscle.ratio));
    }
  }

  const card=dashboardElement(host, 'div', {cls:'eh-exercise-muscle-card'});
  const views=dashboardElement(card, 'div', {cls:'eh-exercise-muscle-views',attr:{role:'group','aria-label':'Muscle map view'}});
  const inspector=dashboardElement(card, 'div', {cls:'eh-exercise-muscle-inspector',attr:{role:'status','aria-live':'polite','aria-atomic':'true'}});
  const name=dashboardElement(inspector, 'strong');
  const detail=dashboardElement(inspector, 'span');
  const figures=dashboardElement(card, 'div', {cls:'eh-exercise-muscle-figures'});
  const controls:Array<{key:MuscleGroup;node:SVGGElement}>=[];
  let hovered:MuscleGroup|undefined, focused:MuscleGroup|undefined, pinned:MuscleGroup|undefined;
  const draw=()=>{
    const active=hovered??focused??pinned;
    name.textContent = active?labels[active]:'Explore the muscle map';
    detail.textContent = active?description(regions.get(active)):'Hover, tap, or use Tab to identify a muscle.';
    for(const {key,node} of controls) {
      node.classList.toggle('is-highlighted',key===active);
      node.setAttribute('aria-pressed',String(key===pinned));
    }
  };
  const select=(key:MuscleGroup)=>{pinned=pinned===key?undefined:key;draw();};
  const sides=new Map<string,HTMLElement>();
  // Include hands and feet within the drawing bounds even on a narrow phone.
  for(const [side,viewBox,outline,shapes] of [
    ['Front','40 80 650 1290',frontOutline,frontMuscleShapes],['Back','759 80 650 1290',backOutline,backMuscleShapes],
  ] as const) {
    const figure=dashboardElement(figures, 'figure');
    sides.set(side,figure);
    const svg=svgNode(figure,'svg',{viewBox,role:'group','aria-label':side+' muscle map'});
    svgNode(svg,'path',{d:outline,class:'eh-exercise-muscle-silhouette','aria-hidden':'true'});
    const groups=new Map<MuscleGroup,SVGGElement>();
    for(const [id,d] of shapes) {
      const key=muscleGroupForShape(id);
      if(!key){svgNode(svg,'path',{d,class:'eh-exercise-muscle-anatomy','aria-hidden':'true'});continue;}
      let group=groups.get(key);
      if(!group) {
        const ratio=regions.get(key);
        group=svgNode(svg,'g',{fill:palette(ratio),class:'eh-exercise-muscle-shape',role:'button',tabindex:'0',
          'data-muscle-group':key,'aria-label':labels[key]+': '+description(ratio),'aria-pressed':'false'});
        groups.set(key,group);
        controls.push({key,node:group});
        group.addEventListener('pointerenter',event=>{if(event.pointerType!=='touch'){hovered=key;draw();}});
        group.addEventListener('pointerleave',()=>{if(hovered===key){hovered=undefined;draw();}});
        group.addEventListener('focus',()=>{focused=key;draw();});
        group.addEventListener('blur',()=>{if(focused===key){focused=undefined;draw();}});
        group.addEventListener('click',()=>select(key));
        group.addEventListener('keydown',event=>{
          if(event.key==='Enter'||event.key===' '){event.preventDefault();select(key);}
          if(event.key==='Escape'){pinned=undefined;draw();}
        });
      }
      svgNode(group,'path',{d});
    }
    dashboardElement(figure, 'figcaption',{text:side});
  }
  const buttons=new Map<string,HTMLButtonElement>();
  for (const view of ['Both', ...sides.keys()]) {
    const button=dashboardElement(views,'button',{type:'button',text:view,attr:{'aria-pressed':String(view==='Both')}});
    buttons.set(view,button);
    button.addEventListener('click',()=>{
      for (const [label,control] of buttons) control.setAttribute('aria-pressed',String(label===view));
      for (const [label,figure] of sides) figure.hidden=view!=='Both' && label!==view;
      figures.classList.toggle('is-single',view!=='Both');
      hovered=focused=pinned=undefined;
      draw();
    });
  }
  draw();
  const legend=dashboardElement(host, 'div', {cls:'eh-exercise-muscle-legend'});
  for(const [copy,cls] of [
    ['No logged workload','is-idle'],['Targeted · no baseline','is-target'],['Relative to your own history for each exercise — lower to higher','is-measured'],
  ]) {
    const item=dashboardElement(legend, 'span');
    dashboardElement(item, 'span', {cls:'eh-exercise-muscle-key '+cls});
    dashboardElement(item, 'span', {text:copy});
  }
  if(summary.muscles.length) dashboardElement(host, 'p',{cls:'eh-exercise-muted',text:'Muscles targeted: '+summary.muscles.map(m=>m.muscleName).join(', ')});
  if(extra.length) dashboardElement(host, 'p',{cls:'eh-exercise-muted',text:'Mapped in your catalog but not drawn: '+extra.join(', ')});
  if(summary.unmappedExercises.length) dashboardElement(host, 'p',{cls:'eh-exercise-muted',text:'No muscle mapping for: '+summary.unmappedExercises.join(', ')+'.'});
}
