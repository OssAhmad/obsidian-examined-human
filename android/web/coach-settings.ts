// Settings → Coach: the only place the coach is set up. It stays off until an API key is added; the key
// itself is typed into a native dialog and never reaches this page. Every change applies at once.
import { askForKey, coachSettings, forgetKey, keyOrigin, saveCoachSettings, savedKeys, type CoachAgent, type CoachSettings } from './agent-host.ts';
import { PRESETS, presetFor } from '../../src/agent/providers.ts';
import { area, button, card, confirm, el, field, fold, input, muted, row, select, small, title, toast } from './ui.ts';

const checkbox = (on: boolean) => { const node = input('', 'checkbox'); node.checked = on; return node; };
const option = (node: HTMLInputElement, text: string, hint?: string) =>
  el('div', 'coach-option', el('label', 'check', node, text), hint ? small(hint) : null);
const hostName = (origin: string) => origin.replace(/^https:\/\//, '');

export function coachSettingsCard(coach: CoachAgent): HTMLElement {
  const saved = coachSettings();
  const provider = select(PRESETS.map((preset): [string, string] => [preset.id, preset.label]), saved.config.preset);
  const model = input(saved.config.model);
  const models = el('datalist');
  models.id = 'eh-coach-models';
  model.setAttribute('list', models.id);
  model.spellcheck = false;
  const address = input(saved.config.baseUrl, 'url');
  address.spellcheck = false;
  const fast = checkbox(saved.config.fast), strict = checkbox(saved.config.strict);
  const askData = checkbox(saved.askData), shareNames = checkbox(saved.shareNames), dashboards = checkbox(saved.dashboards);
  const extra = area(saved.config.extra, 3);
  const about = muted(''), keyPage = small(''), keyLine = el('p', 'coach-key-line');
  const problem = el('p', 'warn');
  problem.hidden = true;
  problem.setAttribute('role', 'alert');
  const strictOption = option(strict, 'Strict tool schemas', 'DeepSeek checks every tool call against its schema (beta).');
  let keys: Record<string, string> = {};

  const form = (): CoachSettings => ({
    config: { preset: provider.value, baseUrl: address.value.trim(), model: model.value.trim(), fast: fast.checked, strict: strict.checked, extra: extra.value.trim() },
    askData: askData.checked, shareNames: shareNames.checked, dashboards: dashboards.checked,
  });
  const validate = (next: CoachSettings) => {
    if (!next.config.model) return 'Enter a model name.';
    if (!keyOrigin(next.config)) return 'Enter an https address for the provider.';
    if (next.config.extra) {
      try {
        const value: unknown = JSON.parse(next.config.extra);
        if (!value || typeof value !== 'object' || Array.isArray(value)) return 'Extra request fields must be a JSON object.';
      } catch { return 'Extra request fields must be valid JSON.'; }
    }
    return '';
  };

  const addKey = button('Add API key', async () => {
    if (!persist()) return;
    keys = await askForKey(form().config);
    coach.setKeys(keys);
    paint();
    toast('Key saved. The coach is on.', 'done');
  }, 'primary');
  const replaceKey = button('Replace key', async () => {
    if (!persist()) return;
    keys = await askForKey(form().config);
    coach.setKeys(keys);
    paint();
    toast('Key replaced', 'done');
  });
  const removeKey = button('Remove key', () => {
    const origin = keyOrigin(form().config);
    confirm('Remove the API key?', muted(`The coach stops sending messages to ${hostName(origin)} until you add a key again. Local commands such as “open finance” still work.`), async () => {
      keys = await forgetKey(origin);
      coach.setKeys(keys);
      paint();
      toast('Key removed');
    }, 'Remove key', true);
  }, 'quiet');

  function paint() {
    const preset = presetFor(provider.value);
    about.textContent = preset.note;
    keyPage.textContent = preset.keyPage ? 'Create a key at ' + preset.keyPage : 'Use the key your server expects.';
    models.replaceChildren(...preset.models.map(name => new Option(name, name)));
    strictOption.hidden = !preset.strictUrl;
    const origin = keyOrigin(form().config);
    const hint = origin ? keys[origin] : undefined;
    keyLine.textContent = !origin ? 'Enter the provider’s https address to add a key.'
      : hint !== undefined ? `On · Key for ${hostName(origin)} ends in ${hint}.`
        : `Off · No key for ${hostName(origin)} yet.`;
    addKey.hidden = !origin || hint !== undefined;
    replaceKey.hidden = removeKey.hidden = hint === undefined;
  }
  function persist() {
    const next = form();
    const error = validate(next);
    problem.textContent = error;
    problem.hidden = !error;
    if (!error) saveCoachSettings(next);
    paint();
    return !error;
  }

  provider.addEventListener('change', () => {
    const preset = presetFor(provider.value);
    model.value = preset.model;
    address.value = preset.baseUrl;
    strict.checked = false;
    persist();
  });
  for (const node of [model, address, extra, fast, strict, askData, shareNames, dashboards]) node.addEventListener('change', () => { persist(); });
  void savedKeys().then(value => { keys = value; coach.setKeys(value); paint(); })
    .catch(() => { keyLine.textContent = 'Saved keys could not be read. Add the key again.'; });
  paint();

  const node = card(title('Coach'),
    muted('Type to the coach to log sessions, sets, meals, money and health, to open screens, or to build dashboards. It is off until you add an API key for a provider.'),
    field('Provider', provider), about,
    field('Model', model), models,
    field('Provider address', address),
    keyLine, row(addKey, replaceKey, removeKey), keyPage,
    option(fast, 'Fast replies', 'Turns the model’s reasoning off or low. Recommended.'),
    strictOption,
    option(askData, 'Let the coach read my records', 'It answers questions with read-only queries. Query results are sent to the provider.'),
    option(shareNames, 'Send my catalog names', 'Engagement, exercise, account and food names go with each conversation, so the coach picks the right one.'),
    option(dashboards, 'Let the coach build Custom dashboards'),
    fold('Advanced', field('Extra request fields (JSON)', extra)),
    problem,
    small('What you type, the entries the coach reads to do it, and what you allow above are sent to the provider you choose. The key is encrypted by Android, kept on this phone and sent only to that provider’s address. The coach saves to drafts; only you validate a day.'));
  node.id = 'eh-coach-settings';
  return node;
}
