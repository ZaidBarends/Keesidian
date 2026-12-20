// Block-level Live Preview widgets (must come from a StateField): header (title + properties), callouts, tables,
// math blocks, mermaid diagrams and whole-line embeds (PDF / notes / audio / video).
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { EditorSelection, EditorState, StateField, type Range, type Text } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { vault } from '../../store/vault';
import { HeaderHost } from './HeaderHost';
import { MathWidget, MermaidWidget, EmbedWidget, RenderedBlockWidget, embedKindOf } from './widgets';
import { editorCtx, findFm, fmSourceField, toggleFmSource } from './state';
import { pointerDownField } from './pointer';

class HeaderWidget extends WidgetType {
  private root: Root | null = null;
  constructor(readonly path: string, readonly showProps: boolean, readonly hasFm: boolean) { super(); }
  eq(o: HeaderWidget) { return o.path === this.path && o.showProps === this.showProps && o.hasFm === this.hasFm; }
  toDOM(view: EditorView) {
    const el = document.createElement('div');
    el.className = 'k-header-widget cm-embed-block';
    this.root = createRoot(el);
    this.root.render(createElement(HeaderHost, { view, path: this.path, showProps: this.showProps }));
    return el;
  }
  destroy() { const r = this.root; this.root = null; if (r) setTimeout(() => { try { r.unmount(); } catch { /* */ } }, 0); }
  ignoreEvent() { return true; }
  get estimatedHeight() { return this.showProps ? 90 : 56; }
}

export const CALLOUT_START = /^>\s*\[!([^\]\s]+)\]/;

type Kind = 'callout' | 'table' | 'mermaid' | 'math' | 'embed';
interface Item { kind: Kind; from: number; to: number; text: string; display?: boolean; }

function bsearchCovered(cov: [number, number][], pos: number): boolean {
  let lo = 0, hi = cov.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [a, b] = cov[mid];
    if (pos < a) hi = mid - 1; else if (pos > b) lo = mid + 1; else return true;
  }
  return false;
}

