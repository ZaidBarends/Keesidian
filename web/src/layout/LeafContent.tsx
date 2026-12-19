import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import type { EditorMode, MenuItem } from '../contract';
import { Icon, IconButton } from '../lib/icons';
import { ErrorBoundary } from '../lib/ErrorBoundary';
import { useVault, vault } from '../store/vault';
import { ui } from '../store/ui';
import { useDevice } from '../lib/device';
import { basename, dirname } from '../lib/path';
import { isKanban } from '../kanban/format';
import FileExplorer from '../explorer/FileExplorer';
import { layoutActions, useLayout } from './layoutStore';
import type { Leaf, Region, ViewState } from './model';
import { viewTitle } from './viewMeta';
import { setLeafStats } from './statsStore';
import { workspace } from './workspace';
import { entryMenu, createNote, createKanban, createMindmap, renameTo } from '../commands/actions';
import { commands, effectiveHotkeys } from '../commands/registry';
import { hotkeyLabel } from '../commands/hotkeys';

const MarkdownView = lazy(() => import('../editor/MarkdownView'));
const KanbanView = lazy(() => import('../kanban/KanbanView'));
const CanvasView = lazy(() => import('../canvas/CanvasView'));
const PdfViewerView = lazy(() => import('../editor/pdf/PdfViewerView'));
const GraphView = lazy(() => import('../panels/GraphView'));
const panelLoaders: Record<string, () => Promise<{ default: ComponentType<{ activePath: string | null }> }>> = {
  search: () => import('../panels/SearchPanel') as never,
  bookmarks: () => import('../panels/BookmarksPanel') as never,
  tag: () => import('../panels/TagsPanel') as never,
  backlink: () => import('../panels/BacklinksPanel') as never,
  'outgoing-link': () => import('../panels/OutgoingLinksPanel') as never,
  outline: () => import('../panels/OutlinePanel') as never,
  'file-properties': () => import('../panels/PropertiesPanel') as never,
};
const panelCmps: Record<string, ComponentType<{ activePath: string | null }>> = {};
for (const k of Object.keys(panelLoaders)) panelCmps[k] = lazy(panelLoaders[k]) as unknown as ComponentType<{ activePath: string | null }>;

const Loading = () => <div className="k-loading"><div className="k-spinner" /></div>;

/** warm up the heavy chunks once the shell is idle */
export function preloadViews() {
  const idle = (window as unknown as { requestIdleCallback?: (f: () => void) => void }).requestIdleCallback ?? ((f: () => void) => setTimeout(f, 800));
  idle(() => { void import('../editor/MarkdownView'); void import('../kanban/KanbanView'); void import('../canvas/CanvasView'); Object.values(panelLoaders).forEach((l) => void l()); });
}

function editingMode(): EditorMode { return vault.config.livePreview === false ? 'source' : 'live'; }
export function toggleReading(leaf: Leaf) {
  const m = leaf.view.mode ?? 'live';
  layoutActions.setView(leaf.id, { mode: m === 'reading' ? editingMode() : 'reading' });
}
export function toggleSource(leaf: Leaf) {
  const m = leaf.view.mode ?? 'live';
  layoutActions.setView(leaf.id, { mode: m === 'source' ? 'live' : 'source' });
}

/** is the markdown file a kanban board? (re-checked when the file changes remotely) */
function useKanban(path: string | undefined, enabled: boolean): boolean | null {
  const [k, setK] = useState<boolean | null>(() => { const t = path ? vault.peek(path) : undefined; return t === undefined ? null : isKanban(t); });
  useEffect(() => {
    if (!path || !enabled) { setK(false); return; }
    let alive = true;
    const check = async () => { try { const t = await vault.read(path); if (alive) setK(isKanban(t)); } catch { if (alive) setK(false); } };
    void check();
    const off = vault.onChange((c) => { if (c.path === path && !c.local) void check(); });
    return () => { alive = false; off(); };
  }, [path, enabled]);
  return k;
}
export function useLeafIsKanban(leaf: Leaf): boolean {
  return useKanban(leaf.view.file, leaf.view.type === 'markdown') === true && !leaf.view.source;
}

