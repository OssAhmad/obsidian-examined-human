import { App, Modal, Notice, moment, WorkspaceLeaf } from 'obsidian';
import {
  createDashboardPanel,
  createDashboardMetric,
  DashboardViewBase,
  formatDashboardAmount,
  formatDashboardDate,
  humanizeDashboardCode,
  renderDashboardLine,
  type DashboardLineRecord,
} from './DashboardViewBase.ts';
import type { FinancialDashboardServices } from '../plugin-services.ts';
import { openDashboardEntry, renderDashboardCapture } from './contextual-capture.ts';
import type {
  FinancialAccountRecord,
  FinancialBalanceHistoryRecord,
  FinancialDashboardQueryResult,
  FinancialExplorerEngagementRecord,
} from '../read-models/finance.ts';

export const EXAMINED_HUMAN_FINANCIAL_DASHBOARD_VIEW_TYPE = 'examined-human-financial-dashboard';

interface BalanceEntryInput { kind: 'opening' | 'reconciliation'; actualBalance: number; reason: string; }

type FinancialDisplayMode = 'native' | 'valuation';

function sampledBalanceHistory(records: FinancialBalanceHistoryRecord[]): FinancialBalanceHistoryRecord[] {
  if (records.length <= 120) return records;
  const step = records.length <= 730 ? 7 : 30;
  const sampled = [records[0]];
  for (let index = step; index < records.length - 1; index += step) sampled.push(records[index]);
  if (records.length > 1) sampled.push(records[records.length - 1]);
  return sampled;
}

function formattedEntryAmount(value: number): string { return value > 0 ? `+${value}` : String(value); }

function chooseBalanceEntry(app: App, account: FinancialAccountRecord, kind: BalanceEntryInput['kind'], date: string): Promise<BalanceEntryInput | null> {
  return new Promise((resolve) => new BalanceEntryModal(app, account, kind, date, resolve).open());
}

export class FinancialDashboardView extends DashboardViewBase<FinancialDashboardQueryResult, FinancialDashboardServices> {
  private selectedAccountId: number | null = null;
  private displayMode: FinancialDisplayMode = 'valuation';

  constructor(leaf: WorkspaceLeaf, plugin: FinancialDashboardServices) { super(leaf, plugin); }
  getViewType(): string { return EXAMINED_HUMAN_FINANCIAL_DASHBOARD_VIEW_TYPE; }
  getDisplayText(): string { return 'Examined Human — Finance'; }
  getIcon(): string { return 'landmark'; }
  protected dashboardTitle(): string { return 'Finance'; }
  protected loadDashboard(startDate: string | null, endDate: string): Promise<FinancialDashboardQueryResult> {
    return this.plugin.database.financialDashboard(this.plugin.settings.databasePath, startDate, endDate, {
      label: this.plugin.settings.valuationUnitLabel,
      referenceUnit: this.plugin.settings.valuationReferenceUnit,
      selectedAccountId: this.selectedAccountId,
    });
  }

  protected renderDashboard(result: FinancialDashboardQueryResult): void {
    this.selectedAccountId = result.explorer.accountId;
    if (this.selectedAccountId == null) this.displayMode = 'valuation';
    const accounts = [...result.accounts].sort((left, right) => left.accountName.localeCompare(right.accountName));
    this.renderToolbar(`${this.periodLabel()} · Ledger balances through ${formatDashboardDate(result.endDate)}`, (controls) => {
      const accountSelect = controls.createEl('select', { cls: 'dropdown', attr: { 'aria-label': 'Financial account' } });
      accountSelect.createEl('option', { value: 'all', text: 'All accounts' }).selected = this.selectedAccountId == null;
      for (const account of accounts) {
        accountSelect.createEl('option', { value: String(account.accountId), text: account.accountName }).selected = account.accountId === this.selectedAccountId;
      }
      accountSelect.addEventListener('change', () => {
        this.selectedAccountId = accountSelect.value === 'all' ? null : Number(accountSelect.value);
        if (this.selectedAccountId == null) this.displayMode = 'valuation';
        void this.refresh();
      });
      renderDashboardCapture(controls, this.app, this.plugin, {
        noun: 'transaction', actions: [{ section: 'Transactions', label: 'Transaction' }],
        prefill: ['', accounts.find(account => account.accountId === this.selectedAccountId)?.accountName ?? ''],
      });
      const displaySelect = controls.createEl('select', { cls: 'dropdown', attr: { 'aria-label': 'Financial amount display unit' } });
      const nativeOption = displaySelect.createEl('option', {
        value: 'native',
        text: result.explorer.nativeCurrency ? `Native · ${result.explorer.nativeCurrency}` : 'Native units',
      });
      nativeOption.disabled = this.selectedAccountId == null;
      nativeOption.selected = this.displayMode === 'native' && this.selectedAccountId != null;
      displaySelect.createEl('option', { value: 'valuation', text: `Valuation · ${result.valuation.label}` }).selected = this.displayMode === 'valuation';
      displaySelect.addEventListener('change', () => {
        this.displayMode = displaySelect.value === 'native' && this.selectedAccountId != null ? 'native' : 'valuation';
        this.contentEl.empty();
        this.renderDashboard(result);
      });
    });

    const panels = this.contentEl.createDiv({ cls: 'examined-human-domain-panel-grid examined-human-finance-stack' });
    this.renderValuation(panels, result);
    this.renderAccountExplorer(panels, result);
    this.renderRecentTransactions(panels, result);
  }