function analyze(state: EditorState): Item[] {
  const doc = state.doc;
  const tree = ensureSyntaxTree(state, doc.length, 40) ?? syntaxTree(state);
  const items: Item[] = [];
  const covered: [number, number][] = [];
  const fm = findFm(doc);
  if (fm) covered.push([0, fm.to]);
  for (let n = tree.topNode.firstChild; n; n = n.nextSibling) {
    const name = n.name;
    if (name === 'FencedCode') {
      covered.push([n.from, n.to]);
      const info = n.node.getChild('CodeInfo');
      const lang = info ? doc.sliceString(info.from, info.to).trim().split(/\s+/)[0].toLowerCase() : '';
      if (lang === 'mermaid') {
        const first = doc.lineAt(n.from), last = doc.lineAt(n.to);
        const closed = last.number > first.number && /^\s*(```+|~~~+)\s*$/.test(last.text);
        const from = first.to + 1, to = closed ? last.from - 1 : n.to;
        items.push({ kind: 'mermaid', from: n.from, to: n.to, text: from <= to ? doc.sliceString(from, to) : '' });
      }
    } else if (name === 'CodeBlock' || name === 'HTMLBlock' || name === 'CommentBlock') {
      covered.push([n.from, n.to]);
    } else if (name === 'Blockquote') {
      const text = doc.sliceString(n.from, n.to);
      if (CALLOUT_START.test(text)) { items.push({ kind: 'callout', from: n.from, to: n.to, text }); covered.push([n.from, n.to]); }
    } else if (name === 'Table') {
      items.push({ kind: 'table', from: n.from, to: n.to, text: doc.sliceString(n.from, n.to) });
      covered.push([n.from, n.to]);
    }
  }
  covered.sort((a, b) => a[0] - b[0]);

  // line based: $$ math blocks and whole-line embeds
  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    const t = line.text;
    if (!t) continue;
    const c0 = t.charCodeAt(0);
    if (c0 !== 0x24 && c0 !== 0x21 && c0 !== 0x20 && c0 !== 0x09) continue;
    const trimmed = t.trim();
    if (!trimmed.startsWith('$$') && !trimmed.startsWith('![')) continue;
    if (bsearchCovered(covered, line.from)) continue;
    if (trimmed.startsWith('$$')) {
      if (trimmed.length >= 4 && trimmed.endsWith('$$')) {
        items.push({ kind: 'math', from: line.from, to: line.to, text: trimmed.slice(2, -2), display: true });
      } else {
        for (let j = i + 1; j <= doc.lines && j <= i + 400; j++) {
          const lj = doc.line(j);
          if (lj.text.trimEnd().endsWith('$$')) {
            const body = doc.sliceString(line.from, lj.to).trim().slice(2, -2);
            items.push({ kind: 'math', from: line.from, to: lj.to, text: body, display: true });
            i = j;
            break;
          }
        }
      }
    } else if (/^!\[\[[^\[\]\n]+\]\]$|^!\[[^\[\]\n]*\]\([^\n]*\)$/.test(trimmed)) {
      const k = embedKindOf(trimmed);
      if (k === 'pdf' || k === 'audio' || k === 'video' || k === 'note') {
        const lead = t.length - t.trimStart().length;
        items.push({ kind: 'embed', from: line.from + lead, to: line.from + lead + trimmed.length, text: trimmed });
      }
    }
  }
  return items;
}

/** `sel` is the selection used for reveal decisions; frozen while the pointer is down (see pointer.ts) */
interface BlockState { items: Item[]; deco: DecorationSet; sel: EditorSelection; }

function buildDeco(state: EditorState, items: Item[], live: boolean, sel: EditorSelection): DecorationSet {
  const path = state.facet(editorCtx).path;
  const doc: Text = state.doc;
  const out: Range<Decoration>[] = [];
  const fm = findFm(doc);
  const cfgProps = vault.config?.propertiesInDocument as string | undefined;
  const fmSource = state.field(fmSourceField, false) ?? false;
  const showProps = live && cfgProps !== 'hidden' && cfgProps !== 'source' && !fmSource;
  if (fm && showProps) out.push(Decoration.replace({ widget: new HeaderWidget(path, true, true), block: true }).range(0, fm.to));
  else if (fm && live && cfgProps === 'hidden' && !fmSource) out.push(Decoration.replace({ widget: new HeaderWidget(path, false, true), block: true }).range(0, fm.to));
  else out.push(Decoration.widget({ widget: new HeaderWidget(path, showProps, false), block: true, side: -1 }).range(0));
  if (live) {
    for (const it of items) {
      if (sel.ranges.some(r => r.from <= it.to && r.to >= it.from)) continue;
      let w: WidgetType;
      switch (it.kind) {
        case 'callout': w = new RenderedBlockWidget(it.text, path, 'callout'); break;
        case 'table': w = new RenderedBlockWidget(it.text, path, 'table'); break;
        case 'mermaid': w = new MermaidWidget(it.text); break;
        case 'math': w = new MathWidget(it.text, true); break;
        default: w = new EmbedWidget(it.text, path, true);
      }
      out.push(Decoration.replace({ widget: w, block: true }).range(it.from, it.to));
    }
  }
  return Decoration.set(out, true);
}

/** `live` = Live Preview (all widgets); false = source mode (only the inline title header). */
export function blockWidgets(live: boolean) {
  const field = StateField.define<BlockState>({
    create(state) { const items = live ? analyze(state) : []; return { items, sel: state.selection, deco: buildDeco(state, items, live, state.selection) }; },
    update(v, tr) {
      const treeChanged = syntaxTree(tr.startState) !== syntaxTree(tr.state);
      let items = v.items;
      if (live && (tr.docChanged || treeChanged)) items = analyze(tr.state);
      const fmToggled = tr.effects.some(e => e.is(toggleFmSource));
      let sel = v.sel;
      if (!tr.state.field(pointerDownField, false)) sel = tr.state.selection;
      else if (tr.docChanged) sel = sel.map(tr.changes);
      if (items === v.items && !tr.docChanged && sel === v.sel && !fmToggled && !treeChanged) return v;
      return { items, sel, deco: buildDeco(tr.state, items, live, sel) };
    },
    provide: f => [
      EditorView.decorations.from(f, v => v.deco),
      EditorView.atomicRanges.of(view => view.state.field(f).deco),
    ],
  });
  return field;
}
