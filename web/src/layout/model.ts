import type { EditorMode } from '../contract';
import { uid } from '../lib/util';

export type ViewType =
  | 'empty' | 'markdown' | 'kanban' | 'canvas' | 'pdf' | 'image' | 'audio' | 'video' | 'text' | 'binary' | 'graph'
  | 'file-explorer' | 'search' | 'bookmarks' | 'tag' | 'backlink' | 'outgoing-link' | 'outline' | 'file-properties';

export interface ViewState {
  type: ViewType;
  file?: string;
  mode?: EditorMode;        // markdown leaves
  source?: boolean;         // kanban leaf showing markdown source
  subpath?: string; line?: number;
  local?: boolean;          // local graph
}
export interface Leaf { id: string; type: 'leaf'; view: ViewState; pinned?: boolean; history: ViewState[]; hpos: number; }
export interface Tabs { id: string; type: 'tabs'; children: Leaf[]; current: number; }
export interface Split { id: string; type: 'split'; direction: 'vertical' | 'horizontal'; children: Node[]; sizes: number[]; }
export type Node = Split | Tabs;
export interface Sidebar extends Split { width: number; collapsed: boolean; }
export interface Layout { v: 1; main: Split; left: Sidebar; right: Sidebar; active: string; }

export const SIDEBAR_MIN = 180; export const SIDEBAR_MAX = 700;

export function newLeaf(view: ViewState = { type: 'empty' }): Leaf { return { id: uid('l-'), type: 'leaf', view, history: [view], hpos: 0 }; }
export function newTabs(leaves: Leaf[], current = 0): Tabs { return { id: uid('t-'), type: 'tabs', children: leaves, current }; }
export function newSplit(direction: Split['direction'], children: Node[], sizes?: number[]): Split {
  return { id: uid('s-'), type: 'split', direction, children, sizes: sizes ?? children.map(() => 1) };
}
export function defaultLayout(): Layout {
  const empty = newLeaf();
  const main = newSplit('vertical', [newTabs([empty])]);
  const mk = (views: ViewState[], width: number, collapsed: boolean): Sidebar => {
    const tabs = newTabs(views.map((v) => newLeaf(v)));
    return { ...newSplit('horizontal', [tabs]), width, collapsed };
  };
  return {
    v: 1, main,
    left: mk([{ type: 'file-explorer' }, { type: 'search' }, { type: 'bookmarks' }], 300, false),
    right: mk([{ type: 'backlink' }, { type: 'outgoing-link' }, { type: 'tag' }, { type: 'outline' }, { type: 'file-properties' }], 300, true),
    active: empty.id,
  };
}

export function forEachTabs(node: Node, fn: (t: Tabs, parent: Split | null) => void, parent: Split | null = null) {
  if (node.type === 'tabs') fn(node, parent); else node.children.forEach((c) => forEachTabs(c, fn, node));
}
export function allLeaves(node: Node): Leaf[] {
  const out: Leaf[] = []; forEachTabs(node, (t) => out.push(...t.children)); return out;
}
export type Region = 'main' | 'left' | 'right';
export function findLeaf(layout: Layout, id: string): { leaf: Leaf; tabs: Tabs; region: Region; index: number } | null {
  for (const region of ['main', 'left', 'right'] as Region[]) {
    let found: { leaf: Leaf; tabs: Tabs; region: Region; index: number } | null = null;
    forEachTabs(layout[region], (t) => { const i = t.children.findIndex((l) => l.id === id); if (i >= 0 && !found) found = { leaf: t.children[i], tabs: t, region, index: i }; });
    if (found) return found;
  }
  return null;
}
export function findTabs(layout: Layout, id: string): { tabs: Tabs; region: Region } | null {
  for (const region of ['main', 'left', 'right'] as Region[]) {
    let found: { tabs: Tabs; region: Region } | null = null;
    forEachTabs(layout[region], (t) => { if (t.id === id) found = { tabs: t, region }; });
    if (found) return found;
  }
  return null;
}
/** immutable map over every node (post-order); fn may return a replacement or null to delete */
export function mapNodes(node: Node, fn: (n: Node) => Node | null): Node | null {
  if (node.type === 'split') {
    const kids: Node[] = []; const sizes: number[] = [];
    node.children.forEach((c, i) => { const r = mapNodes(c, fn); if (r) { kids.push(r); sizes.push(node.sizes[i] ?? 1); } });
    return fn({ ...node, children: kids, sizes });
  }
  return fn(node);
}
/** drop empty tabs, collapse single-child splits, flatten same-direction nesting. The root split object itself is preserved. */
export function tidy(root: Split, keepOne: boolean): Split {
  const clean = (n: Node): Node | null => {
    if (n.type === 'tabs') return n.children.length ? { ...n, current: Math.min(Math.max(n.current, 0), n.children.length - 1) } : null;
    const kids: Node[] = []; const sizes: number[] = [];
    n.children.forEach((c, i) => {
      const r = clean(c); if (!r) return;
      const w = n.sizes[i] ?? 1;
      if (r.type === 'split' && r.direction === n.direction) {
        const sum = r.sizes.reduce((a, b) => a + b, 0) || 1;
        r.children.forEach((g, j) => { kids.push(g); sizes.push(w * (r.sizes[j] ?? 1) / sum); });
      } else { kids.push(r); sizes.push(w); }
    });
    if (!kids.length) return null;
    if (kids.length === 1) return kids[0];
    return { ...n, children: kids, sizes };
  };
  const r = clean(root);
  if (!r) return keepOne ? { ...root, children: [newTabs([newLeaf()])], sizes: [1] } : { ...root, children: [], sizes: [] };
  if (r.type === 'tabs') return { ...root, children: [r], sizes: [1] };
  return { ...root, direction: r.direction, children: r.children, sizes: r.sizes };
}
export function pathParts(p: string) { const i = p.lastIndexOf('/'); return { dir: i < 0 ? '' : p.slice(0, i), name: i < 0 ? p : p.slice(i + 1) }; }