  private renderValuation(container: HTMLElement, result: FinancialDashboardQueryResult): void {
    const valuation = result.valuation;
    const panel = createDashboardPanel(
      container,
      'Valuation',
      `As of ${formatDashboardDate(valuation.asOfDate)} · reference asset class: ${valuation.referenceUnit}`,
      true,
    );
    const grid = panel.createDiv({ cls: 'examined-human-domain-metrics examined-human-finance-summary' });
    createDashboardMetric(grid, `Net worth · ${valuation.label}`, formatDashboardAmount(valuation.netWorth, valuation.label), `${valuation.valuedAccountCount} valued account${valuation.valuedAccountCount === 1 ? '' : 's'}`, valuation.netWorth >= 0 ? 'positive' : 'negative');
    createDashboardMetric(grid, 'Assets', formatDashboardAmount(valuation.assetTotal, valuation.label), 'Positive valued balances', 'positive');
    createDashboardMetric(grid, 'Liabilities', formatDashboardAmount(valuation.liabilityTotal, valuation.label), 'Negative valued balances', 'negative');
    if (valuation.missingAccounts.length === 0) return;
    const missing = panel.createEl('details', { cls: 'examined-human-daily-dry-run-details' });
    missing.createEl('summary', { text: `${valuation.missingAccounts.length} account${valuation.missingAccounts.length === 1 ? '' : 's'} excluded: missing valuation rate` });
    for (const account of valuation.missingAccounts) {
      missing.createDiv({ text: `${account.accountName} · ${formatDashboardAmount(account.balance, account.unit)}` });
    }
  }

  private renderAccountExplorer(container: HTMLElement, result: FinancialDashboardQueryResult): void {
    const explorer = result.explorer;
    const valued = this.displayMode === 'valuation' || explorer.accountId == null;
    const unit = valued ? result.valuation.label : explorer.nativeCurrency!;
    const balance = valued ? explorer.valuationBalance : explorer.nativeBalance;
    const inflow = valued ? explorer.valuationInflow : explorer.nativeInflow;
    const outflow = valued ? explorer.valuationOutflow : explorer.nativeOutflow;
    const panel = createDashboardPanel(
      container,
      explorer.accountId == null ? 'All accounts' : explorer.accountName,
      `${this.periodLabel()} · ${valued ? `valued in ${result.valuation.label}` : `shown in ${unit}`}`,
      true,
    );
    const metrics = panel.createDiv({ cls: 'examined-human-domain-metrics examined-human-finance-explorer-metrics' });
    createDashboardMetric(metrics, 'Balance now', balance == null ? 'Missing valuation rate' : formatDashboardAmount(balance, unit), `As of ${formatDashboardDate(result.endDate)}`, balance == null ? 'warning' : balance >= 0 ? 'positive' : 'negative');
    createDashboardMetric(metrics, 'Inflow', formatDashboardAmount(inflow ?? 0, unit), this.periodLabel(), 'positive');
    createDashboardMetric(metrics, 'Outflow', formatDashboardAmount(outflow ?? 0, unit), this.periodLabel(), 'negative');

    if (valued && (explorer.missingCurrentValuationAccountCount > 0 || explorer.missingFlowValuationTransactionCount > 0)) {
      panel.createDiv({
        cls: 'examined-human-domain-warning examined-human-finance-inline-warning',
        text: `${explorer.missingCurrentValuationAccountCount} current account balance${explorer.missingCurrentValuationAccountCount === 1 ? '' : 's'} and ${explorer.missingFlowValuationTransactionCount} period transaction${explorer.missingFlowValuationTransactionCount === 1 ? '' : 's'} are omitted from converted values because no point-in-time valuation rate exists.`,
      });
    }

    const selectedAccount = result.accounts.find((account) => account.accountId === explorer.accountId);
    if (selectedAccount) {
      const actions = panel.createDiv({ cls: 'examined-human-modal-actions examined-human-finance-account-actions' });
      actions.createEl('button', { text: 'Set opening balance' }).addEventListener('click', () => { void this.editBalanceEntry(selectedAccount, 'opening'); });
      actions.createEl('button', { text: 'Reconcile balance' }).addEventListener('click', () => { void this.editBalanceEntry(selectedAccount, 'reconciliation'); });
    }

    const historySection = panel.createDiv({ cls: 'examined-human-finance-section' });
    historySection.createEl('h4', { text: explorer.accountId == null ? 'Net worth over time' : 'Account balance over time' });
    const sampled = sampledBalanceHistory(explorer.balanceHistory);
    const lineRecords: DashboardLineRecord[] = sampled.map((record) => {
      const value = valued ? record.valuationBalance : record.nativeBalance;
      return {
        label: moment(record.date, 'YYYY-MM-DD', true).format(sampled.length > 120 ? 'MMM YYYY' : 'MMM D'),
        value,
        displayValue: value == null ? 'Missing valuation rate' : formatDashboardAmount(value, unit),
        ariaLabel: formatDashboardDate(record.date),
      };
    });
    renderDashboardLine(historySection, lineRecords, `${explorer.accountName} balance history in ${unit}`);
    if (explorer.balanceHistory.length > sampled.length) {
      historySection.createDiv({ cls: 'examined-human-domain-bar-detail', text: `Exact daily calculations retained; ${explorer.balanceHistory.length} days sampled to ${sampled.length} chart points for readability.` });
    }

    const engagementSection = panel.createDiv({ cls: 'examined-human-finance-section' });
    engagementSection.createEl('h4', { text: 'Money by engagement' });
    this.renderEngagementFlows(engagementSection, explorer.engagements, valued, unit);
  }

