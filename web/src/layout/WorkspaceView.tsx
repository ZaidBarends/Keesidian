import { createContext, Fragment, useContext, useRef, useState, type CSSProperties } from 'react';
import type { MenuItem } from '../contract';
import { Icon, IconButton } from '../lib/icons';
import { layoutActions, useLayout } from './layoutStore';
import { SIDEBAR_MAX, SIDEBAR_MIN, allLeaves, type Leaf, type Node, type Region, type Sidebar, type Split, type Tabs } from './model';
import { LeafContent, useLeafIsKanban } from './LeafContent';
import { viewIcon, viewTitle } from './viewMeta';
import { workspace } from './workspace';
import { entryMenu } from '../commands/actions';
import { copyText, clamp } from '../lib/util';
import { useDevice } from '../lib/device';
import { explorer } from '../explorer/explorerStore';

interface RootInfo { first: string; last: string; }
const RootCtx = createContext<RootInfo>({ first: '', last: '' });

let dragLeaf: string | null = null;
const DRAG_PATH = 'application/x-keesidian-path';
const hasDrag = (e: React.DragEvent) => dragLeaf !== null || e.dataTransfer.types.includes(DRAG_PATH);

/* ------------------------------ top level ------------------------------ */
export function MainWorkspace() {
  const main = useLayout((s) => s.layout.main);
  const info: RootInfo = { first: firstTabsId(main), last: lastTabsId(main) };
  return (
    <RootCtx.Provider value={info}>
      <SplitView node={main} region="main" root />
    </RootCtx.Provider>
  );
}
function firstTabsId(n: Node): string { return n.type === 'tabs' ? n.id : n.children.length ? firstTabsId(n.children[0]) : ''; }
function lastTabsId(n: Node): string { return n.type === 'tabs' ? n.id : n.children.length ? lastTabsId(n.children[n.children.length - 1]) : ''; }

export function SidebarSplit({ side, drawer = false }: { side: 'left' | 'right'; drawer?: boolean }) {
  const sb = useLayout((s) => s.layout[side]);
  const [resizing, setResizing] = useState(false);
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drawer) return;
    e.preventDefault(); setResizing(true);
    const x0 = e.clientX; const w0 = sb.width;
    const el = e.currentTarget; el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => layoutActions.setSidebarWidth(side, w0 + (side === 'left' ? ev.clientX - x0 : x0 - ev.clientX));
    const up = () => { setResizing(false); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };
  const collapsed = sb.collapsed && !drawer;
  return (
    <div className={`workspace-split mod-horizontal mod-${side}-split` + (collapsed ? ' is-collapsed' : '') + (resizing ? ' is-resizing' : '')}
      style={drawer ? undefined : { width: collapsed ? 0 : clamp(sb.width, SIDEBAR_MIN, SIDEBAR_MAX) }}>
      {sb.children.length ? <SplitBody node={sb} region={side} /> : <div className="k-sidebar-empty">No panels. Use the command palette to open one.</div>}
      {!drawer && <div className="workspace-leaf-resize-handle" onPointerDown={startResize} onDoubleClick={() => layoutActions.setSidebarWidth(side, 300)} />}
    </div>
  );
}

function SplitView({ node, region, root = false }: { node: Split; region: Region; root?: boolean }) {
  return (
    <div className={`workspace-split ${node.direction === 'vertical' ? 'mod-vertical' : 'mod-horizontal'}` + (root ? ' mod-root' : '')} data-id={node.id}>
      <SplitBody node={node} region={region} />
    </div>
  );
}

function SplitBody({ node, region }: { node: Split; region: Region }) {
  const ref = useRef<HTMLDivElement>(null);
  const vertical = node.direction === 'vertical';
  const startResize = (i: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const parent = ref.current?.parentElement; if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const total = node.sizes.reduce((a, b) => a + b, 0);
    const px = vertical ? rect.width : rect.height;
    const unit = total / Math.max(1, px);
    const p0 = vertical ? e.clientX : e.clientY; const s0 = node.sizes[i - 1]; const s1 = node.sizes[i];
    const min = total * 0.06;
    const el = e.currentTarget; el.setPointerCapture(e.pointerId);
    let raf = 0;
    const move = (ev: PointerEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const d = ((vertical ? ev.clientX : ev.clientY) - p0) * unit;
        const a = clamp(s0 + d, min, s0 + s1 - min);
        const sizes = [...node.sizes]; sizes[i - 1] = a; sizes[i] = s0 + s1 - a;
        layoutActions.setSplitSizes(node.id, sizes);
      });
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };
  const dirStyle: CSSProperties = { display: 'contents' };
  return (
    <div ref={ref} style={region === 'main' ? { display: 'contents' } : dirStyle} data-region={region}>
      {node.children.map((c, i) => (
        <Fragment key={c.id}>
          {i > 0 && (
            <div className={'k-resize-gutter ' + (vertical ? 'mod-vertical' : 'mod-horizontal')}>
              <div className="workspace-leaf-resize-handle" onPointerDown={startResize(i)} />
            </div>
          )}
          {c.type === 'split'
            ? <div className={`workspace-split ${c.direction === 'vertical' ? 'mod-vertical' : 'mod-horizontal'}`} style={{ flexGrow: node.sizes[i] ?? 1 }} data-id={c.id}><SplitBody node={c} region={region} /></div>
            : <TabsView tabs={c} region={region} size={node.sizes[i] ?? 1} />}
        </Fragment>
      ))}
    </div>
  );
}

