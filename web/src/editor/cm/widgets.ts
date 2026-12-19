// CodeMirror widgets for Live Preview (checkbox, bullets, embeds, rendered blocks, math, mermaid).
import { EditorView, WidgetType } from '@codemirror/view';
import { vault } from '../../store/vault';
import { postProcess, newCtx, disposeCtx, renderInto, type PostCtx } from '../render/postprocess';
import { renderMathInto, renderMermaidInto } from '../render/lazy';
import { buildEmbedElement, parseEmbedSource, WIKI_EMBED_RE, MD_IMG_RE } from '../render/embedAttrs';
import { rewritePdfEmbed } from '../pdf/pdfSyntax';
import { openInsertPdfModal } from '../pdf/insertPdfModal';
import { svgIcon } from '../render/icons';
import { classifyPath, parseLinkText } from '../lib/util';
import { editorCtx } from './state';

/* ---------------------------- small inline widgets ---------------------------- */

export class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean, readonly ch: string) { super(); }
  eq(o: CheckboxWidget) { return o.checked === this.checked && o.ch === this.ch; }
  toDOM(view: EditorView) {
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'task-list-item-checkbox';
    cb.checked = this.checked;
    cb.tabIndex = -1;
    cb.addEventListener('mousedown', e => e.preventDefault());
    cb.addEventListener('click', e => {
      e.preventDefault();
      const pos = view.posAtDOM(cb);
      const cur = view.state.sliceDoc(pos, pos + 3);
      if (!/^\[.\]$/.test(cur)) return;
      view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: this.checked ? ' ' : 'x' }, userEvent: 'input.toggle-task' });
    });
    return cb;
  }
  ignoreEvent() { return true; }
}

export class BulletWidget extends WidgetType {
  eq() { return true; }
  toDOM() { const s = document.createElement('span'); s.className = 'list-bullet'; return s; }
}

export class HrWidget extends WidgetType {
  eq() { return true; }
  toDOM() { const hr = document.createElement('hr'); return hr; }
}

export class FlairWidget extends WidgetType {
  constructor(readonly lang: string) { super(); }
  eq(o: FlairWidget) { return o.lang === this.lang; }
  toDOM() { const s = document.createElement('span'); s.className = 'code-block-flair'; s.textContent = this.lang; return s; }
}

export class MathWidget extends WidgetType {
  constructor(readonly tex: string, readonly display: boolean) { super(); }
  eq(o: MathWidget) { return o.tex === this.tex && o.display === this.display; }
  toDOM(view: EditorView) {
    const el = document.createElement(this.display ? 'div' : 'span');
    el.className = 'math ' + (this.display ? 'math-block cm-embed-block' : 'math-inline cm-math-widget');
    el.textContent = this.tex;
    void renderMathInto(el, this.tex, this.display).then(() => view.requestMeasure());
    return el;
  }
  get estimatedHeight() { return this.display ? 40 : -1; }
}

export class MermaidWidget extends WidgetType {
  constructor(readonly src: string) { super(); }
  eq(o: MermaidWidget) { return o.src === this.src; }
  toDOM(view: EditorView) {
    const el = document.createElement('div');
    el.className = 'mermaid cm-embed-block';
    el.setAttribute('data-src', this.src);
    el.addEventListener('mousedown', e => { if ((e.target as HTMLElement).closest('a')) return; e.preventDefault(); const pos = view.posAtDOM(el); view.dispatch({ selection: { anchor: pos } }); view.focus(); });
    void renderMermaidInto(el, this.src).then(() => view.requestMeasure());
    return el;
  }
  ignoreEvent() { return true; }
  get estimatedHeight() { return 200; }
}

/* ------------------------------- embeds ------------------------------- */

interface Found { from: number; to: number; text: string; }
/** Find the embed syntax occurrence at (or right after) the position the widget DOM represents. */
export function embedRangeAt(view: EditorView, el: HTMLElement): Found | null {
  let pos: number;
  try { pos = view.posAtDOM(el); } catch { return null; }
  const line = view.state.doc.lineAt(pos);
  const hits: Found[] = [];
  for (const re of [WIKI_EMBED_RE, MD_IMG_RE]) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line.text))) hits.push({ from: line.from + m.index, to: line.from + m.index + m[0].length, text: m[0] });
  }
  hits.sort((a, b) => a.from - b.from);
  return hits.find(h => h.from >= pos) ?? hits.find(h => h.from <= pos && h.to >= pos) ?? null;
}