  private renderEngagementFlows(container: HTMLElement, records: FinancialExplorerEngagementRecord[], valued: boolean, unit: string): void {
    const visible = records.filter((record) => {
      const inflow = valued ? record.valuationInflow : record.nativeInflow ?? 0;
      const outflow = valued ? record.valuationOutflow : record.nativeOutflow ?? 0;
      return inflow !== 0 || outflow !== 0;
    }).slice(0, 16);
    if (visible.length === 0) {
      container.createDiv({ cls: 'examined-human-domain-empty', text: 'No resolved personal cash flow was recorded for this selection.' });
      return;
    }
    const maximum = Math.max(...visible.flatMap((record) => [
      valued ? record.valuationInflow : record.nativeInflow ?? 0,
      valued ? record.valuationOutflow : record.nativeOutflow ?? 0,
    ]), 1);
    const list = container.createDiv({ cls: 'examined-human-finance-engagements' });
    for (const record of visible) {
      const inflow = valued ? record.valuationInflow : record.nativeInflow ?? 0;
      const outflow = valued ? record.valuationOutflow : record.nativeOutflow ?? 0;
      const row = list.createDiv({ cls: 'examined-human-finance-engagement-row' });
      row.createDiv({ cls: 'examined-human-finance-engagement-name', text: record.engagementName });
      const inLine = row.createDiv({ cls: 'examined-human-finance-flow-line is-inflow' });
      inLine.createSpan({ text: 'In' });
      const inTrack = inLine.createDiv({ cls: 'examined-human-finance-flow-track' });
      inTrack.createDiv({ cls: 'examined-human-finance-flow-fill', attr: { style: `width:${(inflow / maximum) * 100}%` } });
      inLine.createEl('strong', { text: formatDashboardAmount(inflow, unit) });
      const outLine = row.createDiv({ cls: 'examined-human-finance-flow-line is-outflow' });
      outLine.createSpan({ text: 'Out' });
      const outTrack = outLine.createDiv({ cls: 'examined-human-finance-flow-track' });
      outTrack.createDiv({ cls: 'examined-human-finance-flow-fill', attr: { style: `width:${(outflow / maximum) * 100}%` } });
      outLine.createEl('strong', { text: formatDashboardAmount(outflow, unit) });
    }
    if (records.length > visible.length) container.createDiv({ cls: 'examined-human-domain-bar-detail', text: `Showing the 16 most active engagements of ${records.length}.` });
  }

