// Obsidian search syntax: terms (AND), "phrase", -exclude, OR, (groups), path:, file:, tag:, line:(), section:(), content:,
// /regex/, match-case:, ignore-case:, [property:value].
import type { SearchMatch, SearchResult } from './types.js';
import { badRequest } from './errors.js';

type Scope = 'text' | 'content' | 'path' | 'file' | 'tag';
interface Matcher { src: string; regex: RegExp | null; cs: boolean; lower: string }
export type Node =
  | { t: 'and'; n: Node[] }
  | { t: 'or'; n: Node[] }
  | { t: 'not'; n: Node }
  | { t: 'leaf'; scope: Scope; m: Matcher }
  | { t: 'line'; n: Node }
  | { t: 'section'; n: Node }
  | { t: 'prop'; key: string; vals: Matcher[] | null };

export interface SearchDoc {
  path: string;
  /** file name incl. extension */
  name: string;
  /** null for non-text files (matched by name only) */
  content: string | null;
  /** lowercase, without '#' */
  tags: string[];
  frontmatter: Record<string, unknown> | null;
}

interface Ctx { scope: Scope; cs: boolean | null }
const OPS = ['path', 'file', 'tag', 'line', 'section', 'content', 'match-case', 'ignore-case'] as const;

function mk(src: string, ctx: Ctx, regex = false, flagsIn = ''): Matcher {
  const cs = ctx.cs === true;
  if (regex) {
    let flags = flagsIn.replace(/[^imsu]/g, '');
    if (!flags.includes('m')) flags += 'm';
    if (!cs && !flags.includes('i')) flags += 'i';
    if (!flags.includes('g')) flags += 'g';
    try { return { src, regex: new RegExp(src, flags), cs, lower: '' }; } catch (e: any) { throw badRequest(`Invalid regular expression: ${e?.message ?? src}`); }
  }
  return { src, regex: null, cs, lower: src.toLowerCase() };
}

