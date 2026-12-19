import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'react';
import type { MenuItem } from '../contract';

export interface ModalEntry { id: number; render: (close: () => void) => JSX.Element; className?: string; title?: string; }
export interface NoticeEntry { id: number; msg: string; until: number; }
export interface PreviewState { id: number; path: string; subpath?: string; x: number; y: number; w: number; h: number; pinned: boolean; }
export interface UiState {
  menu: { items: MenuItem[]; x: number; y: number } | null;
  modals: ModalEntry[];
  notices: NoticeEntry[];
  preview: PreviewState | null;
  leftDrawer: boolean;
  rightDrawer: boolean;
}
export const uiStore = createStore<UiState>(() => ({ menu: null, modals: [], notices: [], preview: null, leftDrawer: false, rightDrawer: false }));
export function useUi<T>(sel: (s: UiState) => T): T {
  return useSyncExternalStore(uiStore.subscribe, () => sel(uiStore.getState()));
}
let seq = 1;
export const ui = {
  showMenu(items: MenuItem[], at: { x: number; y: number }) { uiStore.setState({ menu: { items, x: at.x, y: at.y } }); },
  closeMenu() { if (uiStore.getState().menu) uiStore.setState({ menu: null }); },
  notice(msg: string, ms = 4000) {
    const id = seq++;
    uiStore.setState((s) => ({ notices: [...s.notices, { id, msg, until: Date.now() + ms }] }));
    setTimeout(() => uiStore.setState((s) => ({ notices: s.notices.filter((n) => n.id !== id) })), ms);
  },
  dismissNotice(id: number) { uiStore.setState((s) => ({ notices: s.notices.filter((n) => n.id !== id) })); },
  openModal(render: ModalEntry['render'], opts?: { className?: string; title?: string }): number {
    const id = seq++;
    uiStore.setState((s) => ({ modals: [...s.modals, { id, render, className: opts?.className, title: opts?.title }], menu: null, preview: null }));
    return id;
  },
  closeModal(id: number) { uiStore.setState((s) => ({ modals: s.modals.filter((m) => m.id !== id) })); },
  closeTopModal() { uiStore.setState((s) => ({ modals: s.modals.slice(0, -1) })); },
  setDrawer(side: 'left' | 'right', open: boolean) { uiStore.setState(side === 'left' ? { leftDrawer: open, rightDrawer: open ? false : uiStore.getState().rightDrawer } : { rightDrawer: open, leftDrawer: open ? false : uiStore.getState().leftDrawer }); },
  setPreview(p: PreviewState | null) { uiStore.setState({ preview: p }); },
};
