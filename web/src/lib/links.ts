import type { Entry, NoteMeta } from '../contract';
import { basename, dirname, normalize, stem } from './path';

/** Split "Note#Heading|alias" (wiki link inner text) into parts. */
export function parseLinkText(raw: string): { target: string; subpath: string; display?: string } {
  let display: string | undefined; let rest = raw;
  const bar = rest.indexOf('|');
  if (bar >= 0) { display = rest.slice(bar + 1); rest = rest.slice(0, bar); }
  let subpath = ''; const h = rest.indexOf('#');
  if (h >= 0) { subpath = rest.slice(h); rest = rest.slice(0, h); }
  return { target: rest.trim(), subpath, display };
}

function commonPrefixLen(a: string, b: string): number {
  const x = a.split('/'); const y = b.split('/'); let n = 0;
  while (n < x.length && n < y.length && x[n] === y[n]) n++;
  return n;
}

/** Obsidian-style link resolver over a flat file list (case-insensitive, shortest-path, alias fallback). */
export class LinkResolver {
  private byLowerPath = new Map<string, string>();
  private byName = new Map<string, string[]>();   // lower file name incl. extension
  private byStem = new Map<string, string[]>();   // lower stem of markdown files
  private byAlias = new Map<string, string[]>();
  constructor(entries: Entry[], index: Record<string, NoteMeta>) {
    for (const e of entries) {
      if (e.type !== 'file') continue;
      const lp = e.path.toLowerCase();
      this.byLowerPath.set(lp, e.path);
      const name = basename(lp);
      push(this.byName, name, e.path);
      if (lp.endsWith('.md')) push(this.byStem, stem(name), e.path);
    }
    for (const [p, m] of Object.entries(index)) for (const a of m.aliases ?? []) if (typeof a === 'string') push(this.byAlias, a.toLowerCase(), p);
  }
  exists(path: string): boolean { return this.byLowerPath.has(path.toLowerCase()); }
  actualPath(path: string): string | null { return this.byLowerPath.get(path.toLowerCase()) ?? null; }

  resolve(linkTarget: string, from: string): string | null {
    let t = linkTarget;
    const bar = t.indexOf('|'); if (bar >= 0) t = t.slice(0, bar);
    const h = t.indexOf('#'); if (h >= 0) t = t.slice(0, h);
    t = t.trim();
    if (t.startsWith('<') && t.endsWith('>')) t = t.slice(1, -1);
    if (/%[0-9a-f]{2}/i.test(t)) { try { t = decodeURIComponent(t); } catch { /* keep */ } }
    if (t === '') return from;
    const dir = dirname(from);
    if (t.startsWith('/')) t = t.replace(/^\/+/, '');
    else if (t.startsWith('./') || t.startsWith('../')) {
      const c = normalize(dir ? dir + '/' + t : t);
      return this.byLowerPath.get(c.toLowerCase()) ?? this.byLowerPath.get(c.toLowerCase() + '.md') ?? null;
    }
    const lower = normalize(t).toLowerCase();
    if (lower.includes('/')) {
      const direct = this.byLowerPath.get(lower) ?? this.byLowerPath.get(lower + '.md');
      if (direct) return direct;
      if (dir) {
        const rel = (dir + '/' + lower);
        const r = this.byLowerPath.get(rel) ?? this.byLowerPath.get(rel + '.md');
        if (r) return r;
      }
      const name = basename(lower);
      const pool = (this.byName.get(name) ?? this.byStem.get(stem(name)) ?? []).filter((p) => {
        const lp = p.toLowerCase();
        return lp.endsWith('/' + lower) || lp.endsWith('/' + lower + '.md');
      });
      if (pool.length) return this.closest(pool, from);
    } else {
      const named = this.byName.get(lower);
      const stems = lower.endsWith('.md') ? undefined : this.byStem.get(lower);
      // a markdown note with that exact stem wins over a same-named attachment
      const pool = stems && stems.length ? stems : named;
      if (pool && pool.length) return this.closest(pool, from);
    }
    const al = this.byAlias.get(lower);
    if (al && al.length) return this.closest(al, from);
    return null;
  }
  private closest(paths: string[], from: string): string {
    if (paths.length === 1) return paths[0];
    const fd = dirname(from);
    return [...paths].sort((a, b) => {
      const sa = dirname(a) === fd ? 1 : 0; const sb = dirname(b) === fd ? 1 : 0;
      if (sa !== sb) return sb - sa;
      const ca = commonPrefixLen(dirname(a), fd); const cb = commonPrefixLen(dirname(b), fd);
      if (ca !== cb) return cb - ca;
      return a.split('/').length - b.split('/').length || a.length - b.length || (a < b ? -1 : 1);
    })[0];
  }
}
function push(m: Map<string, string[]>, k: string, v: string) { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); }

/** Shortest unambiguous link text for a file ("Note" if unique, else "folder/Note"). */
export function shortestLinkPath(path: string, entries: Entry[], includeExt = false): string {
  const isMd = path.toLowerCase().endsWith('.md');
  const nm = isMd && !includeExt ? stem(path) : basename(path);
  const lower = nm.toLowerCase();
  let clashes = 0;
  for (const e of entries) {
    if (e.type !== 'file') continue;
    const b = basename(e.path).toLowerCase();
    if ((isMd && !includeExt ? stem(b) : b) === lower) clashes++;
  }
  if (clashes <= 1) return nm;
  return isMd && !includeExt ? path.replace(/\.md$/i, '') : path;
}
