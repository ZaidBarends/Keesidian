// Folding of headings and (indented) list items with Obsidian-style gutter chevrons.
import { codeFolding, foldGutter, foldKeymap, foldService } from '@codemirror/language';
import type { EditorState, Extension } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import { vault } from '../../store/vault';

const HEAD = /^(#{1,6})\s+\S/;
const FENCE = /^\s{0,3}(```|~~~)/;
const LIST = /^(\s*)([-*+]|\d+[.)])\s/;

function indentWidth(s: string, tab: number): number {
  let n = 0;
  for (const c of s) { if (c === ' ') n++; else if (c === '\t') n += tab; else break; }
  return n;
}

function foldRange(state: EditorState, lineStart: number, lineEnd: number): { from: number; to: number } | null {
  const doc = state.doc;
  const line = doc.lineAt(lineStart);
  const text = line.text;
  const cfg = vault.config;
  const hm = HEAD.exec(text);
  if (hm && cfg?.foldHeading !== false) {
    // not inside frontmatter / code: cheap check on previous fences is skipped; the markdown tree guards via heading regex
    const level = hm[1].length;
    let end = line.to;
    let fence = false;
    for (let n = line.number + 1; n <= doc.lines; n++) {
      const l = doc.line(n);
      if (FENCE.test(l.text)) fence = !fence;
      if (!fence) {
        const h = HEAD.exec(l.text);
        if (h && h[1].length <= level) break;
      }
      if (l.text.trim() || fence) end = l.to;
    }
    return end > lineEnd ? { from: lineEnd, to: end } : null;
  }
  const lm = LIST.exec(text);
  if (lm && cfg?.foldIndent !== false) {
    const tab = state.tabSize;
    const base = indentWidth(text, tab);
    let end = line.to;
    for (let n = line.number + 1; n <= doc.lines; n++) {
      const l = doc.line(n);
      if (!l.text.trim()) continue;
      if (indentWidth(l.text, tab) > base) end = l.to; else break;
    }
    return end > lineEnd ? { from: lineEnd, to: end } : null;
  }
  return null;
}

function marker(open: boolean): HTMLElement {
  const s = document.createElement('div');
  s.className = 'cm-fold-indicator' + (open ? '' : ' is-collapsed');
  s.innerHTML = '<div class="collapse-indicator collapse-icon"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="svg-icon right-triangle"><path d="M3 8L12 17L21 8"></path></svg></div>';
  return s;
}

export function foldingExtension(): Extension {
  return [
    foldService.of((state, from, to) => foldRange(state, from, to)),
    codeFolding({
      placeholderDOM(_view, onclick) {
        const e = document.createElement('span');
        e.className = 'cm-foldPlaceholder';
        e.textContent = '…';
        e.setAttribute('aria-label', 'Unfold');
        e.onclick = onclick;
        return e;
      },
    }),
    foldGutter({ markerDOM: marker }),
    keymap.of(foldKeymap),
  ];
}
