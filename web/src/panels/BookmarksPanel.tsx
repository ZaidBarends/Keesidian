import { useCallback, useEffect, useRef, useState } from 'react';
import { Bookmark, BookmarkPlus, ChevronsDownUp, ChevronsUpDown, FileText, Folder, FolderPlus, Search as SearchIcon } from 'lucide-react';
import { workspace } from '../layout/workspace';
import type { MenuItem } from '../contract';
import { searchUi, useSearchStore } from './searchStore';
import { BOOKMARKS_EVENT, containsTarget, loadBookmarks, saveBookmarks, type BookmarkItem, type BookmarksConfig } from './bookmarks';
import { CollapseIcon, Empty, NavButton, NavHeader, baseName, cls, isNewTab } from './ui';
import { promptModal } from '../kanban/dialogs';

type Path = number[];

function getList(items: BookmarkItem[], path: Path): BookmarkItem[] {
  let cur = items;
  for (const i of path) { const g = cur[i]; if (!g || g.type !== 'group') return cur; cur = g.items; }
  return cur;
}
function label(it: BookmarkItem): string {
  if (it.title) return it.title;
  switch (it.type) {
    case 'file': return baseName(it.path) + (it.subpath ? ' ' + it.subpath : '');
    case 'folder': return it.path || '/';
    case 'search': return it.query;
    default: return it.title;
  }
}

