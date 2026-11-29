export type EhFormKind = 'daily' | 'weekly' | 'budget' | 'medical';

export interface EhFormBlock {
  kind: EhFormKind;
  headingStart: number;
  bodyStart: number;
  endStart: number;
  endEnd: number;
  text: string;
  body: string;
}

export interface FormSection {
  name: string;
  headingStart: number;
  contentStart: number;
  contentEnd: number;
  content: string;
}

const FORM_LABELS: Record<EhFormKind, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  budget: 'Budget',
  medical: 'Medical',
};

const ANY_FORM_HEADING = /^####[ \t]+EH[ \t]+(Daily|Weekly|Budget|Medical)[ \t]+Form[ \t]*$/gmi;

function blockFromHeading(sourceText: string, kind: EhFormKind, heading: RegExpExecArray): EhFormBlock {
  const bodyStart = (heading.index ?? 0) + heading[0].length;
  const afterHeading = sourceText.slice(bodyStart);
  const end = /^####[ \t]+END[ \t]*$/mi.exec(afterHeading);
  if (!end || end.index == null) {
    throw new Error(`The EH ${FORM_LABELS[kind]} Form has no matching #### END marker.`);
  }
  const endStart = bodyStart + end.index;
  const endEnd = endStart + end[0].length;
  return {
    kind,
    headingStart: heading.index ?? 0,
    bodyStart,
    endStart,
    endEnd,
    text: sourceText.slice(heading.index ?? 0, endEnd),
    body: sourceText.slice(bodyStart, endStart),
  };
}

export function lineEndingFor(text: string): '\r\n' | '\n' {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

export function findEhForm(sourceText: string, kind: EhFormKind): EhFormBlock | null {
  const heading = new RegExp(`^####[ \\t]+EH[ \\t]+${FORM_LABELS[kind]}[ \\t]+Form[ \\t]*$`, 'mi').exec(sourceText);
  if (!heading || heading.index == null) return null;
  return blockFromHeading(sourceText, kind, heading);
}

export function findAllEhForms(sourceText: string, kinds?: readonly EhFormKind[]): EhFormBlock[] {
  const forms: EhFormBlock[] = [];
  ANY_FORM_HEADING.lastIndex = 0;
  let heading: RegExpExecArray | null;
  while ((heading = ANY_FORM_HEADING.exec(sourceText)) != null) {
    const kind = heading[1].toLowerCase() as EhFormKind;
    if(kinds&&!kinds.includes(kind))continue;
    const form = blockFromHeading(sourceText, kind, heading);
    forms.push(form);
    ANY_FORM_HEADING.lastIndex = form.endEnd;
  }
  return forms;
}

export function requireEhForm(
  sourceText: string,
  kind: EhFormKind,
  missingHeadingMessage?: string,
  missingEndMessage?: string,
): EhFormBlock {
  try {
    const form = findEhForm(sourceText, kind);
    if (form) return form;
  } catch (error) {
    if (missingEndMessage && error instanceof Error && error.message.includes('no matching #### END')) {
      throw new Error(missingEndMessage);
    }
    throw error;
  }
  throw new Error(missingHeadingMessage ?? `The note does not contain an EH ${FORM_LABELS[kind]} Form heading.`);
}

export function formSections(body: string, level = 5): Map<string, FormSection> {
  const headings = [...body.matchAll(new RegExp(`^#{${level}}(?!#)[ \\t]+(.+?)[ \\t]*$`, 'gm'))];
  const sections = new Map<string, FormSection>();
  headings.forEach((heading, index) => {
    const headingStart = heading.index ?? 0;
    const contentStart = headingStart + heading[0].length;
    const contentEnd = index + 1 < headings.length ? headings[index + 1].index ?? body.length : body.length;
    const name = heading[1].trim();
    sections.set(name.toLowerCase(), {
      name,
      headingStart,
      contentStart,
      contentEnd,
      content: body.slice(contentStart, contentEnd),
    });
  });
  return sections;
}

/** Resolve current grouped Daily sections and older flat forms to the same
 * leaf names, keeping absolute offsets for safe note staging. */
export function dailyFormSections(body: string, reviewErrors?: string[]): Map<string, FormSection> {
  const roots = formSections(body);
  const reject = (message: string): void => {
    if (!reviewErrors) throw new Error(message);
    reviewErrors.push(message);
  };
  const headings = [...body.matchAll(/^#####(?!#)[ \t]+(.+?)[ \t]*$/gm)].map(h => h[1].trim().toLowerCase());
  const repeated = (names: string[]): Set<string> => {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const name of names) {
      if (seen.has(name)) duplicates.add(name);
      seen.add(name);
    }
    return duplicates;
  };
  const duplicateRoots = repeated(headings);
  if (duplicateRoots.size > 0) reject('Daily Form has duplicate sections. Keep each section once.');
  for (const name of duplicateRoots) roots.delete(name);
  const result = new Map(roots);
  const groups = { medical: ['medication', 'symptoms'], financial: ['transactions', 'valuation rates'] };
  for (const [name, allowed] of Object.entries(groups)) {
    const parent = roots.get(name);
    if (!parent) continue;
    const childHeadings = [...parent.content.matchAll(/^######(?!#)[ \t]+(.+?)[ \t]*$/gm)].map(h => h[1].trim().toLowerCase());
    const duplicateChildren = repeated(childHeadings);
    if (duplicateChildren.size > 0) reject(`${parent.name} has duplicate subsections.`);
    const preface = parent.content.split(/^######(?!#)[ \t]+/m)[0];
    if (findEntriesMarker(preface)) reject(`${parent.name} entries belong under its named subsections, not the parent heading.`);
    for (const [key, child] of formSections(parent.content, 6)) {
      if (!allowed.includes(key)) {
        reject(`Unknown ${parent.name} subsection '${child.name}'.`);
        continue;
      }
      if (result.has(key)) {
        reject(`Duplicate Daily section '${child.name}': use either the grouped subsection or its older flat heading.`);
        result.delete(key);
        continue;
      }
      if (duplicateRoots.has(key) || duplicateChildren.has(key)) continue;
      result.set(key, { ...child, headingStart: child.headingStart + parent.contentStart,
        contentStart: child.contentStart + parent.contentStart, contentEnd: child.contentEnd + parent.contentStart });
    }
  }
  return result;
}

export function findDailyFormSection(formText: string, name: string): FormSection | null {
  return dailyFormSections(formText).get(name.trim().toLowerCase()) ?? null;
}

export function findFormSection(formText: string, name: string): FormSection | null {
  return formSections(formText).get(name.trim().toLowerCase()) ?? null;
}

export function findEntriesMarker(sectionText: string): { start: number; end: number } | null {
  const marker = /^ENTRIES:[ \t]*$/mi.exec(sectionText);
  if (!marker || marker.index == null) return null;
  return { start: marker.index, end: marker.index + marker[0].length };
}

export function entryLines(sectionText: string): string[] {
  const marker = findEntriesMarker(sectionText);
  if (!marker) return [];
  return sectionText.slice(marker.end).split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}
