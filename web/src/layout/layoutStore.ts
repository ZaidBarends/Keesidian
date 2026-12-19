import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'react';
import type { EditorMode } from '../contract';
import { vault } from '../store/vault';
import { extname, fileKind } from '../lib/path';
import { debounce } from '../lib/util';
import {
  allLeaves, defaultLayout, findLeaf, findTabs, mapNodes, newLeaf, newSplit, newTabs, tidy, SIDEBAR_MAX, SIDEBAR_MIN,
  type Layout, type Leaf, type Node, type Region, type Sidebar, type Split, type Tabs, type ViewState, type ViewType,
} from './model';

const LS_KEY = 'keesidian.layout';

export interface LState { layout: Layout; lastRoot: string; activeFile: string | null; closed: ViewState[]; }

function load(): Layout {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const l = JSON.parse(raw) as Layout;
      if (l && l.v === 1 && l.main?.type === 'split' && l.left?.type === 'split' && l.right?.type === 'split' && allLeaves(l.main).length) return l;
    }
  } catch { /* corrupted */ }
  return defaultLayout();
}
export function hasSavedLayout(): boolean { try { return !!localStorage.getItem(LS_KEY); } catch { return false; } }

function firstRootLeaf(l: Layout): Leaf | undefined {
  const all = allLeaves(l.main); return all.find((x) => x.view.file) ?? all[0];
}
function derive(layout: Layout, lastRoot: string): { lastRoot: string; activeFile: string | null } {
  const act = findLeaf(layout, layout.active);
  if (act && act.region === 'main') lastRoot = act.leaf.id;
  let f = findLeaf(layout, lastRoot);
  if (!f || f.region !== 'main') { const fl = firstRootLeaf(layout); lastRoot = fl?.id ?? ''; f = lastRoot ? findLeaf(layout, lastRoot) : null; }
  return { lastRoot, activeFile: f?.leaf.view.file ?? null };
}
const init = load();
export const layoutStore = createStore<LState>(() => ({ layout: init, ...derive(init, init.active), closed: [] }));
export function useLayout<T>(sel: (s: LState) => T): T { return useSyncExternalStore(layoutStore.subscribe, () => sel(layoutStore.getState())); }
export const getLayout = () => layoutStore.getState().layout;

const save = debounce(() => {
  try { localStorage.setItem(LS_KEY, JSON.stringify(trimHistory(layoutStore.getState().layout))); } catch { /* quota */ }
}, 400);
const saveRemote = debounce(() => {
  try { vault.setConfig('workspace', { keesidian: 1, ...(trimHistory(layoutStore.getState().layout) as unknown as Record<string, unknown>) }); } catch { /* ignore */ }
}, 6000);
layoutStore.subscribe((s, p) => { if (s.layout !== p.layout) { save(); if (vault.ready) saveRemote(); } });
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => save.flush());

function trimHistory(l: Layout): Layout {
  const KEEP = 15;
  const t = (n: Node): Node => n.type === 'tabs'
    ? { ...n, children: n.children.map((c) => { const drop = Math.max(0, c.history.length - KEEP); return { ...c, history: c.history.slice(drop), hpos: Math.max(0, c.hpos - drop) }; }) }
    : { ...n, children: n.children.map(t) };
  return { ...l, main: t(l.main) as Split, left: t(l.left) as Sidebar, right: t(l.right) as Sidebar };
}

