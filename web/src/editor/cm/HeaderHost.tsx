// React content of the header block widget (inline title + properties) rendered inside the CodeMirror document.
import { useSyncExternalStore } from 'react';
import type { EditorView } from '@codemirror/view';
import { useVault } from '../../store/vault';
import InlineTitle from '../props/InlineTitle';
import PropertiesEditor from '../props/PropertiesEditor';
import { buildFrontmatterBlock } from '../lib/frontmatter';
import { findFm, subscribeDoc, toggleFmSource } from './state';

export function applyYaml(view: EditorView, yaml: string): void {
  const fm = findFm(view.state.doc);
  const block = buildFrontmatterBlock(yaml);
  view.dispatch({ changes: { from: 0, to: fm ? fm.bodyFrom : 0, insert: block }, userEvent: 'input.properties' });
}

export function HeaderHost({ view, path, showProps }: { view: EditorView; path: string; showProps: boolean }) {
  const yaml = useSyncExternalStore(
    cb => subscribeDoc(view, cb),
    () => { const fm = findFm(view.state.doc); return fm ? fm.yaml : null; },
  );
  const showTitle = useVault(v => v.config?.showInlineTitle !== false);
  return (
    <>
      {showTitle && <InlineTitle path={path} onSubmit={() => { view.focus(); view.dispatch({ selection: { anchor: view.state.doc.length > 0 ? (findFm(view.state.doc)?.bodyFrom ?? 0) : 0 }, scrollIntoView: true }); }} />}
      {showProps && <PropertiesEditor yaml={yaml} onChange={y => applyYaml(view, y)} onToggleSource={() => view.dispatch({ effects: toggleFmSource.of(undefined) })} />}
    </>
  );
}
