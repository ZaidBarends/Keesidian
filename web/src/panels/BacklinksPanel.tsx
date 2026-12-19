import { useMemo, useState } from 'react';
import { ArrowUpDown, ChevronsDownUp, ChevronsUpDown, AlignJustify, Search as SearchIcon, Link2 } from 'lucide-react';
import { vault, useVault } from '../store/vault';
import { workspace } from '../layout/workspace';
import type { LinkRef, SearchResult } from '../contract';
import { baseName, CollapseIcon, Empty, Highlighted, NavButton, NavHeader, clip, cls, isNewTab, readLines, useAsync } from './ui';

type Sort = 'name-asc' | 'name-desc' | 'mtime-new' | 'mtime-old';
const SORTS: [Sort, string][] = [['name-asc', 'File name (A to Z)'], ['name-desc', 'File name (Z to A)'], ['mtime-new', 'Modified time (new to old)'], ['mtime-old', 'Modified time (old to new)']];

export interface MentionItem { line: number; ranges?: [number, number][]; ref?: LinkRef; text?: string; link?: () => void }

/** where a link ref ends on its line */
function linkRange(line: string, l: LinkRef): [number, number] {
  const start = l.col;
  if (l.kind === 'wiki') { const e = line.indexOf(']]', start); return [start, e >= 0 ? e + 2 : Math.min(line.length, start + l.raw.length + 4)]; }
  const close = line.indexOf(')', line.indexOf('](', start));
  return [start, close >= 0 ? close + 1 : line.length];
}