/** apply a layout transform and re-derive active file / last root leaf */
function update(fn: (l: Layout) => Layout) {
  const s = layoutStore.getState(); const next = fn(s.layout);
  if (next === s.layout) return;
  layoutStore.setState({ layout: next, ...derive(next, s.lastRoot) });
}
function replaceRegion(l: Layout, region: Region, root: Split | Sidebar): Layout { return { ...l, [region]: root } as Layout; }
function tidyAll(l: Layout): Layout {
  return { ...l, main: tidy(l.main, true), left: tidy(l.left, false) as Sidebar, right: tidy(l.right, false) as Sidebar };
}
function mapLeaf(l: Layout, id: string, fn: (leaf: Leaf) => Leaf): Layout {
  const f = findLeaf(l, id); if (!f) return l;
  const root = mapNodes(l[f.region], (n) => n.type === 'tabs' && n.id === f.tabs.id ? { ...n, children: n.children.map((c) => (c.id === id ? fn(c) : c)) } : n) as Split;
  return replaceRegion(l, f.region, root);
}
function mapTabs(l: Layout, tabsId: string, fn: (t: Tabs) => Tabs): Layout {
  const f = findTabs(l, tabsId); if (!f) return l;
  return replaceRegion(l, f.region, mapNodes(l[f.region], (n) => (n.type === 'tabs' && n.id === tabsId ? fn(n) : n)) as Split);
}
/** insert `node` next to the tabs `tabsId` inside its region */
function insertBeside(l: Layout, tabsId: string, node: Tabs, edge: 'left' | 'right' | 'top' | 'bottom'): Layout {
  const f = findTabs(l, tabsId); if (!f) return l;
  const direction: Split['direction'] = edge === 'left' || edge === 'right' ? 'vertical' : 'horizontal';
  const before = edge === 'left' || edge === 'top';
  const root = mapNodes(f ? l[f.region] : l.main, (n) => {
    if (n.type !== 'split') return n;
    const idx = n.children.findIndex((c) => c.type === 'tabs' && c.id === tabsId); if (idx < 0) return n;
    if (n.direction === direction) {
      const kids = [...n.children]; const sizes = [...n.sizes];
      kids.splice(before ? idx : idx + 1, 0, node); sizes.splice(before ? idx : idx + 1, 0, sizes[idx] ?? 1);
      return { ...n, children: kids, sizes };
    }
    const target = n.children[idx];
    const wrapped = newSplit(direction, before ? [node, target] : [target, node]);
    return { ...n, children: n.children.map((c, i) => (i === idx ? wrapped : c)) };
  }) as Split;
  return replaceRegion(l, f.region, root);
}

export function viewForPath(path: string, extra: Partial<ViewState> = {}): ViewState {
  const k = fileKind(path);
  const type: ViewType = k === 'markdown' ? 'markdown' : k === 'pdf' ? 'pdf' : k === 'image' ? 'image' : k === 'audio' ? 'audio' : k === 'video' ? 'video' : k === 'text' ? 'text' : 'binary';
  if (extname(path) === 'canvas') return { type: 'canvas', file: path, ...extra };
  const v: ViewState = { type, file: path, ...extra };
  if (type === 'markdown' || type === 'text') v.mode = extra.mode ?? defaultMode(type === 'text');
  return v;
}
export function defaultMode(forceSource = false): EditorMode {
  if (forceSource) return 'source';
  const c = vault.config;
  if (c.defaultViewMode === 'preview') return 'reading';
  return c.livePreview === false ? 'source' : 'live';
}
function pushHistory(leaf: Leaf, view: ViewState): Leaf {
  if (leaf.view.type === 'empty') { const h = [...leaf.history]; h[leaf.hpos] = view; return { ...leaf, view, history: h }; }
  const h = [...leaf.history.slice(0, leaf.hpos + 1), view].slice(-50);
  return { ...leaf, view, history: h, hpos: h.length - 1 };
}

