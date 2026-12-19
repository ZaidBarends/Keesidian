import { useMemo, useState } from 'react';
import { ChevronsDownUp, ChevronsUpDown, Search as SearchIcon } from 'lucide-react';
import { useVault } from '../store/vault';
import { workspace } from '../layout/workspace';
import { CollapseIcon, Empty, NavButton, NavHeader, cls } from './ui';

interface Node { level: number; heading: string; line: number; clean: string; children: Node[]; id: string }

/** strip inline markdown from a heading for display */
function cleanHeading(h: string): string {
  return h.replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~=]/g, '').replace(/\s+/g, ' ').trim();
}

export default function OutlinePanel({ activePath }: { activePath: string | null }) {
  const index = useVault(v => v.index);
  const meta = activePath ? index[activePath] : undefined;
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<string | null>(null);

  const tree = useMemo(() => {
    const roots: Node[] = [];
    const stack: Node[] = [];
    for (const h of meta?.headings ?? []) {
      const n: Node = { level: h.level, heading: h.heading, line: h.line, clean: cleanHeading(h.heading), children: [], id: `${h.line}:${h.heading}` };
      while (stack.length && stack[stack.length - 1].level >= n.level) stack.pop();
      (stack.length ? stack[stack.length - 1].children : roots).push(n);
      stack.push(n);
    }
    return roots;
  }, [meta]);

  const parents = useMemo(() => { const ids: string[] = []; const walk = (ns: Node[]) => ns.forEach(n => { if (n.children.length) { ids.push(n.id); walk(n.children); } }); walk(tree); return ids; }, [tree]);

  if (!activePath) return <div className="outline"><Empty>No file selected.</Empty></div>;
  if (!/\.md$/i.test(activePath)) return <div className="outline"><Empty>Outline is available for notes only.</Empty></div>;

  const allCollapsed = parents.length > 0 && parents.every(p => collapsed.has(p));
  const go = (n: Node) => {
    const sub = '#' + n.heading;
    const ed = workspace.getActiveEditor();
    if (ed && workspace.activeFilePath() === activePath) { ed.scrollToSubpath(sub); ed.focus(); }
    else workspace.openFile(activePath, { subpath: sub, line: n.line });
  };
  const q = filter?.toLowerCase() ?? '';
  const matches = (n: Node): boolean => !q || n.clean.toLowerCase().includes(q) || n.children.some(matches);

  const render = (ns: Node[]) => ns.filter(matches).map(n => {
    const isCollapsed = !q && collapsed.has(n.id);
    return (
      <div key={n.id} className={cls('tree-item', isCollapsed && 'is-collapsed')}>
        <div className="tree-item-self is-clickable" role="treeitem" tabIndex={0} aria-expanded={n.children.length ? !isCollapsed : undefined} data-heading-level={n.level}
             onClick={() => go(n)} onKeyDown={e => { if (e.key === 'Enter') go(n); }}>
          {n.children.length > 0
            ? <span onClick={e => { e.stopPropagation(); setCollapsed(s => { const x = new Set(s); if (x.has(n.id)) x.delete(n.id); else x.add(n.id); return x; }); }}><CollapseIcon collapsed={isCollapsed} /></span>
            : null}
          <div className="tree-item-inner"><span className="tree-item-inner-text">{n.clean || '(empty heading)'}</span></div>
        </div>
        {n.children.length > 0 && !isCollapsed && <div className="tree-item-children">{render(n.children)}</div>}
      </div>
    );
  });

  return (
    <div className="outline">
      <NavHeader>
        <NavButton label={allCollapsed ? 'Expand all' : 'Collapse all'} active={allCollapsed} disabled={!parents.length} onClick={() => setCollapsed(allCollapsed ? new Set() : new Set(parents))}>
          {allCollapsed ? <ChevronsUpDown size={18} /> : <ChevronsDownUp size={18} />}
        </NavButton>
        <NavButton label="Search headings" active={filter !== null} onClick={() => setFilter(f => (f === null ? '' : null))}><SearchIcon size={18} /></NavButton>
      </NavHeader>
      {filter !== null && (
        <div className="search-input-container">
          <input type="search" autoFocus placeholder="Search headings…" spellCheck={false} value={filter} onChange={e => setFilter(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setFilter(null); }} />
          <div className="search-input-clear-button" style={{ display: filter ? undefined : 'none' }} onClick={() => setFilter('')} />
        </div>
      )}
      <div className="outline-content">
        {tree.length ? render(tree) : <Empty>No headings found.</Empty>}
      </div>
    </div>
  );
}
