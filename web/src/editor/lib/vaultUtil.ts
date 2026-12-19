// Helpers built on top of the contract-level VaultService (nothing outside contract.ts is used).
import type { Entry } from '../../contract';
import { vault } from '../../store/vault';
import { dirname, parseLinkText } from './util';

const setCache = new WeakMap<Entry[], Set<string>>();
export function fileSet(): Set<string> {
  const entries = vault.entries;
  let s = setCache.get(entries);
  if (!s) {
    s = new Set();
    for (const e of entries) if (e.type === 'file') s.add(e.path);
    setCache.set(entries, s);
  }
  return s;
}
export function fileExists(path: string): boolean { return fileSet().has(path); }

function normalizeJoin(base: string, rel: string): string {
  const parts = (base ? base.split('/') : []).concat(rel.split('/'));
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop(); else out.push(p);
  }
  return out.join('/');
}

/** Resolve a link / embed target (path text without subpath) to a vault file path. Also tries paths relative to the note. */
export function resolveTarget(target: string, from: string): string | null {
  if (!target) return from;
  let r: string | null = null;
  try { r = vault.resolveLink(target, from); } catch { r = null; }
  if (r) return r;
  const rel = normalizeJoin(dirname(from), target);
  if (fileExists(rel)) return rel;
  if (fileExists(target)) return target;
  if (!/\.[a-z0-9]+$/i.test(target) && fileExists(rel + '.md')) return rel + '.md';
  return null;
}

export function resolveLinkText(text: string, from: string): { path: string | null; subpath: string; alias?: string; target: string } {
  const p = parseLinkText(text);
  return { path: resolveTarget(p.target, from), subpath: p.subpath, alias: p.alias, target: p.target };
}

/** Link text for a vault path honoring the shortest-path style. */
export function linkTextFor(path: string): string {
  const all = vault.entries;
  const lower = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  let clashes = 0;
  for (const e of all) { if (e.type === 'file' && e.path !== path && e.path.slice(e.path.lastIndexOf('/') + 1).toLowerCase() === lower) { clashes++; break; } }
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (clashes === 0) return path.endsWith('.md') ? name.slice(0, -3) : name;
  return path.endsWith('.md') ? path.slice(0, -3) : path;
}

/** Build a link text pointing at `path` honoring app.json useMarkdownLinks. */
export function formatEmbedLink(path: string, opts?: { size?: string; sub?: string }): string {
  const md = !!vault.config?.useMarkdownLinks;
  const sub = opts?.sub ?? '';
  if (md) {
    const href = /[\s()]/.test(path) ? `<${path}${sub}>` : path + sub;
    return `![${opts?.size ?? ''}](${href})`;
  }
  return `![[${linkTextFor(path)}${sub}${opts?.size ? '|' + opts.size : ''}]]`;
}
