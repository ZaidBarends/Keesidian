// Shared search UI state. `searchUi.open(q)` is used by the Tags panel, kanban tags and commands to open the Search
// panel with a query. CORE wires `searchUi.setHandler(fn)` so the handler can reveal the search pane; the SearchPanel
// itself reacts to the store (query + nonce) so it works whether it was mounted before or after the call.
import { create } from 'zustand';

const HISTORY_KEY = 'keesidian:search-history';
function loadHistory(): string[] {
  try { const v = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, 30) : []; } catch { return []; }
}

export interface SearchState {
  query: string;
  /** bumps on each programmatic open() so the panel can re-run / focus even if the query is unchanged */
  nonce: number;
  history: string[];
  setQuery(q: string): void;
  pushHistory(q: string): void;
  clearHistory(): void;
}

export const useSearchStore = create<SearchState>((set, get) => ({
  query: '',
  nonce: 0,
  history: loadHistory(),
  setQuery: q => set({ query: q }),
  pushHistory: q => {
    q = q.trim();
    if (!q) return;
    const history = [q, ...get().history.filter(h => h !== q)].slice(0, 30);
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history)); } catch { /* storage unavailable */ }
    set({ history });
  },
  clearHistory: () => { try { localStorage.removeItem(HISTORY_KEY); } catch { /* ignore */ } set({ history: [] }); },
}));

let handler: ((q: string) => void) | null = null;
export const searchUi = {
  open(query: string): void {
    useSearchStore.setState(s => ({ query, nonce: s.nonce + 1 }));
    handler?.(query);
  },
  setHandler(fn: ((q: string) => void) | null): void { handler = fn; },
};
