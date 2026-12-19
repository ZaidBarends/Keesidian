// The Keesidian vault service: in-memory tree + metadata index, journaled mutations, file watching.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import chokidar from 'chokidar';
import mime from 'mime-types';
import type { Change, Entry, FileData, NoteMeta, PutResult, SearchResult } from './types.js';
import type { Config } from './config.js';
import { badRequest, conflict, HttpError, notFound } from './errors.js';
import {
  Vault, basenameRel, dirnameRel, extOf, isMarkdown, isTextExt, moveFileInto, normalizeRel, sanitizeFileName, sha1, writeFileAtomic,
} from './vault.js';
import { NoteIndex } from './index-builder.js';
import { Journal } from './journal.js';
import { VersionStore, merge3 } from './merge.js';
import { rewriteLinks } from './links.js';
import { searchDocs, type SearchDoc } from './search.js';
import { ThemeStore } from './themes.js';
import { DEMO_NOTE, SAMPLE_PDF_B64, SAMPLE_PNG_B64 } from './demo-assets.js';
import { DEFAULT_APP_JSON, KANBAN_MD, LOGO_SVG, MINDMAP_CANVAS, WELCOME_MD } from './welcome.js';

export const MAX_TEXT_BYTES = 20 * 1024 * 1024;
const MAX_INDEX_BYTES = 5 * 1024 * 1024;
const CONFIG_NAME_RE = /^[a-z0-9-]+$/;

export interface CoreEvents {
  change: (c: Change) => void;
  config: (e: { name: string; rev: number }) => void;
  themes: () => void;
}

export class Core extends EventEmitter {
  readonly vault: Vault;
  readonly journal: Journal;
  readonly versions: VersionStore;
  readonly index = new NoteIndex();
  readonly themes: ThemeStore;
  readonly entries = new Map<string, Entry>();
  private lower = new Map<string, string>();
  private chain: Promise<unknown> = Promise.resolve();
  private watcher: ReturnType<typeof chokidar.watch> | null = null;
  private ownConfigWrites = new Map<string, number>();
  private ownThemeWrite = 0;
  private configTimers = new Map<string, NodeJS.Timeout>();
  private themesTimer: NodeJS.Timeout | null = null;
  private treeTimer: NodeJS.Timeout | null = null;
  private indexCache: { rev: number; json: string } | null = null;
  private closed = false;

  constructor(readonly cfg: Config) {
    super();
    this.vault = new Vault(cfg.vaultDir);
    this.journal = new Journal(cfg.dataDir);
    this.versions = new VersionStore(path.join(cfg.dataDir, 'versions'));
    this.themes = new ThemeStore(this.vault.root);
  }

  get rev() { return this.journal.rev; }
  get serverId() { return this.journal.serverId; }

  /* ------------------------------ lifecycle ------------------------------ */

