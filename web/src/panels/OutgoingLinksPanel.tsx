import { useMemo, useState } from 'react';
import { ChevronsDownUp, ChevronsUpDown, FileText, Image as ImageIcon, FilePlus } from 'lucide-react';
import { useVault } from '../store/vault';
import { workspace } from '../layout/workspace';
import type { LinkRef } from '../contract';
import { baseName, CollapseIcon, Empty, NavButton, NavHeader, cls, isNewTab } from './ui';

interface Group { key: string; label: string; resolved: string | null; target: string; links: LinkRef[] }

export default function OutgoingLinksPanel({ activePath }: { activePath: string | null }) {
  const index = useVault(v => v.index);
  const [collapseLinks, setCollapseLinks] = useState(false);
  const [collapseUnresolved, setCollapseUnresolved] = useState(false);
  const meta = activePath ? index[activePath] : undefined;

  const { resolved, unresolved } = useMemo(() => {
    const map = new Map<string, Group>();
    for (const l of meta?.links ?? []) {
      const key = l.resolved ?? 'u:' + (l.target || l.raw).toLowerCase() + (l.target ? '' : l.subpath ?? '');
      if (l.resolved && l.resolved === activePath && !l.target) continue; // [[#Heading]] self links
      let g = map.get(key);
      if (!g) { g = { key, label: l.resolved ? l.resolved : (l.target || l.raw), resolved: l.resolved, target: l.target, links: [] }; map.set(key, g); }
      g.links.push(l);
    }
    const all = [...map.values()];
    return { resolved: all.filter(g => g.resolved), unresolved: all.filter(g => !g.resolved) };
  }, [meta, activePath]);

  if (!activePath) return <div className="outgoing-link-pane"><Empty>No file selected.</Empty></div>;
  if (!meta) return <div className="outgoing-link-pane"><Empty>No outgoing links.</Empty></div>;

  const allCollapsed = collapseLinks && collapseUnresolved;
  const open = (g: Group, e: React.MouseEvent) => {
    const l = g.links[0];
    const text = (l.target || '') + (l.subpath ?? '');
    if (g.resolved && !/\.md$/i.test(g.resolved)) workspace.openFile(g.resolved, { newTab: isNewTab(e) });
    else workspace.openLink(text, activePath, { newTab: isNewTab(e), createIfMissing: true });
  };

  const row = (g: Group) => {
    const isImg = g.resolved && /\.(png|jpe?g|gif|svg|webp|avif|bmp|pdf)$/i.test(g.resolved);
    return (
      <div key={g.key} className="tree-item">
        <div className={cls('tree-item-self is-clickable outgoing-link-item', !g.resolved && 'is-unresolved')} role="button" tabIndex={0}
             title={g.resolved ?? g.label} onClick={e => open(g, e)} onAuxClick={e => { if (e.button === 1) open(g, e); }}
             onKeyDown={e => { if (e.key === 'Enter') open(g, e as unknown as React.MouseEvent); }}
             onMouseOver={e => { if ((e.ctrlKey || e.metaKey) && g.resolved) workspace.showPreview(g.resolved, e.currentTarget as HTMLElement, g.links[0].subpath); }}>
          <div className="tree-item-icon">{!g.resolved ? <FilePlus size={14} /> : isImg ? <ImageIcon size={14} /> : <FileText size={14} />}</div>
          <div className="tree-item-inner">{g.resolved ? (/\.md$/i.test(g.resolved) ? baseName(g.resolved) : g.resolved.replace(/^.*\//, '')) : g.label}
            {g.links[0].subpath && <span className="tree-item-inner-subtext"> {g.links[0].subpath.replace(/^#\^?/, '› ')}</span>}
          </div>
          {g.links.length > 1 && <div className="tree-item-flair-outer"><span className="tree-item-flair">{g.links.length}</span></div>}
        </div>
      </div>
    );
  };

  return (
    <div className="outgoing-link-pane">
      <NavHeader>
        <NavButton label={allCollapsed ? 'Expand all' : 'Collapse all'} active={allCollapsed} onClick={() => { setCollapseLinks(!allCollapsed); setCollapseUnresolved(!allCollapsed); }}>
          {allCollapsed ? <ChevronsUpDown size={18} /> : <ChevronsDownUp size={18} />}
        </NavButton>
      </NavHeader>
      <div className="outgoing-link-pane-content">
        <div className={cls('tree-item', collapseLinks && 'is-collapsed')}>
          <div className="tree-item-self is-clickable" role="button" aria-expanded={!collapseLinks} onClick={() => setCollapseLinks(c => !c)}>
            <CollapseIcon collapsed={collapseLinks} />
            <div className="tree-item-inner">Links</div>
            <div className="tree-item-flair-outer"><span className="tree-item-flair">{resolved.length}</span></div>
          </div>
          {!collapseLinks && <div className="tree-item-children">{resolved.length ? resolved.map(row) : <Empty>No outgoing links.</Empty>}</div>}
        </div>
        <div className={cls('tree-item', collapseUnresolved && 'is-collapsed')}>
          <div className="tree-item-self is-clickable" role="button" aria-expanded={!collapseUnresolved} onClick={() => setCollapseUnresolved(c => !c)}>
            <CollapseIcon collapsed={collapseUnresolved} />
            <div className="tree-item-inner">Unresolved links</div>
            <div className="tree-item-flair-outer"><span className="tree-item-flair">{unresolved.length}</span></div>
          </div>
          {!collapseUnresolved && <div className="tree-item-children">{unresolved.length ? unresolved.map(row) : <Empty>No unresolved links.</Empty>}</div>}
        </div>
      </div>
    </div>
  );
}
