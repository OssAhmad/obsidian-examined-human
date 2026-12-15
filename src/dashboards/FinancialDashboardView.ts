import { App, Modal, Notice, WorkspaceLeaf } from 'obsidian';
import { DashboardViewBase, formatDashboardAmount, formatDashboardDate } from './DashboardViewBase.ts';
import type { FinancialDashboardServices } from '../plugin-services.ts';
import { openDashboardEntry, renderDashboardCapture } from './contextual-capture.ts';
import { renderFinancialDashboard, type FinancialDisplayMode } from './finance-render.ts';
import type { FinancialAccountRecord, FinancialDashboardQueryResult } from '../read-models/finance.ts';

export const EXAMINED_HUMAN_FINANCIAL_DASHBOARD_VIEW_TYPE = 'examined-human-financial-dashboard';

interface BalanceEntryInput { kind: 'opening' | 'reconciliation'; actualBalance: number; reason: string; }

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

    renderFinancialDashboard(this.contentEl, result, {
      displayMode: this.displayMode, periodLabel: this.periodLabel(),
      onBalance: (account, kind) => { void this.editBalanceEntry(account, kind); },
      onEdit: (date, id) => openDashboardEntry(this.app, this.plugin, date, 'Transactions', { recordId: id }),
    });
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
