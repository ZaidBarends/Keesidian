import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MenuItem } from '../contract';
import { Icon } from '../lib/icons';
import { ui, useUi } from '../store/ui';
import { useDevice } from '../lib/device';

export function MenuHost() {
  const menu = useUi((s) => s.menu);
  const dev = useDevice();
  useEffect(() => {
    if (!menu) return;
    const close = () => ui.closeMenu();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    const down = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest?.('.menu')) close(); };
    window.addEventListener('keydown', key, true);
    window.addEventListener('mousedown', down, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    window.addEventListener('wheel', close, { passive: true, capture: false });
    return () => {
      window.removeEventListener('keydown', key, true); window.removeEventListener('mousedown', down, true);
      window.removeEventListener('blur', close); window.removeEventListener('resize', close); window.removeEventListener('wheel', close);
    };
  }, [menu]);
  if (!menu) return null;
  if (dev.phone) {
    return (
      <>
        <div className="k-menu-backdrop" onClick={() => ui.closeMenu()} />
        <MenuList items={menu.items} className="mod-mobile" mobile />
      </>
    );
  }
  return <MenuList items={menu.items} x={menu.x} y={menu.y} />;
}

function MenuList({ items, x = 0, y = 0, className = '', mobile = false, sub = false }: { items: MenuItem[]; x?: number; y?: number; className?: string; mobile?: boolean; sub?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y, ready: false });
  const [open, setOpen] = useState<{ i: number; x: number; y: number } | null>(null);
  const [sel, setSel] = useState(-1);
  useLayoutEffect(() => {
    if (mobile) return;
    const el = ref.current; if (!el) return;
    const r = el.getBoundingClientRect(); const pad = 6;
    let left = x; let top = y;
    if (left + r.width > window.innerWidth - pad) left = Math.max(pad, sub ? x - r.width - 200 : window.innerWidth - r.width - pad);
    if (top + r.height > window.innerHeight - pad) top = Math.max(pad, window.innerHeight - r.height - pad);
    setPos({ left, top, ready: true });
  }, [x, y, mobile, sub, items]);
  useEffect(() => {
    if (sub) return;
    const h = (e: KeyboardEvent) => {
      const act = items.map((it, i) => (it.separator || it.disabled ? -1 : i)).filter((i) => i >= 0);
      if (!act.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => act[(act.indexOf(s) + 1) % act.length]); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => act[(act.indexOf(s) - 1 + act.length) % act.length]); }
      else if (e.key === 'Enter' && sel >= 0) { e.preventDefault(); run(items[sel]); }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });
  const run = (it: MenuItem) => {
    if (it.disabled || it.separator) return;
    if (it.submenu) return;
    ui.closeMenu();
    setTimeout(() => it.onClick?.(), 0);
  };
  return (
    <div ref={ref} className={'menu ' + className} style={mobile ? undefined : { left: pos.left, top: pos.top, visibility: pos.ready ? 'visible' : 'hidden' }}>
      <div className="menu-scroll">
        {items.map((it, i) => it.separator ? <div key={i} className="menu-separator" /> : (
          <div key={i}
            className={'menu-item tappable' + (it.disabled ? ' is-disabled' : '') + (it.danger ? ' mod-warning' : '') + (sel === i || open?.i === i ? ' selected' : '')}
            onMouseEnter={(e) => {
              setSel(i);
              if (it.submenu) { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setOpen({ i, x: r.right - 4, y: r.top - 6 }); } else setOpen(null);
            }}
            onClick={(e) => {
              if (it.submenu) { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setOpen({ i, x: r.right - 4, y: r.top - 6 }); return; }
              run(it);
            }}>
            <div className="menu-item-icon">{it.checked ? <Icon name="check" size={16} /> : it.icon ? <Icon name={it.icon} size={16} /> : null}</div>
            <div className="menu-item-title">{it.title}</div>
            {it.submenu && <div className="menu-item-icon mod-submenu"><Icon name="chevron-right" size={14} /></div>}
          </div>
        ))}
      </div>
      {open && items[open.i]?.submenu && <MenuList items={items[open.i].submenu!} x={open.x} y={open.y} sub />}
    </div>
  );
}
