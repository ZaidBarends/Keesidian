import { useState } from 'react';
import { workspace } from '../layout/workspace';

/** Small Obsidian-styled modals built on workspace.openModal. */
export function promptModal(opts: { title: string; value?: string; placeholder?: string; type?: 'text' | 'date' | 'number'; cta?: string; allowEmpty?: boolean; onSubmit(v: string): void; extra?: { label: string; onClick(close: () => void): void } }) {
  workspace.openModal(close => <PromptBody {...opts} close={close} />, { title: opts.title, className: 'mod-kanban-prompt' });
}

function PromptBody(p: Parameters<typeof promptModal>[0] & { close(): void }) {
  const [v, setV] = useState(p.value ?? '');
  const submit = () => { if (!p.allowEmpty && !v.trim()) return; p.close(); p.onSubmit(v.trim()); };
  return (
    <div className="kanban-plugin__prompt">
      <input className="kanban-plugin__prompt-input" type={p.type ?? 'text'} value={v} placeholder={p.placeholder} autoFocus spellCheck={false}
             style={{ width: '100%' }} onChange={e => setV(e.target.value)}
             onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
      <div className="modal-button-container">
        {p.extra && <button onClick={() => p.extra!.onClick(p.close)}>{p.extra.label}</button>}
        <button className="mod-cta" onClick={submit}>{p.cta ?? 'Save'}</button>
        <button onClick={p.close}>Cancel</button>
      </div>
    </div>
  );
}

export function confirmModal(opts: { title: string; message: string; cta?: string; danger?: boolean; onConfirm(): void }) {
  workspace.openModal(close => (
    <div>
      <p>{opts.message}</p>
      <div className="modal-button-container">
        <button className={opts.danger ? 'mod-warning' : 'mod-cta'} autoFocus onClick={() => { close(); opts.onConfirm(); }}>{opts.cta ?? 'Confirm'}</button>
        <button onClick={close}>Cancel</button>
      </div>
    </div>
  ), { title: opts.title });
}
