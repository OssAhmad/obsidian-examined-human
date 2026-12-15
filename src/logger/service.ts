import type { App } from 'obsidian';
import { LoggerService as SharedLoggerService } from './logger-service.ts';
import { VaultDatabaseStorage, requireVaultFile } from './persistence/vault-database.ts';

export * from './logger-service.ts';

/** Keep the plugin constructor and vault file identity checks at the host boundary. */
export class LoggerService extends SharedLoggerService {
  constructor(
    app: App,
    pluginVersion: string,
    backupRetentionLimit: () => number = () => 0,
    firstDayOfWeek: () => number = () => 1,
  ) {
    super(new VaultDatabaseStorage(app.vault, backupRetentionLimit), (path, label) => {
      const file = requireVaultFile(app.vault, path, label);
      return {
        read: () => app.vault.read(file),
        process: change => app.vault.process(file, change),
      };
    }, pluginVersion, firstDayOfWeek);
  }
}