export function parseQuery(q: string): Node {
  let i = 0;
  const peekWs = () => { while (i < q.length && /\s/.test(q[i])) i++; };
  const isOrAt = () => /^OR(?=[\s()]|$)/.test(q.slice(i));

  function parseOr(ctx: Ctx, closeParen: boolean): Node {
    const alts: Node[] = [parseAnd(ctx, closeParen)];
    for (;;) {
      peekWs();
      if (isOrAt()) { i += 2; alts.push(parseAnd(ctx, closeParen)); } else break;
    }
    return alts.length === 1 ? alts[0] : { t: 'or', n: alts };
  }

  function parseAnd(ctx: Ctx, closeParen: boolean): Node {
    const items: Node[] = [];
    for (;;) {
      peekWs();
      if (i >= q.length) break;
      if (q[i] === ')') { if (closeParen) break; i++; continue; }
      if (isOrAt()) break;
      const n = parseUnary(ctx);
      if (n) items.push(n);
    }
    return items.length === 1 ? items[0] : { t: 'and', n: items };
  }

  function parseUnary(ctx: Ctx): Node | null {
    let neg = false;
    if (q[i] === '-' && i + 1 < q.length && !/\s/.test(q[i + 1])) { neg = true; i++; }
    const n = parsePrimary(ctx);
    if (!n) return null;
    return neg ? { t: 'not', n } : n;
  }

  function readQuoted(): string {
    i++; // opening quote
    let s = '';
    while (i < q.length && q[i] !== '"') { if (q[i] === '\\' && i + 1 < q.length) i++; s += q[i++]; }
    if (i < q.length) i++;
    return s;
  }

  function tryRegex(ctx: Ctx): Node | null {
    // /pattern/flags terminated by whitespace, ')' or end
    let j = i + 1, esc = false, inClass = false;
    for (; j < q.length; j++) {
      const c = q[j];
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '[') inClass = true; else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) break;
    }
    if (j >= q.length) return null;
    let k = j + 1;
    while (k < q.length && /[a-z]/i.test(q[k])) k++;
    if (k < q.length && !/[\s)]/.test(q[k])) return null;
    const src = q.slice(i + 1, j);
    const flags = q.slice(j + 1, k);
    if (!src) return null;
    i = k;
    return { t: 'leaf', scope: ctx.scope, m: mk(src, ctx, true, flags) };
  }

  function parsePrimary(ctx: Ctx): Node | null {
    const c = q[i];
    if (c === '(') {
      i++;
      const n = parseOr(ctx, true);
      peekWs();
      if (q[i] === ')') i++;
      return n;
    }
    if (c === '[') {
      const end = q.indexOf(']', i);
      const inner = q.slice(i + 1, end < 0 ? q.length : end);
      i = end < 0 ? q.length : end + 1;
      return parseProp(inner, ctx);
    }
    if (c === '"') { const s = readQuoted(); return s ? { t: 'leaf', scope: ctx.scope, m: mk(s, ctx) } : null; }
    if (c === '/') { const r = tryRegex(ctx); if (r) return r; }
    // word
    let j = i;
    while (j < q.length && !/[\s)]/.test(q[j])) j++;
    const word = q.slice(i, j);
    const m = /^([A-Za-z-]+):/.exec(word);
    if (m && (OPS as readonly string[]).includes(m[1].toLowerCase())) {
      const op = m[1].toLowerCase() as (typeof OPS)[number];
      i += m[0].length;
      if (i >= q.length || /\s/.test(q[i]) || q[i] === ')') return null;
      return applyOp(op, ctx);
    }
    i = j;
    if (!word) { i++; return null; }
    return { t: 'leaf', scope: ctx.scope, m: mk(word, ctx) };
  }

  function applyOp(op: (typeof OPS)[number], ctx: Ctx): Node | null {
    switch (op) {
      case 'match-case': return parsePrimary({ ...ctx, cs: true });
      case 'ignore-case': return parsePrimary({ ...ctx, cs: false });
      case 'line': { const n = parsePrimary({ ...ctx, scope: 'content' }); return n ? { t: 'line', n } : null; }
      case 'section': { const n = parsePrimary({ ...ctx, scope: 'content' }); return n ? { t: 'section', n } : null; }
      default: return parsePrimary({ ...ctx, scope: op });
    }
  }

  function parseProp(inner: string, ctx: Ctx): Node | null {
    const c = inner.indexOf(':');
    if (c < 0) { const key = inner.trim(); return key ? { t: 'prop', key: key.toLowerCase(), vals: null } : null; }
    const key = inner.slice(0, c).trim().toLowerCase();
    const raw = inner.slice(c + 1).trim();
    if (!key) return null;
    if (!raw) return { t: 'prop', key, vals: null };
    const vals = raw.split(/\s+OR\s+/).map((v) => v.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean).map((v) => mk(v, ctx));
    return { t: 'prop', key, vals };
  }

  const root = parseOr({ scope: 'text', cs: null }, false);
  return root;
}

function leafTest(m: Matcher, s: string): boolean {
  if (m.regex) { m.regex.lastIndex = 0; return m.regex.test(s); }
  if (!m.src) return true;
  return m.cs ? s.includes(m.src) : s.toLowerCase().includes(m.lower);
}

function findAll(m: Matcher, s: string, cap = 20): [number, number][] {
  const out: [number, number][] = [];
  if (m.regex) {
    const re = new RegExp(m.regex.source, m.regex.flags.includes('g') ? m.regex.flags : m.regex.flags + 'g');
    let r: RegExpExecArray | null;
    while ((r = re.exec(s)) && out.length < cap) {
      if (r[0].length === 0) { re.lastIndex++; continue; }
      out.push([r.index, r.index + r[0].length]);
    }
    return out;
  }
  if (!m.src) return out;
  const hay = m.cs ? s : s.toLowerCase();
  const needle = m.cs ? m.src : m.lower;
  let p = 0;
  while (out.length < cap && (p = hay.indexOf(needle, p)) >= 0) { out.push([p, p + needle.length]); p += needle.length; }
  return out;
}

interface EvalDoc extends SearchDoc { inLine?: boolean }

