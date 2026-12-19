import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ui } from '../store/ui';

/** open a modal and resolve a promise with whatever the content passes to `done` (or `fallback` when dismissed) */
export function modalPromise<T>(render: (done: (v: T) => void) => ReactNode, fallback: T, opts?: { className?: string; title?: string }): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const settle = (v: T) => { if (!settled) { settled = true; resolve(v); } };
    const Content = ({ close }: { close: () => void }) => {
      useEffect(() => () => settle(fallback), []);
      return <>{render((v) => { settle(v); close(); })}</>;
    };
    const id: number = ui.openModal((close) => <Content close={close} />, opts);
    void id;
  });
}

export function promptText(o: { title: string; value?: string; placeholder?: string; cta?: string; description?: string; selectStem?: boolean }): Promise<string | null> {
  return modalPromise<string | null>((done) => <TextPrompt {...o} done={done} />, null, { title: o.title, className: 'mod-prompt-text' });
}
function TextPrompt({ value = '', placeholder, cta = 'OK', description, selectStem, done }: { value?: string; placeholder?: string; cta?: string; description?: string; selectStem?: boolean; done: (v: string | null) => void }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return; el.focus();
    const dot = selectStem ? value.lastIndexOf('.') : -1;
    el.setSelectionRange(0, dot > 0 ? dot : value.length);
  }, [selectStem, value]);
  return (
    <form onSubmit={(e) => { e.preventDefault(); done(v); }}>
      {description && <div className="setting-item-description k-prompt-desc">{description}</div>}
      <input ref={ref} type="text" className="k-prompt-input" style={{ width: '100%' }} value={v} placeholder={placeholder} spellCheck={false}
        onChange={(e) => setV(e.target.value)} />
      <div className="modal-button-container">
        <button type="submit" className="mod-cta">{cta}</button>
        <button type="button" onClick={() => done(null)}>Cancel</button>
      </div>
    </form>
  );
}

export function confirmDialog(o: { title: string; message: ReactNode; cta?: string; danger?: boolean }): Promise<boolean> {
  return modalPromise<boolean>((done) => <Confirm {...o} done={done} />, false, { title: o.title, className: 'mod-confirmation' });
}
function Confirm({ message, cta = 'Confirm', danger, done }: { message: ReactNode; cta?: string; danger?: boolean; done: (v: boolean) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div>
      <div className="k-confirm-message">{message}</div>
      <div className="modal-button-container">
        <button ref={ref} className={danger ? 'mod-warning' : 'mod-cta'} onClick={() => done(true)}>{cta}</button>
        <button onClick={() => done(false)}>Cancel</button>
      </div>
    </div>
  );
}
