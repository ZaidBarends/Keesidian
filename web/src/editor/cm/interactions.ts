// Link clicking, hover previews, paste / drop of files and URLs, auto-pair wrapping.
import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { workspace } from '../../layout/workspace';
import { searchUi } from '../../panels/searchStore';
import { openInternal } from '../render/postprocess';
import { resolveTarget } from '../lib/vaultUtil';
import { isModEvent, parseLinkText } from '../lib/util';
import { editorCtx } from './state';
import { insertFiles } from './commands';

export function linkInteractions(getMode: () => 'live' | 'source') {
  let hoverEl: Element | null = null;
  let hoverMod = false;
  return EditorView.domEventHandlers({
    mousedown(e, view) {
      if (e.button !== 0 && e.button !== 1) return false;
      const t = e.target as HTMLElement | null;
      if (!t || !(t instanceof Element)) return false;
      const path = view.state.facet(editorCtx).path;
      const mod = isModEvent(e);
      const live = getMode() === 'live';
      const tag = t.closest('.cm-hashtag[data-tag]');
      if (tag && (mod || live)) {
        e.preventDefault();
        searchUi.open('tag:#' + tag.getAttribute('data-tag'));
        return true;
      }
      const link = t.closest('[data-href]');
      if (!link) return false;
      const rendered = link.classList.contains('cm-link-rendered') || link.classList.contains('cm-url');
      if (!(mod || (live && rendered) || e.button === 1)) return false;
      const href = link.getAttribute('data-href') ?? '';
      e.preventDefault();
      if (link.getAttribute('data-external')) {
        window.open(href, '_blank', 'noopener,noreferrer');
        return true;
      }
      openInternal(href, path, e);
      return true;
    },
    mousemove(e, view) {
      const t = e.target as HTMLElement | null;
      const a = t instanceof Element ? t.closest('.cm-hmd-internal-link[data-href]') : null;
      const mod = isModEvent(e);
      if (!a) { hoverEl = null; return false; }
      if (a === hoverEl && mod === hoverMod) return false;
      hoverEl = a; hoverMod = mod;
      if (!mod) return false;
      const href = a.getAttribute('data-href') ?? '';
      const p = parseLinkText(href);
      const from = view.state.facet(editorCtx).path;
      const path = p.target ? resolveTarget(p.target, from) : from;
      if (path) workspace.showPreview(path, a as HTMLElement, p.subpath || undefined);
      return false;
    },
  });
}

const WRAP_CHARS: Record<string, string> = { '*': '*', '_': '_', '~': '~', '`': '`', '=': '=', '"': '"', '(': ')', '[': ']', '{': '}', '<': '>', '$': '$', '%': '%' };

/** Typing a wrapper character with a selection wraps it (Obsidian behaviour for * _ ~ = ` etc.) */
export const wrapSelectionInput = EditorView.inputHandler.of((view, from, to, text) => {
  if (text.length !== 1 || from === to) return false;
  const close = WRAP_CHARS[text];
  if (!close || text === '"' || text === '(' || text === '[' || text === '{') return false; // closeBrackets covers these
  const sel = view.state.selection;
  if (sel.ranges.length !== 1 || sel.main.from !== from || sel.main.to !== to) return false;
  const selected = view.state.sliceDoc(from, to);
  if (selected.includes('\n')) return false;
  view.dispatch({
    changes: [{ from, insert: text }, { from: to, insert: close }],
    selection: EditorSelection.range(from + 1, to + 1),
    userEvent: 'input.wrap',
  });
  return true;
});

const IMAGE_URL = /^https?:\/\/\S+\.(?:png|jpe?g|gif|svg|webp|avif|bmp)(?:\?\S*)?$/i;
const URL_RE = /^https?:\/\/\S+$/i;

export const pasteAndDrop = EditorView.domEventHandlers({
  paste(e, view) {
    const cd = e.clipboardData;
    if (!cd) return false;
    const files = Array.from(cd.files ?? []);
    if (files.length) {
      // pasting from Word/Excel gives an image rendering plus text; prefer text then
      const text = cd.getData('text/plain');
      if (!text || files.every(f => f.type.startsWith('image/')) && !cd.getData('text/html').includes('<table')) {
        e.preventDefault();
        void insertFiles(view, files, view.state.selection.main.head);
        return true;
      }
    }
    const text = cd.getData('text/plain').trim();
    const sel = view.state.selection.main;
    if (URL_RE.test(text) && !sel.empty && !IMAGE_URL.test(text)) {
      const selected = view.state.sliceDoc(sel.from, sel.to);
      if (!selected.includes('\n') && !/^https?:\/\//.test(selected)) {
        e.preventDefault();
        const ins = `[${selected}](${text})`;
        view.dispatch({ changes: { from: sel.from, to: sel.to, insert: ins }, selection: { anchor: sel.from + ins.length }, userEvent: 'input.paste' });
        return true;
      }
    }
    return false;
  },
  dragover(e) {
    if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) { e.preventDefault(); return true; }
    return false;
  },
  drop(e, view) {
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (!files.length) return false;
    e.preventDefault();
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head;
    void insertFiles(view, files, pos);
    return true;
  },
});
