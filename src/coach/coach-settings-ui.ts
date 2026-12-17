// The Coach section of the plugin's settings tab. Every change applies at once and belongs to this
// device. The key field never shows a saved key, only its last four characters.
import { Notice, type App, type Setting } from 'obsidian';
import { defaultConfig, presetFor, PRESETS } from '../agent/providers.ts';
import { keyHint, keyOrigin, keyProblem, type CoachSettings } from '../agent/settings.ts';
import { CoachKeys, loadCoachSettings, saveCoachSettings } from './coach-store.ts';

type Flag = 'fast' | 'strict' | 'askData' | 'shareNames';

export class CoachSettingsUi {
  private readonly app: App;
  private readonly keys: CoachKeys;
  private readonly redraw: () => void;

  constructor(app: App, redraw: () => void) {
    this.app = app;
    this.keys = new CoachKeys(app);
    this.redraw = redraw;
  }

  private get value(): CoachSettings { return loadCoachSettings(this.app); }

  private change(edit: (settings: CoachSettings) => void) {
    const next = loadCoachSettings(this.app);
    edit(next);
    saveCoachSettings(this.app, next);
  }

  provider(setting: Setting): void {
    const preset = presetFor(this.value.config.preset);
    if (preset.note) setting.setDesc(preset.note);
    setting.addDropdown(dropdown => {
      for (const item of PRESETS) dropdown.addOption(item.id, item.label);
      dropdown.setValue(preset.id);
      dropdown.onChange(id => {
        // A new provider starts from its own address and model; the key for each address is kept.
        this.change(settings => { settings.config = { ...defaultConfig(id), fast: settings.config.fast }; });
        this.redraw();
      });
    });
  }

  model(setting: Setting): void {
    const preset = presetFor(this.value.config.preset);
    if (preset.models?.length) setting.setDesc(`For example ${preset.models.join(', ')}.`);
    setting.addText(text => text
      .setPlaceholder(preset.model)
      .setValue(this.value.config.model)
      .onChange(value => this.change(settings => { settings.config.model = value.trim(); })));
  }

  address(setting: Setting): void {
    setting.addText(text => {
      text.inputEl.type = 'url';
      text.setPlaceholder(presetFor(this.value.config.preset).baseUrl)
        .setValue(this.value.config.baseUrl)
        .onChange(value => this.change(settings => { settings.config.baseUrl = value.trim(); }));
      // The key line names the address, so it is redrawn once the address is settled.
      text.inputEl.addEventListener('change', () => this.redraw());
    });
  }

  key(setting: Setting): void {
    const config = this.value.config;
    const origin = keyOrigin(config);
    if (!origin) {
      setting.setDesc('Enter an https provider address first. The key is sent to that address and nowhere else.');
      return;
    }
    const host = new URL(origin).host;
    const saved = this.keys.get(origin);
    const page = presetFor(config.preset).keyPage;
    setting.setDesc(saved
      ? `On · The key for ${host} ends in ${keyHint(saved)}. It is kept in ${this.keys.location}, never in the vault or sync.`
      : `Off · No key for ${host} yet.${page ? ` Create one at ${page}` : ''}`);
    let entry = '';
    setting.addText(text => {
      text.inputEl.type = 'password';
      text.inputEl.autocomplete = 'off';
      text.inputEl.spellcheck = false;
      text.setPlaceholder(saved ? 'Paste a new key to replace it' : 'Paste your API key');
      text.onChange(value => { entry = value.trim(); });
    });
    setting.addButton(button => button
      .setButtonText(saved ? 'Replace key' : 'Save key')
      .setCta()
      .onClick(() => {
        const problem = keyProblem(entry);
        if (problem) { new Notice(problem); return; }
        this.keys.set(origin, entry);
        entry = '';
        new Notice(`Saved the key for ${host}.`);
        this.redraw();
      }));
    if (saved) {
      setting.addButton(button => {
        let armed = false;
        button.setButtonText('Remove key').setWarning().onClick(() => {
          if (!armed) {
            armed = true;
            button.setButtonText('Click again to remove');
            window.setTimeout(() => { armed = false; button.setButtonText('Remove key'); }, 4000);
            return;
          }
          this.keys.remove(origin);
          new Notice(`Removed the key for ${host}.`);
          this.redraw();
        });
      });
    }
  }

  /** Strict tool schemas exist only for providers that offer them. */
  hasStrict(): boolean { return !!presetFor(this.value.config.preset).strictUrl; }

  flag(setting: Setting, key: Flag): void {
    const current = key === 'fast' || key === 'strict' ? this.value.config[key] : this.value[key];
    setting.addToggle(toggle => toggle.setValue(current).onChange(value => this.change(settings => {
      if (key === 'fast' || key === 'strict') settings.config[key] = value;
      else settings[key] = value;
    })));
  }

  extra(setting: Setting): void {
    setting.addTextArea(area => {
      area.setPlaceholder('{"temperature": 0}').setValue(this.value.config.extra);
      area.inputEl.rows = 3;
      area.inputEl.spellcheck = false;
      area.onChange(value => {
        const text = value.trim();
        let valid = true;
        if (text) {
          try {
            const parsed: unknown = JSON.parse(text);
            valid = !!parsed && typeof parsed === 'object' && !Array.isArray(parsed);
          } catch { valid = false; }
        }
        area.inputEl.toggleClass('eh-coach-invalid', !valid);
        area.inputEl.setAttribute('aria-invalid', String(!valid));
        if (valid) this.change(settings => { settings.config.extra = text; });
      });
    });
  }
}
