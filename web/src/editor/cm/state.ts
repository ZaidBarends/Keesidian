// Shared CodeMirror state: editor context facet, frontmatter-source toggle, comment ranges, doc-change listeners.
import { EditorState, Facet, StateEffect, StateField, type Text } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import type { EditorView } from '@codemirror/view';

export interface EditorCtx { path: string; }
export const editorCtx = Facet.define<EditorCtx, EditorCtx>({ combine: v => v[0] ?? { path: '' } });

export const toggleFmSource = StateEffect.define<boolean | undefined>();
export const fmSourceField = StateField.define<boolean>({
  create: () => false,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(toggleFmSource)) v = e.value ?? !v;
    return v;
  },
});

export interface FmRange { from: number; to: number; bodyFrom: number; yaml: string; }
/** Detect the leading `---` frontmatter block (line based, cheap). */
export function findFm(doc: Text): FmRange | null {
  if (doc.lines < 2) return null;
  const l1 = doc.line(1);
  if (!/^---[ \t]*$/.test(l1.text)) return null;
  for (let i = 2; i <= doc.lines; i++) {
    const l = doc.line(i);
    if (/^(---|\.\.\.)[ \t]*$/.test(l.text)) {
      const yaml = i === 2 ? '' : doc.sliceString(l1.to + 1, l.from - 1);
      return { from: 0, to: l.to, bodyFrom: Math.min(doc.length, l.to + 1), yaml };
    }
  }
  return null;
}

const CODE_NODES = new Set(['FencedCode', 'CodeBlock', 'InlineCode', 'CodeText']);
function computeComments(state: EditorState): [number, number][] {
  const doc = state.doc;
  if (doc.length < 4) return [];
  const text = doc.toString();
  if (!text.includes('%%')) return [];
  const out: [number, number][] = [];
  const re = /%%[\s\S]*?%%/g;
  const tree = syntaxTree(state);
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let n = tree.resolveInner(m.index, 1);
    let inCode = false;
    for (let p: typeof n | null = n; p; p = p.parent) if (CODE_NODES.has(p.name)) { inCode = true; break; }
    if (inCode) continue;
    out.push([m.index, m.index + m[0].length]);
  }
  return out;
}
/** `%%comment%%` ranges (document wide, may span lines) */
export const commentField = StateField.define<[number, number][]>({
  create: s => computeComments(s),
  update(v, tr) {
    if (!tr.docChanged && syntaxTree(tr.startState) === syntaxTree(tr.state)) return v;
    return computeComments(tr.state);
  },
});

export const docListeners = new WeakMap<EditorView, Set<() => void>>();
export function subscribeDoc(view: EditorView, fn: () => void): () => void {
  let s = docListeners.get(view);
  if (!s) { s = new Set(); docListeners.set(view, s); }
  s.add(fn);
  return () => { s!.delete(fn); };
}

export function touches(state: EditorState, from: number, to: number): boolean {
  for (const r of state.selection.ranges) if (r.from <= to && r.to >= from) return true;
  return false;
}
