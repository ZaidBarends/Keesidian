import { useEffect, useRef, useState } from 'react';
import { Icon, IconButton } from '../lib/icons';
import { useVault, useSyncStatus, vault } from '../store/vault';
import { ui, useUi } from '../store/ui';
import { layoutActions, useLayout } from './layoutStore';
import { useLeafStats } from './statsStore';
import { workspace } from './workspace';
import { commands, effectiveHotkeys, hasEditor } from '../commands/registry';
import { hotkeyLabel } from '../commands/hotkeys';
import { openSettings } from '../settings/SettingsModal';
import { SidebarSplit } from './WorkspaceView';
import { useDevice } from '../lib/device';
import { viewIcon, viewTitle } from './viewMeta';
import type { EditorCommand } from '../contract';

function label(id: string, text: string): string {
  const c = commands.get(id); const h = c ? effectiveHotkeys(c)[0] : undefined;
  return h ? `${text} (${hotkeyLabel(h)})` : text;
}

/* ------------------------------ ribbon ------------------------------ */
export function Ribbon() {
  useVault((v) => v.config);
  const items: { icon: string; id: string; text: string; plugin?: string }[] = [
    { icon: 'navigation', id: 'switcher:open', text: 'Open quick switcher', plugin: 'switcher' },
    { icon: 'git-fork', id: 'graph:open', text: 'Open graph view', plugin: 'graph' },
    { icon: 'square-pen', id: 'file-explorer:new-file', text: 'Create new note' },
    { icon: 'square-kanban', id: 'keesidian:new-kanban', text: 'Create new kanban board' },
    { icon: 'network', id: 'keesidian:new-mindmap', text: 'Create new mindmap' },
    { icon: 'calendar-days', id: 'daily-notes:open', text: "Open today's daily note", plugin: 'daily-notes' },
    { icon: 'terminal', id: 'command-palette:open', text: 'Open command palette', plugin: 'command-palette' },
  ];
  return (
    <div className="workspace-ribbon side-dock-ribbon mod-left">
      <div className="side-dock-actions">
        {items.filter((i) => !i.plugin || vault.isPluginEnabled(i.plugin)).map((i) => (
          <div key={i.id} className="side-dock-ribbon-action clickable-icon" role="button" tabIndex={0} aria-label={label(i.id, i.text)} title={label(i.id, i.text)}
            onClick={() => void commands.run(i.id)}><Icon name={i.icon} /></div>
        ))}
      </div>
      <div className="side-dock-settings">
        <div className="side-dock-ribbon-action clickable-icon" role="button" tabIndex={0} aria-label="Settings" title={label('app:open-settings', 'Settings')} onClick={() => openSettings()}><Icon name="settings" /></div>
      </div>
    </div>
  );
}

/* ------------------------------ status bar ------------------------------ */
export function StatusBar() {
  const lastRoot = useLayout((s) => s.lastRoot);
  const activeFile = useLayout((s) => s.activeFile);
  const stats = useLeafStats(lastRoot);
  const backlinks = useVault((v) => (activeFile ? v.backlinksOf(activeFile).length : 0));
  const sync = useSyncStatus();
  const wc = vault.isPluginEnabled('word-count'); const bl = vault.isPluginEnabled('backlink');
  const text = sync.state === 'offline' ? `Offline${sync.pending ? ` · ${sync.pending} pending` : ''}` : sync.state === 'syncing' ? `Syncing${sync.pending ? ` (${sync.pending})` : '…'}` : 'Synced';
  const icon = sync.state === 'offline' ? 'cloud-off' : sync.state === 'syncing' ? 'refresh-cw' : 'check';
  return (
    <div className="status-bar">
      {bl && activeFile && <div className="status-bar-item plugin-backlink mod-clickable" onClick={() => layoutActions.revealPanel('backlink', 'right')}><span className="status-bar-item-segment">{backlinks} backlink{backlinks === 1 ? '' : 's'}</span></div>}
      {wc && stats && activeFile?.endsWith('.md') && (
        <div className="status-bar-item plugin-word-count">
          <span className="status-bar-item-segment">{stats.words} word{stats.words === 1 ? '' : 's'}</span>
          <span className="status-bar-item-segment">{stats.selectionChars ? `${stats.selectionChars} of ${stats.chars}` : stats.chars} character{stats.chars === 1 ? '' : 's'}</span>
        </div>
      )}
      <div className={'status-bar-item k-sync mod-clickable is-' + sync.state} aria-label={sync.error ? `Last error: ${sync.error}` : 'Sync status'} title={sync.error ?? text}
        onClick={() => openSettings('sync')}>
        <span className={'status-bar-item-icon' + (sync.state === 'syncing' ? ' k-spin' : '')}><Icon name={icon} size={14} /></span>
        <span className="status-bar-item-segment">{text}</span>
      </div>
    </div>
  );
}

