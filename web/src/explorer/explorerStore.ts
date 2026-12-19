import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'react';
import { dirname } from '../lib/path';

export type SortMode = 'alphabetical' | 'alphabeticalReverse' | 'byModifiedTime' | 'byModifiedTimeReverse' | 'byCreatedTime' | 'byCreatedTimeReverse';
export interface ExplorerState { expanded: string[]; sort: SortMode; autoReveal: boolean; renaming: string | null; selected: string | null; revealTick: number; revealPath: string | null; }
const KEY = 'keesidian.explorer';
function load(): Partial<ExplorerState> { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
const saved = load();
export const explorerStore = createStore<ExplorerState>(() => ({
  expanded: saved.expanded ?? [], sort: saved.sort ?? 'alphabetical', autoReveal: saved.autoReveal ?? false,
  renaming: null, selected: null, revealTick: 0, revealPath: null,
}));
explorerStore.subscribe((s) => {
  try { localStorage.setItem(KEY, JSON.stringify({ expanded: s.expanded, sort: s.sort, autoReveal: s.autoReveal })); } catch { /* ignore */ }
});
export function useExplorer<T>(sel: (s: ExplorerState) => T): T { return useSyncExternalStore(explorerStore.subscribe, () => sel(explorerStore.getState())); }

export const explorer = {
  isExpanded: (p: string) => explorerStore.getState().expanded.includes(p),
  toggle(p: string, force?: boolean) {
    explorerStore.setState((s) => {
      const has = s.expanded.includes(p); const want = force ?? !has;
      if (want === has) return s;
      return { expanded: want ? [...s.expanded, p] : s.expanded.filter((x) => x !== p) };
    });
  },
  expandAncestors(path: string) {
    const add: string[] = []; let d = dirname(path);
    while (d) { add.push(d); d = dirname(d); }
    explorerStore.setState((s) => { const missing = add.filter((a) => !s.expanded.includes(a)); return missing.length ? { expanded: [...s.expanded, ...missing] } : s; });
  },
  collapseAll() { explorerStore.setState({ expanded: [] }); },
  expandAll(folders: string[]) { explorerStore.setState({ expanded: folders }); },
  setSort(sort: SortMode) { explorerStore.setState({ sort }); },
  toggleAutoReveal() { explorerStore.setState((s) => ({ autoReveal: !s.autoReveal })); },
  startRename(path: string | null) { explorerStore.setState({ renaming: path }); },
  select(path: string | null) { explorerStore.setState({ selected: path }); },
  /** expand ancestors, select and scroll to the file */
  reveal(path: string) {
    this.expandAncestors(path);
    explorerStore.setState((s) => ({ selected: path, revealPath: path, revealTick: s.revealTick + 1 }));
  },
};
