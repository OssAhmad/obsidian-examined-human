import type { ExerciseMuscleMappingEntry } from '../../src/logger/exercise-muscle-mappings.ts';
import { STARTER_EXERCISES } from '../../src/domain/starter-catalog.ts';
import { MUSCLE_ROLES, muscleRole } from '../../src/domain/muscle-roles.ts';
import { muscleGroupsForName } from '../../src/dashboards/exercise-muscle-map.ts';
import type { Page } from './app.ts';
import { box, button, card, confirm, field, grid, input, muted, select, sheet, suggest, title, warn } from './ui.ts';

const groups = [...new Set(STARTER_EXERCISES.flatMap(e => e.muscles.map(m => m.muscleName)))].sort();

export async function editMuscles(page: Page, initialId?: number) {
  const content = box();
  const dialog = sheet('Edit exercise muscle mappings', content);
  let revision = 0;
  async function load(id: number) {
    const ticket = ++revision;
    content.replaceChildren(muted('Loading muscle mappings…'));
    try {
      const item = await page.db.query('muscles', id);
      if (!content.isConnected || ticket !== revision) return;
      const stored = item.explicit || item.ownMappings.length > 0;
      const rows = box();
      const entries = new Set<() => ExerciseMuscleMappingEntry>();
      function add(entry?: ExerciseMuscleMappingEntry) {
        const name = input(entry?.muscleName);
        const region = input(entry?.bodyRegion ?? '');
        const role = select([['','Choose a role'], ...MUSCLE_ROLES.map(([id,label]):[string,string]=>[id,label])], entry?.role ?? '');
        const read = (): ExerciseMuscleMappingEntry => {
          if (!name.value.trim()) throw new Error('Enter a muscle group or remove the empty row.');
          const selected=muscleRole(role.value);
          if (!selected) throw new Error('Choose a role for ' + name.value + '.');
          return { muscleName:name.value.trim(), bodyRegion:region.value.trim() || null, role:selected };
        };
        const hint = muted('This group will be listed separately because it has no matching shape.');
        const updateHint = () => { hint.hidden = !name.value.trim() || !!muscleGroupsForName(name.value).length; };
        name.oninput = updateHint;
        updateHint();
        const group = card(field('Muscle group',suggest(name,groups)), hint,
          grid(field('Body region',region),field('Role',role)),
          button('Remove group', () => { entries.delete(read); group.remove(); },'quiet'));
        entries.add(read);
        rows.append(group);
        if (!entry) name.focus();
      }
      (stored ? item.ownMappings : item.reference).forEach(add);
      function review(reset: boolean) {
        const mappings = reset ? null : Array.from(entries, read => read());
        const proposed = mappings ?? item.reference;
        const summary = proposed.length
          ? proposed.map(m => m.muscleName + ' · ' + m.role).join('\n')
          : reset ? 'There is no bundled mapping for this exercise.' : 'Disable muscle tracking for this exercise.';
        confirm(reset ? 'Restore bundled defaults?' : 'Save custom mapping?',
          box(title(item.name),muted(summary),muted('This applies to all workouts that use this exercise.')),
          () => page.save({kind:'muscles',edit:{exerciseId:id,mappings}},'Muscles updated for '+item.name), 'Save');
      }
      const reset = button('Use bundled defaults', () => review(true));
      reset.disabled = !stored;
      content.replaceChildren(title(item.name),
        muted(stored ? 'Showing saved mappings. Existing muscle names keep their shared body region.'
          : 'Showing bundled defaults when available. Edit these groups to save a custom mapping.'),
        rows, button('Add muscle group', () => add()), reset, button('Save custom mapping', () => review(false),'primary'));
    } catch (error) {
      if (ticket === revision) content.replaceChildren(warn(String(error)));
    }
  }
  if (initialId !== undefined) return load(initialId);
  content.append(muted('Loading exercises…'));
  try {
    const choices = await page.db.query('muscleChoices');
    if (!dialog.isConnected) return;
    content.replaceChildren();
    if (!choices.length) { content.append(muted('Create an exercise in Command Center first.')); return; }
    const picker = select([['','Choose an exercise'],...choices.map(({id,name}):[string,string]=>[String(id),name])]);
    picker.onchange = () => {
      if (picker.value) void load(Number(picker.value));
      else { revision++; content.replaceChildren(); }
    };
    content.before(field('Exercise',picker));
  } catch (error) { content.replaceChildren(warn(String(error))); }
}
