import { createDashboardPanel, createDashboardMetric, dashboardCells, dashboardElement, dashboardTable,
  formatDashboardAmount, formatDashboardDate, formatDashboardDateLabel, humanizeDashboardCode, renderDashboardLine,
  type DashboardLineRecord } from './dashboard-render.ts';
import type { FinancialAccountRecord, FinancialBalanceHistoryRecord, FinancialDashboardQueryResult,
  FinancialExplorerEngagementRecord } from '../read-models/finance.ts';

export interface FinanceRenderOptions {
  displayMode: FinancialDisplayMode;
  periodLabel: string;
  onBalance?: (account: FinancialAccountRecord, kind: 'opening'|'reconciliation') => void;
  onEdit?: (date: string, id: number) => void;
}

export type FinancialDisplayMode = 'native' | 'valuation';

function sampledBalanceHistory(records: FinancialBalanceHistoryRecord[]): FinancialBalanceHistoryRecord[] {
  if (records.length <= 120) return records;
  const step = records.length <= 730 ? 7 : 30;
  const sampled = [records[0]];
  for (let index = step; index < records.length - 1; index += step) sampled.push(records[index]);
  if (records.length > 1) sampled.push(records[records.length - 1]);
  return sampled;
}

export function renderFinancialDashboard(container: HTMLElement, result: FinancialDashboardQueryResult, options: FinanceRenderOptions): void {
    const panels = dashboardElement(container, 'div', { cls: 'examined-human-domain-panel-grid examined-human-finance-stack' });
    renderValuation(panels, result);
    renderAccountExplorer(panels, result, options);
    renderRecentTransactions(panels, result, options);
}

function renderValuation(container: HTMLElement, result: FinancialDashboardQueryResult): void {
    const valuation = result.valuation;
    const panel = createDashboardPanel(
      container,
      'Valuation',
      `As of ${formatDashboardDate(valuation.asOfDate)} · reference asset class: ${valuation.referenceUnit}`,
      true,
    );
    const grid = dashboardElement(panel, 'div', { cls: 'examined-human-domain-metrics examined-human-finance-summary' });
    createDashboardMetric(grid, `Net worth · ${valuation.label}`, formatDashboardAmount(valuation.netWorth, valuation.label), `${valuation.valuedAccountCount} valued account${valuation.valuedAccountCount === 1 ? '' : 's'}`, valuation.netWorth >= 0 ? 'positive' : 'negative');
    createDashboardMetric(grid, 'Assets', formatDashboardAmount(valuation.assetTotal, valuation.label), 'Positive valued balances', 'positive');
    createDashboardMetric(grid, 'Liabilities', formatDashboardAmount(valuation.liabilityTotal, valuation.label), 'Negative valued balances', 'negative');
    if (valuation.missingAccounts.length === 0) return;
    const missing = dashboardElement(panel, 'details', { cls: 'examined-human-daily-dry-run-details' });
    dashboardElement(missing, 'summary', { text: `${valuation.missingAccounts.length} account${valuation.missingAccounts.length === 1 ? '' : 's'} excluded: missing valuation rate` });
    for (const account of valuation.missingAccounts) {
      dashboardElement(missing, 'div', { text: `${account.accountName} · ${formatDashboardAmount(account.balance, account.unit)}` });
    }
  }

