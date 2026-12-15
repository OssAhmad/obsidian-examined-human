import { appendElement } from './portable-dom.ts';

export interface HierarchyNode<Id extends string | number> {
  id: Id;
  parentId: Id | null;
  label: string;
}

export function hierarchyForest<Id extends string | number>(input: readonly HierarchyNode<Id>[]) {
  const nodes = new Map<Id, HierarchyNode<Id>>();
  for (const node of input) if (!nodes.has(node.id)) nodes.set(node.id, node);

  const parents = new Map<Id, Id>();
  for (const node of nodes.values()) {
    if (node.parentId !== null && nodes.has(node.parentId)) parents.set(node.id, node.parentId);
  }
  // Recover from malformed canonical data without looping or suppressing whole subtrees.
  // Drop one parent edge per cycle; explicit analytic tree specs still validate their data.
  const visited = new Set<Id>();
  for (const node of nodes.values()) {
    const path = new Set<Id>();
    let cursor: Id | undefined = node.id;
    while (cursor !== undefined && !visited.has(cursor)) {
      if (path.has(cursor)) {
        parents.delete(cursor);
        break;
      }
      path.add(cursor);
      cursor = parents.get(cursor);
    }
    for (const id of path) visited.add(id);
  }

  const children = new Map<Id, HierarchyNode<Id>[]>();
  const roots: HierarchyNode<Id>[] = [];
  for (const node of nodes.values()) {
    const parent = parents.get(node.id);
    if (parent === undefined) roots.push(node);
    else {
      const siblings = children.get(parent) ?? [];
      siblings.push(node);
      children.set(parent, siblings);
    }
  }
  return {
    roots,
    children: (id: Id): readonly HierarchyNode<Id>[] => children.get(id) ?? [],
    ancestors(id: Id) {
      const trail: HierarchyNode<Id>[] = [];
      for (let cursor = parents.get(id); cursor !== undefined; cursor = parents.get(cursor)) {
        const node = nodes.get(cursor);
        if (node) trail.push(node);
      }
      return trail.reverse();
    },
  };
}

export function renderHierarchyTree<Id extends string | number>(
  parent: HTMLElement,
  nodes: readonly HierarchyNode<Id>[],
  options: {
    rootId?: Id;
    navigate?: (node: HierarchyNode<Id>) => void;
    color?: (id: Id) => string | null | undefined;
  } = {},
): void {
  const forest = hierarchyForest(nodes);
  const label = (host: HTMLElement, node: HierarchyNode<Id>) => {
    if (!options.navigate) { appendElement(host, 'span', { text: node.label }); return; }
    const button = appendElement(host, 'button', { cls: 'eh-text-control eh-hierarchy-link', text: node.label });
    const color = options.color?.(node.id);
    if (color) button.style.color = color;
    button.addEventListener('click', event => { event.stopPropagation(); options.navigate?.(node); });
  };
  if (options.rootId !== undefined) {
    const trail = appendElement(parent, 'div', { cls: 'eh-hierarchy-trail' });
    for (const ancestor of forest.ancestors(options.rootId)) {
      label(trail, ancestor);
      appendElement(trail, 'span', { text: '›', attr: { 'aria-hidden': 'true' } });
    }
    const selected = nodes.find(node => node.id === options.rootId);
    if (selected) appendElement(trail, 'strong', { text: selected.label, attr: { 'aria-current': 'true' } });
  }
  const render = (host: HTMLElement, branch: readonly HierarchyNode<Id>[], depth: number) => {
    for (const node of branch) {
      const children = forest.children(node.id);
      const cls = depth < 10 ? 'eh-tree-branch' : undefined;
      const row = children.length
        ? appendElement(host, 'details', { cls })
        : appendElement(host, 'div', { cls });
      if (row.tagName !== 'DETAILS') { label(row, node); continue; }
      const details = row as HTMLDetailsElement;
      label(appendElement(details, 'summary'), node);
      details.addEventListener('toggle', () => {
        if (!details.open || details.dataset.loaded) return;
        // Bound indentation on narrow panes without dropping deep descendants.
        render(appendElement(details, 'div'), children, depth + 1);
        details.dataset.loaded = 'true';
      });
    }
  };
  render(parent, options.rootId === undefined ? forest.roots : forest.children(options.rootId), 0);
}
