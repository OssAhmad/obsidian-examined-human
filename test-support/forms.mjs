const LABELS = { daily: 'Daily', medical: 'Medical', weekly: 'Weekly', budget: 'Budget' };

export function buildEhForm(kind, { fields = {}, sections = [], lineEnding = '\n' } = {}) {
  if (!Object.hasOwn(LABELS, kind)) throw new Error(`Unknown test form kind: ${kind}`);
  const lines = [`#### EH ${LABELS[kind]} Form`];
  for (const [name, value] of Object.entries(fields)) lines.push(`${name}: ${value}`);
  for (const section of sections) {
    lines.push('', `${'#'.repeat(section.level ?? 5)} ${section.name}`);
    if (section.entries) lines.push('ENTRIES:');
    lines.push(...(section.lines ?? []));
  }
  lines.push('', '#### END');
  return lines.join(lineEnding);
}

export function buildDailyForm(options = {}) {
  const { date = '2026-09-10', ...rest } = options;
  return buildEhForm('daily', { fields: { date }, ...rest });
}
