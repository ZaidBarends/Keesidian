// In-memory VaultService used only by the dev harness.
import type { Entry, LinkRef, NoteMeta, SearchResult, VaultService, AppConfig } from '../../contract';

const files = new Map<string, string>();
const config = new Map<string, unknown>();
const listeners = new Set<(c: { op: 'modify'; path: string; from?: string; local: boolean }) => void>();
export const writes: { path: string; content: string }[] = [];

export function seed(path: string, content: string) { files.set(path, content); }
const base = (p: string) => p.replace(/^.*\//, '').replace(/\.md$/i, '');

function resolve(target: string, from: string): string | null {
  void from;
  const t = target.replace(/\.md$/i, '').toLowerCase();
  for (const p of files.keys()) if (p.replace(/\.md$/i, '').toLowerCase() === t || base(p).toLowerCase() === t.replace(/^.*\//, '')) return p;
  return null;
}
function parse(path: string, content: string): NoteMeta {
  const lines = content.split('\n');
  const links: LinkRef[] = []; const tags: NoteMeta['tags'] = []; const headings: NoteMeta['headings'] = [];
  lines.forEach((l, line) => {
    for (const m of l.matchAll(/(!?)\[\[([^\]]+)\]\]/g)) {
      const raw = m[2]; const target = raw.split('|')[0].split('#')[0];
      links.push({ raw, target, resolved: target ? resolve(target, path) : path, embed: !!m[1], line, col: m.index!, kind: 'wiki' });
    }
    for (const m of l.matchAll(/(?:^|\s)#([A-Za-z][\w/-]*)/g)) tags.push({ tag: '#' + m[1], line });
    const h = /^(#{1,6})\s+(.*)$/.exec(l); if (h) headings.push({ level: h[1].length, heading: h[2], line });
  });
  let frontmatter: Record<string, unknown> | null = null;
  const fm = /^---\n([\s\S]*?)\n---/.exec(content);
  if (fm) { frontmatter = {}; for (const l of fm[1].split('\n')) { const m = /^([\w-]+):\s*(.*)$/.exec(l); if (m) frontmatter[m[1]] = m[2] === 'true' ? true : /^\d+$/.test(m[2]) ? Number(m[2]) : m[2]; } }
  return { path, mtime: 1000 + path.length, size: content.length, links, tags, headings, blocks: [], frontmatter, aliases: [], tasks: [], words: lines.length };
}

class MockVault {
  entries: Entry[] = [];
  index: Record<string, NoteMeta> = {};
  config = { attachmentFolderPath: 'attachments' } as AppConfig;
  rebuild() {
    this.entries = [...files.keys()].map(p => ({ path: p, type: 'file' as const, size: 1, mtime: 1 }));
    const idx: Record<string, NoteMeta> = {};
    for (const [p, c] of files) if (p.endsWith('.md')) idx[p] = parse(p, c);
    this.index = idx;
  }
  resolveLink(t: string, f: string) { return resolve(t, f); }
  listNotes() { return [...files.keys()].map(p => ({ path: p, basename: base(p), aliases: [] })); }
  backlinksOf(path: string) {
    const out: { from: string; links: LinkRef[] }[] = [];
    for (const [from, m] of Object.entries(this.index)) { const ls = m.links.filter(l => l.resolved === path); if (ls.length && from !== path) out.push({ from, links: ls }); }
    return out;
  }
  async read(p: string) { const c = files.get(p); if (c === undefined) throw new Error('not found ' + p); return c; }
  async write(p: string, c: string) { files.set(p, c); writes.push({ path: p, content: c }); this.rebuild(); }
  async create(p: string, c = '') { files.set(p, c); this.rebuild(); }
  async rename() { /* unused */ } async remove() { /* unused */ }
  async upload() { return 'x'; }
  attachmentDirFor() { return 'attachments'; }
  rawUrl(p: string) { return '/raw/' + p; }
  async apiFetch(path: string, init?: RequestInit) {
    const m = /^\/api\/config\/([\w-]+)/.exec(path);
    if (m) {
      if (init?.method === 'PUT') { config.set(m[1], JSON.parse(String(init.body))); return new Response('{"ok":true}'); }
      return new Response(JSON.stringify(config.get(m[1]) ?? {}), { headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('{}', { status: 404 });
  }
  async search(q: string): Promise<SearchResult[]> {
    const terms = q.replace(/"/g, '').toLowerCase().split(/\s+/).filter(t => t && !t.includes(':'));
    const tag = /tag:#?(\S+)/.exec(q)?.[1];
    const out: SearchResult[] = [];
    for (const [p, c] of files) {
      if (!p.endsWith('.md')) continue;
      if (tag && !this.index[p]?.tags.some(t => t.tag === '#' + tag)) continue;
      const matches: SearchResult['matches'] = [];
      c.split('\n').forEach((l, line) => { for (const t of terms) { const i = l.toLowerCase().indexOf(t); if (i >= 0) { matches.push({ line, text: l, start: i, end: i + t.length }); break; } } });
      if (matches.length || (tag && !terms.length)) out.push({ path: p, score: matches.length, matches });
    }
    return out;
  }
  onChange(cb: (c: { op: 'modify'; path: string; from?: string; local: boolean }) => void) { listeners.add(cb); return () => { listeners.delete(cb); }; }
}
export const vault = new MockVault() as unknown as VaultService & { rebuild(): void };
(vault as unknown as MockVault).rebuild();
export function remoteWrite(path: string, content: string) { files.set(path, content); (vault as unknown as MockVault).rebuild(); listeners.forEach(cb => cb({ op: 'modify', path, local: false })); }
export function useVault<T>(sel: (v: VaultService) => T): T { return sel(vault); }
(window as unknown as Record<string, unknown>).__mock = { remoteWrite, writes, files, vault };
