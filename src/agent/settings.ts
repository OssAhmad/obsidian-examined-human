// The coach's preferences, shared by the Android app and the Obsidian plugin. API keys are never part
// of them: Android keeps keys in the Android Keystore, Obsidian in its keychain or this device's storage.
import { defaultConfig, endpoint, PRESETS, type ProviderConfig } from './providers.ts';

export interface CoachSettings {
  config: ProviderConfig;
  /** Lets the coach answer questions by reading your records (results are sent to the provider). */
  askData: boolean;
  /** Sends your engagement, exercise, account and food names with each conversation. */
  shareNames: boolean;
  /** Lets the coach build charts on the Custom dashboards screen (Android). */
  dashboards: boolean;
}

export const defaultCoachSettings = (): CoachSettings =>
  ({ config: defaultConfig(), askData: true, shareNames: true, dashboards: true });

/** Reads stored preferences, keeping only well-typed fields; anything else falls back to the default. */
export function readCoachSettings(saved: unknown): CoachSettings {
  const fallback = defaultCoachSettings();
  if (!saved || typeof saved !== 'object') return fallback;
  const raw = saved as Record<string, unknown>;
  const stored = raw.config && typeof raw.config === 'object' ? raw.config as Record<string, unknown> : {};
  const preset = typeof stored.preset === 'string' && PRESETS.some(item => item.id === stored.preset) ? stored.preset : fallback.config.preset;
  const base = defaultConfig(preset);
  const text = (value: unknown, otherwise: string) => typeof value === 'string' ? value : otherwise;
  const flag = (value: unknown, otherwise: boolean) => typeof value === 'boolean' ? value : otherwise;
  return {
    config: {
      preset,
      baseUrl: text(stored.baseUrl, base.baseUrl).trim(),
      model: text(stored.model, base.model).trim(),
      fast: flag(stored.fast, base.fast),
      strict: flag(stored.strict, base.strict),
      extra: text(stored.extra, base.extra),
    },
    askData: flag(raw.askData, fallback.askData),
    shareNames: flag(raw.shareNames, fallback.shareNames),
    dashboards: flag(raw.dashboards, fallback.dashboards),
  };
}

/** https://host[:port] that receives the key for this configuration, or '' when the address is unusable. */
export function keyOrigin(config: ProviderConfig): string {
  try {
    const url = new URL(endpoint(config));
    return url.protocol === 'https:' && !url.username && !url.password ? url.origin : '';
  } catch { return ''; }
}

/** Why a pasted key cannot be right, or undefined. Same rule as the Android key dialog. */
export function keyProblem(key: string): string | undefined {
  if (key.length < 8) return 'That key is too short.';
  if (key.length > 4096) return 'That key is too long.';
  // eslint-disable-next-line no-control-regex -- a key with a control character or space was pasted wrongly
  if (/[\s\u0000-\u001f\u007f]/.test(key)) return 'Keys have no spaces or line breaks.';
  return undefined;
}

/** The last characters of a key, so the person can tell keys apart without showing them. */
export const keyHint = (key: string) => key.slice(-4);
