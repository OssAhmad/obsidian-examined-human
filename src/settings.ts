import { App, moment, Notice, Platform, PluginSettingTab, Setting } from 'obsidian';
import { DEFAULT_SESSION_COLORS, ENGAGEMENT_TYPES, SESSION_TYPES } from './events.ts';
import { DEFAULT_DAILY_NOTE_NAME_FORMAT, formatDailyNoteRelativePath, normalizeDailyNoteNameFormat } from './forms/daily-note-name.ts';
import { DEFAULT_JOURNAL_FOLDER, normalizeJournalFolder } from './forms/journal-folder.ts';
import { confirmAction } from './ui/ActionConfirmationModal.ts';
import type ExaminedHumanPlugin from './main.ts';
import { SidebarConfigurationModal } from './sidebar/config-modal.ts';
import { ReleaseNotesModal } from './ui/ReleaseNotesModal.ts';
import { isIsoDate } from './domain/date.ts';
import type { DailySnippet } from './daily/snippets.ts';
import { SnippetSettingsModal } from './daily/snippet-ui.ts';
import { generateMcpToken } from './mcp/draft-bridge.ts';

export interface ExaminedHumanSettings {
  databasePath: string;
  journalFolder: string;
  dailyNoteNameFormat: string;
  mealCalorieLimitKcal: number;
  dailyCalorieLimitKcal: number;
  minimumProteinG: number;
  sleepDayBoundaryHour: number;
  firstDayOfWeek: number;
  birthday: string;
  projectionStartHour: number;
  projectionEndHour: number;
  sidebarConfiguration: string;
  dailySnippets: DailySnippet[];
  backupRetentionLimit: number;
  dismissedWarningKeys: string[];
  initialScrollHour: number;
  dayColumnWidth: number;
  mobileDayColumnWidth: number;
  defaultDashboardDays: number;
  valuationUnitLabel: string;
  valuationReferenceUnit: string;
  sessionColors: Record<string, string>;
  milestoneLineColor: string;
  lastSeenReleaseNotes: string;
  mcpDraftBridgeEnabled: boolean;
  mcpDraftBridgePort: number;
  mcpDraftBridgeToken: string;
}

export const DEFAULT_SETTINGS: ExaminedHumanSettings = {
  databasePath: 'EH.db',
  journalFolder: DEFAULT_JOURNAL_FOLDER,
  dailyNoteNameFormat: DEFAULT_DAILY_NOTE_NAME_FORMAT,
  mealCalorieLimitKcal: 0,
  dailyCalorieLimitKcal: 0,
  minimumProteinG: 0,
  sleepDayBoundaryHour: 21,
  firstDayOfWeek: 1,
  birthday: '',
  projectionStartHour: 7,
  projectionEndHour: 22,
  sidebarConfiguration: '',
  dailySnippets: [],
  backupRetentionLimit: 0,
  dismissedWarningKeys: [],
  initialScrollHour: 7,
  dayColumnWidth: 180,
  mobileDayColumnWidth: 160,
  defaultDashboardDays: 14,
  valuationUnitLabel: 'EHM',
  valuationReferenceUnit: 'USD',
  sessionColors: { ...DEFAULT_SESSION_COLORS },
  milestoneLineColor: '',
  lastSeenReleaseNotes: '',
  mcpDraftBridgeEnabled: false,
  mcpDraftBridgePort: 3847,
  mcpDraftBridgeToken: '',
};

type DeclarativeControl =
  | { type: 'toggle'; key: string }
  | { type: 'text'; key: string; placeholder?: string; validate?: (value: string) => string | void }
  | { type: 'number'; key: string; min?: number; max?: number; step?: number; placeholder?: string; validate?: (value: number) => string | void }
  | { type: 'slider'; key: string; min: number; max: number; step: number }
  | { type: 'dropdown'; key: string; options: Record<string, string>; defaultValue?: string }
  | { type: 'color'; key: string };

/**
 * Obsidian 1.13's declarative setting shape. The id/name/description fields
 * also satisfy the settings-search compatibility descriptor in older API
 * typings, while desc/control/items are consumed by Obsidian 1.13+.
 */