export default function BookmarksPanel({ activePath }: { activePath: string | null }) {
  const [cfg, setCfg] = useState<BookmarksConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const query = useSearchStore(s => s.query);
  const cfgRef = useRef<BookmarksConfig | null>(null);
  cfgRef.current = cfg;

  const load = useCallback(() => { loadBookmarks().then(c => { setCfg(c); setError(null); }).catch(e => setError(String(e?.message ?? e))); }, []);
  useEffect(() => {
    load();
    window.addEventListener(BOOKMARKS_EVENT, load);
    window.addEventListener('focus', load);
    document.addEventListener('visibilitychange', load);
    return () => { window.removeEventListener(BOOKMARKS_EVENT, load); window.removeEventListener('focus', load); document.removeEventListener('visibilitychange', load); };
  }, [load]);

  const mutate = (fn: (c: BookmarksConfig) => void) => {
    const base = cfgRef.current;
    if (!base) return;
    const next = structuredClone(base);
    fn(next);
    setCfg(next);
    saveBookmarks(next).catch(e => { workspace.notice(`Could not save bookmarks: ${e?.message ?? e}`, 5000); load(); });
  };

  const open = (it: BookmarkItem, e?: { ctrlKey: boolean; metaKey: boolean; button?: number }) => {
    const nt = e ? isNewTab(e) : false;
    if (it.type === 'file') workspace.openFile(it.path, { newTab: nt, subpath: it.subpath });
    else if (it.type === 'search') searchUi.open(it.query);
    else if (it.type === 'folder') searchUi.open(it.path ? `path:"${it.path}"` : '');
  };

  const menu = (it: BookmarkItem, path: Path, idx: number, at: { x: number; y: number }) => {
    const list = cfg ? getList(cfg.items, path) : [];
    const groups: { title: string; path: Path }[] = [];
    const walk = (items: BookmarkItem[], p: Path) => items.forEach((x, i) => { if (x.type === 'group') { groups.push({ title: x.title, path: [...p, i] }); walk(x.items, [...p, i]); } });
    if (cfg) walk(cfg.items, []);
    const items: MenuItem[] = [];
    if (it.type !== 'group') items.push({ title: 'Open', icon: 'file', onClick: () => open(it) });
    if (it.type === 'file') items.push({ title: 'Open in new tab', icon: 'file-plus', onClick: () => open(it, { ctrlKey: true, metaKey: false }) }, { title: 'Open to the right', icon: 'separator-vertical', onClick: () => workspace.openFile(it.path, { split: 'right', subpath: it.subpath }) });
    items.push({ separator: true, title: '' });
    items.push({ title: 'Rename…', icon: 'pencil', onClick: () => promptModal({ title: 'Rename bookmark', value: label(it), cta: 'Rename', onSubmit: v => mutate(c => { const t = getList(c.items, path)[idx]; if (t) t.title = v; }) }) });
    items.push({ title: 'Move up', icon: 'arrow-up', disabled: idx === 0, onClick: () => mutate(c => { const l = getList(c.items, path); [l[idx - 1], l[idx]] = [l[idx], l[idx - 1]]; }) });
    items.push({ title: 'Move down', icon: 'arrow-down', disabled: idx >= list.length - 1, onClick: () => mutate(c => { const l = getList(c.items, path); [l[idx + 1], l[idx]] = [l[idx], l[idx + 1]]; }) });
    const own = [...path, idx];
    const targets = groups.filter(g => !(it.type === 'group' && g.path.length >= own.length && own.every((v, i) => g.path[i] === v)));
    if (targets.length || path.length) {
      items.push({
        title: 'Move to group', icon: 'folder-input', submenu: [
          ...(path.length ? [{ title: '(top level)', onClick: () => mutate(c => { const [m] = getList(c.items, path).splice(idx, 1); c.items.push(m); }) }] : []),
          ...targets.map(g => ({ title: g.title || 'Untitled group', onClick: () => mutate(c => { const [m] = getList(c.items, path).splice(idx, 1); const t = getList(c.items, g.path.slice(0, -1))[g.path[g.path.length - 1]]; if (t?.type === 'group') t.items.push(m); }) })),
        ],
      });
    }
    items.push({ separator: true, title: '' });
    items.push({ title: 'Remove bookmark', icon: 'trash-2', danger: true, onClick: () => mutate(c => { getList(c.items, path).splice(idx, 1); }) });
    workspace.showMenu(items, at);
  };

  const render = (items: BookmarkItem[], path: Path): JSX.Element[] => items.map((it, idx) => {
    const key = [...path, idx].join('.');
    const isGroup = it.type === 'group';
    const isCollapsed = collapsed.has(key);
    const active = it.type === 'file' && it.path === activePath;
    return (
      <div key={key + label(it)} className={cls('tree-item bookmark', isCollapsed && 'is-collapsed')}>
        <div className={cls('tree-item-self bookmark is-clickable', active && 'is-active')} role="treeitem" tabIndex={0} aria-expanded={isGroup ? !isCollapsed : undefined}
             onClick={e => { if (isGroup) setCollapsed(s => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; }); else open(it, e); }}
             onAuxClick={e => { if (e.button === 1 && !isGroup) open(it, e); }}
             onKeyDown={e => { if (e.key === 'Enter') { if (isGroup) setCollapsed(s => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; }); else open(it); } }}
             onContextMenu={e => { e.preventDefault(); menu(it, path, idx, { x: e.clientX, y: e.clientY }); }}>
          {isGroup ? <CollapseIcon collapsed={isCollapsed} /> : (
            <div className="tree-item-icon">{it.type === 'file' ? <FileText size={14} /> : it.type === 'folder' ? <Folder size={14} /> : <SearchIcon size={14} />}</div>
          )}
          <div className="tree-item-inner">{label(it)}</div>
          <div className="tree-item-flair-outer">
            <span className="clickable-icon bookmark-more" role="button" aria-label="Bookmark options" onClick={e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); menu(it, path, idx, { x: r.left, y: r.bottom }); }}>⋯</span>
          </div>
        </div>
        {isGroup && !isCollapsed && <div className="tree-item-children">{it.items.length ? render(it.items, [...path, idx]) : <Empty>Empty group.</Empty>}</div>}
      </div>
    );
  });

  const groupKeys: string[] = [];
  const collect = (items: BookmarkItem[], p: Path) => items.forEach((x, i) => { if (x.type === 'group') { groupKeys.push([...p, i].join('.')); collect(x.items, [...p, i]); } });
  if (cfg) collect(cfg.items, []);
  const allCollapsed = groupKeys.length > 0 && groupKeys.every(k => collapsed.has(k));
  const fileItem: BookmarkItem | null = activePath ? { type: 'file', path: activePath, ctime: 0 } : null;
  const hasFile = !!(cfg && fileItem && containsTarget(cfg.items, fileItem));
  const searchItem: BookmarkItem | null = query.trim() ? { type: 'search', query: query.trim(), ctime: 0 } : null;
  const hasSearch = !!(cfg && searchItem && containsTarget(cfg.items, searchItem));

  return (
    <div className="bookmarks-pane">
      <NavHeader>
        <NavButton label={hasFile ? 'Remove bookmark for active file' : 'Bookmark active file'} active={hasFile} disabled={!activePath || !cfg} onClick={() => mutate(c => {
          if (!activePath) return;
          const rm = (items: BookmarkItem[]): BookmarkItem[] => items.filter(i => !(i.type === 'file' && i.path === activePath && !i.subpath)).map(i => (i.type === 'group' ? { ...i, items: rm(i.items) } : i));
          if (hasFile) c.items = rm(c.items); else c.items.push({ type: 'file', path: activePath, ctime: Date.now() });
        })}><Bookmark size={18} /></NavButton>
        <NavButton label="Bookmark current search" disabled={!searchItem || hasSearch || !cfg} onClick={() => mutate(c => { c.items.push({ type: 'search', query: query.trim(), ctime: Date.now() }); })}><BookmarkPlus size={18} /></NavButton>
        <NavButton label="New group" disabled={!cfg} onClick={() => promptModal({ title: 'New bookmark group', placeholder: 'Group name', cta: 'Create', onSubmit: v => mutate(c => { c.items.push({ type: 'group', title: v, items: [], ctime: Date.now() }); }) })}><FolderPlus size={18} /></NavButton>
        <NavButton label={allCollapsed ? 'Expand all' : 'Collapse all'} active={allCollapsed} disabled={!groupKeys.length} onClick={() => setCollapsed(allCollapsed ? new Set() : new Set(groupKeys))}>
          {allCollapsed ? <ChevronsUpDown size={18} /> : <ChevronsDownUp size={18} />}
        </NavButton>
      </NavHeader>
      <div className="bookmarks-content">
        {error && <Empty>Could not load bookmarks: {error}</Empty>}
        {!error && !cfg && <Empty>Loading…</Empty>}
        {cfg && (cfg.items.length ? render(cfg.items, []) : <Empty>No bookmarks yet. Use the bookmark button to add the active file.</Empty>)}
      </div>
    </div>
  );
}
