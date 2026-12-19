import { createRoot } from 'react-dom/client';
import type { WorkspaceService, MenuItem } from '../../contract';

export const log: string[] = [];
function renderMenu(items: MenuItem[], at: { x: number; y: number }, parent?: HTMLElement) {
  document.querySelectorAll('.menu').forEach(m => { if (!parent) m.remove(); });
  const el = document.createElement('div');
  el.className = 'menu';
  el.style.cssText = `position:fixed;left:${at.x}px;top:${at.y}px;z-index:9999;background:var(--background-secondary);border:1px solid var(--background-modifier-border);padding:4px;min-width:160px`;
  for (const it of items) {
    if (it.separator) { const s = document.createElement('div'); s.className = 'menu-separator'; s.style.borderTop = '1px solid #444'; el.appendChild(s); continue; }
    const d = document.createElement('div');
    d.className = 'menu-item'; d.textContent = it.title + (it.submenu ? ' ▸' : '') + (it.checked ? ' ✓' : ''); d.style.padding = '4px 8px'; d.style.cursor = 'pointer';
    if (it.disabled) d.style.opacity = '.4';
    d.onclick = () => { if (it.disabled) return; if (it.submenu) { const r = d.getBoundingClientRect(); renderMenu(it.submenu, { x: r.right, y: r.top }, el); } else { document.querySelectorAll('.menu').forEach(m => m.remove()); it.onClick?.(); } };
    el.appendChild(d);
  }
  document.body.appendChild(el);
}
export const workspace = {
  openFile(path: string, opts?: unknown) { log.push('openFile ' + path + ' ' + JSON.stringify(opts ?? {})); (window as unknown as { __log: string[] }).__log = log; },
  openLink(link: string, from: string, opts?: unknown) { log.push('openLink ' + link + ' from ' + from + ' ' + JSON.stringify(opts ?? {})); },
  activeFilePath: () => (window as unknown as { __active?: string }).__active ?? null,
  registerEditor() { /* none */ }, getActiveEditor: () => null,
  notice(m: string) { log.push('notice ' + m); },
  openModal(render: (close: () => void) => JSX.Element, opts?: { title?: string }) {
    const host = document.createElement('div'); host.className = 'modal'; host.style.cssText = 'position:fixed;left:30%;top:20%;z-index:9998;background:var(--background-primary);border:1px solid #666;padding:16px;min-width:300px';
    const root = createRoot(host); document.body.appendChild(host);
    const close = () => { root.unmount(); host.remove(); };
    const title = document.createElement('div'); title.className = 'modal-title'; title.textContent = opts?.title ?? ''; host.appendChild(title);
    const body = document.createElement('div'); host.appendChild(body); createRoot(body).render(render(close));
  },
  showMenu: renderMenu,
  showPreview() { /* none */ },
} as unknown as WorkspaceService;
(window as unknown as { __log: string[] }).__log = log;
