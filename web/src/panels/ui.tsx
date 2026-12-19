// Small shared building blocks for the side panels (Obsidian DOM classes so themes style them).
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { vault } from '../store/vault';
import './panels.css';

export const cls = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ');
export const baseName = (p: string) => p.replace(/^.*\//, '').replace(/\.md$/i, '');
export const dirName = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export const isNewTab = (e: MouseEvent | { ctrlKey: boolean; metaKey: boolean; button?: number }) => e.ctrlKey || e.metaKey || e.button === 1;

export function CollapseIcon({ collapsed }: { collapsed: boolean }) {
  return (
    <div className={cls('tree-item-icon collapse-icon', collapsed && 'is-collapsed')}>
      <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="svg-icon right-triangle">
        <path d="M3 8L12 17L21 8" />
      </svg>
    </div>
  );
}

export function NavHeader({ children }: { children: ReactNode }) {
  return <div className="nav-header"><div className="nav-buttons-container">{children}</div></div>;
}
export function NavButton({ label, active, onClick, children, disabled }: { label: string; active?: boolean; onClick(e: MouseEvent<HTMLElement>): void; children: ReactNode; disabled?: boolean }) {
  return (
    <div className={cls('clickable-icon nav-action-button', active && 'is-active', disabled && 'is-disabled')} role="button" tabIndex={0} aria-label={label} title={label} aria-pressed={active}
         onClick={e => { if (!disabled) onClick(e); }} onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && !disabled) { e.preventDefault(); onClick(e as unknown as MouseEvent<HTMLElement>); } }}>
      {children}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) { return <div className="pane-empty">{children}</div>; }

/** Highlight [start,end) of text with Obsidian's search match markup. */
export function Highlighted({ text, ranges }: { text: string; ranges: [number, number][] }) {
  const out: ReactNode[] = [];
  let last = 0;
  const sorted = ranges.filter(([s, e]) => e > s && s >= 0 && s < text.length).sort((a, b) => a[0] - b[0]);
  sorted.forEach(([s, e], i) => {
    if (s < last) return;
    if (s > last) out.push(text.slice(last, s));
    out.push(<span key={i} className="search-result-file-matched-text">{text.slice(s, Math.min(e, text.length))}</span>);
    last = Math.min(e, text.length);
  });
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

/** Truncate a long line around a match range, returning the new text and shifted range. */
export function clip(text: string, ranges: [number, number][], max = 200): { text: string; ranges: [number, number][] } {
  if (text.length <= max) return { text, ranges };
  const first = ranges[0]?.[0] ?? 0;
  const from = Math.max(0, Math.min(first - 40, text.length - max));
  const to = Math.min(text.length, from + max);
  return { text: (from > 0 ? '…' : '') + text.slice(from, to) + (to < text.length ? '…' : ''), ranges: ranges.map(([s, e]) => [s - from + (from > 0 ? 1 : 0), e - from + (from > 0 ? 1 : 0)] as [number, number]).filter(([s]) => s >= 0 && s < max + 2) };
}

/* ---- cached file content (lines) keyed by path + mtime, used for context snippets ---- */
const contentCache = new Map<string, { key: string; lines: string[] }>();
export async function readLines(path: string, mtime: number): Promise<string[]> {
  const key = String(mtime);
  const hit = contentCache.get(path);
  if (hit && hit.key === key) return hit.lines;
  const text = await vault.read(path);
  const lines = text.split(/\r?\n/);
  contentCache.set(path, { key, lines });
  if (contentCache.size > 400) contentCache.delete(contentCache.keys().next().value as string);
  return lines;
}

/** debounced value */
export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/** run an async loader whenever deps change; ignores stale results */
export function useAsync<T>(loader: () => Promise<T>, deps: unknown[], initial: T): { value: T; loading: boolean } {
  const [state, set] = useState<{ value: T; loading: boolean }>({ value: initial, loading: true });
  const gen = useRef(0);
  useEffect(() => {
    const my = ++gen.current;
    set(s => ({ ...s, loading: true }));
    loader().then(v => { if (gen.current === my) set({ value: v, loading: false }); }).catch(() => { if (gen.current === my) set(s => ({ ...s, loading: false })); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}