  async init(opts: { watch?: boolean } = {}): Promise<void> {
    await this.vault.init();
    await fsp.mkdir(this.cfg.dataDir, { recursive: true });
    await fsp.mkdir(path.join(this.cfg.dataDir, 'tmp'), { recursive: true });
    await this.journal.load();
    const scanned = await this.vault.scan();
    for (const e of scanned) this.setEntry(e);
    this.index.setFiles(scanned.filter((e) => e.type === 'file').map((e) => e.path));
    await this.indexAll(scanned);
    await this.reconcileSnapshot();
    if (!scanned.some((e) => !e.path.startsWith('.'))) await this.seedWelcome();
    await this.seedDemo().catch((e) => console.warn('demo seeding failed', e));
    if (opts.watch !== false) this.startWatcher();
    this.scheduleTreeSave();
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const t of this.configTimers.values()) clearTimeout(t);
    if (this.themesTimer) clearTimeout(this.themesTimer);
    if (this.treeTimer) { clearTimeout(this.treeTimer); this.treeTimer = null; }
    try { await this.watcher?.close(); } catch { /* ignore */ }
    await this.chain.catch(() => undefined);
    await this.saveTreeSnapshot().catch(() => undefined);
    await this.journal.flush();
  }

  private async indexAll(scanned: Entry[]) {
    const md = scanned.filter((e) => e.type === 'file' && isMarkdown(e.path));
    let next = 0;
    const worker = async () => {
      for (;;) {
        const e = md[next++];
        if (!e) return;
        await this.indexFile(e);
      }
    };
    await Promise.all(Array.from({ length: 32 }, worker));
  }

  private async indexFile(e: Entry): Promise<string | null> {
    if (e.size > MAX_INDEX_BYTES) { this.index.upsert(e.path, '', e.mtime, e.size); return null; }
    try {
      const text = await fsp.readFile(this.vault.abs(e.path), 'utf8');
      this.index.upsert(e.path, text, e.mtime, e.size);
      return text;
    } catch { return null; }
  }

  /* ----------------------- tree snapshot (offline changes) ----------------------- */

  private get treeFile() { return path.join(this.cfg.dataDir, 'tree.json'); }

  private async saveTreeSnapshot() {
    const snap: Record<string, [string, number, number]> = {};
    for (const e of this.entries.values()) snap[e.path] = [e.type === 'file' ? 'f' : 'd', e.size, e.mtime];
    await writeFileAtomic(this.treeFile, JSON.stringify(snap));
  }

  private scheduleTreeSave() {
    if (this.treeTimer || this.closed) return;
    this.treeTimer = setTimeout(() => {
      this.treeTimer = null;
      this.saveTreeSnapshot().catch((e) => console.error('tree snapshot failed', e));
    }, 3000);
    this.treeTimer.unref?.();
  }

  /** Journal what happened to the vault while the server was not running. */
  private async reconcileSnapshot() {
    let old: Record<string, [string, number, number]> | null = null;
    try { old = JSON.parse(await fsp.readFile(this.treeFile, 'utf8')); } catch { /* first start */ }
    if (!old) return;
    // deletions (files first, then folders deepest-first)
    const gone = Object.keys(old).filter((p) => !this.entries.has(p));
    gone.sort((a, b) => b.length - a.length);
    for (const p of gone) this.record({ op: old[p][0] === 'f' ? 'delete' : 'rmdir', path: p });
    const created = [...this.entries.values()].filter((e) => !old![e.path]).sort((a, b) => a.path.length - b.path.length);
    for (const e of created) this.record(this.createdChange(e));
    for (const e of this.entries.values()) {
      const o = old[e.path];
      if (o && e.type === 'file' && (o[1] !== e.size || o[2] !== e.mtime)) this.record({ op: 'modify', path: e.path, mtime: e.mtime });
    }
  }

  private createdChange(e: Entry): Omit<Change, 'rev'> {
    return e.type === 'folder' ? { op: 'mkdir', path: e.path } : { op: 'create', path: e.path, mtime: e.mtime };
  }

  /** Adds the PDF/image demo to every vault once (a marker in DATA_DIR keeps deleted demo files deleted). */
  private async seedDemo() {
    const marker = path.join(this.cfg.dataDir, 'demo-seeded-v1');
    if (await fsp.stat(marker).then(() => true, () => false)) return;
    const bins: [string, string][] = [['Keesidian Sample.pdf', SAMPLE_PDF_B64], ['Keesidian Sample.png', SAMPLE_PNG_B64]];
    for (const [name, b64] of bins) {
      if (await this.vault.stat('attachments/' + name)) continue;
      const tmp = path.join(this.cfg.dataDir, 'tmp', 'seed-' + name);
      await writeFileAtomic(tmp, Buffer.from(b64, 'base64'));
      await this.saveUpload(tmp, name, 'attachments', name, 'server');
    }
    if (!(await this.vault.stat('PDF and image demo.md'))) await this.putFile('PDF and image demo.md', DEMO_NOTE, undefined, 'server');
    await writeFileAtomic(marker, new Date().toISOString());
  }

  private async seedWelcome() {
    await this.putFile('Welcome.md', WELCOME_MD, undefined, 'server');
    await this.putFile('Kanban Example.md', KANBAN_MD, undefined, 'server');
    await this.putFile('Mindmap Example.canvas', MINDMAP_CANVAS, undefined, 'server');
    await this.putFile('attachments/keesidian-logo.svg', LOGO_SVG, undefined, 'server');
    if (!(await this.vault.stat('.obsidian/app.json'))) {
      await fsp.mkdir(path.join(this.vault.root, '.obsidian'), { recursive: true });
      await writeFileAtomic(path.join(this.vault.root, '.obsidian', 'app.json'), JSON.stringify(DEFAULT_APP_JSON, null, 2));
    }
  }

  /* ------------------------------ plumbing ------------------------------ */

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private setEntry(e: Entry) {
    const prev = this.entries.get(e.path);
    this.entries.set(e.path, e);
    if (!prev) this.lower.set(e.path.toLowerCase(), e.path);
  }

  private delEntry(p: string) {
    if (this.entries.delete(p)) this.lower.delete(p.toLowerCase());
  }

  /** journal + broadcast */
  private record(c: Omit<Change, 'rev'>): Change {
    const change = this.journal.append(c);
    this.indexCache = null;
    this.emit('change', change);
    this.scheduleTreeSave();
    return change;
  }

  /** map ancestors of `rel` onto existing case; reject file ancestors */
  canonicalize(rel: string): string {
    const segs = rel.split('/');
    let cur = '';
    for (let i = 0; i < segs.length; i++) {
      const cand = cur ? `${cur}/${segs[i]}` : segs[i];
      const ex = this.lower.get(cand.toLowerCase());
      if (ex !== undefined && i < segs.length - 1) {
        if (this.entries.get(ex)!.type === 'file') throw conflict(`"${ex}" is a file, not a folder`);
        cur = ex;
      } else cur = cand;
    }
    return cur;
  }

  /** create missing folders (journaled) */
  private async mkdirp(rel: string, origin?: string): Promise<void> {
    if (!rel) return;
    const segs = rel.split('/');
    let cur = '';
    for (const s of segs) {
      cur = cur ? `${cur}/${s}` : s;
      const ex = this.lower.get(cur.toLowerCase());
      if (ex !== undefined) {
        if (this.entries.get(ex)!.type === 'file') throw conflict(`"${ex}" is a file, not a folder`);
        cur = ex;
        continue;
      }
      await fsp.mkdir(await this.vault.safeAbs(cur), { recursive: true });
      let st: fs.Stats | null = null;
      try { st = await fsp.stat(this.vault.abs(cur)); } catch { /* ignore */ }
      this.setEntry({ path: cur, type: 'folder', size: 0, mtime: Math.floor(st?.mtimeMs ?? Date.now()) });
      this.record({ op: 'mkdir', path: cur, origin });
    }
  }

  private async entryFor(rel: string): Promise<Entry | null> {
    const st = await this.vault.stat(rel);
    if (!st) return null;
    return { path: rel, type: st.isDirectory() ? 'folder' : 'file', size: st.isDirectory() ? 0 : st.size, mtime: Math.floor(st.mtimeMs) };
  }

  /* ------------------------------ reads ------------------------------ */

  tree(): { rev: number; entries: Entry[] } {
    const entries = [...this.entries.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return { rev: this.rev, entries };
  }

  indexJson(): { rev: number; json: string } {
    if (this.indexCache && this.indexCache.rev === this.rev) return this.indexCache;
    const rev = this.rev;
    const json = JSON.stringify({ rev, notes: this.index.all() });
    this.indexCache = { rev, json };
    return this.indexCache;
  }

  noteMeta(p: string): NoteMeta | undefined { return this.index.get(p); }

  async readFile(relIn: unknown): Promise<FileData> {
    const rel = normalizeRel(relIn);
    const abs = await this.vault.safeAbs(rel);
    let st: fs.Stats;
    try { st = await fsp.stat(abs); } catch { throw notFound('file not found'); }
    if (!st.isFile()) throw st.isDirectory() ? badRequest('path is a folder') : notFound('file not found');
    if (st.size > MAX_TEXT_BYTES) throw new HttpError(413, 'file too large for text access');
    const buf = await fsp.readFile(abs);
    if (!isTextExt(rel) && buf.subarray(0, 8192).includes(0)) throw new HttpError(415, 'not a text file');
    const content = buf.toString('utf8');
    const hash = sha1(content);
    // make sure a merge base exists for the version we hand out
    if (!(await this.versions.has(rel, hash))) await this.versions.record(rel, content);
    return { path: rel, content, hash, mtime: Math.floor(st.mtimeMs), size: st.size };
  }

  async rawFile(relIn: unknown): Promise<{ abs: string; rel: string; mime: string }> {
    const rel = normalizeRel(relIn);
    const abs = await this.vault.safeAbs(rel);
    let st: fs.Stats;
    try { st = await fsp.stat(abs); } catch { throw notFound('file not found'); }
    if (!st.isFile()) throw notFound('file not found');
    return { abs, rel, mime: (mime.lookup(rel) || 'application/octet-stream') as string };
  }

  search(q: string, limit = 100): SearchResult[] {
    const docs = function* (core: Core): Generator<SearchDoc> {
      for (const e of core.entries.values()) {
        if (e.type !== 'file') continue;
        const name = basenameRel(e.path);
        const meta = core.index.get(e.path);
        const content = meta ? core.index.content(e.path) ?? '' : null;
        yield {
          path: e.path, name, content,
          tags: meta ? [...new Set(meta.tags.map((t) => t.tag.slice(1).toLowerCase()))] : [],
          frontmatter: meta?.frontmatter ?? null,
        };
      }
    };
    return searchDocs(q, docs(this), limit);
  }

  /* ------------------------------ writes ------------------------------ */

  async putFile(relIn: unknown, content: unknown, baseHash?: string, origin?: string): Promise<PutResult> {
    const rel = normalizeRel(relIn);
    if (typeof content !== 'string') throw badRequest('content must be a string');
    if (Buffer.byteLength(content) > MAX_TEXT_BYTES) throw new HttpError(413, 'content too large');
    if (baseHash !== undefined && (typeof baseHash !== 'string' || baseHash.length > 64)) throw badRequest('invalid baseHash');
    return this.locked(() => this.putLocked(rel, content, baseHash, origin));
  }

  private async putLocked(relIn: string, content: string, baseHash: string | undefined, origin?: string): Promise<PutResult> {
    const rel = this.canonicalize(relIn);
    const sameLower = this.lower.get(rel.toLowerCase());
    if (sameLower !== undefined && sameLower !== rel) throw conflict(`"${sameLower}" already exists (names are case-insensitive)`);
    const ex = this.entries.get(rel);
    if (ex?.type === 'folder') throw conflict('a folder with that name exists');

    let current: string | null = null;
    if (ex) { try { current = await this.vault.readText(rel); } catch { current = null; } }

    let finalText = content;
    let merged = false;
    if (current !== null) {
      const curHash = sha1(current);
      if (curHash === sha1(content)) {
        const e = ex!;
        return { path: rel, hash: curHash, mtime: e.mtime, size: e.size, merged: false };
      }
      if (baseHash && baseHash !== curHash) {
        const base = await this.versions.get(rel, baseHash);
        let ok = false;
        if (base !== null) {
          const r = merge3(base, content, current);
          if (r.ok) {
            ok = true;
            finalText = r.text;
            merged = true;
            if (finalText === current) {
              await this.versions.record(rel, current);
              return { path: rel, hash: curHash, mtime: ex!.mtime, size: ex!.size, merged: true, content: current };
            }
          }
        }
        if (!ok) {
          // unknown base or unmergeable: last writer wins, but nothing is lost
          await this.versions.record(rel, current, { forceHistory: true });
        }
      } else if (!baseHash) {
        await this.versions.record(rel, current, { forceHistory: true });
      } else if (!(await this.versions.has(rel, curHash))) {
        await this.versions.record(rel, current);
      }
    }

    await this.mkdirp(dirnameRel(rel), origin);
    const st = await this.vault.writeAtomic(rel, finalText);
    const entry: Entry = { path: rel, type: 'file', size: st.size, mtime: Math.floor(st.mtimeMs) };
    this.setEntry(entry);
    this.index.addFile(rel);
    if (isMarkdown(rel)) {
      if (st.size <= MAX_INDEX_BYTES) this.index.upsert(rel, finalText, entry.mtime, entry.size);
    }
    const hash = await this.versions.record(rel, finalText);
    this.record({ op: ex ? 'modify' : 'create', path: rel, hash, mtime: entry.mtime, origin });
    return { path: rel, hash, mtime: entry.mtime, size: entry.size, merged, ...(merged ? { content: finalText } : {}) };
  }

  async mkdir(relIn: unknown, origin?: string): Promise<void> {
    const rel = normalizeRel(relIn);
    await this.locked(async () => {
      const canon = this.canonicalize(rel);
      const ex = this.lower.get(canon.toLowerCase());
      if (ex !== undefined) {
        if (this.entries.get(ex)!.type === 'file') throw conflict(`"${ex}" is a file`);
        return;
      }
      await this.mkdirp(canon, origin);
    });
  }

  private trashTarget(name: string): string {
    const trash = path.join(this.vault.root, '.trash');
    let dest = path.join(trash, name);
    if (fs.existsSync(dest)) {
      const d = new Date();
      const p2 = (n: number) => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
      const ext = path.extname(name);
      const stem = ext && ext !== name ? name.slice(0, -ext.length) : name;
      let n = 0;
      do { dest = path.join(trash, `${stem} ${stamp}${n ? '-' + n : ''}${ext}`); n++; } while (fs.existsSync(dest));
    }
    return dest;
  }

  async deleteFile(relIn: unknown, origin?: string): Promise<void> {
    const rel = normalizeRel(relIn);
    await this.locked(async () => {
      const ex = this.entries.get(rel);
      if (!ex) throw notFound('file not found');
      if (ex.type !== 'file') throw badRequest('path is a folder; use DELETE /api/folder');
      const abs = await this.vault.safeAbs(rel);
      await fsp.mkdir(path.join(this.vault.root, '.trash'), { recursive: true });
      await fsp.rename(abs, this.trashTarget(basenameRel(rel)));
      this.delEntry(rel);
      this.index.removeFile(rel);
      this.record({ op: 'delete', path: rel, origin });
    });
  }

  async deleteFolder(relIn: unknown, origin?: string): Promise<void> {
    const rel = normalizeRel(relIn);
    await this.locked(async () => {
      const ex = this.entries.get(rel);
      if (!ex) throw notFound('folder not found');
      if (ex.type !== 'folder') throw badRequest('path is a file; use DELETE /api/file');
      const abs = await this.vault.safeAbs(rel);
      await fsp.mkdir(path.join(this.vault.root, '.trash'), { recursive: true });
      await fsp.rename(abs, this.trashTarget(basenameRel(rel)));
      const prefix = rel + '/';
      const inside = [...this.entries.values()].filter((e) => e.path.startsWith(prefix));
      for (const e of inside) this.delEntry(e.path);
      this.delEntry(rel);
      for (const e of inside.filter((e) => e.type === 'file')) { this.index.removeFile(e.path); this.record({ op: 'delete', path: e.path, origin }); }
      for (const e of inside.filter((e) => e.type === 'folder').sort((a, b) => b.path.length - a.path.length)) this.record({ op: 'rmdir', path: e.path, origin });
      this.record({ op: 'rmdir', path: rel, origin });
    });
  }

  async move(fromIn: unknown, toIn: unknown, updateLinks = true, origin?: string): Promise<{ moved: { from: string; to: string }[]; updated: string[] }> {
    const from = normalizeRel(fromIn);
    const toRaw = normalizeRel(toIn);
    return this.locked(async () => {
      const src = this.entries.get(from);
      if (!src) throw notFound('source not found');
      const to = this.canonicalize(toRaw);
      if (to === from) throw badRequest('source and destination are identical');
      const clash = this.lower.get(to.toLowerCase());
      const caseOnly = to.toLowerCase() === from.toLowerCase();
      if (clash !== undefined && !caseOnly) throw conflict(`"${clash}" already exists`);
      if (src.type === 'folder' && (to + '/').startsWith(from + '/')) throw badRequest('cannot move a folder into itself');

      // files/folders affected
      const pairs: { from: string; to: string; type: 'file' | 'folder' }[] = [{ from, to, type: src.type }];
      if (src.type === 'folder') {
        const prefix = from + '/';
        for (const e of [...this.entries.values()].filter((x) => x.path.startsWith(prefix)).sort((a, b) => a.path.length - b.path.length)) {
          pairs.push({ from: e.path, to: to + '/' + e.path.slice(prefix.length), type: e.type });
        }
      }
      const filePairs = pairs.filter((p) => p.type === 'file');
      const moveMap = new Map(filePairs.map((p) => [p.from, p.to] as const));
      const oldResolver = this.index.getResolver();

      // notes that need link rewriting (computed on the pre-move index)
      const affected: { oldPath: string; newPath: string; content: string }[] = [];
      if (updateLinks) {
        const seen = new Set<string>();
        for (const p of this.index.paths()) {
          const meta = this.index.get(p)!;
          const isMoved = moveMap.has(p);
          const linksMoved = meta.links.some((l) => l.resolved !== null && moveMap.has(l.resolved) && l.resolved !== p);
          const relLinks = isMoved && meta.links.some((l) => l.kind === 'md' && (l.target.startsWith('./') || l.target.startsWith('../')));
          const selfLinks = isMoved && meta.links.some((l) => l.resolved !== null && moveMap.has(l.resolved));
          if (linksMoved || relLinks || selfLinks) {
            const c = this.index.content(p);
            if (c !== undefined && !seen.has(p)) { seen.add(p); affected.push({ oldPath: p, newPath: moveMap.get(p) ?? p, content: c }); }
          }
        }
      }
      const movedNotes = filePairs.filter((p) => isMarkdown(p.from)).map((p) => ({ ...p, content: this.index.content(p.from) }));

      // 1. filesystem
      const absFrom = await this.vault.safeAbs(from);
      const absTo = await this.vault.safeAbs(to);
      await this.mkdirp(dirnameRel(to), origin);
      if (caseOnly && process.platform === 'win32') {
        const tmp = absFrom + `.kees-case-${Date.now()}`;
        await fsp.rename(absFrom, tmp);
        await fsp.rename(tmp, absTo);
      } else {
        await fsp.rename(absFrom, absTo);
      }

      // 2. in-memory state
      for (const p of pairs) {
        const e = this.entries.get(p.from)!;
        this.delEntry(p.from);
        if (p.type === 'file') { this.index.removeFile(p.from); }
        this.setEntry({ ...e, path: p.to });
      }
      for (const p of filePairs) this.index.addFile(p.to);
      const stat = await this.entryFor(to);
      if (stat) this.setEntry(stat);
      for (const p of filePairs) await this.versions.rename(p.from, p.to).catch(() => undefined);

      // re-index moved notes at their new path (content may be rewritten below)
      for (const n of movedNotes) {
        const e = this.entries.get(n.to)!;
        if (n.content !== undefined) this.index.upsert(n.to, n.content, e.mtime, e.size);
      }
      for (const p of pairs) this.record({ op: 'rename', path: p.to, from: p.from, origin });

      // 3. link rewriting
      const updated: string[] = [];
      if (updateLinks && affected.length) {
        const newResolver = this.index.getResolver();
        for (const a of affected) {
          const out = rewriteLinks(a.content, a.oldPath, a.newPath, moveMap, oldResolver, newResolver);
          if (out === null) continue;
          const st = await this.vault.writeAtomic(a.newPath, out);
          const entry: Entry = { path: a.newPath, type: 'file', size: st.size, mtime: Math.floor(st.mtimeMs) };
          this.setEntry(entry);
          this.index.upsert(a.newPath, out, entry.mtime, entry.size);
          const hash = await this.versions.record(a.newPath, out);
          this.record({ op: 'modify', path: a.newPath, hash, mtime: entry.mtime, origin });
          updated.push(a.newPath);
        }
      }
      return { moved: pairs.map((p) => ({ from: p.from, to: p.to })), updated };
    });
  }

  /** Store an uploaded temp file in the vault, de-duplicating the name. */
  async saveUpload(tmpPath: string, originalName: string, dirIn: string, nameOverride?: string, origin?: string): Promise<{ path: string; size: number; mime: string }> {
    const dir = normalizeRel(dirIn, { allowEmpty: true });
    const name = sanitizeFileName(nameOverride || originalName);
    normalizeRel(name); // final sanity check on the file name itself
    return this.locked(async () => {
      const canonDir = dir ? this.canonicalize(dir + '/x').slice(0, -2) : '';
      const dirEx = canonDir ? this.lower.get(canonDir.toLowerCase()) : undefined;
      if (dirEx !== undefined && this.entries.get(dirEx)!.type === 'file') throw conflict(`"${dirEx}" is a file`);
      await this.mkdirp(canonDir, origin);
      const dot = name.lastIndexOf('.');
      const stem = dot > 0 ? name.slice(0, dot) : name;
      const ext = dot > 0 ? name.slice(dot) : '';
      let cand = name;
      let n = 0;
      const relOf = (c: string) => (canonDir ? `${canonDir}/${c}` : c);
      while (this.lower.has(relOf(cand).toLowerCase())) { n++; cand = `${stem} ${n}${ext}`; }
      const rel = relOf(cand);
      const abs = await this.vault.safeAbs(rel);
      await moveFileInto(tmpPath, abs);
      const st = await fsp.stat(abs);
      const entry: Entry = { path: rel, type: 'file', size: st.size, mtime: Math.floor(st.mtimeMs) };
      this.setEntry(entry);
      this.index.addFile(rel);
      let hash: string | undefined;
      if (isMarkdown(rel)) { const t = await this.indexFile(entry); if (t !== null) hash = sha1(t); }
      this.record({ op: 'create', path: rel, mtime: entry.mtime, hash, origin });
      return { path: rel, size: st.size, mime: (mime.lookup(rel) || 'application/octet-stream') as string };
    });
  }

  /* ------------------------------ history ------------------------------ */

  async history(relIn: unknown) {
    const rel = normalizeRel(relIn);
    return this.versions.list(rel);
  }

  async historyVersion(relIn: unknown, hash: unknown) {
    const rel = normalizeRel(relIn);
    if (typeof hash !== 'string') throw badRequest('hash required');
    const content = await this.versions.get(rel, hash);
    if (content === null) throw notFound('version not found');
    const info = (await this.versions.list(rel)).find((v) => v.hash === hash);
    return { path: rel, hash, content, time: info?.time ?? 0, size: Buffer.byteLength(content) };
  }

  async restore(relIn: unknown, hash: unknown, origin?: string): Promise<PutResult> {
    const v = await this.historyVersion(relIn, hash);
    return this.putFile(v.path, v.content, undefined, origin);
  }

  /* ------------------------------ config ------------------------------ */

  private configPath(name: unknown): string {
    if (typeof name !== 'string' || !CONFIG_NAME_RE.test(name) || name.length > 64) throw badRequest('invalid config name');
    return path.join(this.vault.root, '.obsidian', `${name}.json`);
  }

  async getConfig(name: unknown): Promise<Record<string, unknown>> {
    const file = this.configPath(name);
    try {
      const v = JSON.parse(await fsp.readFile(file, 'utf8'));
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch { return {}; }
  }

  async putConfig(name: unknown, body: unknown): Promise<void> {
    const file = this.configPath(name);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('body must be a JSON object');
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await writeFileAtomic(file, JSON.stringify(body, null, 2));
    this.ownConfigWrites.set(name as string, Date.now());
    this.queueConfigEvent(name as string);
  }

  private queueConfigEvent(name: string) {
    if (this.configTimers.has(name) || this.closed) return;
    this.configTimers.set(name, setTimeout(() => {
      this.configTimers.delete(name);
      this.emit('config', { name, rev: this.rev });
    }, 50));
  }

  /** call after the server itself changed theme/snippet files */
  notifyThemes(own = true) {
    if (own) this.ownThemeWrite = Date.now();
    if (this.themesTimer || this.closed) return;
    this.themesTimer = setTimeout(() => { this.themesTimer = null; this.emit('themes'); }, 50);
  }

  /* ------------------------------ watcher ------------------------------ */

  private startWatcher() {
    const root = this.vault.root;
    const watcher = chokidar.watch(root, {
      ignoreInitial: true,
      persistent: true,
      usePolling: this.cfg.watchPolling,
      interval: this.cfg.watchPolling ? 1000 : undefined,
      awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 },
      ignored: (p: string) => {
        const rel = path.relative(root, p);
        if (!rel) return false;
        const segs = rel.split(path.sep);
        if (segs[0] === '.obsidian') return segs.slice(1).some((s) => s.startsWith('.'));
        return segs.some((s) => s.startsWith('.'));
      },
    });
    const handler = (kind: 'add' | 'change' | 'unlink' | 'addDir' | 'unlinkDir') => (abs: string) => {
      this.onFsEvent(kind, abs).catch((e) => console.error('watcher error', kind, abs, e));
    };
    watcher.on('add', handler('add')).on('change', handler('change')).on('unlink', handler('unlink'))
      .on('addDir', handler('addDir')).on('unlinkDir', handler('unlinkDir'))
      .on('error', (e) => console.error('watcher error', e));
    this.watcher = watcher;
  }

  private async onFsEvent(kind: 'add' | 'change' | 'unlink' | 'addDir' | 'unlinkDir', abs: string) {
    if (this.closed) return;
    const rel = path.relative(this.vault.root, abs).split(path.sep).join('/');
    if (!rel || rel.startsWith('..')) return;
    const segs = rel.split('/');
    if (segs[0] === '.obsidian') {
      if (segs[1] === 'themes' || segs[1] === 'snippets') {
        if (Date.now() - this.ownThemeWrite > 2000) this.notifyThemes(false);
      } else if (segs.length === 2 && segs[1].endsWith('.json')) {
        const name = segs[1].slice(0, -5);
        if (CONFIG_NAME_RE.test(name) && Date.now() - (this.ownConfigWrites.get(name) ?? 0) > 2000) this.queueConfigEvent(name);
      }
      return;
    }
    if (segs.some((s) => s.startsWith('.'))) return;
    await this.locked(async () => {
      switch (kind) {
        case 'add': case 'change': {
          let st: fs.Stats;
          try { st = await fsp.lstat(abs); } catch { return; }
          if (st.isSymbolicLink() || !st.isFile()) return;
          const prev = this.entries.get(rel);
          const entry: Entry = { path: rel, type: 'file', size: st.size, mtime: Math.floor(st.mtimeMs) };
          if (prev && prev.type === 'file' && prev.size === entry.size && prev.mtime === entry.mtime) return;
          // case-insensitive clash with a differently-cased entry: treat as the existing one
          const clash = this.lower.get(rel.toLowerCase());
          if (clash !== undefined && clash !== rel) return;
          if (!prev) await this.ensureParentsFromDisk(rel);
          this.setEntry(entry);
          this.index.addFile(rel);
          let hash: string | undefined;
          if (isMarkdown(rel)) { const t = await this.indexFile(entry); if (t !== null) { hash = sha1(t); await this.versions.record(rel, t); } }
          else if (isTextExt(rel) && st.size <= MAX_TEXT_BYTES) { try { hash = sha1(await fsp.readFile(abs, 'utf8')); } catch { /* ignore */ } }
          this.record({ op: prev ? 'modify' : 'create', path: rel, hash, mtime: entry.mtime });
          return;
        }
        case 'unlink': {
          const prev = this.entries.get(rel);
          if (!prev || prev.type !== 'file') return;
          try { await fsp.lstat(abs); return; /* it exists again (atomic replace) */ } catch { /* gone */ }
          this.delEntry(rel);
          this.index.removeFile(rel);
          this.record({ op: 'delete', path: rel });
          return;
        }
        case 'addDir': {
          if (this.entries.has(rel) || this.lower.has(rel.toLowerCase())) return;
          await this.ensureParentsFromDisk(rel);
          const e = await this.entryFor(rel);
          if (!e || e.type !== 'folder') return;
          this.setEntry(e);
          this.record({ op: 'mkdir', path: rel, mtime: e.mtime });
          return;
        }
        case 'unlinkDir': {
          const prev = this.entries.get(rel);
          if (!prev || prev.type !== 'folder') return;
          const prefix = rel + '/';
          const kids = [...this.entries.values()].filter((e) => e.path.startsWith(prefix)).sort((a, b) => b.path.length - a.path.length);
          for (const k of kids) {
            this.delEntry(k.path);
            if (k.type === 'file') { this.index.removeFile(k.path); this.record({ op: 'delete', path: k.path }); } else this.record({ op: 'rmdir', path: k.path });
          }
          this.delEntry(rel);
          this.record({ op: 'rmdir', path: rel });
          return;
        }
      }
    });
  }

  private async ensureParentsFromDisk(rel: string) {
    const segs = rel.split('/');
    let cur = '';
    for (let i = 0; i < segs.length - 1; i++) {
      cur = cur ? `${cur}/${segs[i]}` : segs[i];
      if (this.entries.has(cur)) continue;
      const e = await this.entryFor(cur);
      if (e && e.type === 'folder') { this.setEntry(e); this.record({ op: 'mkdir', path: cur, mtime: e.mtime }); }
    }
  }

  /** Test/maintenance helper: force the watcher pipeline for a path */
  async refresh(relIn: string) { await this.onFsEvent('change', this.vault.abs(relIn)); }

  fileExt(p: string) { return extOf(p); }
}