interface DeclarativeSettingDefinition {
  [key: string]: unknown;
  id: string;
  name: string;
  description: string;
  desc?: string;
  type?: 'group' | 'page';
  heading?: string;
  items?: DeclarativeSettingDefinition[];
  control?: DeclarativeControl;
  render?: (setting: Setting) => void;
  action?: () => void | Promise<void>;
  searchable?: boolean;
}

function definition(
  id: string,
  name: string,
  description: string,
  details: Omit<DeclarativeSettingDefinition, 'id' | 'name' | 'description' | 'desc'> = {},
): DeclarativeSettingDefinition {
  return { id, name, description, desc: description, ...details };
}

function group(
  id: string,
  heading: string,
  description: string,
  items: DeclarativeSettingDefinition[],
): DeclarativeSettingDefinition {
  return definition(id, heading, description, { type: 'group', heading, items });
}

function page(
  id: string,
  name: string,
  description: string,
  items: DeclarativeSettingDefinition[],
): DeclarativeSettingDefinition {
  return definition(id, name, description, { type: 'page', items });
}

function wholeNumber(minimum: number, maximum?: number): (value: number) => string | void {
  return (value) => {
    if (!Number.isSafeInteger(value) || value < minimum || (maximum != null && value > maximum)) {
      return maximum == null
        ? `Enter a whole number of at least ${minimum}.`
        : `Enter a whole number from ${minimum} through ${maximum}.`;
    }
  };
}

function scalarString(value: unknown, fallback = ''): string {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : fallback;
}

const COLOR_TYPES = [...new Set([...SESSION_TYPES, ...ENGAGEMENT_TYPES])];

