import { Modal, moment, Notice, type App } from 'obsidian';
import { stageAdminCommands } from './command-staging.ts';
import { validateAppointmentSlot } from './logger/appointments.ts';
import type { CommandServices } from './plugin-services.ts';

export class AppointmentStageModal extends Modal {
  constructor(app: App, private plugin: CommandServices, private engagementName: string) { super(app); }

  onOpen(): void {
    this.setTitle('Stage appointment');
    const form = this.contentEl.createEl('form', { cls: 'eh-commitment-form' });
    form.createEl('p', { text: this.engagementName });
    const today = moment().format('YYYY-MM-DD');
    const field = (label: string, type: 'date' | 'time') => {
      const row = form.createEl('label');
      row.createSpan({ text: label });
      return row.createEl('input', { type });
    };
    const date = field('Appointment date', 'date');
    date.required = true;
    date.min = today;
    date.value = today;
    const start = field('Start time (optional)', 'time');
    const end = field('End time (optional)', 'time');
    const error = form.createDiv({ cls: 'eh-commitment-form-error', attr: { role: 'alert' } });
    const stage = form.createEl('button', { text: 'Choose Daily Form', type: 'submit', cls: 'mod-cta' });
    form.addEventListener('submit', event => {
      event.preventDefault();
      stage.disabled = true;
      error.empty();
      void this.stage(date.value, start.value, end.value, today).catch(problem => {
        error.setText(problem instanceof Error ? problem.message : String(problem));
      }).finally(() => { stage.disabled = false; });
    });
  }

  onClose(): void { this.contentEl.empty(); }

  private async stage(date: string, start: string, end: string, today: string): Promise<void> {
    validateAppointmentSlot(date, start, end);
    if (date < today) throw new Error('Choose today or a future date.');
    if (/[|\r\n]/.test(this.engagementName)) throw new Error('Use an engagement alias that can appear in an Admin Event.');
    const fields = ['APPOINTMENT_CREATE', this.engagementName, date];
    if (start) fields.push(start, end);
    const target = await stageAdminCommands({
      plugin: this.plugin, commands: [fields.join(' | ')], latestTargetDate: date,
    });
    if (target) {
      this.close();
      new Notice('Import the staging Daily Form to put this appointment on the Calendar.');
    }
  }
}
