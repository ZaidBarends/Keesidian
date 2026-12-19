import { useMemo, useState } from 'react';
import { ArrowUpDown, ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import { useVault } from '../store/vault';
import { workspace } from '../layout/workspace';
import { searchUi } from './searchStore';
import { CollapseIcon, Empty, NavButton, NavHeader, cls } from './ui';

interface TagNode { name: string; full: string; count: number; own: number; children: Map<string, TagNode> }
type Sort = 'name' | 'name-desc' | 'freq' | 'freq-asc';

export default function TagsPanel(_props: { activePath: string | null }) {
  const index = useVault(v => v.index);
  const [sort, setSort] = useState<Sort>('name');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const { root, total } = useMemo(() => {
    const root: TagNode = { name: '', full: '', count: 0, own: 0, children: new Map() };
    const files = new Map<string, Set<string>>();    // tag -> notes using it (or any child)
    for (const [path, meta] of Object.entries(index)) {
      const seen = new Set<string>();
      for (const t of meta.tags) {
        const parts = t.tag.replace(/^#/, '').split('/').filter(Boolean);
        for (let i = 1; i <= parts.length; i++) seen.add(parts.slice(0, i).join('/'));
      }
      for (const t of meta.tags) {
        const parts = t.tag.replace(/^#/, '').split('/').filter(Boolean);
        let node = root; let full = '';
        parts.forEach((part, i) => {
          full = full ? full + '/' + part : part;
          let child = [...node.children.values()].find(c => c.name.toLowerCase() === part.toLowerCase());
          if (!child) { child = { name: part, full, count: 0, own: 0, children: new Map() }; node.children.set(part, child); }
          if (i === parts.length - 1) child.own++;
          node = child;
        });
      }
      for (const f of seen) { const s = files.get(f.toLowerCase()) ?? new Set(); s.add(path); files.set(f.toLowerCase(), s); }
    }
    const fill = (n: TagNode) => { n.children.forEach(fill); if (n.full) n.count = files.get(n.full.toLowerCase())?.size ?? n.own; };
    fill(root);
    return { root, total: files.size };
  }, [index]);

  const cmp = (a: TagNode, b: TagNode) => {
    switch (sort) {
      case 'name-desc': return b.name.localeCompare(a.name);
      case 'freq': return b.count - a.count || a.name.localeCompare(b.name);
      case 'freq-asc': return a.count - b.count || a.name.localeCompare(b.name);
      default: return a.name.localeCompare(b.name);
    }
  };

  const parents = useMemo(() => { const ids: string[] = []; const walk = (n: TagNode) => n.children.forEach(c => { if (c.children.size) { ids.push(c.full); walk(c); } }); walk(root); return ids; }, [root]);
  const allCollapsed = parents.length > 0 && parents.every(p => collapsed.has(p));

  const render = (n: TagNode) => [...n.children.values()].sort(cmp).map(c => {
    const isCollapsed = collapsed.has(c.full);
    const hasKids = c.children.size > 0;
    return (
      <div key={c.full} className={cls('tree-item tag-pane-tag', isCollapsed && 'is-collapsed')}>
        <div className="tree-item-self tag-pane-tag-self is-clickable" role="treeitem" tabIndex={0} aria-expanded={hasKids ? !isCollapsed : undefined}
             onClick={() => searchUi.open('tag:#' + c.full)} onKeyDown={e => { if (e.key === 'Enter') searchUi.open('tag:#' + c.full); }}
             onContextMenu={e => { e.preventDefault(); workspace.showMenu([{ title: 'Search for tag', icon: 'search', onClick: () => searchUi.open('tag:#' + c.full) }, { title: 'Copy tag', icon: 'copy', onClick: () => void navigator.clipboard?.writeText('#' + c.full) }], { x: e.clientX, y: e.clientY }); }}>
          {hasKids && <span onClick={e => { e.stopPropagation(); setCollapsed(s => { const x = new Set(s); if (x.has(c.full)) x.delete(c.full); else x.add(c.full); return x; }); }}><CollapseIcon collapsed={isCollapsed} /></span>}
          <div className="tree-item-inner">
            <span className="tree-item-inner-text tag-pane-tag-text"><span className="tag-pane-tag-icon">#</span>{c.name}</span>
          </div>
          <div className="tree-item-flair-outer"><span className="tree-item-flair tag-pane-tag-count">{c.count}</span></div>
        </div>
        {hasKids && !isCollapsed && <div className="tree-item-children">{render(c)}</div>}
      </div>
    );
  });

  const sorts: [Sort, string][] = [['name', 'Name (A to Z)'], ['name-desc', 'Name (Z to A)'], ['freq', 'Frequency (most to least)'], ['freq-asc', 'Frequency (least to most)']];
  return (
    <div className="tag-container">
      <NavHeader>
        <NavButton label={allCollapsed ? 'Expand all' : 'Collapse all'} active={allCollapsed} disabled={!parents.length} onClick={() => setCollapsed(allCollapsed ? new Set() : new Set(parents))}>
          {allCollapsed ? <ChevronsUpDown size={18} /> : <ChevronsDownUp size={18} />}
        </NavButton>
        <NavButton label="Change sort order" onClick={e => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); workspace.showMenu(sorts.map(([k, t]) => ({ title: t, checked: sort === k, onClick: () => setSort(k) })), { x: r.left, y: r.bottom }); }}><ArrowUpDown size={18} /></NavButton>
      </NavHeader>
      <div className="tag-container-content">
        {total === 0 ? <Empty>No tags found.</Empty> : render(root)}
      </div>
    </div>
  );
}