export const layoutActions = {
  activate(leafId: string) {
    update((l) => {
      const f = findLeaf(l, leafId); if (!f) return l;
      let next = l.active === leafId ? l : { ...l, active: leafId };
      if (f.tabs.current !== f.index) next = mapTabs(next, f.tabs.id, (t) => ({ ...t, current: f.index }));
      return next;
    });
  },
  /** leaf in the main area that should receive "open file" actions */
  targetLeaf(): Leaf | null {
    const s = layoutStore.getState();
    const f = findLeaf(s.layout, s.layout.active);
    if (f && f.region === 'main') return f.leaf;
    const r = findLeaf(s.layout, s.lastRoot);
    return r && r.region === 'main' ? r.leaf : firstRootLeaf(s.layout) ?? null;
  },
  activeLeaf(): Leaf | null {
    const s = layoutStore.getState(); return findLeaf(s.layout, s.layout.active)?.leaf ?? null;
  },
  /** open a view in the main area. Returns the leaf id used. */
  openView(view: ViewState, opts: { newTab?: boolean; split?: 'right' | 'down'; reuse?: (l: Leaf) => boolean } = {}): string {
    const s = layoutStore.getState();
    if (!opts.newTab && !opts.split && opts.reuse) {
      const ex = allLeaves(s.layout.main).find(opts.reuse);
      if (ex) { this.activate(ex.id); return ex.id; }
    }
    const target = this.targetLeaf();
    let leafId = '';
    update((l) => {
      let cur = l;
      if (!target) {   // should not happen: main always holds a tab group
        const nl = newLeaf(view); leafId = nl.id;
        return tidyAll({ ...cur, main: { ...cur.main, children: [...cur.main.children, newTabs([nl])], sizes: [...cur.main.sizes, 1] }, active: nl.id });
      }
      const tf = findLeaf(cur, target.id)!;
      if (opts.split) {
        const nl = newLeaf(view); leafId = nl.id;
        cur = insertBeside(cur, tf.tabs.id, newTabs([nl]), opts.split === 'right' ? 'right' : 'bottom');
        return { ...cur, active: nl.id };
      }
      if (opts.newTab || target.pinned) {
        const nl = newLeaf(view); leafId = nl.id;
        cur = mapTabs(cur, tf.tabs.id, (t) => { const kids = [...t.children]; kids.splice(tf.index + 1, 0, nl); return { ...t, children: kids, current: tf.index + 1 }; });
        return { ...cur, active: nl.id };
      }
      leafId = target.id;
      cur = mapLeaf(cur, target.id, (lf) => pushHistory(lf, view));
      if (tf.tabs.current !== tf.index) cur = mapTabs(cur, tf.tabs.id, (t) => ({ ...t, current: tf.index }));
      return { ...cur, active: target.id };
    });
    return leafId;
  },
  findOpenFile(path: string): Leaf | undefined {
    return allLeaves(layoutStore.getState().layout.main).find((l) => l.view.file === path && l.view.type !== 'empty');
  },
  setView(leafId: string, patch: Partial<ViewState>) {
    update((l) => mapLeaf(l, leafId, (lf) => {
      const view = { ...lf.view, ...patch };
      const h = [...lf.history]; h[lf.hpos] = view; return { ...lf, view, history: h };
    }));
  },
  newTab(view: ViewState = { type: 'empty' }) {
    const target = this.targetLeaf(); let id = '';
    update((l) => {
      const nl = newLeaf(view); id = nl.id;
      if (!target) return l;
      const tf = findLeaf(l, target.id)!;
      const next = mapTabs(l, tf.tabs.id, (t) => { const kids = [...t.children]; kids.splice(tf.index + 1, 0, nl); return { ...t, children: kids, current: tf.index + 1 }; });
      return { ...next, active: nl.id };
    });
    return id;
  },
  closeLeaf(leafId: string, force = false) {
    const s = layoutStore.getState(); const f = findLeaf(s.layout, leafId); if (!f) return;
    if (f.leaf.pinned && !force) return;
    const closedView = f.leaf.view.type !== 'empty' && f.region === 'main' ? f.leaf.view : null;
    update((l) => {
      let next = mapTabs(l, f.tabs.id, (t) => {
        const kids = t.children.filter((c) => c.id !== leafId);
        let cur = t.current; if (f.index < cur || (f.index === cur && cur >= kids.length)) cur = Math.max(0, cur - 1);
        return { ...t, children: kids, current: cur };
      });
      if (l.active === leafId) {
        const t2 = findTabs(next, f.tabs.id);
        const sibling = t2?.tabs.children[t2.tabs.current];
        next = { ...next, active: sibling?.id ?? (allLeaves(next.main)[0]?.id ?? next.active) };
      }
      next = tidyAll(next);
      if (!findLeaf(next, next.active)) next = { ...next, active: allLeaves(next.main)[0]?.id ?? next.active };
      return next;
    });
    if (closedView) layoutStore.setState((st) => ({ closed: [...st.closed.slice(-19), closedView] }));
  },
  closeOthers(leafId: string) {
    const s = layoutStore.getState(); const f = findLeaf(s.layout, leafId); if (!f) return;
    f.tabs.children.filter((c) => c.id !== leafId && !c.pinned).forEach((c) => this.closeLeaf(c.id));
  },
  closeToRight(leafId: string) {
    const s = layoutStore.getState(); const f = findLeaf(s.layout, leafId); if (!f) return;
    f.tabs.children.slice(f.index + 1).forEach((c) => this.closeLeaf(c.id));
  },
  closeAllInGroup(leafId: string) {
    const s = layoutStore.getState(); const f = findLeaf(s.layout, leafId); if (!f) return;
    f.tabs.children.forEach((c) => this.closeLeaf(c.id));
  },
  reopenClosed(): ViewState | null {
    const st = layoutStore.getState(); const v = st.closed[st.closed.length - 1]; if (!v) return null;
    layoutStore.setState({ closed: st.closed.slice(0, -1) });
    this.openView(v, { newTab: true });
    return v;
  },
  togglePin(leafId: string) { update((l) => mapLeaf(l, leafId, (lf) => ({ ...lf, pinned: !lf.pinned }))); },
  back(leafId: string) {
    update((l) => mapLeaf(l, leafId, (lf) => (lf.hpos > 0 ? { ...lf, hpos: lf.hpos - 1, view: lf.history[lf.hpos - 1] } : lf)));
  },
  forward(leafId: string) {
    update((l) => mapLeaf(l, leafId, (lf) => (lf.hpos < lf.history.length - 1 ? { ...lf, hpos: lf.hpos + 1, view: lf.history[lf.hpos + 1] } : lf)));
  },
  canBack(leafId: string): boolean { const f = findLeaf(layoutStore.getState().layout, leafId); return !!f && f.leaf.hpos > 0; },
  canForward(leafId: string): boolean { const f = findLeaf(layoutStore.getState().layout, leafId); return !!f && f.leaf.hpos < f.leaf.history.length - 1; },
  split(leafId: string, dir: 'right' | 'down', view?: ViewState): string {
    const f = findLeaf(layoutStore.getState().layout, leafId); if (!f) return '';
    const nl = newLeaf(view ?? { ...f.leaf.view });
    update((l) => ({ ...insertBeside(l, f.tabs.id, newTabs([nl]), dir === 'right' ? 'right' : 'bottom'), active: nl.id }));
    return nl.id;
  },
  moveLeaf(leafId: string, target: { tabsId: string; index: number } | { tabsId: string; edge: 'left' | 'right' | 'top' | 'bottom' }) {
    const s = layoutStore.getState(); const f = findLeaf(s.layout, leafId); if (!f) return;
    if ('edge' in target && f.tabs.id === target.tabsId && f.tabs.children.length === 1) return;
    update((l) => {
      let next = mapTabs(l, f.tabs.id, (t) => {
        const kids = t.children.filter((c) => c.id !== leafId);
        const cur = t.current > f.index ? t.current - 1 : Math.min(t.current, Math.max(0, kids.length - 1));
        return { ...t, children: kids, current: cur };
      });
      if ('index' in target) {
        let idx = target.index;
        if (f.tabs.id === target.tabsId && f.index < idx) idx--;
        next = mapTabs(next, target.tabsId, (t) => { const kids = [...t.children]; kids.splice(Math.max(0, Math.min(idx, kids.length)), 0, f.leaf); return { ...t, children: kids, current: Math.max(0, Math.min(idx, kids.length - 1)) }; });
      } else {
        // the source group may vanish once emptied; keep the target tabs alive by inserting before tidying
        next = insertBeside(next, target.tabsId, newTabs([f.leaf]), target.edge);
      }
      return tidyAll({ ...next, active: leafId });
    });
  },
  reorderToEnd(leafId: string, tabsId: string) {
    const t = findTabs(layoutStore.getState().layout, tabsId); if (!t) return;
    this.moveLeaf(leafId, { tabsId, index: t.tabs.children.length });
  },
  setSplitSizes(splitId: string, sizes: number[]) {
    update((l) => {
      const fn = (n: Node): Node => (n.type === 'split' ? (n.id === splitId ? { ...n, sizes } : { ...n, children: n.children.map(fn) }) : n);
      return { ...l, main: fn(l.main) as Split, left: fn(l.left) as Sidebar, right: fn(l.right) as Sidebar };
    });
  },
  toggleSidebar(side: 'left' | 'right', collapsed?: boolean) {
    update((l) => { const sb = l[side]; const c = collapsed ?? !sb.collapsed; return c === sb.collapsed ? l : { ...l, [side]: { ...sb, collapsed: c } }; });
  },
  setSidebarWidth(side: 'left' | 'right', w: number) {
    update((l) => ({ ...l, [side]: { ...l[side], width: Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.round(w))) } }));
  },
  /** show (and focus) a panel of a given type in a sidebar, creating the tab if needed */
  revealPanel(type: ViewType, side: 'left' | 'right' = 'left', opts: { expand?: boolean } = {}): string {
    let id = '';
    update((l) => {
      let next = l;
      for (const reg of [side, side === 'left' ? 'right' : 'left'] as ('left' | 'right')[]) {
        let hit: Leaf | undefined; forEachLeaf(next[reg], (lf) => { if (!hit && lf.view.type === type) hit = lf; });
        if (hit) {
          const f = findLeaf(next, hit.id)!; id = hit.id;
          next = mapTabs(next, f.tabs.id, (t) => ({ ...t, current: f.index }));
          next = { ...next, active: hit.id, [reg]: { ...next[reg], collapsed: opts.expand === false ? next[reg].collapsed : false } } as Layout;
          return next;
        }
      }
      const nl = newLeaf({ type }); id = nl.id;
      const sb = next[side]; const firstTabs = firstTabsOf(sb);
      if (firstTabs) next = mapTabs(next, firstTabs.id, (t) => ({ ...t, children: [...t.children, nl], current: t.children.length }));
      else next = { ...next, [side]: { ...sb, children: [newTabs([nl])], sizes: [1] } } as Layout;
      return { ...next, active: nl.id, [side]: { ...(next[side]), collapsed: false } } as Layout;
    });
    return id;
  },
  /** rewrite file paths after a rename/move */
  remapFile(from: string, to: string) {
    const mapView = (v: ViewState): ViewState => (v.file && (v.file === from || v.file.startsWith(from + '/')) ? { ...v, file: to + v.file.slice(from.length) } : v);
    update((l) => {
      const fn = (n: Node): Node => (n.type === 'tabs' ? { ...n, children: n.children.map((c) => ({ ...c, view: mapView(c.view), history: c.history.map(mapView) })) } : { ...n, children: n.children.map(fn) });
      return { ...l, main: fn(l.main) as Split, left: fn(l.left) as Sidebar, right: fn(l.right) as Sidebar };
    });
  },
  /** close tabs showing a deleted file */
  closeFile(path: string) {
    const gone = (p?: string) => !!p && (p === path || p.startsWith(path + '/'));
    for (const lf of allLeaves(getLayout().main)) if (gone(lf.view.file)) this.closeLeaf(lf.id, true);
  },
  resetLayout() { const d = defaultLayout(); layoutStore.setState({ layout: d, ...derive(d, d.active) }); },
  replaceLayout(l: Layout) { layoutStore.setState({ layout: l, ...derive(l, l.active) }); },
};
function forEachLeaf(node: Node, fn: (l: Leaf) => void) { allLeaves(node).forEach(fn); }
function firstTabsOf(node: Node): Tabs | null {
  if (node.type === 'tabs') return node;
  for (const c of node.children) { const t = firstTabsOf(c); if (t) return t; }
  return null;
}
export { allLeaves, findLeaf, findTabs };