/* ------------------------------ mobile ------------------------------ */
export function MobileDrawers() {
  const left = useUi((s) => s.leftDrawer); const right = useUi((s) => s.rightDrawer);
  const touch = useRef<{ x: number; y: number; side: 'left' | 'right' | 'close' | null } | null>(null);
  useEffect(() => {
    const start = (e: TouchEvent) => {
      const t = e.touches[0]; const w = window.innerWidth;
      const st = uiStoreState();
      if (st.leftDrawer || st.rightDrawer) { touch.current = { x: t.clientX, y: t.clientY, side: 'close' }; return; }
      if (t.clientX < 18) touch.current = { x: t.clientX, y: t.clientY, side: 'left' };
      else if (t.clientX > w - 18) touch.current = { x: t.clientX, y: t.clientY, side: 'right' };
      else touch.current = null;
    };
    const end = (e: TouchEvent) => {
      const s = touch.current; touch.current = null; if (!s) return;
      const t = e.changedTouches[0]; const dx = t.clientX - s.x; const dy = Math.abs(t.clientY - s.y);
      if (dy > Math.abs(dx)) return;
      if (s.side === 'left' && dx > 60) ui.setDrawer('left', true);
      else if (s.side === 'right' && dx < -60) ui.setDrawer('right', true);
      else if (s.side === 'close') { if (uiStoreState().leftDrawer && dx < -70) ui.setDrawer('left', false); if (uiStoreState().rightDrawer && dx > 70) ui.setDrawer('right', false); }
    };
    document.addEventListener('touchstart', start, { passive: true }); document.addEventListener('touchend', end, { passive: true });
    return () => { document.removeEventListener('touchstart', start); document.removeEventListener('touchend', end); };
  }, []);
  return (
    <>
      <div className={'workspace-drawer-backdrop' + (left || right ? ' is-active' : '')} onClick={() => { ui.setDrawer('left', false); ui.setDrawer('right', false); }} />
      {(['left', 'right'] as const).map((side) => (
        <div key={side} className={`workspace-drawer mod-${side}` + ((side === 'left' ? left : right) ? ' is-active' : '')}>
          <div className="workspace-drawer-inner">
            <div className="workspace-drawer-header">
              <div className="workspace-drawer-header-name">{side === 'left' ? 'Keesidian' : 'Details'}</div>
              <div className="workspace-drawer-header-icon-container">
                {side === 'left' && <IconButton icon="settings" label="Settings" onClick={() => { ui.setDrawer('left', false); openSettings(); }} />}
                <IconButton icon="x" label="Close" onClick={() => ui.setDrawer(side, false)} />
              </div>
            </div>
            <div className="workspace-drawer-active-tab-container"><SidebarSplit side={side} drawer /></div>
          </div>
        </div>
      ))}
    </>
  );
}
import { uiStore } from '../store/ui';
const uiStoreState = () => uiStore.getState();

