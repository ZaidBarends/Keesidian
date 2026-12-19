// Obsidian-style link resolution (case-insensitive, shortest unambiguous path) and link rewriting after moves.
import { scanLinks, type ScannedLink } from './parser.js';

const dirOf = (p: string) => { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); };
const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const isMd = (p: string) => /\.md$/i.test(p);

/** Normalise "a/./b/../c" relative to nothing; returns null when it escapes the root. */
export function normalizeJoin(dir: string, rel: string): string | null {
  const out: string[] = dir ? dir.split('/') : [];
  for (const seg of rel.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') { if (!out.length) return null; out.pop(); } else out.push(seg);
  }
  return out.join('/');
}

export function relativePath(fromDir: string, to: string): string {
  const a = fromDir ? fromDir.split('/') : [];
  const b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i].toLowerCase() === b[i].toLowerCase()) i++;
  const up = a.length - i;
  return [...Array(up).fill('..'), ...b.slice(i)].join('/');
}

export class LinkResolver {
  private byName = new Map<string, string[]>();
  private byLower = new Map<string, string>();

  constructor(paths: Iterable<string>) {
    for (const p of paths) {
      const lp = p.toLowerCase();
      this.byLower.set(lp, p);
      const bn = baseOf(lp);
      const arr = this.byName.get(bn);
      if (arr) arr.push(p); else this.byName.set(bn, [p]);
    }
  }

  has(path: string): boolean { return this.byLower.get(path.toLowerCase()) === path; }

  /**
   * Resolve link text (path part only, no #subpath) as written in note `from`.
   * Empty target resolves to the note itself.
   */
  resolve(target: string, from: string): string | null {
    let t = target.trim();
    if (t === '') return from;
    const variants = (name: string): string[] => {
      const ext = /\.([A-Za-z0-9]{1,8})$/.exec(baseOf(name));
      if (!ext) return [name + '.md', name];
      if (ext[1].toLowerCase() === 'md') return [name];
      return [name, name + '.md'];
    };
    const relative = t.startsWith('./') || t.startsWith('../');
    if (t.startsWith('/')) t = t.replace(/^\/+/, '');
    if (relative) {
      const joined = normalizeJoin(dirOf(from), t);
      if (joined === null) return null;
      for (const v of variants(joined)) { const hit = this.byLower.get(v.toLowerCase()); if (hit) return hit; }
      return null;
    }
    t = t.replace(/\/+$/, '');
    if (!t) return null;
    for (const v of variants(t)) {
      const lv = v.toLowerCase();
      const exact = this.byLower.get(lv);
      if (exact) return exact;
      if (t.includes('/')) {
        const rel = normalizeJoin(dirOf(from), v);
        const hit = rel !== null ? this.byLower.get(rel.toLowerCase()) : undefined;
        if (hit) return hit;
      }
      const cands = this.byName.get(baseOf(lv));
      if (!cands) continue;
      const matching = lv.includes('/') ? cands.filter((c) => { const lc = c.toLowerCase(); return lc === lv || lc.endsWith('/' + lv); }) : cands;
      if (matching.length) return this.pickBest(matching, from);
    }
    return null;
  }

  private pickBest(cands: string[], from: string): string {
    if (cands.length === 1) return cands[0];
    const fd = dirOf(from);
    return [...cands].sort((a, b) => {
      const sa = dirOf(a) === fd ? 0 : 1, sb = dirOf(b) === fd ? 0 : 1;
      if (sa !== sb) return sa - sb;
      const da = a.split('/').length, db = b.split('/').length;
      if (da !== db) return da - db;
      const la = a.toLowerCase(), lb = b.toLowerCase();
      return la < lb ? -1 : la > lb ? 1 : a < b ? -1 : 1;
    })[0];
  }

  /** like resolve(), but only when no other file shares the written name/path (so the link is not ambiguous) */
  resolveUnique(target: string, from: string): string | null {
    const res = this.resolve(target, from);
    if (!res || target.trim() === "") return res;
    const n = target.replace(/^\/+|\/+$/g, "").split("/").filter((x) => x && x !== "." && x !== "..").length;
    return this.suffixCount(res.split("/").slice(-Math.max(n, 1)).join("/")) === 1 ? res : null;
  }

