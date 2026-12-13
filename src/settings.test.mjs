import '../test-support/plugin-module-hooks.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Modal } from '../test-support/obsidian-stub.mjs';
import { DASHBOARDS } from './sidebar/dashboard-navigation.ts';
const { registerPluginViewsAndCommands } = await import('./plugin-registration.ts');
const { ExaminedHumanSettingTab } = await import('./settings.ts');
const { ReleaseNotesModal } = await import('./ui/ReleaseNotesModal.ts');

const flatten = items => items.flatMap(item => [item, ...flatten(item.items ?? [])]);

async function mountSchemaUpdateButton(plugin) {
  const tab = new ExaminedHumanSettingTab({}, plugin);
  tab.updateDeclarativeOrLegacy = () => {};
  const definition = flatten(tab.getSettingDefinitions()).find(item => item.name === 'Update to schema v1');
  const button = {
    setButtonText(value) { this.text = value; return this; },
    setDisabled(value) { this.disabled = value; return this; },
    onClick(callback) { this.click = callback; return this; },
  };
  definition.render({ addButton(callback) { callback(button); } });
  await Promise.resolve();
  await Promise.resolve();
  return button;
}

test('Settings owns schema migration while the command palette opens the Medical Dashboard', () => {
  const definitions=new ExaminedHumanSettingTab({},{}).getSettingDefinitions();
  const all = flatten(definitions);
  assert.ok(all.some(item=>item.name==='Update to schema v1'&&typeof item.render==='function'));
  assert.equal(all.filter(item => item.id.includes('schema-upgrade')).length, 1);
  assert.ok(all.some(item=>item.name==='What’s new'));
  const commands = [];
  const views = new Map();
  registerPluginViewsAndCommands({
    registerView(type, create) { views.set(type, create); },
    addCommand(command) { commands.push(command); },
    addRibbonIcon() {},
  });
  assert.equal(commands.find(({ id }) => id === 'open-medical-dashboard')?.name, 'Medical Dashboard');
  assert.ok(!commands.some(({ id }) => id === 'upgrade-medical-database'));
  assert.ok(DASHBOARDS.every(({ viewType }) => views.has(viewType)));
  assert.equal(new Set(commands.map(({ id }) => id)).size, commands.length);
});

test('settings open directly to their groups, with styling inline and valuation options preserved',()=>{
  const definitions=new ExaminedHumanSettingTab({},{}).getSettingDefinitions();
  assert.equal(definitions[0].id,'general-storage');
  assert.ok(definitions.every(item=>item.type==='group'));
  assert.ok(!definitions.some(item=>['general','nutrition','financial','exercise'].includes(item.id)));
  const styling=definitions.find(item=>item.id==='styling');
  assert.ok(styling.items.some(item=>item.id==='desktop-day-width'));
  assert.ok(styling.items.some(item=>item.id==='mobile-day-width'));
  assert.ok(styling.items.some(item=>item.id==='milestone-line-color'));
  assert.ok(styling.items.some(item=>item.id.startsWith('color-')));
  const assessment=definitions.find(item=>item.id==='general-assessment');
  assert.ok(assessment.items.some(item=>item.control?.key==='valuationUnitLabel'));
  assert.ok(assessment.items.some(item=>item.control?.key==='valuationReferenceUnit'));
});

test('the unified Settings button shows Already updated only when every capability is ready', async () => {
  for (const needed of [true, false]) {
    const plugin = { settings: { databasePath: 'EH.db' }, logger: {
      async inspectSchemaV1Upgrade() { return { needed }; },
    } };
    const button = await mountSchemaUpdateButton(plugin);
    assert.equal(button.text, needed ? 'Update to schema v1' : 'Already updated');
    assert.equal(button.disabled, !needed);
  }
});

test('the single update button passes the reviewed checksum and becomes Already updated after confirmation', async () => {
  let needed = true;
  const applied = [];
  const plugin = { settings: { databasePath: 'EH.db' }, logger: {
    async inspectSchemaV1Upgrade() { return { needed, databaseChecksum: 'reviewed' }; },
    async upgradeToOfficialSchemaV1(...args) { applied.push(args); needed = false; return { databasePath: 'EH.db' }; },
  }, async refreshViews() {} };
  const button = await mountSchemaUpdateButton(plugin);
  const pending = button.click();
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(applied, []);
  Modal.opened.contentEl.all().find(el => el.tag === 'button' && el.textContent === 'Update to schema v1').trigger('click');
  await pending;
  assert.deepEqual(applied, [['EH.db', 'reviewed']]);
  assert.equal(button.text, 'Already updated');
  assert.equal(button.disabled, true);
});
test('release notes show changes and acknowledge only when dismissed',()=>{
  let dismissed=0;const modal=new ReleaseNotesModal({},()=>{dismissed++;});modal.open();
  assert.match(modal.contentEl.text(),/Medical Dashboard/);assert.match(modal.contentEl.text(),/Settings/);assert.match(modal.contentEl.text(),/Agent Draft Bridge/);assert.match(modal.contentEl.text(),/Bulk Edit/);assert.doesNotMatch(modal.contentEl.text(),/0\.9\.9/);
  assert.equal(dismissed,0);modal.close();assert.equal(dismissed,1);
});