export function LeafContent({ leaf, region, active }: { leaf: Leaf; region: Region; active: boolean }) {
  const v = leaf.view;
  const activeFile = useLayout((s) => s.activeFile);
  const isFileLike = !!v.file;
  const kanbanState = useKanban(v.file, v.type === 'markdown');
  const asKanban = v.type === 'markdown' && !v.source && kanbanState === true;
  const dataType = asKanban ? 'kanban' : v.type;
  const exists = useVault((vv) => (v.file ? vv.exists(v.file) : true));
  const ready = useVault(() => vault.ready);

  let body: React.ReactNode;
  if (v.type === 'empty') body = <EmptyState leaf={leaf} />;
  else if (isFileLike && ready && !exists) body = <MissingFile leaf={leaf} />;
  else if (v.type === 'markdown' || v.type === 'text') {
    if (v.type === 'markdown' && kanbanState === null) body = <Loading />;
    else if (asKanban) body = <Suspense fallback={<Loading />}><KanbanView path={v.file!} /></Suspense>;
    else body = <MarkdownHost leaf={leaf} active={active} forceSource={v.type === 'text' || !!v.source} />;
  } else if (v.type === 'canvas') body = <Suspense fallback={<Loading />}><CanvasView path={v.file!} /></Suspense>;
  else if (v.type === 'pdf') body = <Suspense fallback={<Loading />}><PdfViewerView path={v.file!} /></Suspense>;
  else if (v.type === 'image') body = <ImageView path={v.file!} />;
  else if (v.type === 'audio') body = <div className="k-media-view"><div className="k-media-name">{basename(v.file!)}</div><audio controls src={vault.rawUrl(v.file!)} /></div>;
  else if (v.type === 'video') body = <div className="k-media-view"><video controls playsInline src={vault.rawUrl(v.file!)} /></div>;
  else if (v.type === 'binary') body = <BinaryView path={v.file!} />;
  else if (v.type === 'graph') body = <Suspense fallback={<Loading />}><GraphView local={v.local} activePath={activeFile} /></Suspense>;
  else if (v.type === 'file-explorer') return <div className="workspace-leaf-content" data-type="file-explorer"><FileExplorer /></div>;
  else { const P = panelCmps[v.type]; body = P ? <Suspense fallback={<Loading />}><P activePath={activeFile} /></Suspense> : null; }

  const sidebar = region !== 'main';
  return (
    <div className="workspace-leaf-content" data-type={dataType} data-mode={v.mode}>
      {!sidebar && <ViewHeader leaf={leaf} asKanban={asKanban} />}
      <div className="view-content">
        <ErrorBoundary label={viewTitle(v)} resetKey={v.file + ':' + v.type + ':' + asKanban}>{body}</ErrorBoundary>
      </div>
    </div>
  );
}

function MarkdownHost({ leaf, active, forceSource }: { leaf: Leaf; active: boolean; forceSource: boolean }) {
  const v = leaf.view;
  const onMode = useCallback((m: EditorMode) => layoutActions.setView(leaf.id, { mode: m }), [leaf.id]);
  const onStats = useCallback((s: { words: number; chars: number; selectionChars?: number }) => setLeafStats(leaf.id, s), [leaf.id]);
  const mode: EditorMode = forceSource ? 'source' : v.mode ?? 'live';
  return (
    <Suspense fallback={<Loading />}>
      <MarkdownView path={v.file!} mode={mode} onModeChange={onMode} initialSubpath={v.subpath} initialLine={v.line} active={active} onStats={onStats} />
    </Suspense>
  );
}