function renderAccountExplorer(container: HTMLElement, result: FinancialDashboardQueryResult, options: FinanceRenderOptions): void {
    const explorer = result.explorer;
    const valued = options.displayMode === 'valuation' || explorer.accountId == null;
    const unit = valued ? result.valuation.label : explorer.nativeCurrency!;
    const balance = valued ? explorer.valuationBalance : explorer.nativeBalance;
    const inflow = valued ? explorer.valuationInflow : explorer.nativeInflow;
    const outflow = valued ? explorer.valuationOutflow : explorer.nativeOutflow;
    const panel = createDashboardPanel(
      container,
      explorer.accountId == null ? 'All accounts' : explorer.accountName,
      `${options.periodLabel} · ${valued ? `valued in ${result.valuation.label}` : `shown in ${unit}`}`,
      true,
    );
    const metrics = dashboardElement(panel, 'div', { cls: 'examined-human-domain-metrics examined-human-finance-explorer-metrics' });
    createDashboardMetric(metrics, 'Balance now', balance == null ? 'Missing valuation rate' : formatDashboardAmount(balance, unit), `As of ${formatDashboardDate(result.endDate)}`, balance == null ? 'warning' : balance >= 0 ? 'positive' : 'negative');
    createDashboardMetric(metrics, 'Inflow', formatDashboardAmount(inflow ?? 0, unit), options.periodLabel, 'positive');
    createDashboardMetric(metrics, 'Outflow', formatDashboardAmount(outflow ?? 0, unit), options.periodLabel, 'negative');

    if (valued && (explorer.missingCurrentValuationAccountCount > 0 || explorer.missingFlowValuationTransactionCount > 0)) {
      dashboardElement(panel, 'div', {
        cls: 'examined-human-domain-warning examined-human-finance-inline-warning',
        text: `${explorer.missingCurrentValuationAccountCount} current account balance${explorer.missingCurrentValuationAccountCount === 1 ? '' : 's'} and ${explorer.missingFlowValuationTransactionCount} period transaction${explorer.missingFlowValuationTransactionCount === 1 ? '' : 's'} are omitted from converted values because no point-in-time valuation rate exists.`,
      });
    }

    const selectedAccount = result.accounts.find((account) => account.accountId === explorer.accountId);
    if (selectedAccount && options.onBalance) {
      const actions = dashboardElement(panel, 'div', { cls: 'examined-human-modal-actions examined-human-finance-account-actions' });
      dashboardElement(actions, 'button', { text: 'Set opening balance' }).addEventListener('click', () => { void options.onBalance?.(selectedAccount, 'opening'); });
      dashboardElement(actions, 'button', { text: 'Reconcile balance' }).addEventListener('click', () => { void options.onBalance?.(selectedAccount, 'reconciliation'); });
    }

    const historySection = dashboardElement(panel, 'div', { cls: 'examined-human-finance-section' });
    dashboardElement(historySection, 'h4', { text: explorer.accountId == null ? 'Net worth over time' : 'Account balance over time' });
    const sampled = sampledBalanceHistory(explorer.balanceHistory);
    const lineRecords: DashboardLineRecord[] = sampled.map((record) => {
      const value = valued ? record.valuationBalance : record.nativeBalance;
      return {
        label: formatDashboardDateLabel(record.date, sampled.length > 120 ? 'MMM YYYY' : 'MMM D'),
        value,
        displayValue: value == null ? 'Missing valuation rate' : formatDashboardAmount(value, unit),
        ariaLabel: formatDashboardDate(record.date),
      };
    });
    renderDashboardLine(historySection, lineRecords, `${explorer.accountName} balance history in ${unit}`);
    if (explorer.balanceHistory.length > sampled.length) {
      dashboardElement(historySection, 'div', { cls: 'examined-human-domain-bar-detail', text: `Exact daily calculations retained; ${explorer.balanceHistory.length} days sampled to ${sampled.length} chart points for readability.` });
    }

    const engagementSection = dashboardElement(panel, 'div', { cls: 'examined-human-finance-section' });
    dashboardElement(engagementSection, 'h4', { text: 'Money by engagement' });
    renderEngagementFlows(engagementSection, explorer.engagements, valued, unit);
  }