  /** number of vault files whose path equals or ends with "/"+suffix (case-insensitive) */
  private suffixCount(suffix: string): number {
    const ls = suffix.toLowerCase();
    const cands = this.byName.get(baseOf(ls)) ?? [];
    return cands.filter((c) => { const lc = c.toLowerCase(); return lc === ls || lc.endsWith("/" + ls); }).length;
  }

  /** Shortest unambiguous link text for `path` (extension dropped for notes), as Obsidian writes it. */
  shortestLink(path: string, from: string): string {
    const noExt = (p: string) => (isMd(p) ? p.slice(0, -3) : p);
    const segs = path.split('/');
    for (let n = 1; n <= segs.length; n++) {
      const withExt = segs.slice(segs.length - n).join('/');
      const cand = noExt(withExt);
      if (this.suffixCount(withExt) === 1 && this.resolve(cand, from) === path) return cand;
    }
    return noExt(path);
  }
}

export interface MovePair { from: string; to: string }

/**
 * Rewrite links in `content` (note currently at `newSource`, previously `oldSource`) after files moved.
 * `oldResolver` reflects the vault before the move, `newResolver` after it. Returns null when nothing changed.
 */
export function rewriteLinks(
  content: string,
  oldSource: string,
  newSource: string,
  moveMap: Map<string, string>,
  oldResolver: LinkResolver,
  newResolver: LinkResolver,
): string | null {
  const links = scanLinks(content);
  const edits: { start: number; end: number; text: string }[] = [];
  for (const l of links) {
    if (l.target === '' ) continue;
    const old = oldResolver.resolve(l.target, oldSource);
    if (!old) continue;
    const isRelativeMd = l.kind === 'md' && (l.target.startsWith('./') || l.target.startsWith('../'));
    const newTarget = moveMap.get(old) ?? old;
    const targetMoved = newTarget !== old;
    const sourceMoved = oldSource !== newSource;
    if (!targetMoved && !(sourceMoved && isRelativeMd)) continue;
    const text = rewriteOne(l, newTarget, newSource, newResolver, isRelativeMd);
    if (text !== null) edits.push(text.edit);
  }
  if (!edits.length) return null;
  edits.sort((a, b) => b.start - a.start);
  let out = content;
  for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out === content ? null : out;
}

function rewriteOne(l: ScannedLink, newPath: string, newSource: string, resolver: LinkResolver, relativeStyle: boolean): { edit: { start: number; end: number; text: string } } | null {
  if (!relativeStyle && resolver.resolveUnique(l.target, newSource) === newPath) return null; // still resolves: leave untouched
  if (l.kind === 'wiki') {
    const keepExt = /\.md$/i.test(l.target);
    let nt: string;
    if (l.target.includes('/') && !l.target.startsWith('./') && !l.target.startsWith('../')) nt = isMd(newPath) ? newPath.slice(0, -3) : newPath;
    else nt = resolver.shortestLink(newPath, newSource);
    if (keepExt && isMd(newPath) && !/\.md$/i.test(nt)) nt += '.md';
    const sub = l.subpath ?? '';
    const alias = l.aliasRaw !== undefined ? '|' + l.aliasRaw : '';
    // preserve escaped pipe style used inside tables
    const escPipe = l.raw.includes('\\|');
    const text = `${l.embed ? '!' : ''}[[${nt}${sub}${escPipe && alias ? '\\' + alias : alias}]]`;
    if (nt === l.target) return null;
    return { edit: { start: l.start, end: l.end, text } };
  }
  // markdown link: rewrite only the target text
  let nt: string;
  if (relativeStyle) {
    nt = relativePath(newSource.includes('/') ? newSource.slice(0, newSource.lastIndexOf('/')) : '', newPath);
    if (!nt.startsWith('.')) nt = './' + nt;
  } else if (l.target.includes('/')) nt = newPath;
  else nt = newPath.includes('/') && resolver.resolve(baseOf(newPath), newSource) !== newPath ? newPath : baseOf(newPath);
  if (!/\.[A-Za-z0-9]{1,8}$/.test(l.target) && isMd(nt)) nt = nt.slice(0, -3);
  if (nt === l.target) return null;
  let written = nt + (l.subpath ?? '');
  if (l.encoded) written = encodeURI(written).replace(/#/g, '#');
  else if (/\s/.test(written) && !l.angle) {
    // spaces require angle brackets (or encoding)
    return { edit: { start: l.targetStart!, end: l.targetEnd!, text: `<${written}>` } };
  }
  return { edit: { start: l.targetStart!, end: l.targetEnd!, text: written } };
}