function EmptyState({ leaf }: { leaf: Leaf }) {
  const hk = (id: string) => { const c = commands.get(id); const h = c ? effectiveHotkeys(c)[0] : undefined; return h ? ` (${hotkeyLabel(h)})` : ''; };
  const recent = workspace.recentFiles();
  return (
    <div className="empty-state">
      <div className="empty-state-container">
        <div className="empty-state-title">No file is open</div>
        <div className="empty-state-action-list">
          <div className="empty-state-action" onClick={() => void createNote({ where: 'current' })}>Create new note{hk('file-explorer:new-file')}</div>
          <div className="empty-state-action" onClick={() => void createKanban()}>Create kanban board</div>
          <div className="empty-state-action" onClick={() => void createMindmap()}>Create new mindmap{hk('keesidian:new-mindmap')}</div>
          <div className="empty-state-action" onClick={() => void commands.run('switcher:open')}>Go to file{hk('switcher:open')}</div>
          {recent.length > 0 && <div className="empty-state-action" onClick={() => void commands.run('switcher:open')}>See recent files{hk('switcher:open')}</div>}
          <div className="empty-state-action" onClick={() => layoutActions.closeLeaf(leaf.id, true)}>Close</div>
        </div>
      </div>
    </div>
  );
}
function MissingFile({ leaf }: { leaf: Leaf }) {
  const p = leaf.view.file!;
  return (
    <div className="empty-state"><div className="empty-state-container">
      <div className="empty-state-title">&ldquo;{basename(p)}&rdquo; no longer exists</div>
      <div className="empty-state-action-list">
        {leaf.view.type === 'markdown' && <div className="empty-state-action" onClick={() => void vault.create(p, '')}>Create it again</div>}
        <div className="empty-state-action" onClick={() => layoutActions.closeLeaf(leaf.id, true)}>Close tab</div>
      </div>
    </div></div>
  );
}
function ImageView({ path }: { path: string }) {
  const [zoom, setZoom] = useState(false);
  return (
    <div className="image-container" style={{ overflow: 'auto' }}>
      <img src={vault.rawUrl(path)} alt={basename(path)} className={zoom ? 'is-zoomed' : ''} onClick={() => setZoom((z) => !z)} draggable={false} />
    </div>
  );
}
function BinaryView({ path }: { path: string }) {
  return (
    <div className="empty-state"><div className="empty-state-container">
      <div className="empty-state-title">{basename(path)}</div>
      <div className="setting-item-description" style={{ marginBottom: 12 }}>Keesidian cannot display this file type.</div>
      <div className="empty-state-action-list">
        <a className="empty-state-action" href={vault.rawUrl(path)} download={basename(path)}>Download file</a>
        <a className="empty-state-action" href={vault.rawUrl(path)} target="_blank" rel="noopener noreferrer">Open in a browser tab</a>
      </div>
    </div></div>
  );
}