function renderEngagementFlows(container: HTMLElement, records: FinancialExplorerEngagementRecord[], valued: boolean, unit: string): void {
    const visible = records.filter((record) => {
      const inflow = valued ? record.valuationInflow : record.nativeInflow ?? 0;
      const outflow = valued ? record.valuationOutflow : record.nativeOutflow ?? 0;
      return inflow !== 0 || outflow !== 0;
    }).slice(0, 16);
    if (visible.length === 0) {
      dashboardElement(container, 'div', { cls: 'examined-human-domain-empty', text: 'No resolved personal cash flow was recorded for this selection.' });
      return;
    }
    const maximum = Math.max(...visible.flatMap((record) => [
      valued ? record.valuationInflow : record.nativeInflow ?? 0,
      valued ? record.valuationOutflow : record.nativeOutflow ?? 0,
    ]), 1);
    const list = dashboardElement(container, 'div', { cls: 'examined-human-finance-engagements' });
    for (const record of visible) {
      const inflow = valued ? record.valuationInflow : record.nativeInflow ?? 0;
      const outflow = valued ? record.valuationOutflow : record.nativeOutflow ?? 0;
      const row = dashboardElement(list, 'div', { cls: 'examined-human-finance-engagement-row' });
      dashboardElement(row, 'div', { cls: 'examined-human-finance-engagement-name', text: record.engagementName });
      const inLine = dashboardElement(row, 'div', { cls: 'examined-human-finance-flow-line is-inflow' });
      dashboardElement(inLine, 'span', { text: 'In' });
      const inTrack = dashboardElement(inLine, 'div', { cls: 'examined-human-finance-flow-track' });
      dashboardElement(inTrack, 'div', { cls: 'examined-human-finance-flow-fill', attr: { style: `width:${(inflow / maximum) * 100}%` } });
      dashboardElement(inLine, 'strong', { text: formatDashboardAmount(inflow, unit) });
      const outLine = dashboardElement(row, 'div', { cls: 'examined-human-finance-flow-line is-outflow' });
      dashboardElement(outLine, 'span', { text: 'Out' });
      const outTrack = dashboardElement(outLine, 'div', { cls: 'examined-human-finance-flow-track' });
      dashboardElement(outTrack, 'div', { cls: 'examined-human-finance-flow-fill', attr: { style: `width:${(outflow / maximum) * 100}%` } });
      dashboardElement(outLine, 'strong', { text: formatDashboardAmount(outflow, unit) });
    }
    if (records.length > visible.length) dashboardElement(container, 'div', { cls: 'examined-human-domain-bar-detail', text: `Showing the 16 most active engagements of ${records.length}.` });
  }

function renderRecentTransactions(container: HTMLElement, result: FinancialDashboardQueryResult, options: FinanceRenderOptions): void {
    const records = result.recentTransactions;
    const selectedAccount = result.accounts.find((account) => account.accountId === result.explorer.accountId);
    const panel = createDashboardPanel(container, selectedAccount ? `${selectedAccount.accountName} activity` : 'Recent transactions',
      selectedAccount ? `${selectedAccount.currency} · newest recorded activity` : 'Newest recorded activity in the selected period', true);
    if (records.length === 0) { dashboardElement(panel, 'div', { cls: 'examined-human-domain-empty', text: 'No transactions were recorded in this period.' }); return; }
    const wrap = dashboardElement(panel, 'div', { cls: 'examined-human-exercise-table-wrap' });
    const table = dashboardTable(wrap, ['Date', 'Account', 'Engagement', 'Description', 'Kind', 'Amount', 'Edit'],
      { cls: 'examined-human-domain-table' });
    const body = dashboardElement(table, 'tbody');
    for (const record of records) {
      const row = dashboardElement(body, 'tr');
      dashboardCells(row, [formatDashboardDate(record.date), record.accountName, record.engagementName ?? 'Unresolved legacy row',
        record.description ?? '—', humanizeDashboardCode(record.kind)]);
      dashboardElement(row, 'td', { cls: record.amount >= 0 ? 'is-positive' : 'is-negative', text: formatDashboardAmount(record.amount, record.currency) });
      if (record.engagementName != null && options.onEdit) {
        dashboardElement(dashboardElement(row, 'td'), 'button', {
          type: 'button', text: 'Edit', attr: { 'aria-label': 'Edit transaction ' + String(record.id) },
        }).addEventListener('click', () => options.onEdit?.(record.date, record.id));
      } else dashboardElement(row, 'td', { text: record.engagementName == null ? 'Legacy' : '-' });

    }
  }
