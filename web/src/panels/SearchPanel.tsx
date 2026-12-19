import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, CaseSensitive, ChevronsDownUp, ChevronsUpDown, AlignJustify, Regex, History, X } from 'lucide-react';
import { vault, useVault } from '../store/vault';
import { workspace } from '../layout/workspace';
import type { SearchResult } from '../contract';
import { useSearchStore } from './searchStore';
import { Empty, NavButton, NavHeader, baseName, cls, useDebounced } from './ui';
import { MentionFile, type MentionItem } from './BacklinksPanel';

type Sort = 'relevance' | 'name-asc' | 'name-desc' | 'mtime-new' | 'mtime-old';
const SORTS: [Sort, string][] = [['relevance', 'Best match'], ['name-asc', 'File name (A to Z)'], ['name-desc', 'File name (Z to A)'], ['mtime-new', 'Modified time (new to old)'], ['mtime-old', 'Modified time (old to new)']];
const LIMIT = 500;
const MAX_MATCHES_PER_FILE = 40;

/** apply the Aa / .* toggles to an Obsidian search query */
export function buildQuery(q: string, o: { matchCase: boolean; regex: boolean }): string {
  const t = q.trim();
  if (!t) return '';
  if (o.regex) {
    const body = t.startsWith('/') && t.endsWith('/') && t.length > 2 ? t : `/${t.replace(/(?<!\\)\//g, '\\/')}/`;
    return (o.matchCase ? 'match-case:' : '') + body;
  }
  if (!o.matchCase) return t;
  const tokens = t.match(/-?(?:[a-z-]+:)?(?:"[^"]*"|\([^)]*\)|\S+)/gi) ?? [t];
  return tokens.map(tok => (/^-?([a-z-]+:|\()/.test(tok) || tok === 'OR' || tok.startsWith('/') ? tok : (tok.startsWith('-') ? '-match-case:' + tok.slice(1) : 'match-case:' + tok))).join(' ');
}

/** plain terms of a query, used to highlight when the server gives no usable offsets */
function plainTerms(q: string): string[] {
  const out: string[] = [];
  for (const m of q.matchAll(/"([^"]+)"|(\S+)/g)) {
    const t = m[1] ?? m[2];
    if (!t || t === 'OR' || t.startsWith('-') || /^[a-z-]+:/i.test(t) || t.startsWith('/') || t.startsWith('(') || t.startsWith('[')) continue;
    out.push(t);
  }
  return out;
}

function toItems(r: SearchResult, q: string, caseSensitive: boolean): MentionItem[] {
  const terms = plainTerms(q);
  return r.matches.filter(m => m.line >= 0 && m.text).slice(0, MAX_MATCHES_PER_FILE).map(m => {
    let ranges: [number, number][] = [];
    if (m.end > m.start && m.end <= m.text.length && m.start >= 0) ranges = [[m.start, m.end]];
    else {
      const hay = caseSensitive ? m.text : m.text.toLowerCase();
      for (const t of terms) { const n = caseSensitive ? t : t.toLowerCase(); let i = hay.indexOf(n); while (i >= 0) { ranges.push([i, i + n.length]); i = hay.indexOf(n, i + n.length); } }
    }
    return { line: m.line, ranges, text: m.text };
  });
}

export default function SearchPanel(_props: { activePath: string | null }) {
  const query = useSearchStore(s => s.query);
  const nonce = useSearchStore(s => s.nonce);
  const history = useSearchStore(s => s.history);
  const setQuery = useSearchStore(s => s.setQuery);
  const pushHistory = useSearchStore(s => s.pushHistory);
  const clearHistory = useSearchStore(s => s.clearHistory);
  const index = useVault(v => v.index);

  const [matchCase, setMatchCase] = useState(false);
  const [regex, setRegex] = useState(false);
  const [context, setContext] = useState(false);
  const [sort, setSort] = useState<Sort>('relevance');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [allCollapsed, setAllCollapsed] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const gen = useRef(0);
  const lastQ = useRef('');

  const effective = buildQuery(query, { matchCase, regex });
  const debounced = useDebounced(effective, 250);
  // refresh when the vault content changes underneath us (debounced)
  const rev = useDebounced(Object.keys(index).length + ':' + Object.values(index).reduce((n, m) => n + m.mtime, 0), 1200);

  useEffect(() => { if (nonce > 0) { input.current?.focus(); input.current?.select(); } }, [nonce]);

  useEffect(() => {
    if (!debounced) { setResults([]); setError(null); setLoading(false); return; }
    const my = ++gen.current;
    setLoading(true);
    vault.search(debounced, LIMIT).then(r => {
      if (gen.current !== my) return;
      setResults(r); setError(null); setLoading(false);
      if (lastQ.current !== debounced) { lastQ.current = debounced; setCollapsed(new Set()); setAllCollapsed(false); }
    }).catch(e => { if (gen.current !== my) return; setError(String(e?.message ?? e)); setResults([]); setLoading(false); });
  }, [debounced, rev]);

  const sorted = useMemo(() => {
    const a = results.slice();
    const mt = (p: string) => index[p]?.mtime ?? vault.entries.find(e => e.path === p)?.mtime ?? 0;
    switch (sort) {
      case 'name-asc': a.sort((x, y) => baseName(x.path).localeCompare(baseName(y.path))); break;
      case 'name-desc': a.sort((x, y) => baseName(y.path).localeCompare(baseName(x.path))); break;
      case 'mtime-new': a.sort((x, y) => mt(y.path) - mt(x.path)); break;
      case 'mtime-old': a.sort((x, y) => mt(x.path) - mt(y.path)); break;
      default: a.sort((x, y) => y.score - x.score);
    }
    return a;
  }, [results, sort, index]);

  const totalMatches = results.reduce((n, r) => n + r.matches.filter(m => m.line >= 0).length, 0);
  const toggleFile = (p: string) => setCollapsed(s => { const n = new Set(s); if (n.has(p)) n.delete(p); else n.add(p); return n; });
  const doCollapseAll = () => { const next = !allCollapsed; setAllCollapsed(next); setCollapsed(next ? new Set(results.map(r => r.path)) : new Set()); };
  const commitHistory = () => { if (query.trim()) pushHistory(query); };

  return (
    <div className="search-view">
      <NavHeader>
        <NavButton label={allCollapsed ? 'Expand results' : 'Collapse results'} active={allCollapsed} onClick={doCollapseAll}>{allCollapsed ? <ChevronsUpDown size={18} /> : <ChevronsDownUp size={18} />}</NavButton>
        <NavButton label="Show more context" active={context} onClick={() => setContext(c => !c)}><AlignJustify size={18} /></NavButton>
        <NavButton label="Change sort order" onClick={e => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); workspace.showMenu(SORTS.map(([k, t]) => ({ title: t, checked: sort === k, onClick: () => setSort(k) })), { x: r.left, y: r.bottom }); }}><ArrowUpDown size={18} /></NavButton>
        <NavButton label="Search history" active={showHistory} onClick={() => setShowHistory(s => !s)}><History size={18} /></NavButton>
      </NavHeader>
      <div className="search-row">
        <div className="search-input-container global-search-input-container">
          <input ref={input} type="search" enterKeyHint="search" spellCheck={false} placeholder="Search…" aria-label="Search" value={query}
                 onChange={e => { setQuery(e.target.value); setShowHistory(false); }}
                 onFocus={() => { if (!query && history.length) setShowHistory(true); }}
                 onBlur={() => { commitHistory(); window.setTimeout(() => setShowHistory(false), 150); }}
                 onKeyDown={e => { if (e.key === 'Enter') { commitHistory(); setShowHistory(false); } else if (e.key === 'Escape') { setQuery(''); setShowHistory(false); } }} />
          <div className="input-right-decorator">
            <div className={cls('clickable-icon input-toggle', matchCase && 'is-active')} role="button" aria-pressed={matchCase} aria-label="Match case" title="Match case" onClick={() => setMatchCase(m => !m)}><CaseSensitive size={16} /></div>
            <div className={cls('clickable-icon input-toggle', regex && 'is-active')} role="button" aria-pressed={regex} aria-label="Use regular expression" title="Use regular expression" onClick={() => setRegex(m => !m)}><Regex size={16} /></div>
          </div>
          <div className="search-input-clear-button" aria-label="Clear search" style={{ display: query ? undefined : 'none' }} onClick={() => { setQuery(''); input.current?.focus(); }} />
          {showHistory && history.length > 0 && (
            <div className="suggestion-container search-history" style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20 }}>
              <div className="suggestion">
                {history.slice(0, 10).map(h => (
                  <div key={h} className="suggestion-item mod-complex" onMouseDown={e => { e.preventDefault(); setQuery(h); setShowHistory(false); }}>
                    <div className="suggestion-content"><div className="suggestion-title">{h}</div></div>
                  </div>
                ))}
                <div className="suggestion-item mod-complex" onMouseDown={e => { e.preventDefault(); clearHistory(); setShowHistory(false); }}>
                  <div className="suggestion-content"><div className="suggestion-title">Clear search history</div></div>
                  <div className="suggestion-aux"><X size={14} /></div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="search-results-info">
        {query.trim() && !error && !loading && (
          <div className="search-results-result-count">{results.length} result{results.length === 1 ? '' : 's'}{totalMatches > 0 ? `, ${totalMatches} match${totalMatches === 1 ? '' : 'es'}` : ''}{results.length >= LIMIT ? ' (limit reached)' : ''}</div>
        )}
        {loading && <div className="search-results-result-count">Searching…</div>}
      </div>
      <div className="search-result-container">
        {error && <Empty>{error}</Empty>}
        {!error && !query.trim() && <Empty>Type to search. Operators: path: file: tag:#x line:() section: "phrase" -exclude /regex/ OR</Empty>}
        {!error && query.trim() && !loading && results.length === 0 && <Empty>No matches found.</Empty>}
        {sorted.map(r => (
          <MentionFile key={r.path} path={r.path} mtime={index[r.path]?.mtime ?? 0} items={toItems(r, query, matchCase)} context={context}
                       collapsed={collapsed.has(r.path)} onToggle={() => toggleFile(r.path)} />
        ))}
      </div>
    </div>
  );
}