/* ------------------------------ view header ------------------------------ */
function ViewHeader({ leaf, asKanban }: { leaf: Leaf; asKanban: boolean }) {
  const dev = useDevice();
  const v = leaf.view;
  useLayout((s) => s.layout.main); // re-render on history changes
  const canBack = layoutActions.canBack(leaf.id); const canFwd = layoutActions.canForward(leaf.id);
  const [editing, setEditing] = useState(false);
  const title = viewTitle(v);
  const isNote = !!v.file;
  const parts = v.file ? dirname(v.file).split('/').filter(Boolean) : [];

  const moreMenu = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const items: MenuItem[] = [];
    if (v.type === 'markdown' && !asKanban) {
      items.push({ title: v.mode === 'reading' ? 'Edit' : 'Reading view', icon: v.mode === 'reading' ? 'pencil' : 'book-open', onClick: () => toggleReading(leaf) });
      items.push({ title: 'Source mode', icon: 'code', checked: v.mode === 'source', disabled: v.mode === 'reading', onClick: () => toggleSource(leaf) });
      items.push({ separator: true, title: '' });
    }
    if (asKanban) items.push({ title: 'Open as markdown', icon: 'file-text', onClick: () => layoutActions.setView(leaf.id, { source: true }) }, { separator: true, title: '' });
    items.push({ title: 'Split right', icon: 'separator-vertical', onClick: () => { layoutActions.split(leaf.id, 'right'); } },
      { title: 'Split down', icon: 'separator-horizontal', onClick: () => { layoutActions.split(leaf.id, 'down'); } },
      { title: leaf.pinned ? 'Unpin' : 'Pin', icon: leaf.pinned ? 'pin-off' : 'pin', onClick: () => layoutActions.togglePin(leaf.id) });
    if (v.file) items.push({ separator: true, title: '' }, ...entryMenu(v.file, { isFolder: false }).filter((m) => !/^Open (in|to|below)/.test(m.title)));
    items.push({ separator: true, title: '' }, { title: 'Close', icon: 'x', onClick: () => layoutActions.closeLeaf(leaf.id, true) });
    workspace.showMenu(items, { x: r.right - 200, y: r.bottom + 4 });
  };

  return (
    <div className="view-header">
      {dev.mobile && <IconButton icon="panel-left" label="Open navigation" className="view-header-left-toggle" onClick={() => ui.setDrawer('left', true)} />}
      <div className="view-header-nav-buttons">
        <IconButton icon="arrow-left" label="Navigate back" disabled={!canBack} onClick={() => layoutActions.back(leaf.id)} />
        <IconButton icon="arrow-right" label="Navigate forward" disabled={!canFwd} onClick={() => layoutActions.forward(leaf.id)} />
      </div>
      <div className="view-header-title-container mod-at-start">
        {parts.length > 0 && !dev.phone && (
          <div className="view-header-title-parent">
            {parts.map((p, i) => (
              <span key={i}><span className="view-header-breadcrumb">{p}</span><span className="view-header-breadcrumb-separator">/</span></span>
            ))}
          </div>
        )}
        {editing && v.file ? (
          <TitleEditor path={v.file} initial={title} done={() => setEditing(false)} />
        ) : (
          <div className="view-header-title" onClick={() => { if (isNote && v.type !== 'binary') setEditing(true); }}>{title}</div>
        )}
      </div>
      <div className="view-actions">
        {v.type === 'markdown' && !asKanban && (
          <IconButton icon={v.mode === 'reading' ? 'pencil' : 'book-open'} className="view-action"
            label={v.mode === 'reading' ? 'Current view: reading\nClick to edit' : 'Current view: editing\nClick to read'} onClick={() => toggleReading(leaf)} />
        )}
        {asKanban && <IconButton icon="file-text" className="view-action" label="Open as markdown" onClick={() => layoutActions.setView(leaf.id, { source: true })} />}
        {v.type === 'markdown' && v.source && <IconButton icon="square-kanban" className="view-action" label="Open as kanban board" onClick={() => layoutActions.setView(leaf.id, { source: false })} />}
        {v.type !== 'empty' && <IconButton icon="more-vertical" className="view-action" label="More options" onClick={moreMenu} />}
        {dev.mobile && <IconButton icon="panel-right" label="Open sidebar" className="view-header-right-toggle" onClick={() => ui.setDrawer('right', true)} />}
      </div>
    </div>
  );
}

function TitleEditor({ path, initial, done }: { path: string; initial: string; done: () => void }) {
  const [val, setVal] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const fin = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const commit = async () => {
    if (fin.current) return; fin.current = true;
    if (val.trim() && val !== initial) { const err = await renameTo(path, val); if (err) workspace.notice(err); }
    done();
  };
  return (
    <input ref={ref} className="view-header-title k-title-input" value={val} spellCheck={false} style={{ width: Math.max(8, val.length + 2) + 'ch' }}
      onChange={(e) => setVal(e.target.value)} onBlur={() => void commit()}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void commit(); } else if (e.key === 'Escape') { fin.current = true; done(); } }} />
  );
}

export function leafNeedsKanbanIcon(v: ViewState) { return v.type === 'markdown' && !v.source && v.file ? isKanban(vault.peek(v.file) ?? '') : false; }
export { Icon };
