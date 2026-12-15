
import { DASHBOARDS, opensDashboardInNewTab, type DashboardViewType } from './dashboard-navigation.ts';
import { DASHBOARD_COLORS } from '../events.ts';
import { parseSidebarConfiguration, type SidebarBlock } from './config.ts';

export function sidebarEl<K extends keyof HTMLElementTagNameMap>(
  host: HTMLElement, tag: K, cls = '', text?: string,
): HTMLElementTagNameMap[K] {
  // This renderer also runs in Android WebView without Obsidian DOM extensions.
  const node = host.ownerDocument.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  host.append(node);
  return node;
}

interface SidebarOptions {
  configuration: string;
  today: string;
  firstDay: number;
  icon: (host: HTMLElement, icon: string) => void;
  active: () => string | undefined;
  navigate: (type: DashboardViewType, newTab: boolean) => void;
  newTabs?: boolean;
  refresh: (button: HTMLButtonElement) => void;
  loadFold: (key: string) => boolean | undefined;
  saveFold: (key: string, open: boolean) => void;
  renderBlock: (host: HTMLElement, block: Exclude<SidebarBlock,{type:'navigation'}>, alive: () => boolean) => Promise<void>;
}

export function mountSidebar(host: HTMLElement, options: SidebarOptions) {
  let active = true;
  const folds = new Map<string,{fold:HTMLDetailsElement; saved:boolean}>();
  const saveFoldState = () => {
    if(!active)return;
    for(const [key,item] of folds){
      if(item.saved===item.fold.open)continue;
      options.saveFold(key,item.fold.open);
      item.saved=item.fold.open;
    }
  };
  const retainFold = (fold:HTMLDetailsElement,key:string,defaultOpen:boolean,onOpen?:()=>void) => {
    fold.open=options.loadFold(key)??defaultOpen;
    folds.set(key,{fold,saved:fold.open});
    fold.addEventListener('toggle',()=>{
      if(!active)return;
      saveFoldState();
      if(fold.open)onOpen?.();
    });
  };
  const buttons: Array<[string, HTMLButtonElement]> = [];
  const updateActive = () => {
    const current = options.active();
    for (const [type, button] of buttons) {
      button.className = current === type ? 'eh-navigation-dashboard is-active' : 'eh-navigation-dashboard';
      if (current === type) button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    }
  };
  const nav = (el: HTMLElement) => {
    el.className += ' eh-navigation-list';
    for (const item of DASHBOARDS) {
      const row = sidebarEl(el,'div','eh-navigation-row');
      row.style.setProperty('--eh-dashboard-color', DASHBOARD_COLORS[item.color]);
      const button = sidebarEl(row,'button','eh-navigation-dashboard');
      button.type='button'; button.title=item.label;
      options.icon(sidebarEl(button,'span','eh-navigation-icon'),item.icon);
      sidebarEl(button,'span','eh-navigation-label',item.label);
      button.addEventListener('click',event=>options.navigate(item.viewType, !!options.newTabs && opensDashboardInNewTab(event)));
      buttons.push([item.viewType,button]);
      if (options.newTabs) {
        button.addEventListener('auxclick',event=>{if(event.button===1){event.preventDefault();options.navigate(item.viewType,true);}});
        const extra=sidebarEl(row,'button','eh-navigation-new-tab');
        extra.type = 'button'; extra.setAttribute('aria-label','Open '+item.label+' in a new tab');
        options.icon(extra,'arrow-up-right');
        extra.addEventListener('click',()=>options.navigate(item.viewType,true));
      }
    }
    updateActive();
  };
  host.replaceChildren();
  if(!host.className.split(/\s+/).includes('examined-human-dashboard-sidebar'))host.className += ' examined-human-dashboard-sidebar';
  const header=sidebarEl(host,'div','eh-navigation-header');
  options.icon(sidebarEl(header,'span','eh-navigation-emblem'),'examined-human-stoa');
  sidebarEl(header,'h2','','Examined Human');
  const refresh=sidebarEl(header,'button','clickable-icon eh-navigation-refresh');
  refresh.type='button';refresh.setAttribute('aria-label','Refresh all EH dashboards');
  options.icon(refresh,'refresh-cw');options.refresh(refresh);
  let sections;
  try { sections=parseSidebarConfiguration(options.configuration,options.today,options.firstDay); }
  catch(error) {
    sidebarEl(header,'div','eh-inline-status','Invalid sidebar configuration: '+String(error));
    sections=parseSidebarConfiguration('',options.today,options.firstDay);
  }
  const jobs: Promise<void>[] = [];
  let hasNavigation=false;
  for(const section of sections) {
    hasNavigation ||= section.blocks.some(b=>b.type==='navigation');
    const fold=section.bare?null:sidebarEl(host,'details','eh-dashboard-fold');
    if(fold)sidebarEl(fold,'summary','',section.title);
    const content=sidebarEl(fold??host,'div',fold?'eh-sidebar-section':'eh-sidebar-section eh-sidebar-life');
    let mounted=false;
    const mount=async()=>{
      if(mounted||!active)return;mounted=true;
      for(const block of section.blocks) {
        if(!active)return;
        const el=sidebarEl(content,'div','eh-sidebar-block');
        if(block.type==='navigation'){nav(el);continue;}
        try {await options.renderBlock(el,block,()=>active);}
        catch(error){if(active)sidebarEl(el,'div','eh-inline-status',String(error));}
      }
    };
    if(fold){
      const key='eh-sidebar-fold:'+section.id;
      retainFold(fold,key,!section.collapsed,()=>{void mount();});
    }else sidebarEl(content,'h4','',section.title);
    if(!fold||fold.open||section.blocks.every(b=>b.type==='navigation'))jobs.push(mount());
  }
  if(!hasNavigation){
    const fold=sidebarEl(host,'details','eh-dashboard-fold');
    sidebarEl(fold,'summary','','Dashboards');nav(fold);
    retainFold(fold,'eh-sidebar-fold-fallback:dashboards',false);
  }
  return {ready:Promise.all(jobs).then(()=>{}),updateActive,saveFoldState,dispose:()=>{saveFoldState();active=false;folds.clear();buttons.length=0;}};
}
