import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Entry } from '../contract';
import { Icon, IconButton } from '../lib/icons';
import { useVault, vault } from '../store/vault';
import { useLayout } from '../layout/layoutStore';
import { workspace } from '../layout/workspace';
import { explorer, explorerStore, useExplorer, type SortMode } from './explorerStore';
import { basename, dirname, extname, join, stem } from '../lib/path';
import { createFolderIn, createKanban, createMindmap, createNote, deleteEntry, entryMenu, renameTo } from '../commands/actions';

const SORTS: { mode: SortMode; title: string }[] = [
  { mode: 'alphabetical', title: 'File name (A to Z)' },
  { mode: 'alphabeticalReverse', title: 'File name (Z to A)' },
  { mode: 'byModifiedTime', title: 'Modified time (new to old)' },
  { mode: 'byModifiedTimeReverse', title: 'Modified time (old to new)' },
];
const DRAG_TYPE = 'application/x-keesidian-path';
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function sortEntries(list: Entry[], mode: SortMode): Entry[] {
  const folders = list.filter((e) => e.type === 'folder'); const files = list.filter((e) => e.type === 'file');
  const byName = (a: Entry, b: Entry) => collator.compare(basename(a.path), basename(b.path));
  const cmp = mode === 'alphabetical' ? byName : mode === 'alphabeticalReverse' ? (a: Entry, b: Entry) => byName(b, a)
    : mode === 'byModifiedTime' || mode === 'byCreatedTime' ? (a: Entry, b: Entry) => b.mtime - a.mtime || byName(a, b)
    : (a: Entry, b: Entry) => a.mtime - b.mtime || byName(a, b);
  folders.sort(mode.includes('Modified') || mode.includes('Created') ? byName : cmp);
  files.sort(cmp);
  return [...folders, ...files];
}

interface Ctx {
  childrenOf: Map<string, Entry[]>;
  sort: SortMode;
  expanded: Set<string>;
  activeFile: string | null;
  selected: string | null;
  renaming: string | null;
  dragOver: string | null;
  setDragOver(p: string | null): void;
  onDropOn(folder: string, e: React.DragEvent): void;
}