  private renderRecentTransactions(container: HTMLElement, result: FinancialDashboardQueryResult): void {
    const records = result.recentTransactions;
    const selectedAccount = result.accounts.find((account) => account.accountId === this.selectedAccountId);
    const panel = createDashboardPanel(container, selectedAccount ? `${selectedAccount.accountName} activity` : 'Recent transactions',
      selectedAccount ? `${selectedAccount.currency} · newest recorded activity` : 'Newest recorded activity in the selected period', true);
    if (records.length === 0) { panel.createDiv({ cls: 'examined-human-domain-empty', text: 'No transactions were recorded in this period.' }); return; }
    const wrap = panel.createDiv({ cls: 'examined-human-exercise-table-wrap' });
    const table = wrap.createEl('table', { cls: 'examined-human-domain-table' });
    const head = table.createEl('thead').createEl('tr');
    for (const label of ['Date', 'Account', 'Engagement', 'Description', 'Kind', 'Amount', 'Edit']) head.createEl('th', { text: label });
    const body = table.createEl('tbody');
    for (const record of records) {
      const row = body.createEl('tr');
      row.createEl('td', { text: formatDashboardDate(record.date) }); row.createEl('td', { text: record.accountName });
      row.createEl('td', { text: record.engagementName ?? 'Unresolved legacy row' }); row.createEl('td', { text: record.description ?? '—' });
      row.createEl('td', { text: humanizeDashboardCode(record.kind) });
      row.createEl('td', { cls: record.amount >= 0 ? 'is-positive' : 'is-negative', text: formatDashboardAmount(record.amount, record.currency) });
      if (record.engagementName != null) {
        row.createEl('td').createEl('button', {
          type: 'button', text: 'Edit', attr: { 'aria-label': 'Edit transaction ' + String(record.id) },
        }).addEventListener('click', () => openDashboardEntry(this.app, this.plugin, record.date, 'Transactions', { recordId: record.id }));
      } else row.createEl('td', { text: 'Legacy' });

    }
  }

  private async editBalanceEntry(account: FinancialAccountRecord, kind: BalanceEntryInput['kind']): Promise<void> {
    const asOf = this.result?.endDate ?? this.endDate;
    const entry = await chooseBalanceEntry(this.app, account, kind, asOf); if (!entry) return;
    const amount = kind === 'opening' ? entry.actualBalance : entry.actualBalance - account.balance;
    if (!Number.isFinite(amount)) { new Notice('The balance adjustment is not a finite number.'); return; }
    if (kind === 'reconciliation' && amount === 0) { new Notice('The recorded and observed balances already match.'); return; }
    const marker = kind === 'opening' ? '[EH opening balance]' : '[EH reconciliation]';
    const description = entry.reason ? marker + ' ' + entry.reason : marker;
    openDashboardEntry(this.app, this.plugin, asOf, 'Transactions', {
      prefill: [formattedEntryAmount(amount), account.accountName, 'Finance', description],
    });
  }
}

class BalanceEntryModal extends Modal {
  private actualInput!: HTMLInputElement;
  private reasonInput!: HTMLInputElement;
  constructor(app: App, private account: FinancialAccountRecord, private kind: BalanceEntryInput['kind'], private date: string, private resolveChoice: (entry: BalanceEntryInput | null) => void) { super(app); }
  onOpen(): void {
    const isOpening = this.kind === 'opening';
    this.contentEl.createEl('h2', { text: isOpening ? `Set opening balance — ${this.account.accountName}` : `Reconcile — ${this.account.accountName}` });
    this.contentEl.createEl('p', { text: isOpening ? 'Use this once to establish the account balance before you began logging transactions. Review a marked transaction before saving.' : `Recorded ledger balance: ${formatDashboardAmount(this.account.balance, this.account.currency)}. Enter the balance you actually observe; the difference becomes a marked normal transaction.` });
    this.contentEl.createEl('p', { text: 'Entry date: ' + formatDashboardDate(this.date) });
    this.actualInput = this.contentEl.createEl('input', { type: 'number', attr: { step: 'any', inputmode: 'decimal', 'aria-label': 'Observed account balance' } });
    this.actualInput.placeholder = `Observed balance (${this.account.currency})`;
    this.reasonInput = this.contentEl.createEl('input', { type: 'text', attr: { 'aria-label': 'Optional reconciliation reason' } }); this.reasonInput.placeholder = isOpening ? 'Optional context' : 'Optional reason';
    const actions = this.contentEl.createDiv({ cls: 'modal-button-container' });
    actions.createEl('button', { text: 'Cancel' }).addEventListener('click', () => { this.resolveChoice(null); this.close(); });
    actions.createEl('button', { cls: 'mod-cta', text: 'Review transaction' }).addEventListener('click', () => { const actualBalance = Number(this.actualInput.value); if (!this.actualInput.value.trim() || !Number.isFinite(actualBalance)) { new Notice('Enter a valid observed balance.'); return; } this.resolveChoice({ kind: this.kind, actualBalance, reason: this.reasonInput.value.trim() }); this.close(); });
  }
  onClose(): void { this.resolveChoice(null); this.contentEl.empty(); }
}