/* ------------------------------ tabs ------------------------------ */
type DropZone = 'center' | 'left' | 'right' | 'top' | 'bottom';

function TabsView({ tabs, region, size }: { tabs: Tabs; region: Region; size: number }) {
  const activeId = useLayout((s) => s.layout.active);
  const root = useContext(RootCtx);
  const dev = useDevice();
  const visited = useRef(new Set<string>());
  const [zone, setZone] = useState<DropZone | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const cur = tabs.children[tabs.current] ?? tabs.children[0];
  if (cur) visited.current.add(cur.id);
  const groupActive = tabs.children.some((c) => c.id === activeId);
  const isMain = region === 'main';

  const zoneFor = (e: React.DragEvent): DropZone => {
    const r = containerRef.current!.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width; const y = (e.clientY - r.top) / r.height;
    if (x < 0.22) return 'left'; if (x > 0.78) return 'right'; if (y < 0.22) return 'top'; if (y > 0.78) return 'bottom'; return 'center';
  };
  const onDragOver = (e: React.DragEvent) => {
    if (!hasDrag(e) || !isMain) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    const z = zoneFor(e); if (z !== zone) setZone(z);
  };
  const onDrop = (e: React.DragEvent) => {
    if (!hasDrag(e) || !isMain) return;
    e.preventDefault(); e.stopPropagation();
    const z = zoneFor(e); setZone(null);
    if (dragLeaf) {
      const id = dragLeaf; dragLeaf = null;
      if (z === 'center') layoutActions.moveLeaf(id, { tabsId: tabs.id, index: tabs.children.length });
      else layoutActions.moveLeaf(id, { tabsId: tabs.id, edge: z });
      return;
    }
    const p = e.dataTransfer.getData(DRAG_PATH);
    if (p) {
      if (cur) layoutActions.activate(cur.id);
      workspace.openFile(p, z === 'center' ? { newTab: true } : { split: z === 'left' || z === 'right' ? 'right' : 'down' });
    }
  };
  const tabList = (ev: React.MouseEvent<HTMLElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    workspace.showMenu(tabs.children.map((c) => ({ title: viewTitle(c.view), icon: viewIcon(c.view), checked: c.id === cur?.id, onClick: () => layoutActions.activate(c.id) })), { x: r.left, y: r.bottom + 4 });
  };

  return (
    <div className={'workspace-tabs' + (groupActive ? ' mod-active' : '') + (isMain ? '' : ' mod-top')} style={{ flexGrow: size }} data-id={tabs.id}>
      {!(dev.mobile && isMain) && (
        <div className="workspace-tab-header-container" onDoubleClick={(e) => { if (isMain && e.target === e.currentTarget) layoutActions.newTab(); }}
          onDragOver={(e) => { if (dragLeaf && e.target === e.currentTarget) { e.preventDefault(); } }}
          onDrop={(e) => { if (dragLeaf && e.target === e.currentTarget) { e.preventDefault(); const id = dragLeaf; dragLeaf = null; layoutActions.moveLeaf(id, { tabsId: tabs.id, index: tabs.children.length }); } }}>
          {isMain && tabs.id === root.first && <SidebarToggle side="left" />}
          <div className="workspace-tab-header-container-inner">
            {tabs.children.map((l, i) => <TabHeader key={l.id} leaf={l} index={i} tabs={tabs} current={l.id === cur?.id} region={region} />)}
          </div>
          {isMain && <div className="workspace-tab-header-new-tab"><IconButton icon="plus" label="New tab" onClick={() => layoutActions.newTab()} /></div>}
          {isMain && tabs.children.length > 1 && <div className="workspace-tab-header-tab-list"><IconButton icon="chevron-down" label="Open tab list" onClick={tabList} /></div>}
          <div className="workspace-tab-header-spacer" />
          {isMain && tabs.id === root.last && <SidebarToggle side="right" />}
        </div>
      )}
      <div ref={containerRef} className="workspace-tab-container" onDragOver={onDragOver} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node)) setZone(null); }} onDrop={onDrop}>
        {tabs.children.map((l) => {
          const show = l.id === cur?.id;
          if (!show && !visited.current.has(l.id)) return null;
          return (
            <div key={l.id} className={'workspace-leaf' + (l.id === activeId ? ' mod-active' : '')} style={show ? undefined : { display: 'none' }}
              onMouseDownCapture={() => { if (l.id !== activeId) layoutActions.activate(l.id); }}
              onFocusCapture={() => { if (l.id !== activeId) layoutActions.activate(l.id); }}
              onTouchStartCapture={() => { if (l.id !== activeId) layoutActions.activate(l.id); }}>
              <LeafContent leaf={l} region={region} active={l.id === activeId && show} />
            </div>
          );
        })}
        {zone && <div className={'k-drop-overlay mod-' + zone} />}
      </div>
    </div>
  );
}