export default function FileExplorer() {
  const entries = useVault((v) => v.entries);
  const sort = useExplorer((s) => s.sort);
  const expandedArr = useExplorer((s) => s.expanded);
  const selected = useExplorer((s) => s.selected);
  const renaming = useExplorer((s) => s.renaming);
  const autoReveal = useExplorer((s) => s.autoReveal);
  const revealTick = useExplorer((s) => s.revealTick);
  const activeFile = useLayout((s) => s.activeFile);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const childrenOf = useMemo(() => {
    const m = new Map<string, Entry[]>();
    for (const e of entries) { const d = dirname(e.path); let a = m.get(d); if (!a) { a = []; m.set(d, a); } a.push(e); }
    return m;
  }, [entries]);
  const expanded = useMemo(() => new Set(expandedArr), [expandedArr]);

  // flat list of visible rows for keyboard navigation
  const visible = useMemo(() => {
    const out: Entry[] = [];
    const walk = (dir: string) => {
      for (const e of sortEntries(childrenOf.get(dir) ?? [], sort)) { out.push(e); if (e.type === 'folder' && expanded.has(e.path)) walk(e.path); }
    };
    walk(''); return out;
  }, [childrenOf, sort, expanded]);

  useEffect(() => { if (autoReveal && activeFile) explorer.expandAncestors(activeFile); }, [autoReveal, activeFile]);
  useEffect(() => {
    const p = explorerStore.getState().revealPath; if (!p) return;
    requestAnimationFrame(() => {
      const el = containerRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(p)}"]`);
      el?.scrollIntoView({ block: 'center' });
    });
  }, [revealTick]);
  useEffect(() => {
    if (!autoReveal || !activeFile) return;
    requestAnimationFrame(() => containerRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(activeFile)}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [autoReveal, activeFile, expandedArr]);

  const onDropOn = useCallback((folder: string, e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation(); setDragOver(null);
    const p = e.dataTransfer.getData(DRAG_TYPE);
    if (p) {
      if (dirname(p) === folder) return;
      const to = join(folder, basename(p));
      vault.rename(p, to).catch((err: Error) => workspace.notice(err.message));
      if (folder) explorer.toggle(folder, true);
      return;
    }
    const files = Array.from(e.dataTransfer.files);
    if (files.length) {
      void (async () => {
        for (const f of files) { try { await vault.upload(f, { dir: folder, name: f.name }); } catch (err) { workspace.notice(`Upload failed: ${(err as Error).message}`); } }
        workspace.notice(`Uploaded ${files.length} file${files.length === 1 ? '' : 's'}.`, 2500);
        if (folder) explorer.toggle(folder, true);
      })();
    }
  }, []);

  const ctx: Ctx = { childrenOf, sort, expanded, activeFile, selected, renaming, dragOver, setDragOver, onDropOn };

  const onKey = (e: React.KeyboardEvent) => {
    if (renaming) return;
    const idx = selected ? visible.findIndex((v) => v.path === selected) : -1;
    const sel = idx >= 0 ? visible[idx] : null;
    if (e.key === 'ArrowDown') { e.preventDefault(); const n = visible[Math.min(visible.length - 1, idx + 1)]; if (n) explorer.select(n.path); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); const n = visible[Math.max(0, idx - 1)]; if (n) explorer.select(n.path); }
    else if (e.key === 'ArrowRight' && sel?.type === 'folder') { e.preventDefault(); explorer.toggle(sel.path, true); }
    else if (e.key === 'ArrowLeft' && sel) { e.preventDefault(); if (sel.type === 'folder' && explorer.isExpanded(sel.path)) explorer.toggle(sel.path, false); else if (dirname(sel.path)) explorer.select(dirname(sel.path)); }
    else if (e.key === 'Enter' && sel) { e.preventDefault(); if (sel.type === 'folder') explorer.toggle(sel.path); else workspace.openFile(sel.path, { newTab: e.ctrlKey || e.metaKey }); }
    else if (e.key === 'F2' && sel) { e.preventDefault(); explorer.startRename(sel.path); }
    else if (e.key === 'Delete' && sel) { e.preventDefault(); void deleteEntry(sel.path); }
  };

  const sortMenu = (ev: React.MouseEvent<HTMLElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    workspace.showMenu(SORTS.map((s) => ({ title: s.title, checked: s.mode === sort, onClick: () => explorer.setSort(s.mode) })), { x: r.left, y: r.bottom + 4 });
  };
  const allFolders = () => vault.entries.filter((e) => e.type === 'folder').map((e) => e.path);
  const anyExpanded = expandedArr.length > 0;
  const where = selected ? (vault.isFolder(selected) ? selected : dirname(selected)) : undefined;

  return (
    <>
      <div className="nav-header">
        <div className="nav-buttons-container">
          <IconButton icon="file-plus" label="New note" className="nav-action-button" onClick={() => void createNote({ dir: where, renameInExplorer: true })} />
          <IconButton icon="network" label="New mindmap" className="nav-action-button" onClick={() => void createMindmap(where ?? '')} />
          <IconButton icon="folder-plus" label="New folder" className="nav-action-button" onClick={() => void createFolderIn(where ?? '')} />
          <IconButton icon="arrow-down-up" label="Change sort order" className="nav-action-button" onClick={sortMenu} />
          <IconButton icon="locate-fixed" label={autoReveal ? 'Disable auto-reveal' : 'Auto-reveal current file'} className="nav-action-button" active={autoReveal} onClick={() => explorer.toggleAutoReveal()} />
          <IconButton icon={anyExpanded ? 'chevrons-down-up' : 'chevrons-up-down'} label={anyExpanded ? 'Collapse all' : 'Expand all'} className="nav-action-button"
            onClick={() => (anyExpanded ? explorer.collapseAll() : explorer.expandAll(allFolders()))} />
        </div>
      </div>
      <div ref={containerRef} className={'nav-files-container node-insert-event' + (dragOver === '' ? ' is-being-dragged-over' : '')} tabIndex={0} onKeyDown={onKey}
        onClick={(e) => { if (e.target === e.currentTarget) explorer.select(null); }}
        onContextMenu={(e) => { if ((e.target as HTMLElement).closest('.tree-item-self')) return; e.preventDefault(); workspace.showMenu(entryMenu('', { isFolder: true, fromExplorer: true }), { x: e.clientX, y: e.clientY }); }}
        onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE) || e.dataTransfer.types.includes('Files')) { e.preventDefault(); if (dragOver !== '') setDragOver(''); } }}
        onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(null); }}
        onDrop={(e) => onDropOn('', e)}>
        <div className="tree-item nav-folder mod-root">
          <div className="tree-item-children nav-folder-children">
            {sortEntries(childrenOf.get('') ?? [], sort).map((e) => <Row key={e.path} entry={e} ctx={ctx} depth={0} />)}
          </div>
        </div>
        {entriesEmpty(childrenOf) && <div className="k-explorer-empty">This vault is empty.<br /><a onClick={() => void createNote({ renameInExplorer: true })}>Create a note</a> · <a onClick={() => void createKanban()}>Create a kanban board</a> · <a onClick={() => void createMindmap()}>Create a mindmap</a></div>}
      </div>
    </>
  );
}
function entriesEmpty(m: Map<string, Entry[]>) { return (m.get('') ?? []).length === 0; }

const Row = memo(function Row({ entry, ctx, depth }: { entry: Entry; ctx: Ctx; depth: number }) {
  return entry.type === 'folder' ? <FolderRow entry={entry} ctx={ctx} depth={depth} /> : <FileRow entry={entry} ctx={ctx} />;
});