export class ExaminedHumanSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: ExaminedHumanPlugin) {
    super(app, plugin);
  }

  /**
   * Obsidian 1.13+ uses these definitions for rendering and global settings
   * search. Older Obsidian versions fall back to display(), which renders this
   * same definition tree so the two interfaces cannot drift apart.
   */
  getSettingDefinitions(): DeclarativeSettingDefinition[] {
    const sleepHours = Object.fromEntries(Array.from({ length: 24 }, (_, hour) => [
      String(hour),
      `${String(hour).padStart(2, '0')}:00`,
    ]));

    return [
      page('general', 'General', 'Database, Journal, assessment, import, and maintenance preferences.', [
        group('general-storage', 'Storage', 'Connect the plugin to its database.', [
          definition(
            'database-path',
            'Database path',
            'Vault-relative path, for example EH.db or data/EH.db. Absolute paths are not supported.',
            { render: (setting: Setting) => this.renderDatabasePath(setting) },
          ),
          definition(
            'journal-folder',
            'Journal folder',
            'Vault-relative destination for the legacy Create Daily Form action. Leave blank to use the vault root.',
            {
              control: {
                type: 'text',
                key: 'journalFolder',
                placeholder: DEFAULT_JOURNAL_FOLDER,
                validate: (value: string) => {
                  try { normalizeJournalFolder(value); } catch (error) {
                    return error instanceof Error ? error.message : String(error);
                  }
                },
              },
            },
          ),
          definition(
            'daily-note-name-format',
            'Daily note naming convention',
            `Pattern used when creating new Daily Forms inside the Journal folder (for example YYYY-MM-DD or YYYY/MM/YYYY-MM-DD). Today: ${formatDailyNoteRelativePath(this.plugin?.settings?.journalFolder ?? DEFAULT_JOURNAL_FOLDER, this.plugin?.settings?.dailyNoteNameFormat ?? DEFAULT_DAILY_NOTE_NAME_FORMAT, moment().format('YYYY-MM-DD'))}.`,
            {
              control: {
                type: 'text',
                key: 'dailyNoteNameFormat',
                placeholder: DEFAULT_DAILY_NOTE_NAME_FORMAT,
                validate: (value: string) => {
                  try { normalizeDailyNoteNameFormat(value); } catch (error) {
                    return error instanceof Error ? error.message : String(error);
                  }
                },
              },
            },
          ),
          definition('first-day-of-week','First day of week','Default for new weekly commitments and week navigation. Existing commitments retain their own setting.',{
            control:{type:'dropdown',key:'firstDayOfWeek',defaultValue:'1',options:{'1':'Monday','2':'Tuesday','3':'Wednesday','4':'Thursday','5':'Friday','6':'Saturday','0':'Sunday'}},
          }),
          definition('birthday','Birthday (optional)','Use YYYY-MM-DD to anchor the 100-year weekly heatmaps to your birth week. Leave blank for a rolling 5,200-week view.',{
            control:{type:'text',key:'birthday',placeholder:'YYYY-MM-DD',validate:(value:string)=>!value.trim()||isIsoDate(value.trim())&&value.trim()<=moment().format('YYYY-MM-DD')?undefined:'Enter a valid past or current date.'},
          }),
          definition('projection-start','Earliest projected start','Automatic commitment blocks will start no earlier than this hour.',{
            control:{type:'number',key:'projectionStartHour',min:0,max:23,step:1,validate:wholeNumber(0,23)},
          }),
          definition('projection-end','Latest projected end','Automatic commitment blocks end by this hour; 24 means midnight.',{
            control:{type:'number',key:'projectionEndHour',min:1,max:24,step:1,validate:wholeNumber(1,24)},
          }),
          definition(
            'backup-retention-limit',
            'Backup retention limit',
            'Number of newest Daily import backups to keep. Use 0 to keep them all. Older backups from other actions are kept separately.',
            {
              control: {
                type: 'number', key: 'backupRetentionLimit', min: 0, step: 1,
                placeholder: '0', validate: wholeNumber(0),
              },
            },
          ),
        ]),
        group('general-assessment', 'Assessment defaults', 'Defaults shared by daily and domain dashboards.', [
          definition(
            'sleep-day-boundary',
            'Sleep day boundary',
            'Sleep from this hour on the previous date up to the same hour on the assessment date counts toward that day.',
            { control: { type: 'dropdown', key: 'sleepDayBoundaryHour', options: sleepHours, defaultValue: '21' } },
          ),
          definition(
            'default-dashboard-period',
            'Default dashboard period',
            'Inclusive days shown when analytical dashboards open. Each dashboard can still switch to all time.',
            {
              control: {
                type: 'number', key: 'defaultDashboardDays', min: 1, max: 3650, step: 1,
                validate: wholeNumber(1, 3650),
              },
            },
          ),
          definition(
            'hidden-dashboard-warnings',
            'Hidden dashboard warnings',
            'Restore non-blocking warning types hidden with “Don’t show again.” Import blockers and confirmations are never hidden.',
            { render: (setting: Setting) => this.renderHiddenWarnings(setting) },
          ),
        ]),
        group('daily-snippet-tools', 'Daily snippets', 'Reusable entry templates for Daily Assessment.', [
          definition('daily-snippets', 'Manage daily snippets', 'Create named Markdown-row templates for Add Snippet in Daily Assessment.', {
            action: () => new SnippetSettingsModal(this.app, this.plugin.settings.dailySnippets, async next => {
              const previous = this.plugin.settings.dailySnippets;
              this.plugin.settings.dailySnippets = next;
              try { await this.plugin.saveSettings(); }
              catch (error) { this.plugin.settings.dailySnippets = previous; throw error; }
            }).open(),
          }),
        ]),
        group('sidebar-configuration','Sidebar','Customize the sidebar only if you want advanced controls.',[
          definition('configure-sidebar','Configure sidebar (YAML)','Validate, preview, reset or copy the sidebar configuration.',{
            action:()=>new SidebarConfigurationModal(this.app,this.plugin).open(),
          }),
        ]),
        group('agent-draft-bridge', 'Agent Draft Bridge (Desktop)', 'Opt-in localhost MCP server (127.0.0.1) so desktop agents can read and save Bulk Edit drafts without touching the database.', [
          definition(
            'mcp-draft-bridge-enabled',
            'Enable MCP draft bridge',
            Platform.isDesktopApp
              ? 'Expose read_daily_draft and save_daily_draft on 127.0.0.1 with Bearer authentication.'
              : 'Available on Obsidian Desktop only.',
            { control: { type: 'toggle', key: 'mcpDraftBridgeEnabled' } },
          ),
          definition(
            'mcp-draft-bridge-port',
            'Localhost port',
            'Loopback port (1024–65535) used when the Desktop MCP bridge is enabled.',
            {
              control: {
                type: 'number', key: 'mcpDraftBridgePort', min: 1024, max: 65535, step: 1,
                placeholder: '3847', validate: wholeNumber(1024, 65535),
              },
            },
          ),
          definition(
            'mcp-draft-bridge-credentials',
            'Bridge endpoint and token',
            'Copy the authenticated MCP client snippet or rotate the Bearer secret.',
            { render: (setting: Setting) => this.renderMcpBridgeCredentials(setting) },
          ),
        ]),
        group('general-tools', 'Tools and maintenance', 'Open administrative tools and maintain the official database schema.', [
          definition('medical-dashboard', 'Open Medical Dashboard', 'Browse imported EH Medical Forms.',
            { action: () => this.plugin.activateMedicalDashboardView() }),
          definition('release-notes', 'What’s new', 'Read the notes for this build.',
            { action: () => new ReleaseNotesModal(this.app).open() }),
          definition(
            'command-center',
            'Open Command Center',
            'Audit canonical data and stage corrections into eligible EH Forms.',
            { action: () => this.plugin.activateCommandCenterView() },
          ),
          definition(
            'schema-upgrade',
            'Update to schema v1',
            'Apply all missing Schema v1 updates, including Medical Forms, with one reviewed database update.',
            { render: (setting: Setting) => this.renderSchemaUpgrade(setting) },
          ),
        ]),
      ]),
      page('nutrition', 'Nutrition', 'Review recorded nutrition observations.', [
        definition(
          'open-nutrition-dashboard',
          'Open Nutrition Dashboard',
          'Review neutral nutritional observations and trends.',
          { action: () => this.plugin.activateNutritionDashboardView() },
        ),
      ]),
      page('financial', 'Financial', 'Configure valuation display and open the financial dashboard.', [
        definition(
          'valuation-display-label',
          'Valuation display label',
          'Label displayed beside total valued assets and liabilities, such as EHM, USD, or Satoshi.',
          { control: { type: 'text', key: 'valuationUnitLabel', placeholder: 'EHM' } },
        ),
        definition(
          'reference-asset-class',
          'Reference asset class',
          'Exact account unit automatically worth one valuation unit. Matching ignores case and extra spaces.',
          { control: { type: 'text', key: 'valuationReferenceUnit', placeholder: 'USD' } },
        ),
        definition(
          'open-financial-dashboard',
          'Open Financial Dashboard',
          'Review accounts, transactions, valuations, and net flow.',
          { action: () => this.plugin.activateFinancialDashboardView() },
        ),
      ]),
      page('styling', 'Styling', 'Configure calendar layout and session colors.', [
        definition('milestone-line-color', 'Milestone timeline color', 'Color for milestone lines, connectors and date markers. Reset to follow your Obsidian theme.', {
          render: (setting: Setting) => this.renderMilestoneColor(setting),
        }),
        group('styling-calendar', 'Calendar layout', 'Choose the opening position and day-column widths.', [
          definition(
            'initial-calendar-hour',
            'Initial hour',
            'Vertical position used when the calendar opens or jumps to today.',
            { control: { type: 'slider', key: 'initialScrollHour', min: 0, max: 23, step: 1 } },
          ),
          definition(
            'desktop-day-width',
            'Desktop day width',
            'Width of each calendar day while scrolling horizontally on desktop.',
            { control: { type: 'slider', key: 'dayColumnWidth', min: 120, max: 280, step: 10 } },
          ),
          definition(
            'mobile-day-width',
            'Mobile day width',
            'Width of each calendar day while scrolling horizontally on mobile.',
            { control: { type: 'slider', key: 'mobileDayColumnWidth', min: 120, max: 280, step: 10 } },
          ),
        ]),
        group(
          'styling-colors',
          'Calendar type colors',
          'A session type controls color when present; otherwise the engagement type is used.',
          COLOR_TYPES.map((type) => definition(
            `color-${type}`,
            `${type} color`,
            `Calendar color for ${type} sessions or engagements.`,
            { render: (setting: Setting) => this.renderSessionColor(setting, type) },
          )),
        ),
      ]),
      page('exercise', 'Exercise', 'Exercise data is resolved from canonical exercise sessions and structured sets.', [
        definition(
          'exercise-session-recognition',
          'Exercise session recognition',
          'Exercise Details attach to the chosen same-day session. If the choice is ambiguous, add | session: #N to the exercise row.',
        ),
        definition(
          'open-exercise-dashboard',
          'Open Exercise Dashboard',
          'Review sessions, exercises, sets, volume, distance, and duration.',
          { action: () => this.plugin.activateExerciseDashboardView() },
        ),
      ]),
    ];
  }

  getControlValue(key: string): unknown {
    if (key === 'sleepDayBoundaryHour' || key === 'firstDayOfWeek') return String(this.plugin.settings[key]);
    return this.plugin.settings[key as keyof ExaminedHumanSettings];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    switch (key as keyof ExaminedHumanSettings) {
      case 'databasePath': this.plugin.settings.databasePath = String(value).trim(); break;
      case 'journalFolder': this.plugin.settings.journalFolder = normalizeJournalFolder(String(value)); break;
      case 'dailyNoteNameFormat': this.plugin.settings.dailyNoteNameFormat = normalizeDailyNoteNameFormat(String(value)); break;
      case 'backupRetentionLimit': this.plugin.settings.backupRetentionLimit = Number(value); break;
      case 'sleepDayBoundaryHour': this.plugin.settings.sleepDayBoundaryHour = Number(value); break;
      case 'firstDayOfWeek': this.plugin.settings.firstDayOfWeek = Number(value); break;
      case 'birthday': {
        const date=String(value).trim();
        if(date&&(!isIsoDate(date)||date>moment().format('YYYY-MM-DD')))throw new Error('Enter a valid birthday in YYYY-MM-DD format.');
        this.plugin.settings.birthday=date;break;
      }
      case 'defaultDashboardDays': this.plugin.settings.defaultDashboardDays = Number(value); break;
      case 'projectionStartHour':
        if(Number(value)>=this.plugin.settings.projectionEndHour)throw new Error('The earliest projected start must precede the latest end.');
        this.plugin.settings.projectionStartHour = Number(value); break;
      case 'projectionEndHour':
        if(Number(value)<=this.plugin.settings.projectionStartHour)throw new Error('The latest projected end must follow the earliest start.');
        this.plugin.settings.projectionEndHour = Number(value); break;
      case 'mealCalorieLimitKcal': this.plugin.settings.mealCalorieLimitKcal = Number(value); break;
      case 'dailyCalorieLimitKcal': this.plugin.settings.dailyCalorieLimitKcal = Number(value); break;
      case 'minimumProteinG': this.plugin.settings.minimumProteinG = Number(value); break;
      case 'valuationUnitLabel':
        this.plugin.settings.valuationUnitLabel = String(value).trim() || DEFAULT_SETTINGS.valuationUnitLabel;
        break;
      case 'valuationReferenceUnit':
        this.plugin.settings.valuationReferenceUnit = String(value).trim() || DEFAULT_SETTINGS.valuationReferenceUnit;
        break;
      case 'initialScrollHour': this.plugin.settings.initialScrollHour = Number(value); break;
      case 'dayColumnWidth': this.plugin.settings.dayColumnWidth = Number(value); break;
      case 'mobileDayColumnWidth': this.plugin.settings.mobileDayColumnWidth = Number(value); break;
      case 'mcpDraftBridgeEnabled':
        this.plugin.settings.mcpDraftBridgeEnabled = Boolean(value);
        if (this.plugin.settings.mcpDraftBridgeEnabled && !this.plugin.settings.mcpDraftBridgeToken.trim()) {
          this.plugin.settings.mcpDraftBridgeToken = generateMcpToken();
        }
        break;
      case 'mcpDraftBridgePort':
        this.plugin.settings.mcpDraftBridgePort = Number(value);
        break;
      default: throw new Error(`Unsupported declarative setting key: ${key}`);
    }
    await this.plugin.saveSettings();
    if (key === 'mcpDraftBridgeEnabled' || key === 'mcpDraftBridgePort') {
      await this.plugin.reconcileMcpBridge().catch(error => {
        new Notice(`MCP draft bridge error: ${error instanceof Error ? error.message : String(error)}`, 8000);
      });
      this.updateDeclarativeOrLegacy();
    }
    if (['sleepDayBoundaryHour', 'firstDayOfWeek', 'birthday', 'projectionStartHour', 'projectionEndHour', 'valuationUnitLabel', 'valuationReferenceUnit', 'dayColumnWidth', 'mobileDayColumnWidth'].includes(key)) {
      await this.plugin.refreshViews();
    }
  }

  display(): void {
    this.containerEl.empty();
    for (const item of this.getSettingDefinitions()) this.renderLegacyDefinition(item);
  }

  private renderLegacyDefinition(item: DeclarativeSettingDefinition): void {
    if (item.type === 'page' || item.type === 'group') {
      new Setting(this.containerEl).setName(item.name).setHeading();
      if (item.description) this.containerEl.createEl('p', { text: item.description, cls: 'setting-item-description' });
      for (const child of item.items ?? []) this.renderLegacyDefinition(child);
      return;
    }

    const setting = new Setting(this.containerEl).setName(item.name).setDesc(item.description);
    if (item.render) {
      item.render(setting);
      return;
    }
    if (item.action) {
      setting.addButton((button) => button.setButtonText(item.name).onClick(() => { void item.action?.(); }));
      return;
    }
    if (item.control) this.renderLegacyControl(setting, item.control);
  }

  private renderLegacyControl(setting: Setting, control: DeclarativeControl): void {
    const current = this.getControlValue(control.key);
    if (control.type === 'toggle') {
      setting.addToggle((toggle) => toggle.setValue(current === true).onChange(async (value) => {
        await this.setControlValue(control.key, value);
      }));
      return;
    }
    if (control.type === 'slider') {
      setting.addSlider((slider) => slider
        .setLimits(control.min, control.max, control.step)
        .setDynamicTooltip()
        .setValue(Number(current))
        .onChange(async (value) => { await this.setControlValue(control.key, value); }));
      return;
    }
    if (control.type === 'dropdown') {
      setting.addDropdown((dropdown) => {
        for (const [value, label] of Object.entries(control.options)) dropdown.addOption(value, label);
        dropdown.setValue(scalarString(current, control.defaultValue ?? ''));
        dropdown.onChange(async (value) => { await this.setControlValue(control.key, value); });
      });
      return;
    }
    if (control.type === 'color') {
      setting.addColorPicker((picker) => picker.setValue(String(current)).onChange(async (value) => {
        await this.setControlValue(control.key, value);
      }));
      return;
    }

    setting.addText((text) => {
      if (control.type === 'number') {
        text.inputEl.type = 'number';
        if (control.min != null) text.inputEl.min = String(control.min);
        if (control.max != null) text.inputEl.max = String(control.max);
        if (control.step != null) text.inputEl.step = String(control.step);
      }
      if (control.placeholder) text.setPlaceholder(control.placeholder);
      text.setValue(scalarString(current));
      text.onChange(async (rawValue) => {
        const value = control.type === 'number' ? Number(rawValue) : rawValue;
        const error = control.validate?.(value as never);
        if (error) return;
        try {
          await this.setControlValue(control.key, value);
        } catch (caught) {
          new Notice(caught instanceof Error ? caught.message : String(caught), 8000);
        }
      });
    });
  }

  private renderDatabasePath(setting: Setting): void {
    setting
      .addText((text) => text
        .setPlaceholder('EH.db')
        .setValue(this.plugin.settings.databasePath)
        .onChange(async (value) => { await this.setControlValue('databasePath', value); }))
      .addButton((button) => button.setButtonText('Test connection').onClick(async () => {
        button.setDisabled(true);
        try {
          const result = await this.plugin.database.inspect(this.plugin.settings.databasePath);
          const range = result.firstDate && result.lastDate ? `${result.firstDate} to ${result.lastDate}` : 'no dated sessions';
          new Notice(`Examined Human database OK: ${result.sessionCount} sessions across ${result.distinctDays} days (${range}).`, 8000);
        } catch (error) {
          new Notice(`Examined Human database error: ${error instanceof Error ? error.message : String(error)}`, 10000);
        } finally { button.setDisabled(false); }
      }))
      .addButton((button) => button.setButtonText('Create Schema v1 database').onClick(async () => {
        button.setDisabled(true);
        try {
          const result = await this.plugin.logger.createDatabase(this.plugin.settings.databasePath);
          new Notice(`Created an Examined Human Data Schema v${result.schemaVersion} database with starter foods and exercises at ${result.databasePath}.`, 9000);
          await this.plugin.refreshViews();
        } catch (error) {
          new Notice(`Examined Human database creation failed: ${error instanceof Error ? error.message : String(error)}`, 10000);
        } finally { button.setDisabled(false); }
      }));
  }

  private renderMcpBridgeCredentials(setting: Setting): void {
    const enabled = this.plugin.settings.mcpDraftBridgeEnabled;
    const port = this.plugin.settings.mcpDraftBridgePort;
    const token = this.plugin.settings.mcpDraftBridgeToken;
    const livePort = this.plugin.mcpBridgePort;
    const masked = token ? `${token.slice(0, 4)}…${token.slice(-4)}` : 'not generated';
    const statusText = !Platform.isDesktopApp
      ? 'Available on Obsidian Desktop only.'
      : enabled
        ? (livePort ? `Listening at http://127.0.0.1:${livePort}/mcp · Token: ${masked}` : `Configured for http://127.0.0.1:${port}/mcp (not running)`)
        : `Disabled · Token: ${masked}`;
    setting.setDesc(statusText);
    setting
      .addButton(button => button
        .setButtonText('Copy MCP config')
        .setDisabled(!Platform.isDesktopApp || !token)
        .onClick(async () => {
          const config = JSON.stringify({
            mcpServers: {
              'examined-human': {
                serverUrl: `http://127.0.0.1:${livePort ?? port}/mcp`,
                headers: {
                  Authorization: `Bearer ${token}`,
                },
              },
            },
          }, null, 2);
          try {
            await navigator.clipboard.writeText(config);
            new Notice('Copied Examined Human MCP config to clipboard.');
          } catch {
            new Notice('Clipboard access unavailable. Check data.json or regenerate token.', 6000);
          }
        }))
      .addButton(button => button
        .setButtonText('Regenerate token')
        .onClick(async () => {
          this.plugin.settings.mcpDraftBridgeToken = generateMcpToken();
          await this.plugin.saveSettings();
          await this.plugin.reconcileMcpBridge().catch(error => {
            new Notice(`MCP draft bridge error: ${error instanceof Error ? error.message : String(error)}`, 8000);
          });
          new Notice('Generated new MCP Bearer token.');
          this.updateDeclarativeOrLegacy();
        }));
  }

  private renderHiddenWarnings(setting: Setting): void {
    const count = this.plugin.settings.dismissedWarningKeys.length;
    setting.setDesc(`${count} warning type${count === 1 ? '' : 's'} currently hidden. Import blockers and safety confirmations cannot be hidden.`);
    setting.addButton((button) => button
      .setButtonText('Show all warnings')
      .setDisabled(count === 0)
      .onClick(async () => {
        this.plugin.settings.dismissedWarningKeys = [];
        await this.plugin.saveSettings();
        await this.plugin.refreshViews();
        this.updateDeclarativeOrLegacy();
      }));
  }

  private renderSessionColor(setting: Setting, type: string): void {
    setting.addColorPicker((picker) => picker
      .setValue(this.plugin.settings.sessionColors[type] ?? DEFAULT_SESSION_COLORS[type])
      .onChange(async (value) => {
        this.plugin.settings.sessionColors[type] = value;
        await this.plugin.saveSettings();
        await this.plugin.refreshViews();
      }));
  }

  private renderMilestoneColor(setting: Setting): void {
    const apply = async (value: string) => {
      this.plugin.settings.milestoneLineColor = value;
      await this.plugin.saveSettings();
      await this.plugin.refreshViews();
    };
    setting.addColorPicker(picker => picker.setValue(this.plugin.settings.milestoneLineColor || '#3da0ff')
      .onChange(value => apply(value)));
    setting.addButton(button => button.setButtonText('Use theme accent').onClick(() => apply('')));
  }

  private renderSchemaUpgrade(setting: Setting): void {
    setting.addButton(button => {
      const databasePath = this.plugin.settings.databasePath;
      const updateState = async () => {
        try {
          const preview = await this.plugin.logger.inspectSchemaV1Upgrade(databasePath);
          if (databasePath !== this.plugin.settings.databasePath) return;
          button.setButtonText(preview.needed ? 'Update to schema v1' : 'Already updated').setDisabled(!preview.needed);
        } catch { button.setButtonText('Update to schema v1').setDisabled(false); }
      };
      button.setButtonText('Update to schema v1').setDisabled(true).onClick(async () => {
        button.setDisabled(true);
        try {
          const preview = await this.plugin.logger.inspectSchemaV1Upgrade(databasePath);
          if (!preview.needed) return;
          const confirmed = await confirmAction(this.app, {
            title: 'Update to schema v1',
            explanation: 'Apply all missing Schema v1 updates, including engagement hierarchy, commitments, streak preferences, Medical Forms, and Daily health.',
            confirmLabel: 'Update to schema v1',
            dryRunOutput: `Current SQLite schema marker: v${preview.currentSchemaVersion}\nTarget official schema marker: v${preview.targetSchemaVersion}\nFood Dictionary needed: ${preview.needsFoodDictionary ? 'yes' : 'already present'}\nFinance foundation needed: ${preview.needsFinanceFoundation ? 'yes' : 'already present'}\nMutable dated budgets needed: ${preview.needsMutableBudgets ? 'yes' : 'already present'}\nValuation history needed: ${preview.needsValuationHistory ? 'yes' : 'already present'}\nOptional canonical session types needed: ${preview.needsOptionalSessionTypes ? 'yes' : 'already present'}\nMedical Forms and Daily health needed: ${preview.needsMedicalFoundation ? 'yes' : 'already present'}\nSingle-owner medical records needed: ${preview.needsSingleOwnerMedical ? 'yes' : 'already present'}\nEngagement hierarchy and commitments needed: ${preview.needsCommitments ? 'yes' : 'already present'}\nCommitment streak preference needed: ${preview.needsStreakPreference ? 'yes' : 'already present'}`,
            warning: 'The upgrade uses a transaction and verifies the updated database. Save an independent copy before upgrading if you need a restore point.',
          });
          if (!confirmed) return;
          const result = await this.plugin.logger.upgradeToOfficialSchemaV1(databasePath, preview.databaseChecksum);
          new Notice(`Updated ${result.databasePath} to schema v1.`, 12_000);
          await this.plugin.refreshViews();
          this.updateDeclarativeOrLegacy();
        } catch (error) {
          new Notice(`Database update was not performed: ${error instanceof Error ? error.message : String(error)}`, 12_000);
        } finally { await updateState(); }
      });
      void updateState();
      return button;
    });
  }

  private updateDeclarativeOrLegacy(): void {
    const update = (this as unknown as PluginSettingTab & { update?: () => void }).update;
    if (typeof update === 'function') update.call(this);
    else this.display();
  }
}
