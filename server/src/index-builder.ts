// In-memory metadata index (Obsidian "metadataCache") with lazy, epoch-based link resolution.
import type { NoteMeta } from './types.js';
import { parseNote } from './parser.js';
import { LinkResolver } from './links.js';

interface Parsed { meta: NoteMeta; content: string; epoch: number }

export class NoteIndex {
  private notes = new Map<string, Parsed>();
  private files = new Set<string>();
  private resolver: LinkResolver | null = null;
  private epoch = 1;

  /** Register a (non-hidden) file path; invalidates link resolution. */
  addFile(path: string) { if (!this.files.has(path)) { this.files.add(path); this.invalidate(); } }
  removeFile(path: string) { if (this.files.delete(path)) this.invalidate(); this.notes.delete(path); }
  setFiles(paths: Iterable<string>) { this.files = new Set(paths); this.invalidate(); }
  hasFile(path: string) { return this.files.has(path); }
  private invalidate() { this.resolver = null; this.epoch++; }

  getResolver(): LinkResolver {
    if (!this.resolver) this.resolver = new LinkResolver(this.files);
    return this.resolver;
  }

  upsert(path: string, content: string, mtime: number, size: number): NoteMeta {
    const meta = parseNote(path, content, mtime, size);
    this.addFile(path);
    const p: Parsed = { meta, content, epoch: 0 };
    this.notes.set(path, p);
    this.ensure(p);
    return meta;
  }

  remove(path: string) { this.notes.delete(path); }

  private ensure(p: Parsed) {
    if (p.epoch === this.epoch) return;
    const r = this.getResolver();
    for (const l of p.meta.links) {
      l.resolved = l.target === '' ? p.meta.path : r.resolve(l.target, p.meta.path);
    }
    p.epoch = this.epoch;
  }

  get(path: string): NoteMeta | undefined {
    const p = this.notes.get(path);
    if (!p) return undefined;
    this.ensure(p);
    return p.meta;
  }

  content(path: string): string | undefined { return this.notes.get(path)?.content; }
  has(path: string) { return this.notes.has(path); }
  paths(): string[] { return [...this.notes.keys()]; }
  size() { return this.notes.size; }

  all(): Record<string, NoteMeta> {
    const out: Record<string, NoteMeta> = {};
    for (const [k, p] of this.notes) { this.ensure(p); out[k] = p.meta; }
    return out;
  }

  /** iterate (path, content) of all notes */
  *contents(): IterableIterator<[string, string]> {
    for (const [k, p] of this.notes) yield [k, p.content];
  }
}
