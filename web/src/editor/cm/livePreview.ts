// Live Preview: decoration-based hiding of markdown markup (off the active element) + Obsidian class names.
import { EditorSelection, EditorState, type Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import { resolveTarget } from '../lib/vaultUtil';
import { isExternalUrl, parseLinkText, safeDecode } from '../lib/util';
import { parseEmbedSource } from '../render/embedAttrs';
import { BulletWidget, CheckboxWidget, EmbedWidget, FlairWidget, HrWidget, MathWidget, embedKindOf } from './widgets';
import { commentField, editorCtx, findFm } from './state';
import { pointerChanged, pointerDownField } from './pointer';

const hide = Decoration.replace({});
const mk = (cls: string, attrs?: Record<string, string>) => Decoration.mark({ class: cls, attributes: attrs });

const TOKEN_RE = new RegExp([
  String.raw`(!?)\[\[([^\[\]\n]+?)\]\]`,
  String.raw`(!?)\[([^\[\]\n]*)\]\((<[^>\n]*>|[^()\n]*(?:\([^()\n]*\)[^()\n]*)*)\)`,
  String.raw`==(?=[^\s=])((?:[^=\n]|=(?!=))*?[^\s=])==`,
  String.raw`<mark(\s[^>\n]*)?>(.*?)<\/mark>`,
  String.raw`\$\$([^\n]+?)\$\$|\$(?=[^\s$])((?:[^$\n\\]|\\.)*?[^\s$\\])\$(?!\d)`,
  String.raw`(?<![\w&/])#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)`,
  String.raw`\[\^([^\]\s]+)\]`,
  String.raw`\^\[([^\]\n]+)\]`,
  String.raw`(?<=\s|^)\^([A-Za-z0-9-]+)\s*$`,
].join('|'), 'gu');

const SPECIAL = /[\[=<$#^]/;
const SAFE_BG = /^\s*background(?:-color)?\s*:\s*(#[0-9a-f]{3,8}|rgba?\([\d\s.,%/]+\)|hsla?\([\d\s.,%/deg]+\)|[a-z]+)\s*;?\s*$/i;

function visualWidth(ws: string, tab: number): number {
  let n = 0;
  for (const ch of ws) n += ch === '\t' ? tab : 1;
  return n;
}

function overlaps(ranges: [number, number][], from: number, to: number): boolean {
  for (const [a, b] of ranges) { if (a < to && b > from) return true; if (a >= to) break; }
  return false;
}

class LivePreview {
  decorations: DecorationSet = Decoration.none;
  atomic: DecorationSet = Decoration.none;
  /** source mode: nothing is hidden or replaced, only syntax classes are applied */
  /** selection used for reveal decisions; frozen while the pointer is down so text doesn't reflow mid-click/drag */
  sel: EditorSelection;
  constructor(view: EditorView, readonly source: boolean) { this.sel = view.state.selection; this.build(view); }
  update(u: ViewUpdate) {
    const frozen = u.state.field(pointerDownField, false) ?? false;
    const prev = this.sel;
    if (!frozen) this.sel = u.state.selection;
    else if (u.docChanged) this.sel = this.sel.map(u.changes);
    if (u.docChanged || u.viewportChanged || this.sel !== prev || u.focusChanged || u.transactions.some(pointerChanged) || syntaxTree(u.startState) !== syntaxTree(u.state) || u.state.field(commentField) !== u.startState.field(commentField)) this.build(u.view);
  }
  /** does the (possibly frozen) selection touch [from, to]? */
  touchesSel(from: number, to: number): boolean {
    for (const r of this.sel.ranges) if (r.from <= to && r.to >= from) return true;
    return false;
  }

  build(view: EditorView) {
    const state = view.state;
    const doc = state.doc;
    const tree = syntaxTree(state);
    const T = (f: number, t: number) => this.source || this.touchesSel(f, t);
    const path = state.facet(editorCtx).path;
    const tab = state.tabSize;
    const out: Range<Decoration>[] = [];
    const atom: Range<Decoration>[] = [];
    const fm = findFm(doc);
    const comments = state.field(commentField);
    const excluded: [number, number][] = [];
    if (fm) excluded.push([0, fm.to]);
    const blockCode: [number, number][] = [];
    const inlineCode: [number, number][] = [];

    const hideRange = (from: number, to: number) => { if (!this.source && to > from) { const r = hide.range(from, to); out.push(r); atom.push(r); } };
    const replaceWith = (from: number, to: number, widget: import('@codemirror/view').WidgetType) => {
      if (this.source) return;
      const r = Decoration.replace({ widget }).range(from, to); out.push(r); atom.push(r);
    };
    const markRange = (from: number, to: number, cls: string, attrs?: Record<string, string>) => { if (to > from) out.push(mk(cls, attrs).range(from, to)); };

    const seenLines = new Set<string>();
    const lineOnce = (pos: number, key: string, cls: string, attrs?: Record<string, string>) => {
      const ln = doc.lineAt(pos);
      const k = `${key}:${ln.from}`;
      if (seenLines.has(k)) return;
      seenLines.add(k);
      out.push(Decoration.line({ class: cls, attributes: attrs }).range(ln.from));
    };

    for (const { from, to } of view.visibleRanges) {
      tree.iterate({
        from, to,
        enter: node => {
          const name = node.name;
          if (name === 'Document') return;
          if (fm && node.to <= fm.bodyFrom) return false;
          switch (name) {
            case 'ATXHeading1': case 'ATXHeading2': case 'ATXHeading3': case 'ATXHeading4': case 'ATXHeading5': case 'ATXHeading6': {
              const level = +name.slice(-1);
              const line = doc.lineAt(node.from);
              const reveal = T(line.from, line.to);
              lineOnce(node.from, 'h', `HyperMD-header HyperMD-header-${level}`);
              const first = node.node.firstChild;
              if (first && first.name === 'HeaderMark') {
                let cf = first.to;
                while (cf < line.to && doc.sliceString(cf, cf + 1) === ' ') cf++;
                if (reveal) markRange(first.from, first.to, `cm-formatting cm-formatting-header cm-formatting-header-${level} cm-header cm-header-${level}`);
                else hideRange(first.from, cf);
                // trailing closing sequence
                const last = node.node.lastChild;
                if (last && last !== first && last.name === 'HeaderMark' && !reveal) {
                  let tf = last.from;
                  while (tf > cf && doc.sliceString(tf - 1, tf) === ' ') tf--;
                  hideRange(tf, last.to);
                  markRange(cf, tf, `cm-header cm-header-${level}`);
                } else markRange(cf, node.to, `cm-header cm-header-${level}`);
              } else markRange(node.from, node.to, `cm-header cm-header-${level}`);
              return;
            }
            case 'SetextHeading1': case 'SetextHeading2': {
              const level = +name.slice(-1);
              const l1 = doc.lineAt(node.from), l2 = doc.lineAt(node.to);
              for (let n = l1.number; n <= l2.number; n++) lineOnce(doc.line(n).from, 'h', `HyperMD-header HyperMD-header-${level}`);
              markRange(l1.from, l1.to, `cm-header cm-header-${level}`);
              return;
            }
            case 'StrongEmphasis': markRange(node.from, node.to, 'cm-strong'); return;
            case 'Emphasis': markRange(node.from, node.to, 'cm-em'); return;
            case 'Strikethrough': markRange(node.from, node.to, 'cm-strikethrough'); return;
            case 'InlineCode': markRange(node.from, node.to, 'cm-inline-code'); inlineCode.push([node.from, node.to]); return;
            case 'EmphasisMark': case 'StrikethroughMark': {
              const p = node.node.parent;
              if (!p) return;
              if (T(p.from, p.to)) markRange(node.from, node.to, `cm-formatting cm-formatting-${name === 'StrikethroughMark' ? 'strikethrough' : p.name === 'StrongEmphasis' ? 'strong' : 'em'}`);
              else hideRange(node.from, node.to);
              return;
            }
            case 'CodeMark': {
              const p = node.node.parent;
              if (p && p.name === 'InlineCode') {
                if (T(p.from, p.to)) markRange(node.from, node.to, 'cm-formatting cm-formatting-code');
                else hideRange(node.from, node.to);
              }
              return;
            }
            case 'Blockquote': {
              const l1 = doc.lineAt(node.from), l2 = doc.lineAt(node.to);
              const callout = /^>\s*\[![^\]\s]+\]/.test(l1.text);
              for (let n = l1.number; n <= l2.number; n++) {
                const ln = doc.line(n);
                const depth = Math.max(1, (/^[\s>]*/.exec(ln.text)![0].match(/>/g) || []).length);
                lineOnce(ln.from, 'q', `HyperMD-quote HyperMD-quote-${depth}${callout ? ' HyperMD-callout' : ''}`);
              }
              return;
            }
            case 'QuoteMark': {
              const line = doc.lineAt(node.from);
              if (T(line.from, line.to)) markRange(node.from, node.to, 'cm-formatting cm-formatting-quote cm-quote');
              else hideRange(node.from, node.to + (doc.sliceString(node.to, node.to + 1) === ' ' ? 1 : 0));
              return;
            }
            case 'FencedCode': {
              const l1 = doc.lineAt(node.from), l2 = doc.lineAt(node.to);
              blockCode.push([node.from, node.to]);
              const closed = l2.number > l1.number && /^\s*(```+|~~~+)\s*$/.test(l2.text);
              const reveal = T(node.from, node.to);
              const info = node.node.getChild('CodeInfo');
              const lang = info ? doc.sliceString(info.from, info.to).trim().split(/\s+/)[0] : '';
              for (let n = l1.number; n <= l2.number; n++) {
                const ln = doc.line(n);
                let cls = 'HyperMD-codeblock HyperMD-codeblock-bg';
                if (n === l1.number) cls += ' HyperMD-codeblock-begin';
                if (n === l2.number && closed) cls += ' HyperMD-codeblock-end';
                if (!reveal && (n === l1.number || (n === l2.number && closed))) cls += ' k-fence-collapsed';
                lineOnce(ln.from, 'c', cls);
              }
              if (!reveal) {
                if (lang) replaceWith(l1.from, l1.to, new FlairWidget(lang)); else if (l1.to > l1.from) hideRange(l1.from, l1.to);
                if (closed && l2.to > l2.from) hideRange(l2.from, l2.to);
              } else {
                markRange(l1.from, l1.to, 'cm-formatting cm-formatting-code-block');
                if (closed) markRange(l2.from, l2.to, 'cm-formatting cm-formatting-code-block');
              }
              return false;
            }
            case 'CodeBlock': {
              blockCode.push([node.from, node.to]);
              const l1 = doc.lineAt(node.from), l2 = doc.lineAt(node.to);
              for (let n = l1.number; n <= l2.number; n++) lineOnce(doc.line(n).from, 'c', 'HyperMD-codeblock HyperMD-codeblock-bg');
              return false;
            }
            case 'HTMLBlock': return;
            case 'ListItem': {
              const line = doc.lineAt(node.from);
              let depth = 0;
              for (let p = node.node.parent; p; p = p.parent) if (p.name === 'BulletList' || p.name === 'OrderedList') depth++;
              const m = /^(\s*)([-*+]|\d+[.)])([ \t]+)/.exec(line.text);
              let attrs: Record<string, string> | undefined;
              if (m) {
                const n = visualWidth(m[1], tab) + m[2].length + visualWidth(m[3], tab);
                attrs = { style: `text-indent:-${n}ch;padding-inline-start:calc(${n}ch + 6px)` };
              }
              lineOnce(node.from, 'l', `HyperMD-list-line HyperMD-list-line-${depth || 1}`, attrs);
              return;
            }
            case 'ListMark': {
              const p = node.node.parent;
              if (!p) return;
              const grand = p.parent;
              const isBullet = grand?.name === 'BulletList';
              const line = doc.lineAt(node.from);
              const isTask = /^\s*(?:[-*+]|\d+[.)])[ \t]+\[.\]/.test(line.text);
              const reveal = T(node.from, node.to);
              if (isBullet) {
                if (isTask) {
                  if (reveal) markRange(node.from, node.to, 'cm-formatting cm-formatting-list cm-formatting-list-ul');
                  else hideRange(node.from, node.to + (doc.sliceString(node.to, node.to + 1) === ' ' ? 1 : 0));
                } else if (reveal) markRange(node.from, node.to, 'cm-formatting cm-formatting-list cm-formatting-list-ul cm-list-1');
                else replaceWith(node.from, node.to, new BulletWidget());
              } else markRange(node.from, node.to, 'cm-formatting cm-formatting-list cm-formatting-list-ol cm-list-1');
              return;
            }
            case 'TaskMarker': {
              const text = doc.sliceString(node.from, node.to);
              const ch = text.charAt(1);
              lineOnce(node.from, 't', 'HyperMD-task-line', { 'data-task': ch });
              if (T(node.from, node.to)) markRange(node.from, node.to, 'cm-formatting cm-formatting-task cm-meta');
              else replaceWith(node.from, node.to, new CheckboxWidget(ch !== ' ', ch));
              return;
            }
            case 'HorizontalRule': {
              const line = doc.lineAt(node.from);
              lineOnce(node.from, 'hr', 'HyperMD-hr');
              if (T(line.from, line.to)) markRange(node.from, node.to, 'cm-formatting cm-formatting-hr cm-hr');
              else replaceWith(node.from, node.to, new HrWidget());
              return;
            }
            case 'Table': {
              const l1 = doc.lineAt(node.from), l2 = doc.lineAt(node.to);
              for (let n = l1.number; n <= l2.number; n++) lineOnce(doc.line(n).from, 'tb', `HyperMD-table-row HyperMD-table-row-${n - l1.number}`);
              return;
            }
            case 'URL': {
              const p = node.node.parent;
              if (p && (p.name === 'Link' || p.name === 'Image')) return false;
              const url = doc.sliceString(node.from, node.to);
              markRange(node.from, node.to, 'cm-link cm-url', { 'data-href': url, 'data-external': '1' });
              return false;
            }
            case 'Link': case 'Image': return false; // handled by the regex tokenizer below
            default:
          }
        },
      });

      // ---- regex tokens (wikilinks, embeds, md links, highlight, math, tags, ...) ----
      const firstLine = doc.lineAt(from).number, lastLine = doc.lineAt(Math.min(to, doc.length)).number;
      for (let n = firstLine; n <= lastLine; n++) {
        const line = doc.line(n);
        if (!line.text || !SPECIAL.test(line.text)) continue;
        if (fm && line.from <= fm.to) continue;
        if (overlaps(blockCode, line.from, line.to + 1) && blockCode.some(r => r[0] <= line.from && r[1] >= line.to)) continue;
        TOKEN_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        const text = line.text;
        while ((m = TOKEN_RE.exec(text))) {
          if (m[0].length === 0) { TOKEN_RE.lastIndex++; continue; }
          const a = line.from + m.index, b = a + m[0].length;
          if (overlaps(inlineCode, a, b) || overlaps(comments, a, b)) continue;
          this.token(state, view, m, a, b, line, path, { out, atom, hideRange, replaceWith, markRange });
        }
      }
    }

    // comments
    for (const [a, b] of comments) {
      if (b < view.viewport.from || a > view.viewport.to) continue;
      markRange(a, b, 'cm-comment cm-formatting-comment');
    }

    this.decorations = Decoration.set(out, true);
    this.atomic = Decoration.set(atom, true);
  }

  token(
    state: EditorState, _view: EditorView, m: RegExpExecArray, a: number, b: number, line: { from: number; to: number; text: string },
    path: string,
    h: {
      out: Range<Decoration>[]; atom: Range<Decoration>[];
      hideRange(f: number, t: number): void; replaceWith(f: number, t: number, w: import('@codemirror/view').WidgetType): void; markRange(f: number, t: number, c: string, at?: Record<string, string>): void;
    },
  ) {
    const T = (f: number, t: number) => this.source || this.touchesSel(f, t);
    const reveal = T(a, b);
    const whole = line.text.trim() === m[0];
    if (m[2] !== undefined) {
      // [[wikilink]] or ![[embed]]
      const inner = m[2];
      const p = parseLinkText(inner);
      const resolved = p.target ? resolveTarget(p.target, path) : path;
      const unresolved = !!p.target && !resolved;
      if (m[1] === '!') { this.embed(state, m[0], a, b, whole, reveal, unresolved, path, h); return; }
      const href = p.target + p.subpath;
      const cls = 'cm-hmd-internal-link' + (unresolved ? ' is-unresolved' : '') + (reveal ? '' : ' cm-link-rendered');
      const attrs = { 'data-href': href };
      if (reveal) {
        h.markRange(a, a + 2, 'cm-formatting cm-formatting-link cm-formatting-link-start');
        h.markRange(a + 2, b - 2, cls, attrs);
        h.markRange(b - 2, b, 'cm-formatting cm-formatting-link cm-formatting-link-end');
      } else {
        const pipe = inner.search(/(?<!\\)\|/);
        h.hideRange(a, a + 2);
        const textFrom = pipe >= 0 ? a + 2 + pipe + 1 : a + 2;
        if (pipe >= 0) h.hideRange(a + 2, textFrom);
        h.markRange(textFrom, b - 2, cls + (pipe >= 0 ? ' cm-link-has-alias' : ''), attrs);
        h.hideRange(b - 2, b);
      }
      return;
    }
    if (m[4] !== undefined) {
      // [text](url) or ![alt](url)
      if (m[3] === '!') { this.embed(state, m[0], a, b, whole, reveal, false, path, h); return; }
      let url = m[5].trim();
      const tm = /^(<[^>]*>|\S+)\s+"[^"]*"$/.exec(url);
      if (tm) url = tm[1];
      if (url.startsWith('<') && url.endsWith('>')) url = url.slice(1, -1);
      const external = isExternalUrl(url);
      const dec = external ? url : safeDecode(url);
      let unresolved = false;
      if (!external) { const p = parseLinkText(dec); unresolved = !!p.target && !resolveTarget(p.target, path); }
      const cls = (external ? 'cm-link' : 'cm-link cm-hmd-internal-link') + (unresolved ? ' is-unresolved' : '') + (reveal ? '' : ' cm-link-rendered');
      const attrs: Record<string, string> = { 'data-href': dec };
      if (external) attrs['data-external'] = '1';
      const textLen = m[4].length;
      if (reveal || textLen === 0) {
        h.markRange(a, a + 1, 'cm-formatting cm-formatting-link cm-link');
        h.markRange(a + 1, a + 1 + textLen, cls, attrs);
        h.markRange(a + 1 + textLen, a + 3 + textLen, 'cm-formatting cm-formatting-link cm-link');
        h.markRange(a + 3 + textLen, b - 1, 'cm-string cm-url');
        h.markRange(b - 1, b, 'cm-formatting cm-formatting-link cm-link');
      } else {
        h.hideRange(a, a + 1);
        h.markRange(a + 1, a + 1 + textLen, cls, attrs);
        h.hideRange(a + 1 + textLen, b);
      }
      return;
    }
    if (m[6] !== undefined) {
      if (reveal) { h.markRange(a, a + 2, 'cm-formatting cm-formatting-highlight cm-highlight'); h.markRange(b - 2, b, 'cm-formatting cm-formatting-highlight cm-highlight'); }
      else { h.hideRange(a, a + 2); h.hideRange(b - 2, b); }
      h.markRange(a + 2, b - 2, 'cm-highlight');
      return;
    }
    if (m[8] !== undefined) {
      const attrStr = m[7] ?? '';
      const open = '<mark' + attrStr + '>';
      let cls = 'cm-highlight';
      const attrs: Record<string, string> = {};
      const cm = /class\s*=\s*"([^"]*)"/.exec(attrStr);
      if (cm) for (const c of cm[1].split(/\s+/)) if (/^kh-[a-z]+$/.test(c)) cls += ' ' + c;
      const sm = /style\s*=\s*"([^"]*)"/.exec(attrStr);
      if (sm && SAFE_BG.test(sm[1])) attrs.style = sm[1];
      if (reveal) { h.markRange(a, a + open.length, 'cm-formatting cm-html-tag'); h.markRange(b - 7, b, 'cm-formatting cm-html-tag'); }
      else { h.hideRange(a, a + open.length); h.hideRange(b - 7, b); }
      h.markRange(a + open.length, b - 7, cls, attrs);
      return;
    }
    if (m[9] !== undefined || m[10] !== undefined) {
      const display = m[9] !== undefined;
      const tex = (m[9] ?? m[10]) as string;
      if (display && whole) { h.markRange(a, b, 'cm-math cm-formatting-math'); return; } // block widget handles it
      if (reveal) h.markRange(a, b, 'cm-math');
      else h.replaceWith(a, b, new MathWidget(tex, false));
      return;
    }
    if (m[11] !== undefined) {
      h.markRange(a, a + 1, 'cm-hashtag cm-hashtag-begin cm-meta', { 'data-tag': m[11] });
      h.markRange(a + 1, b, 'cm-hashtag cm-hashtag-end cm-meta', { 'data-tag': m[11] });
      return;
    }
    if (m[12] !== undefined) { h.markRange(a, b, 'cm-footref'); return; }
    if (m[13] !== undefined) { h.markRange(a, b, 'cm-inline-footnote'); return; }
    if (m[14] !== undefined) { h.markRange(a, b, 'cm-blockid'); return; }
  }

  embed(
    state: EditorState, raw: string, a: number, b: number, whole: boolean, reveal: boolean, unresolved: boolean, path: string,
    h: { out: Range<Decoration>[]; atom: Range<Decoration>[]; markRange(f: number, t: number, c: string, at?: Record<string, string>): void; replaceWith(f: number, t: number, w: import('@codemirror/view').WidgetType): void },
  ) {
    void state;
    const kind = embedKindOf(raw);
    if (unresolved) { h.markRange(a, b, 'cm-hmd-internal-link cm-hmd-embed is-unresolved'); return; }
    if (whole && (kind === 'pdf' || kind === 'audio' || kind === 'video' || kind === 'note')) { h.markRange(a, b, 'cm-hmd-internal-link cm-formatting-embed'); return; } // block widget field
    if (kind === 'other') {
      const e = parseEmbedSource(raw);
      h.markRange(a, b, 'cm-hmd-internal-link', e ? { 'data-href': e.src } : undefined);
      return;
    }
    if (reveal) {
      h.markRange(a, b, 'cm-hmd-internal-link cm-formatting-embed');
      if (this.source) return;
      const r = Decoration.widget({ widget: new EmbedWidget(raw, path, false), side: 1 }).range(b);
      h.out.push(r);
    } else {
      h.replaceWith(a, b, new EmbedWidget(raw, path, false));
    }
  }
}

function makePlugin(source: boolean) {
  return ViewPlugin.define(view => new LivePreview(view, source), {
    decorations: v => v.decorations,
    provide: p => EditorView.atomicRanges.of(view => view.plugin(p)?.atomic ?? Decoration.none),
  });
}
/** Live Preview decorations (hide markup off the active element, widgets) */
export const livePreview = makePlugin(false);
/** Source mode: Obsidian syntax classes only (headings, bold, links…) with all markup visible */
export const sourceSyntax = makePlugin(true);

