// The markdown file view: CodeMirror 6 (Live Preview / Source) + Reading view + inline title + properties.
import { useCallback, useEffect, useRef, useState } from 'react';
import { EditorState, Text, Transaction, type StateEffect } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { redo, undo } from '@codemirror/commands';
import DiffMatchPatch from 'diff-match-patch';
import type { EditorCommand, EditorController, EditorMode, MarkdownViewProps } from '../contract';
import { vault, useVault } from '../store/vault';
import { workspace } from '../layout/workspace';
import { ReadingBody, type ReadingHandle } from './ReadingView';
import InlineTitle from './props/InlineTitle';
import PropertiesEditor from './props/PropertiesEditor';
import { buildExtensions, configCompartment, configExtensions, modeCompartment, modeExtensions } from './cm/extensions';
import { runCommand } from './cm/commands';
import { openFind } from './cm/searchPanel';
import { applyYaml } from './cm/HeaderHost';
import { docListeners, findFm } from './cm/state';
import { locateSubpath } from './lib/sections';
import { splitFrontmatter } from './lib/frontmatter';
import { countWords, debounce } from './lib/util';
import { fileExists } from './lib/vaultUtil';
import { openInsertPdfModal } from './pdf/insertPdfModal';
import './editor.css';

const dmp = new DiffMatchPatch();
dmp.Diff_Timeout = 0.4;

/** minimal-change replacement of the whole document (keeps cursor / scroll stable) */
function applyText(view: EditorView, next: string, addToHistory = false): void {
  const old = view.state.doc.toString();
  if (old === next) return;
  const diffs = dmp.diff_main(old, next);
  dmp.diff_cleanupSemantic(diffs);
  const changes: { from: number; to?: number; insert?: string }[] = [];
  let pos = 0;
  for (const [op, text] of diffs) {
    if (op === 0) pos += text.length;
    else if (op === -1) { changes.push({ from: pos, to: pos + text.length }); pos += text.length; }
    else changes.push({ from: pos, insert: text });
  }
  view.dispatch({ changes, annotations: [Transaction.addToHistory.of(addToHistory), Transaction.remote.of(true)] });
}

function merge3(base: string, mine: string, theirs: string): string {
  try {
    const patches = dmp.patch_make(base, mine);
    const [res] = dmp.patch_apply(patches, theirs);
    return res;
  } catch { return mine; }
}

interface SavedView { scroll: StateEffect<unknown>; }
const savedViews = new Map<string, SavedView>();

