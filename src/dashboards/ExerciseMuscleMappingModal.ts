import { App, Modal, Notice, Setting } from 'obsidian';
import type { ExerciseMuscleMappingEntry } from '../logger/exercise-muscle-mappings.ts';
import type { LoggerService } from '../logger/service.ts';
import type { DashboardServices } from '../plugin-services.ts';
import { MUSCLE_ROLES, muscleRole } from '../domain/muscle-roles.ts';

type Snapshot = Awaited<ReturnType<LoggerService['inspectExerciseMuscleMappings']>>;
interface ExerciseChoice { id: number; name: string }

export class ExerciseMuscleMappingModal extends Modal {
  private databasePath: string;
  private active = false;
  private loadVersion = 0;
  private saving = false;

  constructor(app: App, private plugin: Pick<DashboardServices, 'logger' | 'settings' | 'refreshViews'>,
    private initialExercise?: ExerciseChoice) {
    super(app);
    this.databasePath = plugin.settings.databasePath;
  }

  onOpen(): void {
    this.active = true;
    this.titleEl.setText('Edit exercise muscle mappings');
    const status = this.contentEl.createEl('p', { text: 'Loading exercises…', attr: { role: 'status' } });
    if (this.initialExercise) {
      this.selectExercise(this.initialExercise.id, status);
      return;
    }
    void this.plugin.logger.listExercisesForMuscleEditor(this.databasePath).then(choices => {
      if (!this.active) return;
      if (!choices.length) {
        status.setText('No exercises are defined yet. Create an exercise before editing its muscles.');
        return;
      }
      status.remove();
      const picker = new Setting(this.contentEl).setName('Exercise');
      const detail = this.contentEl.createDiv();
      picker.addDropdown(control => {
        control.addOption('', 'Choose an exercise');
        for (const { id, name } of choices) control.addOption(String(id), name);
        control.onChange(value => {
          if (this.saving) return;
          detail.empty();
          if (value) this.selectExercise(Number(value), detail, detail);
          else this.loadVersion++;
        });
      });
    }).catch((error: unknown) => {
      if (this.active) status.setText(this.describeError(error));
    });
  }

  onClose(): void {
    this.active = false;
    this.loadVersion++;
    this.contentEl.empty();
  }

  private selectExercise(id: number, status: HTMLElement, host = this.contentEl): void {
    const version = ++this.loadVersion;
    status.setText('Loading muscle mappings…');
    void this.plugin.logger.inspectExerciseMuscleMappings(this.databasePath, id).then(snapshot => {
      if (!this.active || version !== this.loadVersion) return;
      if (host === status) status.empty(); else status.remove();
      this.renderEditor(host, id, snapshot);
    }).catch((error: unknown) => {
      if (this.active && version === this.loadVersion) status.setText(this.describeError(error));
    });
  }

  private renderEditor(host: HTMLElement, exerciseId: number, snapshot: Snapshot): void {
    host.createEl('h3', { text: snapshot.name });
    const usesStored = snapshot.explicit || snapshot.ownMappings.length > 0;
    host.createEl('p', {
      text: usesStored
        ? 'Saved mappings take precedence over the bundled reference. Existing muscle names keep their current shared body region.'
        : 'Bundled reference groups are shown when available. Edit them to save a custom mapping for this exercise.',
    });
    const rows = host.createDiv();
    const status = host.createEl('p', { attr: { role: 'status' } });
    const entries = new Set<ExerciseMuscleMappingEntry>();
    const addRow = (entry?: ExerciseMuscleMappingEntry) => {
      const row = { ...(entry ?? { muscleName: '', bodyRegion: null, role: null }) };
      entries.add(row);
      const group = rows.createDiv();
      new Setting(group).setName('Muscle group').addText(control => {
        control.setValue(row.muscleName).onChange(value => { row.muscleName = value; });
      });
      new Setting(group).setName('Body region').setDesc('Optional for new muscle groups.').addText(control => {
        control.setValue(row.bodyRegion ?? '').onChange(value => { row.bodyRegion = value || null; });
      });
      new Setting(group).setName('Role').addDropdown(control => {
        control.addOption('', 'Choose a role');
        for (const [role,label] of MUSCLE_ROLES) control.addOption(role,label);
        control.setValue(row.role ?? '').onChange(value => { row.role = muscleRole(value); });
      }).addButton(control => control.setButtonText('Remove group').onClick(() => {
        entries.delete(row);
        group.remove();
      }));
    };
    (usesStored ? snapshot.ownMappings : snapshot.reference).forEach(addRow);
    new Setting(host).addButton(control => control.setButtonText('Add muscle group').onClick(() => addRow()));
    host.createEl('p', { text: 'Saving an empty list disables muscle tracking for this exercise only.' });
    let resetPending = false;
    const actions = new Setting(host);
    actions.addButton(control => control.setButtonText('Use bundled defaults').onClick(() => {
      if (!usesStored || this.saving) return;
      if (!resetPending) {
        resetPending = true;
        status.setText(snapshot.reference.length
          ? 'This removes your saved mapping and restores the bundled groups.'
          : 'This removes your saved mapping. There is no bundled mapping for this exercise.');
        control.setButtonText('Confirm reset');
        return;
      }
      void save(null);
    }).setDisabled(!usesStored));
    actions.addButton(control => control.setButtonText('Save custom mapping').setCta().onClick(() => {
      void save([...entries].map(entry => ({ ...entry })));
    }));
    const save = async (mappings: readonly ExerciseMuscleMappingEntry[] | null) => {
      if (this.saving || !this.active) return;
      this.saving = true;
      status.setText('Saving muscle mappings…');
      try {
        await this.plugin.logger.saveExerciseMuscleMappings(this.databasePath, { exerciseId, mappings }, snapshot.databaseChecksum);
        new Notice(`Muscle mappings updated for ${snapshot.name}.`);
        this.close();
        void this.plugin.refreshViews().catch((error: unknown) => {
          new Notice(`Muscle mappings were saved, but the views did not refresh. ${this.describeError(error)}`);
        });
      } catch (error) {
        if (this.active) status.setText(this.describeError(error));
      } finally {
        this.saving = false;
      }
    };
  }

  private describeError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
