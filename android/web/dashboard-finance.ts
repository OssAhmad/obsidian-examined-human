import type { FinancialAccountRecord } from '../../src/read-models/finance.ts';
import type { Page } from './app.ts';
import { button, dismiss, field, input, muted, report, sheet, toast } from './ui.ts';
import { dashboardElement, formatDashboardAmount, formatDashboardDate } from '../../src/dashboards/dashboard-render.ts';
import { renderFinancialDashboard, type FinancialDisplayMode } from '../../src/dashboards/finance-render.ts';
import { domainDashboardFrame } from './dashboard-frame.ts';
import { capture, openDashboardEntry } from './dashboard-entry.ts';

let selectedAccountId:number|null=null;
let displayMode:FinancialDisplayMode='valuation';

export async function financeDashboard(page:Page):Promise<HTMLElement> {
  const {root,subtitle,controls,content,periodLabel}=domainDashboardFrame(page,'finance');
  let ticket=0;
  async function show(accountId:number|null):Promise<void>{
    const generation=++ticket;
    const result=await page.db.query('finance',accountId);
    if(generation!==ticket)return;
    selectedAccountId=result.explorer.accountId;
    if(selectedAccountId===null)displayMode='valuation';
    subtitle.textContent=periodLabel+' \u00b7 Ledger balances through '+formatDashboardDate(result.endDate);
    controls.replaceChildren();
    const accounts=dashboardElement(controls,'select',{cls:'dropdown',attr:{'aria-label':'Financial account'}});
    dashboardElement(accounts,'option',{value:'all',text:'All accounts'});
    for(const account of [...result.accounts].sort((a,b)=>a.accountName.localeCompare(b.accountName))){
      dashboardElement(accounts,'option',{value:String(account.accountId),text:account.accountName});
    }
    accounts.value=selectedAccountId===null?'all':String(selectedAccountId);
    accounts.addEventListener('change',()=>void show(accounts.value==='all'?null:Number(accounts.value)).catch(report));
    const name=result.accounts.find(account=>account.accountId===selectedAccountId)?.accountName??'';
    controls.append(capture(page,{noun:'transaction',sections:['Transactions'],options:{transaction:['',name,'','']}}));
    const display=dashboardElement(controls,'select',{cls:'dropdown',attr:{'aria-label':'Financial amount display unit'}});
    dashboardElement(display,'option',{value:'native',text:result.explorer.nativeCurrency?'Native \u00b7 '+result.explorer.nativeCurrency:'Native units'}).disabled=selectedAccountId===null;
    dashboardElement(display,'option',{value:'valuation',text:'Valuation \u00b7 '+result.valuation.label});
    display.value=displayMode;
    let visibleRows=24;
    const redraw=()=>{
      content.replaceChildren();
      renderFinancialDashboard(content,{...result,recentTransactions:result.recentTransactions.slice(0,visibleRows)},{displayMode,periodLabel,
        onEdit:(day,id)=>{void openDashboardEntry(page,day,'Transactions',{recordId:id}).catch(report);},
        onBalance:(account,kind)=>openBalanceSheet(page,account,kind,result.endDate),
      });
      if(visibleRows<result.recentTransactions.length) {
        dashboardElement(content,'button',{text:'Show older transactions',type:'button',
          cls:'examined-human-toolbar-button'}).addEventListener('click',()=>{visibleRows+=24;redraw();});
      }
    };
    display.addEventListener('change',()=>{displayMode=display.value==='native'&&selectedAccountId!==null?'native':'valuation';redraw();});
    redraw();
  }
  await show(selectedAccountId);
  return root;
}



function openBalanceSheet(page:Page,account:FinancialAccountRecord,kind:'opening'|'reconciliation',day:string):void {
  const opening=kind==='opening';
  const actual=input('','number','Observed balance');
  actual.step='any';
  const reason=input('','text','Optional reason');
  sheet((opening?'Set opening balance':'Reconcile balance')+' - '+account.accountName,
    muted(opening?'Use this once to establish the account balance. Review the marked draft transaction before saving.':
      'Recorded ledger balance: '+formatDashboardAmount(account.balance,account.currency)+'. The difference becomes a marked draft transaction.'),
    muted('Entry date: '+formatDashboardDate(day)),
    field('Observed balance ('+account.currency+')',actual),field('Reason',reason),
    button('Review transaction',async()=>{
      const observed=Number(actual.value);
      const amount=opening?observed:observed-account.balance;
      if(!actual.value.trim()||!Number.isFinite(observed)||!Number.isFinite(amount)) throw new Error('Enter a valid observed balance.');
      if(!opening&&amount===0){toast('The recorded and observed balances already match.');return;}
      const description=(opening?'[EH opening balance]':'[EH reconciliation]')+(reason.value.trim()?' '+reason.value.trim():'');
      dismiss();
      await openDashboardEntry(page,day,'Transactions',{transaction:[String(amount),account.accountName,'Finance',description]});
    },'primary'));
}