export default function MarkdownView(props: MarkdownViewProps) {
  const { path, mode, onModeChange, active, initialSubpath, initialLine, onStats } = props;
  const cfg = useVault(v => v.config);
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const readingRef = useRef<ReadingHandle>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState('');
  const lastSaved = useRef<string | null>(null);
  const appliedLive = useRef<boolean | null>(null);

  // latest props for callbacks created once per document
  const modeRef = useRef<EditorMode>(mode);
  modeRef.current = mode;
  const onModeRef = useRef(onModeChange); onModeRef.current = onModeChange;
  const onStatsRef = useRef(onStats); onStatsRef.current = onStats;
  const activeRef = useRef(active); activeRef.current = active;
  const cfgRef = useRef(cfg); cfgRef.current = cfg;
  const ctlRef = useRef<EditorController | null>(null);

  /* --------------------------- create / destroy editor --------------------------- */
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let view: EditorView | null = null;
    setReady(false); setError(null);
    lastSaved.current = null;

    const flush = () => {
      const v = viewRef.current;
      if (!v) return;
      const text = v.state.doc.toString();
      if (text === lastSaved.current) return;
      const prev = lastSaved.current;
      lastSaved.current = text;
      vault.write(path, text).catch(err => {
        lastSaved.current = prev === text ? null : prev;
        workspace.notice('Could not save “' + path + '”: ' + ((err as Error)?.message || err));
      });
    };
    const scheduleSave = debounce(flush, 400);
    const reportStats = debounce(() => {
      const v = viewRef.current;
      if (!v || !onStatsRef.current) return;
      const text = v.state.doc.toString();
      const fm = splitFrontmatter(text);
      const body = fm.has ? text.slice(fm.bodyFrom) : text;
      const sel = v.state.selection.main;
      onStatsRef.current({ words: countWords(body), chars: body.length, selectionChars: sel.empty ? undefined : sel.to - sel.from });
    }, 150);

    const syncRemote = async () => {
      const v = viewRef.current;
      if (!v || disposed) return;
      let remote: string;
      try { remote = await vault.read(path); } catch { return; }
      const v2 = viewRef.current;
      if (!v2 || disposed) return;
      const cur = v2.state.doc.toString();
      if (remote === cur) { lastSaved.current = remote; return; }
      if (remote === lastSaved.current) return; // our own earlier version echoing back
      if (cur === lastSaved.current) {
        lastSaved.current = remote;
        applyText(v2, remote);
      } else {
        // local unsaved edits: rebase them onto the remote version
        const merged = merge3(lastSaved.current ?? '', cur, remote);
        lastSaved.current = remote;
        applyText(v2, merged);
        scheduleSave();
      }
    };

    const scrollToSubpath = (sub: string) => {
      const v = viewRef.current;
      if (!v) return;
      if (modeRef.current === 'reading') { readingRef.current?.scrollToSubpath(sub); return; }
      const loc = locateSubpath(v.state.doc.toString(), sub);
      if (!loc) return;
      const pos = v.state.doc.line(Math.min(v.state.doc.lines, loc.line + 1)).from;
      v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 24 }) });
    };
    const scrollToLine = (line: number) => {
      const v = viewRef.current;
      if (!v) return;
      if (modeRef.current === 'reading') { readingRef.current?.scrollToLine(line); return; }
      const n = Math.max(1, Math.min(v.state.doc.lines, Math.floor(line) + 1));
      const pos = v.state.doc.line(n).from;
      v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
    };

    const ctl: EditorController = {
      getValue: () => viewRef.current?.state.doc.toString() ?? '',
      setValue: v => {
        const ev = viewRef.current;
        if (!ev) return;
        lastSaved.current = v;
        applyText(ev, v);
      },
      focus: () => { if (modeRef.current !== 'reading') viewRef.current?.focus(); },
      scrollToSubpath,
      scrollToLine,
      exec: (cmd: EditorCommand, arg?: unknown) => {
        const ev = viewRef.current;
        if (!ev) return;
        if (modeRef.current === 'reading' && cmd !== 'fold-all' && cmd !== 'unfold-all') return;
        runCommand(ev, cmd, arg);
      },
      insertAtCursor: text => {
        const ev = viewRef.current;
        if (!ev || modeRef.current === 'reading') return;
        ev.dispatch(ev.state.replaceSelection(text), { userEvent: 'input.insert', scrollIntoView: true });
        ev.focus();
      },
      getSelection: () => { const ev = viewRef.current; return ev ? ev.state.sliceDoc(ev.state.selection.main.from, ev.state.selection.main.to) : ''; },
      undo: () => { if (viewRef.current) undo(viewRef.current); },
      redo: () => { if (viewRef.current) redo(viewRef.current); },
      setMode: m => onModeRef.current(m),
      getMode: () => modeRef.current,
      openFind: replace => { if (viewRef.current && modeRef.current !== 'reading') openFind(viewRef.current, !!replace); },
    };
    ctlRef.current = ctl;

    const onHide = () => { if (document.visibilityState === 'hidden') scheduleSave.flush(), flush(); };
    const onPageHide = () => { scheduleSave.cancel(); flush(); };

    (async () => {
      let text: string;
      try { text = await vault.read(path); } catch (e) {
        if (!disposed) setError(((e as Error)?.message) || 'Unable to open file');
        return;
      }
      if (disposed) return;
      lastSaved.current = text;
      const live = modeRef.current !== 'source';
      appliedLive.current = live;
      const fm0 = findFm(Text.of(text.split('\n')));
      const state = EditorState.create({
        doc: text,
        selection: { anchor: fm0 ? Math.min(text.length, fm0.bodyFrom) : 0 },
        extensions: buildExtensions({
          path, live,
          config: cfgRef.current ?? {},
          getMode: () => (modeRef.current === 'source' ? 'source' : 'live'),
          extra: [
            EditorView.updateListener.of(u => {
              if (u.docChanged) {
                const set = docListeners.get(u.view);
                if (set) for (const fn of Array.from(set)) fn();
                scheduleSave();
                reportStats();
                if (modeRef.current === 'reading') updateSnapshot();
              } else if (u.selectionSet) reportStats();
            }),
            EditorView.domEventHandlers({ blur: () => { scheduleSave.flush(); return false; } }),
            EditorView.contentAttributes.of({ 'aria-label': 'Editor', class: 'cm-content-k' }),
          ],
        }),
      });
      view = new EditorView({ state, parent: host });
      viewRef.current = view;
      const saved = savedViews.get(path);
      if (saved && !initialSubpathRef.current && initialLineRef.current == null) view.dispatch({ effects: saved.scroll });
      workspace.registerEditor(path, ctl);
      setSnapshot(text);
      setReady(true);
      reportStats();
    })();

    const updateSnapshot = debounce(() => { const v = viewRef.current; if (v) setSnapshot(v.state.doc.toString()); }, 120);

    const off = vault.onChange(c => {
      if (c.path === path && (c.op === 'modify' || c.op === 'create')) void syncRemote();
    });
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);

    return () => {
      disposed = true;
      off();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
      scheduleSave.cancel(); updateSnapshot.cancel(); reportStats.cancel();
      const v = viewRef.current;
      if (v) {
        // do not resurrect a file that was just renamed / deleted
        if (fileExists(path) || vault.entries.length === 0) flush();
        savedViews.set(path, { scroll: v.scrollSnapshot() as unknown as StateEffect<unknown> });
        v.destroy();
      }
      viewRef.current = null;
      workspace.registerEditor(path, null);
      ctlRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  const initialSubpathRef = useRef(initialSubpath); initialSubpathRef.current = initialSubpath;
  const initialLineRef = useRef(initialLine); initialLineRef.current = initialLine;

  /* ------------------------------ mode / config ------------------------------ */
  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    const live = mode !== 'source';
    if (appliedLive.current !== live) { appliedLive.current = live; v.dispatch({ effects: modeCompartment.reconfigure(modeExtensions(live)) }); }
    if (mode === 'reading') setSnapshot(v.state.doc.toString());
    else if (activeRef.current) v.focus();
  }, [mode, ready]);

  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    v.dispatch({ effects: configCompartment.reconfigure(configExtensions(cfg ?? {})) });
  }, [cfg, ready]);

  /* ------------------------------ activation ------------------------------ */
  useEffect(() => {
    if (!ready) return;
    if (active) {
      if (ctlRef.current) workspace.registerEditor(path, ctlRef.current);
      if (modeRef.current !== 'reading') viewRef.current?.focus();
      // refresh status bar
      const v = viewRef.current;
      if (v && onStatsRef.current) {
        const text = v.state.doc.toString();
        const fm = splitFrontmatter(text);
        const body = fm.has ? text.slice(fm.bodyFrom) : text;
        onStatsRef.current({ words: countWords(body), chars: body.length });
      }
    }
  }, [active, ready, path]);

  /* ------------------------------ initial scroll ------------------------------ */
  useEffect(() => {
    if (!ready) return;
    const ctl = ctlRef.current;
    if (!ctl) return;
    if (initialSubpath) { const t = setTimeout(() => ctl.scrollToSubpath(initialSubpath), 30); return () => clearTimeout(t); }
    if (initialLine != null) { const t = setTimeout(() => ctl.scrollToLine(initialLine), 30); return () => clearTimeout(t); }
  }, [ready, initialSubpath, initialLine, path]);

  /* ------------------------------ reading-mode bridges ------------------------------ */
  const onToggleTask = useCallback((line: number, checked: boolean) => {
    const v = viewRef.current;
    if (!v || line < 0 || line >= v.state.doc.lines) return;
    const l = v.state.doc.line(line + 1);
    const m = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)(.)(\])/.exec(l.text);
    if (!m) return;
    const at = l.from + m[1].length;
    v.dispatch({ changes: { from: at, to: at + 1, insert: checked ? 'x' : ' ' }, userEvent: 'input.toggle-task' });
  }, []);

  const onEditPdf = useCallback((info: { path: string; start: number; end: number; height?: number; el: HTMLElement }) => {
    const v = viewRef.current;
    if (!v) return;
    openInsertPdfModal({
      notePath: path,
      initial: { path: info.path, start: info.start, end: info.end, height: info.height },
      onInsert: syntax => {
        // replace the first embed of this pdf in the document
        const text = v.state.doc.toString();
        const base = info.path.split('/').pop() ?? info.path;
        const re = new RegExp(`!\\[\\[[^\\]]*${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\.pdf$/i, '')}[^\\]]*\\]\\]|!\\[[^\\]]*\\]\\([^)]*${encodeURI(base).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^)]*\\)`, 'i');
        const m = re.exec(text);
        if (m) v.dispatch({ changes: { from: m.index, to: m.index + m[0].length, insert: syntax } });
      },
    });
  }, [path]);

  const fm = splitFrontmatter(snapshot);
  const readable = cfg?.readableLineLength !== false;
  const showTitle = cfg?.showInlineTitle !== false;
  const reading = mode === 'reading';

  return (
    <div className={'k-markdown-view' + (reading ? ' is-reading' : '')}>
      {error && <div className="k-editor-error">Could not open “{path}”: {error}</div>}
      <div
        ref={hostRef}
        className={[
          'markdown-source-view cm-s-obsidian mod-cm6',
          mode === 'source' ? 'is-source-mode' : 'is-live-preview',
          readable ? 'is-readable-line-width' : '',
          cfg?.showLineNumber ? 'is-line-numbers' : '',
        ].filter(Boolean).join(' ')}
        style={reading || error ? { display: 'none' } : undefined}
      />
      {reading && ready && (
        <div className="markdown-reading-view">
          <ReadingBody
            ref={readingRef}
            path={path}
            content={snapshot}
            readable={readable}
            scrollTo={initialSubpath}
            onToggleTask={onToggleTask}
            onEditPdf={onEditPdf}
            header={(
              <>
                {showTitle && <InlineTitle path={path} />}
                <PropertiesEditor
                  yaml={fm.has ? fm.yaml : null}
                  allowAdd
                  onChange={y => { const v = viewRef.current; if (v) applyYaml(v, y); }}
                />
              </>
            )}
          />
        </div>
      )}
    </div>
  );
}