export function MobileNavbar() {
  const active = useLayout((s) => s.layout.active);
  const tabsCount = useLayout((s) => { let n = 0; const w = (x: { type: string; children?: unknown[] }) => { if (x.type === 'tabs') n += (x.children as unknown[]).length; else (x.children as { type: string; children?: unknown[] }[]).forEach(w); }; w(s.layout.main as never); return n; });
  const target = layoutActions.targetLeaf();
  void active;
  const tabsMenu = (e: React.MouseEvent<HTMLElement>) => {
    const leaves = (function collect(): { id: string; view: import('./model').ViewState }[] {
      const out: { id: string; view: import('./model').ViewState }[] = [];
      const l = layoutActions.activeLeaf(); void l;
      const walk = (n: import('./model').Node) => { if (n.type === 'tabs') n.children.forEach((c) => out.push({ id: c.id, view: c.view })); else n.children.forEach(walk); };
      walk(getMain()); return out;
    })();
    const r = e.currentTarget.getBoundingClientRect();
    workspace.showMenu([
      ...leaves.map((l) => ({ title: viewTitle(l.view), icon: viewIcon(l.view), checked: l.id === target?.id, onClick: () => layoutActions.activate(l.id) })),
      { separator: true, title: '' },
      { title: 'New tab', icon: 'plus', onClick: () => layoutActions.newTab() },
      ...(target ? [{ title: 'Close current tab', icon: 'x', onClick: () => layoutActions.closeLeaf(target.id, true) }] : []),
    ], { x: r.left, y: r.top - 8 });
  };
  const newMenu = (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    workspace.showMenu([
      { title: 'New note', icon: 'file-plus', onClick: () => void commands.run('file-explorer:new-file') },
      { title: 'New kanban board', icon: 'square-kanban', onClick: () => void commands.run('keesidian:new-kanban') },
      { title: 'New mindmap', icon: 'network', onClick: () => void commands.run('keesidian:new-mindmap') },
      { title: "Today's daily note", icon: 'calendar-days', onClick: () => void commands.run('daily-notes:open') },
    ], { x: r.left, y: r.top - 8 });
  };
  return (
    <div className="mobile-navbar">
      <div className="mobile-navbar-actions">
        <IconButton icon="menu" className="mobile-navbar-action" label="Navigation" onClick={() => ui.setDrawer('left', true)} />
        <IconButton icon="arrow-left" className="mobile-navbar-action" label="Back" disabled={!target || !layoutActions.canBack(target.id)} onClick={() => target && layoutActions.back(target.id)} />
        <IconButton icon="arrow-right" className="mobile-navbar-action" label="Forward" disabled={!target || !layoutActions.canForward(target.id)} onClick={() => target && layoutActions.forward(target.id)} />
        <IconButton icon="plus" className="mobile-navbar-action" label="New" onClick={newMenu} />
        <div className="mobile-navbar-action clickable-icon mod-tabs" role="button" aria-label="Tabs" onClick={tabsMenu}><span className="k-tab-count">{tabsCount}</span></div>
        <IconButton icon="search" className="mobile-navbar-action" label="Quick switcher" onClick={() => void commands.run('switcher:open')} />
      </div>
    </div>
  );
}
import { getLayout } from './layoutStore';
const getMain = () => getLayout().main;

const TOOLBAR: { icon: string; cmd: EditorCommand | 'undo' | 'redo'; label: string; arg?: unknown }[] = [
  { icon: 'undo-2', cmd: 'undo', label: 'Undo' }, { icon: 'redo-2', cmd: 'redo', label: 'Redo' },
  { icon: 'heading', cmd: 'heading', label: 'Heading', arg: 2 },
  { icon: 'bold', cmd: 'bold', label: 'Bold' }, { icon: 'italic', cmd: 'italic', label: 'Italic' }, { icon: 'highlighter', cmd: 'highlight', label: 'Highlight' },
  { icon: 'link', cmd: 'wikilink', label: 'Internal link' }, { icon: 'image-plus', cmd: 'insert-image', label: 'Insert image' },
  { icon: 'square-check', cmd: 'task', label: 'Checkbox' }, { icon: 'list', cmd: 'bullet', label: 'Bullet list' }, { icon: 'list-ordered', cmd: 'numbered', label: 'Numbered list' },
  { icon: 'indent-increase', cmd: 'indent', label: 'Indent' }, { icon: 'indent-decrease', cmd: 'outdent', label: 'Outdent' },
  { icon: 'code', cmd: 'code', label: 'Code' }, { icon: 'quote', cmd: 'quote', label: 'Quote' }, { icon: 'hash', cmd: 'tag', label: 'Tag' },
  { icon: 'file-type', cmd: 'insert-pdf', label: 'PDF preview' },
];
export function MobileToolbar() {
  const dev = useDevice();
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    const check = () => setFocused(!!document.activeElement?.closest?.('.cm-editor'));
    document.addEventListener('focusin', check); document.addEventListener('focusout', () => setTimeout(check, 50));
    return () => document.removeEventListener('focusin', check);
  }, []);
  const mode = useLayout((s) => { const f = s.layout.active; void f; return layoutActions.activeLeaf()?.view.mode; });
  if (!dev.mobile || mode === 'reading' || !(focused || dev.keyboardOpen) || !hasEditor()) return null;
  const run = (b: (typeof TOOLBAR)[number]) => {
    const ed = workspace.getActiveEditor(); if (!ed) return;
    if (b.cmd === 'undo') ed.undo(); else if (b.cmd === 'redo') ed.redo();
    else if (b.cmd === 'insert-pdf') void commands.run('keesidian:insert-pdf');
    else ed.exec(b.cmd, b.arg);
  };
  return (
    <div className="mobile-toolbar">
      <div className="mobile-toolbar-options-container">
        {TOOLBAR.map((b) => (
          <div key={b.label} className="mobile-toolbar-option clickable-icon" role="button" aria-label={b.label}
            onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => run(b)}><Icon name={b.icon} size={20} /></div>
        ))}
      </div>
    </div>
  );
}