export class EmbedWidget extends WidgetType {
  private ctx: PostCtx | null = null;
  private ro: ResizeObserver | null = null;
  constructor(readonly raw: string, readonly path: string, readonly block: boolean) { super(); }
  eq(o: EmbedWidget) { return o.raw === this.raw && o.path === this.path && o.block === this.block; }
  toDOM(view: EditorView) {
    const el = document.createElement(this.block ? 'div' : 'span');
    el.className = 'k-embed-widget markdown-rendered' + (this.block ? ' cm-embed-block' : '');
    const embedEl = buildEmbedElement(this.raw);
    if (!embedEl) { el.textContent = this.raw; return el; }
    el.appendChild(embedEl);
    const ctx = newCtx(this.path, 0, {
      onEditPdf: info => {
        const f = embedRangeAt(view, el);
        if (!f) return;
        openInsertPdfModal({
          notePath: this.path,
          initial: { path: info.path, start: info.start, end: info.end, height: info.height },
          onInsert: syntax => { const f2 = embedRangeAt(view, el) ?? f; view.dispatch({ changes: { from: f2.from, to: f2.to, insert: syntax }, userEvent: 'input.pdf' }); },
        });
      },
      onPdfHeight: (_info, h) => {
        const f = embedRangeAt(view, el);
        if (!f) return;
        const next = rewritePdfEmbed(f.text, { height: h });
        if (next !== f.text) view.dispatch({ changes: { from: f.from, to: f.to, insert: next }, userEvent: 'input.pdf' });
      },
    });
    this.ctx = ctx;
    postProcess(el, ctx);
    this.ro = new ResizeObserver(() => view.requestMeasure());
    this.ro.observe(el);
    if (this.block) {
      el.addEventListener('mousedown', e => {
        const t = e.target as HTMLElement;
        if (t.closest('a,button,input,select,textarea,video,audio,.k-pdf-embed,.markdown-embed-link')) return;
        e.preventDefault();
        view.dispatch({ selection: { anchor: view.posAtDOM(el) } });
        view.focus();
      });
    }
    return el;
  }
  destroy() { if (this.ctx) disposeCtx(this.ctx); this.ctx = null; this.ro?.disconnect(); this.ro = null; }
  ignoreEvent() { return this.block; }
  get estimatedHeight() {
    if (!this.block) return -1;
    const e = parseEmbedSource(this.raw);
    const kind = e ? classifyPath(parseLinkText(e.src).target) : 'other';
    return kind === 'pdf' ? 480 : kind === 'note' ? 120 : kind === 'video' ? 300 : 60;
  }
}

/** Result of classifying an embed by extension of its target text. */
export function embedKindOf(raw: string): ReturnType<typeof classifyPath> | 'external' {
  const e = parseEmbedSource(raw);
  if (!e) return 'other';
  if (e.external) return 'external';
  return classifyPath(parseLinkText(e.src).target);
}

/* -------------------------- rendered blocks (callout/table) -------------------------- */

const TASK_LINE = /^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+\[)(.)(\])/;

export class RenderedBlockWidget extends WidgetType {
  private ctx: PostCtx | null = null;
  private ro: ResizeObserver | null = null;
  constructor(readonly md: string, readonly path: string, readonly kind: 'callout' | 'table') { super(); }
  eq(o: RenderedBlockWidget) { return o.md === this.md && o.path === this.path && o.kind === this.kind; }
  toDOM(view: EditorView) {
    const wrap = document.createElement('div');
    wrap.className = `cm-embed-block markdown-rendered ${this.kind === 'callout' ? 'cm-callout' : 'cm-table-widget'}`;
    const inner = document.createElement('div');
    inner.className = 'k-block-inner';
    wrap.appendChild(inner);
    const ctx = newCtx(this.path, 0, {
      strictLineBreaks: !!vault.config?.strictLineBreaks,
      onToggleTask: (rel, checked) => {
        const base = view.state.doc.lineAt(view.posAtDOM(wrap)).number; // 1-based line of chunk start
        const ln = base + rel;
        if (ln < 1 || ln > view.state.doc.lines) return;
        const line = view.state.doc.line(ln);
        const m = TASK_LINE.exec(line.text);
        if (!m) return;
        const at = line.from + m[1].length;
        view.dispatch({ changes: { from: at, to: at + 1, insert: checked ? 'x' : ' ' }, userEvent: 'input.toggle-task' });
      },
    });
    this.ctx = ctx;
    renderInto(inner, this.md, ctx);
    const btn = document.createElement('div');
    btn.className = 'edit-block-button';
    btn.setAttribute('aria-label', 'Edit this block');
    btn.innerHTML = svgIcon('code', 16);
    wrap.appendChild(btn);
    wrap.addEventListener('mousedown', e => {
      const t = e.target as HTMLElement;
      if (t.closest('a,input,button:not(.edit-block-button),.copy-code-button,.callout.is-collapsible .callout-title,.k-pdf-embed,video,audio')) return;
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(wrap) } });
      view.focus();
    });
    this.ro = new ResizeObserver(() => view.requestMeasure());
    this.ro.observe(wrap);
    return wrap;
  }
  destroy() { if (this.ctx) disposeCtx(this.ctx); this.ctx = null; this.ro?.disconnect(); this.ro = null; }
  ignoreEvent() { return true; }
  get estimatedHeight() { return Math.max(40, this.md.split('\n').length * 28); }
}

export { editorCtx };
