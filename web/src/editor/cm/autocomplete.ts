// [[ wikilink autocomplete (notes, aliases, headings, blocks) and #tag autocomplete.
import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { vault } from '../../store/vault';
import { resolveTarget, linkTextFor } from '../lib/vaultUtil';
import { basename, dirname, extOf, stripExt } from '../lib/util';
import { fuzzyScore } from '../pdf/insertPdfModal';
import { editorCtx } from './state';

function afterCursorClose(ctx: CompletionContext): number {
  const after = ctx.state.sliceDoc(ctx.pos, Math.min(ctx.state.doc.length, ctx.pos + 2));
  return after === ']]' ? 2 : after.startsWith(']') ? 1 : 0;
}

function wikiSource(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/\[\[[^\[\]\n]*$/);
  if (!m) return null;
  const from = m.from + 2;
  const typed = m.text.slice(2);
  if (typed.includes('|')) return null;
  const notePath = ctx.state.facet(editorCtx).path;
  const closeLen = afterCursorClose(ctx);
  const to = ctx.pos + closeLen;
  const finish = (text: string, extraCursor = 0): ((view: import('@codemirror/view').EditorView, c: Completion, from: number, to: number) => void) =>
    (view, _c, f, _t) => {
      const ins = text + ']]';
      view.dispatch({ changes: { from: f, to, insert: ins }, selection: { anchor: f + ins.length + extraCursor }, userEvent: 'input.complete' });
    };

  const hash = typed.indexOf('#');
  if (hash >= 0) {
    const noteQ = typed.slice(0, hash);
    const sub = typed.slice(hash + 1);
    const targetPath = noteQ ? resolveTarget(noteQ, notePath) : notePath;
    const meta = targetPath ? vault.index[targetPath] : undefined;
    if (!meta) return { from: from + hash + 1, to: ctx.pos, options: [], filter: false };
    if (sub.startsWith('^')) {
      const q = sub.slice(1).toLowerCase();
      const options: Completion[] = meta.blocks.filter(bl => bl.id.toLowerCase().includes(q)).map(bl => ({
        label: '^' + bl.id, detail: `line ${bl.line + 1}`, type: 'block', apply: finish(noteQ + '#^' + bl.id),
      }));
      return { from, to: ctx.pos, options, filter: false };
    }
    const scored = meta.headings.map(h => ({ h, s: fuzzyScore(sub, h.heading) })).filter(x => x.s >= 0).sort((a, b) => b.s - a.s || a.h.line - b.h.line).slice(0, 60);
    return {
      from, to: ctx.pos, filter: false,
      options: scored.map(({ h }) => ({ label: h.heading, detail: 'H' + h.level, type: 'heading', apply: finish(noteQ + '#' + h.heading) })),
    };
  }

  const isEmbed = ctx.state.sliceDoc(Math.max(0, m.from - 1), m.from) === '!';
  const q = typed.trim();
  type Cand = { label: string; path: string; alias?: string; score: number };
  const cands: Cand[] = [];
  const notes = vault.listNotes();
  for (const n of notes) {
    const base = n.basename;
    let s = fuzzyScore(q, base);
    const sp = fuzzyScore(q, n.path);
    if (sp > s) s = sp - 50;
    if (s >= 0) cands.push({ label: base, path: n.path, score: s + (n.path === notePath ? -500 : 0) });
    for (const al of n.aliases || []) {
      const sa = fuzzyScore(q, al);
      if (sa >= 0) cands.push({ label: al, path: n.path, alias: al, score: sa - 20 });
    }
  }
  // attachments (images, pdfs, ...) are linkable too
  for (const e of vault.entries) {
    if (e.type !== 'file' || extOf(e.path) === 'md' || e.path.startsWith('.')) continue;
    const s = fuzzyScore(q, basename(e.path));
    if (s >= 0) cands.push({ label: basename(e.path), path: e.path, score: (isEmbed ? s : s - 100) - 30 });
  }
  cands.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  const seen = new Set<string>();
  const options: Completion[] = [];
  for (const c of cands) {
    const key = c.path + '\u0000' + (c.alias ?? '');
    if (seen.has(key)) continue;
    seen.add(key);
    const link = linkTextFor(c.path);
    const text = c.alias ? `${link}|${c.alias}` : link;
    options.push({
      label: c.alias ?? (extOf(c.path) === 'md' ? stripExt(basename(c.path)) : basename(c.path)),
      detail: c.alias ? `→ ${stripExt(basename(c.path))}` : dirname(c.path) || undefined,
      type: extOf(c.path) === 'md' ? 'note' : 'file',
      apply: finish(text),
    });
    if (options.length >= 60) break;
  }
  return { from, to: ctx.pos, options, filter: false };
}

let tagCache: { key: unknown; tags: [string, number][] } | null = null;
function allTags(): [string, number][] {
  const idx = vault.index;
  if (tagCache && tagCache.key === idx) return tagCache.tags;
  const counts = new Map<string, number>();
  for (const meta of Object.values(idx)) for (const t of meta.tags) counts.set(t.tag.replace(/^#/, ''), (counts.get(t.tag.replace(/^#/, '')) ?? 0) + 1);
  const tags = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  tagCache = { key: idx, tags };
  return tags;
}

function tagSource(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/(?:^|[\s(,])#[\p{L}\p{N}_/-]*$/u);
  if (!m) return null;
  const hashPos = m.text.lastIndexOf('#');
  const from = m.from + hashPos + 1;
  const q = ctx.state.sliceDoc(from, ctx.pos);
  // do not trigger on markdown headings ("#" at line start immediately followed by cursor is allowed only when explicit)
  const line = ctx.state.doc.lineAt(ctx.pos);
  if (!ctx.explicit && q === '' && /^\s*#*$/.test(line.text.slice(0, ctx.pos - line.from))) return null;
  const options: Completion[] = [];
  for (const [t, n] of allTags()) {
    const s = fuzzyScore(q, t);
    if (s < 0 || t === q) continue;
    options.push({ label: t, detail: String(n), type: 'tag', boost: s / 1000 });
    if (options.length >= 50) break;
  }
  if (q && !options.length) return null;
  return { from, to: ctx.pos, options, filter: false };
}

export const wikiAutocomplete = autocompletion({
  override: [wikiSource, tagSource],
  activateOnTyping: true,
  icons: false,
  maxRenderedOptions: 60,
  closeOnBlur: true,
  tooltipClass: () => 'suggestion-container k-suggest',
  optionClass: () => 'suggestion-item',
});