function useRowHandlers(path: string, isFolder: boolean) {
  const touchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menu = (x: number, y: number) => { explorer.select(path); workspace.showMenu(entryMenu(path, { isFolder, fromExplorer: true }), { x, y }); };
  return {
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); menu(e.clientX, e.clientY); },
    onTouchStart: (e: React.TouchEvent) => { const t = e.touches[0]; touchTimer.current = setTimeout(() => { touchTimer.current = null; navigator.vibrate?.(10); menu(t.clientX, t.clientY); }, 520); },
    onTouchEnd: () => { if (touchTimer.current) { clearTimeout(touchTimer.current); touchTimer.current = null; } },
    onTouchMove: () => { if (touchTimer.current) { clearTimeout(touchTimer.current); touchTimer.current = null; } },
    onDragStart: (e: React.DragEvent) => { e.stopPropagation(); e.dataTransfer.setData(DRAG_TYPE, path); e.dataTransfer.setData('text/plain', path); e.dataTransfer.effectAllowed = 'copyMove'; },
  };
}

function RenameInput({ path, initial, ext }: { path: string; initial: string; ext: boolean }) {
  const [v, setV] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const commit = async () => {
    if (done.current) return; done.current = true;
    explorer.startRename(null);
    if (v.trim() && v !== initial) { const err = await renameTo(path, v); if (err) workspace.notice(err); }
  };
  void ext;
  return (
    <input ref={ref} className="k-nav-rename" value={v} spellCheck={false} onChange={(e) => setV(e.target.value)}
      onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} draggable={false}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); void commit(); } else if (e.key === 'Escape') { done.current = true; explorer.startRename(null); } }}
      onBlur={() => void commit()} />
  );
}

function FolderRow({ entry, ctx, depth }: { entry: Entry; ctx: Ctx; depth: number }) {
  const open = ctx.expanded.has(entry.path);
  const h = useRowHandlers(entry.path, true);
  const kids = open ? sortEntries(ctx.childrenOf.get(entry.path) ?? [], ctx.sort) : null;
  return (
    <div className={'tree-item nav-folder' + (open ? '' : ' is-collapsed')}>
      <div className={'tree-item-self nav-folder-title is-clickable mod-collapsible' + (open ? '' : ' is-collapsed') + (ctx.selected === entry.path ? ' has-focus' : '') + (ctx.dragOver === entry.path ? ' is-being-dragged-over' : '')}
        data-path={entry.path} draggable={ctx.renaming !== entry.path}
        onClick={() => { explorer.select(entry.path); explorer.toggle(entry.path); }}
        onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE) || e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); if (ctx.dragOver !== entry.path) ctx.setDragOver(entry.path); } }}
        onDragLeave={() => { if (ctx.dragOver === entry.path) ctx.setDragOver(null); }}
        onDrop={(e) => ctx.onDropOn(entry.path, e)}
        {...h}>
        <div className={'tree-item-icon collapse-icon' + (open ? '' : ' is-collapsed')}><Icon name="chevron-right" size={14} strokeWidth={2.5} className="right-triangle" /></div>
        <div className="tree-item-inner nav-folder-title-content">
          {ctx.renaming === entry.path ? <RenameInput path={entry.path} initial={basename(entry.path)} ext={false} /> : basename(entry.path)}
        </div>
      </div>
      {open && (
        <div className="tree-item-children nav-folder-children">
          {kids!.map((e) => <Row key={e.path} entry={e} ctx={ctx} depth={depth + 1} />)}
        </div>
      )}
    </div>
  );
}

function FileRow({ entry, ctx }: { entry: Entry; ctx: Ctx }) {
  const h = useRowHandlers(entry.path, false);
  const ext = extname(entry.path);
  const isMd = ext === 'md';
  const active = ctx.activeFile === entry.path;
  return (
    <div className="tree-item nav-file">
      <div className={'tree-item-self nav-file-title tappable is-clickable' + (active ? ' is-active' : '') + (ctx.selected === entry.path ? ' has-focus' : '')}
        data-path={entry.path} draggable={ctx.renaming !== entry.path}
        onClick={(e) => { explorer.select(entry.path); workspace.openFile(entry.path, { newTab: e.ctrlKey || e.metaKey }); }}
        onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); workspace.openFile(entry.path, { newTab: true }); } }}
        onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
        onMouseEnter={(e) => { if (e.ctrlKey || e.metaKey) workspace.showPreview(entry.path, e.currentTarget); }}
        {...h}>
        <div className="tree-item-inner nav-file-title-content">
          {ctx.renaming === entry.path ? <RenameInput path={entry.path} initial={stem(entry.path)} ext={!isMd} /> : stem(entry.path)}
        </div>
        {!isMd && ctx.renaming !== entry.path && <div className="nav-file-tag">{ext.toUpperCase()}</div>}
      </div>
    </div>
  );
}