function ev(n: Node, d: EvalDoc): boolean {
  switch (n.t) {
    case 'and': return n.n.every((x) => ev(x, d));
    case 'or': return n.n.some((x) => ev(x, d));
    case 'not': return !ev(n.n, d);
    case 'leaf': {
      switch (n.scope) {
        case 'path': return leafTest(n.m, d.path);
        case 'file': return leafTest(n.m, d.name);
        case 'tag': {
          const v = n.m.src.replace(/^#/, '').toLowerCase();
          return d.tags.some((t) => (n.m.regex ? leafTest(n.m, t) : t === v || t.startsWith(v + '/')));
        }
        case 'content': return d.content !== null && leafTest(n.m, d.content);
        default: return (!d.inLine && leafTest(n.m, d.name)) || (d.content !== null && leafTest(n.m, d.content));
      }
    }
    case 'line': {
      if (d.content === null) return false;
      return d.content.split('\n').some((l) => ev(n.n, { ...d, content: l, inLine: true }));
    }
    case 'section': {
      if (d.content === null) return false;
      const secs: string[] = [];
      let cur: string[] = [];
      let fence = false;
      for (const l of d.content.split('\n')) {
        if (/^\s*(```|~~~)/.test(l)) fence = !fence;
        if (!fence && /^#{1,6}\s/.test(l)) { secs.push(cur.join('\n')); cur = []; }
        cur.push(l);
      }
      secs.push(cur.join('\n'));
      return secs.some((s) => ev(n.n, { ...d, content: s, inLine: true }));
    }
    case 'prop': {
      const fm = d.frontmatter;
      if (!fm) return false;
      const k = Object.keys(fm).find((x) => x.toLowerCase() === n.key);
      if (k === undefined) return false;
      if (!n.vals) return true;
      const v = fm[k];
      const strs = Array.isArray(v) ? v.map((x) => String(x)) : v === null || v === undefined ? [''] : [typeof v === 'object' ? JSON.stringify(v) : String(v)];
      return n.vals.some((m) => strs.some((s) => leafTest(m, s)));
    }
  }
}

/** collect positive content leaves for highlighting */
function leaves(n: Node, out: Matcher[] = [], neg = false): Matcher[] {
  switch (n.t) {
    case 'and': case 'or': n.n.forEach((x) => leaves(x, out, neg)); break;
    case 'not': leaves(n.n, out, !neg); break;
    case 'line': case 'section': leaves(n.n, out, neg); break;
    case 'leaf': if (!neg && (n.scope === 'text' || n.scope === 'content')) out.push(n.m); break;
    default: break;
  }
  return out;
}

function nameLeaves(n: Node, out: Matcher[] = [], neg = false): Matcher[] {
  switch (n.t) {
    case 'and': case 'or': n.n.forEach((x) => nameLeaves(x, out, neg)); break;
    case 'not': nameLeaves(n.n, out, !neg); break;
    case 'leaf': if (!neg && (n.scope === 'text' || n.scope === 'file')) out.push(n.m); break;
    default: break;
  }
  return out;
}

const MAX_MATCHES_PER_FILE = 100;

function snippet(line: string, start: number, end: number): SearchMatch & { line: number } {
  let text = line, s = start, e = end;
  if (line.length > 300) {
    const from = Math.max(0, start - 100);
    text = (from > 0 ? '…' : '') + line.slice(from, from + 300) + (from + 300 < line.length ? '…' : '');
    s = start - from + (from > 0 ? 1 : 0);
    e = Math.min(end - from + (from > 0 ? 1 : 0), text.length);
  }
  return { line: 0, text, start: s, end: e };
}

export function searchDocs(query: string, docs: Iterable<SearchDoc>, limit = 100): SearchResult[] {
  const q = query.trim();
  if (!q) return [];
  const ast = parseQuery(q);
  if (ast.t === 'and' && ast.n.length === 0) return [];
  const contentLeaves = leaves(ast);
  const fileLeaves = nameLeaves(ast);
  const results: SearchResult[] = [];
  for (const d of docs) {
    if (!ev(ast, d)) continue;
    const matches: SearchMatch[] = [];
    let score = 1;
    for (const m of fileLeaves) {
      if (leafTest(m, d.name)) { score += 10; if (!m.regex && d.name.replace(/\.[^.]+$/, '').toLowerCase() === m.lower) score += 10; }
    }
    if (d.content !== null && contentLeaves.length) {
      const lines = d.content.split('\n');
      let count = 0;
      outer: for (let li = 0; li < lines.length; li++) {
        const line = lines[li];
        for (const m of contentLeaves) {
          for (const [s, e] of findAll(m, line)) {
            count++;
            if (matches.length >= MAX_MATCHES_PER_FILE) break outer;
            const sn = snippet(line, s, e);
            matches.push({ line: li, text: sn.text, start: sn.start, end: sn.end });
          }
        }
      }
      score += Math.min(count, 20);
    }
    matches.sort((a, b) => a.line - b.line || a.start - b.start);
    results.push({ path: d.path, score, matches });
  }
  results.sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : 1));
  return results.slice(0, Math.max(1, limit));
}