/** a file entry with its matching lines (shared with unlinked mentions) */
export function MentionFile({ path, mtime, items, context, collapsed, onToggle, linkLabel }: {
  path: string; mtime: number; items: MentionItem[]; context: boolean; collapsed: boolean; onToggle(): void; linkLabel?: string;
}) {
  const needLines = context || items.some(i => i.text === undefined);
  const { value: lines } = useAsync(() => (needLines && !collapsed ? readLines(path, mtime) : Promise.resolve<string[]>([])), [path, mtime, needLines, collapsed], [] as string[]);
  return (
    <div className={cls('tree-item search-result', collapsed && 'is-collapsed')}>
      <div className="tree-item-self search-result-file-title is-clickable" onClick={e => { if (items.length) onToggle(); else workspace.openFile(path, { newTab: isNewTab(e) }); }} role="button" aria-expanded={!collapsed}
           onAuxClick={e => { if (e.button === 1) workspace.openFile(path, { newTab: true }); }}>
        <CollapseIcon collapsed={collapsed} />
        <div className="tree-item-inner" title={path}
             onClick={e => { if (e.altKey || e.ctrlKey || e.metaKey) { e.stopPropagation(); workspace.openFile(path, { newTab: isNewTab(e) }); } }}>{baseName(path)}</div>
        {items.length > 0 && <div className="tree-item-flair-outer"><span className="tree-item-flair">{items.length}</span></div>}
      </div>
      {!collapsed && items.length > 0 && (
        <div className="search-result-file-matches">
          {items.map((it, i) => {
            const raw = it.text ?? lines[it.line] ?? '';
            const lead = raw.length - raw.trimStart().length;
            const rs = it.ranges ?? (it.ref && raw ? [linkRange(raw, it.ref)] : []);
            const { text, ranges } = clip(raw.trimStart(), rs.map(([s, e]) => [s - lead, e - lead] as [number, number]));
            return (
              <div key={i} className="search-result-file-match tree-item-self" tabIndex={0} role="button"
                   onClick={e => workspace.openFile(path, { line: it.line, newTab: isNewTab(e) })}
                   onKeyDown={e => { if (e.key === 'Enter') workspace.openFile(path, { line: it.line }); }}>
                {context && lines[it.line - 1]?.trim() && <div className="search-result-file-match-context">{lines[it.line - 1].trim().slice(0, 200)}</div>}
                <div><Highlighted text={text} ranges={ranges} /></div>
                {context && lines[it.line + 1]?.trim() && <div className="search-result-file-match-context">{lines[it.line + 1].trim().slice(0, 200)}</div>}
                {it.link && (
                  <span className="clickable-icon search-result-hover-button" role="button" aria-label={linkLabel ?? 'Link mention'} title={linkLabel ?? 'Link mention'}
                        onClick={e => { e.stopPropagation(); it.link!(); }}><Link2 size={14} /></span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** true when [s,e) of a line lies inside a [[wikilink]] or [md](link) */
function insideLink(line: string, s: number, e: number): boolean {
  for (const m of line.matchAll(/!?\[\[[^\]]*\]\]|!?\[[^\]]*\]\([^)]*\)/g)) {
    const a = m.index!, b = a + m[0].length;
    if (s >= a && e <= b) return true;
  }
  return false;
}
const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}_]/u.test(c);

async function findUnlinked(path: string, names: string[]): Promise<{ path: string; items: MentionItem[] }[]> {
  const found = new Map<string, MentionItem[]>();
  for (const name of names) {
    if (name.trim().length < 2) continue;
    let res: SearchResult[] = [];
    try { res = await vault.search(`"${name.replace(/"/g, '')}"`, 300); } catch { continue; }
    const needle = name.toLowerCase();
    for (const r of res) {
      if (r.path === path || !/\.md$/i.test(r.path)) continue;
      for (const m of r.matches) {
        const lower = m.text.toLowerCase();
        let from = 0;
        for (let at = lower.indexOf(needle, from); at >= 0; at = lower.indexOf(needle, from)) {
          from = at + needle.length;
          if (isWordChar(m.text[at - 1]) || isWordChar(m.text[at + needle.length])) continue;
          if (insideLink(m.text, at, at + needle.length)) continue;
          const list = found.get(r.path) ?? [];
          if (list.some(x => x.line === m.line && x.ranges![0][0] === at)) continue;
          list.push({ line: m.line, ranges: [[at, at + needle.length]], text: m.text });
          found.set(r.path, list);
        }
      }
    }
  }
  return [...found.entries()].map(([p, items]) => ({ path: p, items: items.sort((a, b) => a.line - b.line) }));
}

async function linkMention(file: string, it: MentionItem, target: string) {
  const content = await vault.read(file);
  const lines = content.split('\n');
  let li = it.line;
  if (!(lines[li] ?? '').includes(it.text ?? '\u0000')) li = [li - 1, li + 1].find(c => (lines[c] ?? '').includes(it.text ?? '\u0000')) ?? li;
  const line = lines[li];
  if (line === undefined) return;
  const [s, e] = it.ranges![0];
  const actual = line.slice(s, e);
  const link = actual.toLowerCase() === target.toLowerCase() ? `[[${actual}]]` : `[[${target}|${actual}]]`;
  lines[li] = line.slice(0, s) + link + line.slice(e);
  await vault.write(file, lines.join('\n'));
}

export default function BacklinksPanel({ activePath }: { activePath: string | null }) {
  const index = useVault(v => v.index);
  const [collapseLinked, setCollapseLinked] = useState(false);
  const [collapseUnlinked, setCollapseUnlinked] = useState(true);
  const [context, setContext] = useState(false);
  const [sort, setSort] = useState<Sort>('name-asc');
  const [collapsedFiles, setCollapsedFiles] = useState<Set<string>>(new Set());
  const [showFilter, setShowFilter] = useState(false);
  const [filter, setFilter] = useState('');
  const [allCollapsed, setAllCollapsed] = useState(false);
  const [tick, setTick] = useState(0);

  const notePath = activePath && /\.md$/i.test(activePath) ? activePath : null;
  const meta = notePath ? index[notePath] : undefined;

  const linked = useMemo(() => {
    if (!notePath) return [];
    return vault.backlinksOf(notePath).filter(b => b.from !== notePath || false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notePath, index]);

  const names = useMemo(() => (notePath ? [baseName(notePath), ...(meta?.aliases ?? [])] : []), [notePath, meta?.aliases]);
  const unlinkedState = useAsync(() => (notePath && !collapseUnlinked ? findUnlinked(notePath, names) : Promise.resolve([])),
    [notePath, collapseUnlinked, names.join('|'), tick, Object.keys(index).length], [] as { path: string; items: MentionItem[] }[]);

  const cmp = (a: string, b: string) => {
    switch (sort) {
      case 'name-desc': return baseName(b).localeCompare(baseName(a));
      case 'mtime-new': return (index[b]?.mtime ?? 0) - (index[a]?.mtime ?? 0);
      case 'mtime-old': return (index[a]?.mtime ?? 0) - (index[b]?.mtime ?? 0);
      default: return baseName(a).localeCompare(baseName(b));
    }
  };
  const ok = (p: string) => !filter || baseName(p).toLowerCase().includes(filter.toLowerCase());

  const linkedFiles = linked.filter(b => ok(b.from)).sort((a, b) => cmp(a.from, b.from));
  const unlinkedFiles = unlinkedState.value.filter(u => ok(u.path)).sort((a, b) => cmp(a.path, b.path));
  const linkedCount = linkedFiles.reduce((n, b) => n + b.links.length, 0);
  const unlinkedCount = unlinkedFiles.reduce((n, u) => n + u.items.length, 0);

  const toggleFile = (key: string) => setCollapsedFiles(s => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const collapseAll = () => {
    const next = !allCollapsed;
    setAllCollapsed(next);
    setCollapsedFiles(next ? new Set([...linkedFiles.map(b => 'l:' + b.from), ...unlinkedFiles.map(u => 'u:' + u.path)]) : new Set());
  };

  if (!notePath) return (
    <div className="backlink-pane"><Empty>{activePath ? 'Backlinks are available for notes only.' : 'No file selected.'}</Empty></div>
  );

  return (
    <div className="backlink-pane">
      <NavHeader>
        <NavButton label={allCollapsed ? 'Expand results' : 'Collapse results'} active={allCollapsed} onClick={collapseAll}>{allCollapsed ? <ChevronsUpDown size={18} /> : <ChevronsDownUp size={18} />}</NavButton>
        <NavButton label="Show more context" active={context} onClick={() => setContext(c => !c)}><AlignJustify size={18} /></NavButton>
        <NavButton label="Change sort order" onClick={e => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          workspace.showMenu(SORTS.map(([k, t]) => ({ title: t, checked: sort === k, onClick: () => setSort(k) })), { x: r.left, y: r.bottom });
        }}><ArrowUpDown size={18} /></NavButton>
        <NavButton label="Show search filter" active={showFilter} onClick={() => { setShowFilter(s => !s); if (showFilter) setFilter(''); }}><SearchIcon size={18} /></NavButton>
      </NavHeader>
      {showFilter && (
        <div className="search-input-container">
          <input type="search" autoFocus placeholder="Search…" spellCheck={false} value={filter} onChange={e => setFilter(e.target.value)} />
          <div className="search-input-clear-button" style={{ display: filter ? undefined : 'none' }} onClick={() => setFilter('')} />
        </div>
      )}
      <div className="backlink-pane-content">
        <div className={cls('tree-item', collapseLinked && 'is-collapsed')}>
          <div className="tree-item-self is-clickable" role="button" aria-expanded={!collapseLinked} onClick={() => setCollapseLinked(c => !c)}>
            <CollapseIcon collapsed={collapseLinked} />
            <div className="tree-item-inner">Linked mentions</div>
            <div className="tree-item-flair-outer"><span className="tree-item-flair">{linkedCount}</span></div>
          </div>
          {!collapseLinked && (
            <div className="search-result-container">
              {linkedFiles.length === 0 && <Empty>No backlinks found.</Empty>}
              {linkedFiles.map(b => (
                <MentionFile key={b.from} path={b.from} mtime={index[b.from]?.mtime ?? 0} context={context} collapsed={collapsedFiles.has('l:' + b.from)} onToggle={() => toggleFile('l:' + b.from)}
                  items={b.links.map(l => ({ line: l.line, ref: l }))} />
              ))}
            </div>
          )}
        </div>
        <div className={cls('tree-item', collapseUnlinked && 'is-collapsed')}>
          <div className="tree-item-self is-clickable" role="button" aria-expanded={!collapseUnlinked} onClick={() => setCollapseUnlinked(c => !c)}>
            <CollapseIcon collapsed={collapseUnlinked} />
            <div className="tree-item-inner">Unlinked mentions</div>
            <div className="tree-item-flair-outer"><span className="tree-item-flair">{collapseUnlinked ? '' : unlinkedState.loading ? '…' : unlinkedCount}</span></div>
          </div>
          {!collapseUnlinked && (
            <div className="search-result-container">
              {unlinkedState.loading && unlinkedFiles.length === 0 && <Empty>Searching…</Empty>}
              {!unlinkedState.loading && unlinkedFiles.length === 0 && <Empty>No unlinked mentions found.</Empty>}
              {unlinkedFiles.map(u => (
                <MentionFile key={u.path} path={u.path} mtime={index[u.path]?.mtime ?? 0} context={context} collapsed={collapsedFiles.has('u:' + u.path)} onToggle={() => toggleFile('u:' + u.path)}
                  linkLabel="Link this mention"
                  items={u.items.map(it => ({ ...it, link: () => { void linkMention(u.path, it, baseName(notePath)).then(() => setTimeout(() => setTick(t => t + 1), 800)).catch(e => workspace.notice(`Could not link: ${e?.message ?? e}`)); } }))} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
