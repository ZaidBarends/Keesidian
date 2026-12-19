import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'react';

export interface Stats { words: number; chars: number; selectionChars?: number; }
export const statsStore = createStore<Record<string, Stats>>(() => ({}));
export function setLeafStats(leafId: string, s: Stats) {
  const cur = statsStore.getState()[leafId];
  if (cur && cur.words === s.words && cur.chars === s.chars && cur.selectionChars === s.selectionChars) return;
  statsStore.setState({ [leafId]: s });
}
export function useLeafStats(leafId: string | undefined): Stats | undefined {
  return useSyncExternalStore(statsStore.subscribe, () => (leafId ? statsStore.getState()[leafId] : undefined));
}