function SidebarToggle({ side }: { side: 'left' | 'right' }) {
  const collapsed = useLayout((s) => s.layout[side].collapsed);
  return (
    <div className={`sidebar-toggle-button mod-${side}`}>
      <IconButton icon={side === 'left' ? (collapsed ? 'panel-left' : 'panel-left-close') : (collapsed ? 'panel-right' : 'panel-right-close')}
        label={(collapsed ? 'Expand ' : 'Collapse ') + side + ' sidebar'} onClick={() => layoutActions.toggleSidebar(side)} />
    </div>
  );
}

function TabHeader({ leaf, index, tabs, current, region }: { leaf: Leaf; index: number; tabs: Tabs; current: boolean; region: Region }) {
  const isKanban = useLeafIsKanban(leaf);
  const [over, setOver] = useState<'before' | 'after' | null>(null);
  const title = viewTitle(leaf.view);
  const iconOnly = region !== 'main';
  const menu = (e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    const items: MenuItem[] = [
      { title: 'Close', icon: 'x', onClick: () => layoutActions.closeLeaf(leaf.id, true) },
      { title: 'Close others', onClick: () => layoutActions.closeOthers(leaf.id), disabled: tabs.children.length < 2 },
      { title: 'Close tabs to the right', onClick: () => layoutActions.closeToRight(leaf.id), disabled: index >= tabs.children.length - 1 },
      { title: 'Close all', onClick: () => layoutActions.closeAllInGroup(leaf.id) },
      { separator: true, title: '' },
      { title: leaf.pinned ? 'Unpin' : 'Pin', icon: leaf.pinned ? 'pin-off' : 'pin', onClick: () => layoutActions.togglePin(leaf.id) },
    ];
    if (region === 'main') items.push({ title: 'Split right', icon: 'separator-vertical', onClick: () => layoutActions.split(leaf.id, 'right') }, { title: 'Split down', icon: 'separator-horizontal', onClick: () => layoutActions.split(leaf.id, 'down') });
    const f = leaf.view.file;
    if (f) items.push({ separator: true, title: '' },
      { title: 'Copy path', icon: 'copy', onClick: () => { void copyText(f); workspace.notice('Path copied to clipboard.', 1800); } },
      { title: 'Reveal file in navigation', icon: 'crosshair', onClick: () => { layoutActions.revealPanel('file-explorer', 'left'); explorer.reveal(f); } },
      ...entryMenu(f, { isFolder: false }).filter((m) => /^(Rename|Delete|Make a copy|Move file)/.test(m.title) || m.separator));
    workspace.showMenu(items, { x: e.clientX, y: e.clientY });
  };
  return (
    <div className={'workspace-tab-header tappable' + (current ? ' is-active' : '') + (leaf.pinned ? ' mod-pinned' : '') + (over ? ' is-drop-' + over : '')}
      data-type={isKanban ? 'kanban' : leaf.view.type} aria-label={title} title={iconOnly ? title : leaf.view.file ?? title}
      draggable
      onDragStart={(e) => { dragLeaf = leaf.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-keesidian-leaf', leaf.id); e.dataTransfer.setData('text/plain', title); }}
      onDragEnd={() => { dragLeaf = null; setOver(null); }}
      onDragOver={(e) => { if (!dragLeaf) return; e.preventDefault(); e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setOver(e.clientX < r.left + r.width / 2 ? 'before' : 'after'); }}
      onDragLeave={() => setOver(null)}
      onDrop={(e) => { if (!dragLeaf) return; e.preventDefault(); e.stopPropagation(); const id = dragLeaf; dragLeaf = null; const o = over; setOver(null); layoutActions.moveLeaf(id, { tabsId: tabs.id, index: o === 'after' ? index + 1 : index }); }}
      onClick={() => layoutActions.activate(leaf.id)}
      onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); layoutActions.closeLeaf(leaf.id); } }}
      onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
      onContextMenu={menu}>
      <div className="workspace-tab-header-inner">
        <div className="workspace-tab-header-inner-icon"><Icon name={viewIcon(leaf.view, isKanban)} size={iconOnly ? 18 : 16} /></div>
        {!iconOnly && <div className="workspace-tab-header-inner-title">{title}</div>}
        {!iconOnly && <div className="workspace-tab-header-status-container" />}
        {!iconOnly && (leaf.pinned
          ? <div className="workspace-tab-header-inner-close-button mod-pin" aria-label="Unpin" onClick={(e) => { e.stopPropagation(); layoutActions.togglePin(leaf.id); }}><Icon name="pin" size={13} /></div>
          : <div className="workspace-tab-header-inner-close-button" aria-label="Close" onClick={(e) => { e.stopPropagation(); layoutActions.closeLeaf(leaf.id); }}><Icon name="x" size={14} /></div>)}
      </div>
    </div>
  );
}

export { allLeaves };
export type { Sidebar };
