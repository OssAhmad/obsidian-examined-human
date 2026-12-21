// The coach's preferences and API keys in Obsidian. Both belong to this device: preferences sit in
// Obsidian's local storage (like the MCP bridge settings), and keys, one per https origin, sit in
// Obsidian's keychain (1.11.4 and later, Settings → Keychain) or else this device's Obsidian storage.
// Neither enters the vault, data.json or Obsidian Sync, and a key is read back only for the exact
// origin it was saved for.
import type { App } from 'obsidian';
import { readCoachSettings, type CoachSettings } from '../agent/settings.ts';

const PREFERENCES = 'eh-coach-settings';

export function loadCoachSettings(app: App): CoachSettings {
  const stored: unknown = typeof app.loadLocalStorage === 'function' ? app.loadLocalStorage(PREFERENCES) : null;
  // Obsidian has no Custom dashboards screen; analysis blocks live in notes.
  return { ...readCoachSettings(stored), dashboards: false };
}

export function saveCoachSettings(app: App, value: CoachSettings): void {
  app.saveLocalStorage(PREFERENCES, { config: value.config, askData: value.askData, shareNames: value.shareNames });
}

interface SecretStorage {
  setSecret(id: string, secret: string): void;
  getSecret(id: string): string | null;
}

const LOCAL_PREFIX = 'eh-coach-key:';
/** Keychain ids are lowercase letters, digits and dashes. */
const secretId = (origin: string) => 'examined-human-coach-'
  + origin.replace(/^https:\/\//, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

export class CoachKeys {
  private readonly app: App;

  constructor(app: App) {
    this.app = app;
  }

  private get secrets(): SecretStorage | undefined {
    const store = (this.app as unknown as { secretStorage?: Partial<SecretStorage> }).secretStorage;
    return typeof store?.getSecret === 'function' && typeof store.setSecret === 'function' ? store as SecretStorage : undefined;
  }

  /** Where keys are kept, in words for Settings. */
  get location(): string {
    return this.secrets ? 'Obsidian’s keychain on this device' : 'this device’s Obsidian storage';
  }

  get(origin: string): string | null {
    if (!origin) return null;
    const stored = this.secrets?.getSecret(secretId(origin));
    // The origin is stored with the key, so two addresses that share a keychain id never share a key.
    if (stored && stored.startsWith(origin + '\n')) return stored.slice(origin.length + 1) || null;
    const local: unknown = this.app.loadLocalStorage(LOCAL_PREFIX + origin);
    return typeof local === 'string' && local ? local : null;
  }

  set(origin: string, key: string): void {
    const secrets = this.secrets;
    if (secrets) {
      secrets.setSecret(secretId(origin), origin + '\n' + key);
      this.app.saveLocalStorage(LOCAL_PREFIX + origin, null);
    } else {
      this.app.saveLocalStorage(LOCAL_PREFIX + origin, key);
    }
  }

  remove(origin: string): void {
    try { this.secrets?.setSecret(secretId(origin), ''); } catch { /* nothing was stored */ }
    this.app.saveLocalStorage(LOCAL_PREFIX + origin, null);
  }
}
