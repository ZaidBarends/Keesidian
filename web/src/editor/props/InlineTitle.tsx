// Editable note title shown above the content (.inline-title). Renames the file on commit.
import { useLayoutEffect, useRef } from 'react';
import { vault } from '../../store/vault';
import { workspace } from '../../layout/workspace';
import { dirname, noteTitle } from '../lib/util';
import { fileSet } from '../lib/vaultUtil';

const INVALID = /[\\/:*?"<>|#^[\]]/;

export default function InlineTitle({ path, onSubmit }: { path: string; onSubmit?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const title = noteTitle(path);
  const ext = path.toLowerCase().endsWith('.md') ? '.md' : path.slice(path.lastIndexOf('.'));

  useLayoutEffect(() => {
    const el = ref.current;
    if (el && document.activeElement !== el && el.textContent !== title) el.textContent = title;
  }, [title]);

  const reset = () => { if (ref.current) ref.current.textContent = title; };

  const commit = async () => {
    const el = ref.current;
    if (!el) return;
    const v = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (!v || v === title) { reset(); return; }
    if (INVALID.test(v) || v.startsWith('.')) {
      workspace.notice('File name cannot contain any of the following characters: * " \\ / < > : | ? # ^ [ ]');
      reset();
      return;
    }
    const dir = dirname(path);
    const to = (dir ? dir + '/' : '') + v + ext;
    const lower = to.toLowerCase();
    if (lower !== path.toLowerCase()) {
      for (const f of fileSet()) if (f.toLowerCase() === lower) { workspace.notice(`A file named “${v}” already exists.`); reset(); return; }
    }
    try { await vault.rename(path, to); } catch (e) { workspace.notice('Rename failed: ' + ((e as Error).message || e)); reset(); }
  };

  return (
    <div
      ref={ref}
      className="inline-title"
      contentEditable
      suppressContentEditableWarning
      spellCheck={false}
      tabIndex={-1}
      enterKeyHint="done"
      role="textbox"
      aria-label="Note title"
      onBlur={() => { void commit(); }}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); (e.currentTarget as HTMLElement).blur(); onSubmit?.(); }
        else if (e.key === 'Escape') { e.preventDefault(); reset(); (e.currentTarget as HTMLElement).blur(); }
      }}
      onPaste={e => {
        e.preventDefault();
        const t = e.clipboardData.getData('text/plain').replace(/[\r\n]+/g, ' ');
        document.execCommand('insertText', false, t);
      }}
    />
  );
}
