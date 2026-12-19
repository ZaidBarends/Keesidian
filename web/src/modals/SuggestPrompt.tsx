import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ui } from '../store/ui';

export interface ChooseMods { ctrl: boolean; shift: boolean; alt: boolean; }
export interface SuggestOptions<T> {
  placeholder: string;
  /** items for the query (already ranked); called on every keystroke */
  getItems: (query: string) => T[];
  render: (item: T, query: string) => ReactNode;
  onChoose: (item: T, mods: ChooseMods, query: string) => void;
  /** Enter/Shift+Enter with no matching item */
  onEmptyEnter?: (query: string, mods: ChooseMods) => void;
  instructions?: { command: string; purpose: string }[];
  initialQuery?: string;
  emptyText?: string;
  limit?: number;
}

export function openSuggest<T>(opts: SuggestOptions<T>) {
  ui.openModal((close) => <SuggestPrompt {...opts} close={close} />, { className: 'prompt' });
}

function SuggestPrompt<T>({ placeholder, getItems, render, onChoose, onEmptyEnter, instructions, initialQuery = '', emptyText = 'No matches found.', limit = 50, close }: SuggestOptions<T> & { close: () => void }) {
  const [query, setQuery] = useState(initialQuery);
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const items = useMemo(() => getItems(query).slice(0, limit), [query, getItems, limit]);
  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select(); }, []);
  useEffect(() => { setSel(0); }, [query]);
  useEffect(() => { listRef.current?.querySelector('.is-selected')?.scrollIntoView({ block: 'nearest' }); }, [sel, items]);
  const choose = (i: number, e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }) => {
    const mods = { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey };
    const it = items[i];
    close();
    if (it === undefined) onEmptyEnter?.(query, mods); else onChoose(it, mods, query);
  };
  return (
    <>
      <div className="prompt-input-container">
        <input ref={inputRef} className="prompt-input" type="text" placeholder={placeholder} value={query} spellCheck={false} autoCapitalize="off" autoCorrect="off" enterKeyHint="go"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
            else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); choose(sel, e); }
            else if (e.key === 'Tab') e.preventDefault();
          }} />
        <div className="search-input-clear-button" style={{ display: query ? undefined : 'none' }} onClick={() => { setQuery(''); inputRef.current?.focus(); }} />
      </div>
      <div className="prompt-results" ref={listRef}>
        {items.length === 0 && <div className="suggestion-empty">{emptyText}</div>}
        {items.map((it, i) => (
          <div key={i} className={'suggestion-item mod-complex' + (i === sel ? ' is-selected' : '')}
            onMouseMove={() => { if (sel !== i) setSel(i); }} onClick={(e) => choose(i, e)}>
            {render(it, query)}
          </div>
        ))}
      </div>
      {instructions && instructions.length > 0 && (
        <div className="prompt-instructions">
          {instructions.map((x) => <div key={x.command} className="prompt-instruction"><span className="prompt-instruction-command">{x.command}</span><span>{x.purpose}</span></div>)}
        </div>
      )}
    </>
  );
}

/** wrap matched ranges in <b class="suggestion-highlight"> */
export function Highlighted({ text, ranges }: { text: string; ranges: [number, number][] }) {
  if (!ranges.length) return <>{text}</>;
  const out: ReactNode[] = []; let at = 0;
  ranges.forEach(([a, b], i) => {
    if (a < at) return;
    if (a > at) out.push(text.slice(at, a));
    out.push(<span key={i} className="suggestion-highlight">{text.slice(a, b)}</span>);
    at = b;
  });
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}
