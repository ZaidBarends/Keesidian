import { Suspense, lazy, useEffect } from 'react';
import { ui, useUi } from '../store/ui';
import { Icon } from '../lib/icons';
import { workspace } from './workspace';
import { ErrorBoundary } from '../lib/ErrorBoundary';
import { useVault } from '../store/vault';

export function ModalHost() {
  const modals = useUi((s) => s.modals);
  useEffect(() => {
    if (!modals.length) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.k-hotkey-recording')) { e.stopPropagation(); e.preventDefault(); ui.closeTopModal(); } };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [modals.length]);
  return (
    <>
      {modals.map((m, i) => {
        const close = () => ui.closeModal(m.id);
        const isPrompt = (m.className ?? '').split(' ').includes('prompt');
        return (
          <div key={m.id} className="modal-container mod-dim" style={{ zIndex: 100 + i }}>
            <div className="modal-bg" onClick={close} />
            {isPrompt ? (
              <div className="prompt">{m.render(close)}</div>
            ) : (
              <div className={'modal ' + (m.className ?? '')}>
                <div className="modal-close-button" role="button" aria-label="Close" onClick={close}><Icon name="x" size={18} /></div>
                {m.title && <div className="modal-header"><div className="modal-title">{m.title}</div></div>}
                <div className="modal-content">{m.render(close)}</div>
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

export function NoticeHost() {
  const notices = useUi((s) => s.notices);
  if (!notices.length) return null;
  return (
    <div className="notice-container">
      {notices.map((n) => (
        <div key={n.id} className="notice" onClick={() => ui.dismissNotice(n.id)}><div className="notice-message">{n.msg}</div></div>
      ))}
    </div>
  );
}

const ReadingView = lazy(() => import('../editor/ReadingView'));
export function HoverPreview() {
  const p = useUi((s) => s.preview);
  const exists = useVault((v) => (p ? v.entries.some((e) => e.path === p.path) : false));
  if (!p || !exists) return null;
  const width = 480; const height = 360;
  let left = Math.min(Math.max(8, p.x), window.innerWidth - width - 8);
  let top = p.y + 6;
  if (top + height > window.innerHeight - 8) top = Math.max(8, p.y - p.h - height - 6);
  left = Math.max(8, left);
  return (
    <div className="popover hover-popover" style={{ left, top, width, maxHeight: height }}
      onMouseEnter={() => workspace.cancelHidePreview()} onMouseLeave={() => workspace.hidePreview(250)}>
      <div className="markdown-embed k-hover-embed">
        <div className="markdown-embed-title">{p.path.replace(/\.md$/, '').split('/').pop()}</div>
        <div className="markdown-embed-content">
          <ErrorBoundary label="Preview" resetKey={p.id}>
            <Suspense fallback={<div className="k-loading">Loading…</div>}>
              <ReadingView path={p.path} subpath={p.subpath} embedDepth={1} />
            </Suspense>
          </ErrorBoundary>
        </div>
      </div>
    </div>
  );
}
