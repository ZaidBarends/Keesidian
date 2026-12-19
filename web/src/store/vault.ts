import { createStore } from 'zustand/vanilla';
import { useRef, useSyncExternalStore } from 'react';
import DiffMatchPatch from 'diff-match-patch';
import type {
  AppConfig, Change, Entry, IndexResponse, LinkRef, NoteMeta, PutResult, SearchResult, VaultService,
} from '../contract';
import { api, apiFetch as rawApiFetch, apiUrl, clientId, isNetworkError, HttpError, q, serverKey } from '../api/client';
import { LocalDb, type CachedFile, type Op } from '../sync/db';
import { SyncEngine, type SyncStatus } from '../sync/engine';
import { LinkResolver } from '../lib/links';
import { basename, dedupe, dirname, extname, join, normalize, stem } from '../lib/path';
import { deepEqual } from '../lib/util';

export const DEFAULT_APP_CONFIG: AppConfig = {
  attachmentFolderPath: 'attachments', newFileLocation: 'root', useMarkdownLinks: false, alwaysUpdateLinks: true,
  defaultViewMode: 'source', livePreview: true, readableLineLength: true, showLineNumber: false, spellcheck: true,
  showFrontmatter: true, foldHeading: true, foldIndent: true, tabSize: 4, useTab: true, strictLineBreaks: false,
};
export const DEFAULT_CORE_PLUGINS: Record<string, boolean> = {
  'file-explorer': true, 'global-search': true, switcher: true, graph: true, backlink: true, 'outgoing-link': true, 'tag-pane': true,
  'page-preview': true, 'daily-notes': true, templates: true, 'command-palette': true, outline: true, 'word-count': true, bookmarks: true,
  properties: true, 'file-recovery': true, 'open-with-default-app': false, 'random-note': false, 'slash-command': false,
};
const CONFIG_NAMES = ['app', 'appearance', 'hotkeys', 'core-plugins', 'daily-notes', 'templates'] as const;
export type ConfigName = (typeof CONFIG_NAMES)[number] | (string & {});

interface VState {
  version: number;
  ready: boolean;
  bootError: string | null;
  entries: Entry[];
  index: Record<string, NoteMeta>;
  config: AppConfig;
  configs: Record<string, Record<string, unknown>>;
}
const store = createStore<VState>(() => ({
  version: 0, ready: false, bootError: null, entries: [], index: {}, config: { ...DEFAULT_APP_CONFIG }, configs: {},
}));
const set = (patch: Partial<VState>) => store.setState((s) => ({ ...patch, version: s.version + 1 }));

const syncStore = createStore<SyncStatus>(() => ({ state: 'syncing', pending: 0, connected: false, lastRev: 0, lastSyncAt: null, error: null }));
export function useSyncStatus(): SyncStatus { return useSyncExternalStore(syncStore.subscribe, syncStore.getState); }
export function getSyncStatus(): SyncStatus { return syncStore.getState(); }

type Listener = (c: Pick<Change, 'op' | 'path' | 'from'> & { local: boolean }) => void;
type VaultEventName = 'config' | 'themes' | 'error' | 'ready';
const evListeners = new Map<VaultEventName, Set<(arg?: string) => void>>();
export function onVaultEvent(name: VaultEventName, cb: (arg?: string) => void): () => void {
  let s = evListeners.get(name); if (!s) { s = new Set(); evListeners.set(name, s); }
  const set_ = s; set_.add(cb); return () => { set_.delete(cb); };
}
function fire(name: VaultEventName, arg?: string) { evListeners.get(name)?.forEach((cb) => { try { cb(arg); } catch (e) { console.error(e); } }); }

const under = (p: string, root: string) => p === root || p.startsWith(root + '/');
const cmpEntry = (a: Entry, b: Entry) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** hook: subscribe a component to vault state; `sel` runs against the live vault and its result is structurally memoised */
export function useVault<T>(sel: (v: VaultImpl) => T): T {
  useSyncExternalStore(store.subscribe, () => store.getState().version);
  const ref = useRef<{ v: T } | null>(null);
  const next = sel(vault);
  if (!ref.current || !deepEqual(ref.current.v, next, 4)) ref.current = { v: next };
  return ref.current.v;
}
export function useVaultReady(): { ready: boolean; error: string | null } {
  const ready = useSyncExternalStore(store.subscribe, () => store.getState().ready);
  const error = useSyncExternalStore(store.subscribe, () => store.getState().bootError);
  return { ready, error };
}
/** reactive access to a config file (.obsidian/<name>.json) */
export function useConfig<T extends Record<string, unknown> = Record<string, unknown>>(name: string): T {
  useSyncExternalStore(store.subscribe, () => store.getState().version);
  return vault.getConfig(name) as T;
}

class Vault implements VaultService {
  private db!: LocalDb;
  engine!: SyncEngine;
  private entryMap = new Map<string, Entry>();
  private files = new Map<string, CachedFile>();
  private reading = new Map<string, Promise<string>>();
  private listeners = new Set<Listener>();
  private commitQueued = false;
  private treeLoaded = false;
  private resolverCache: { entries: Entry[]; index: Record<string, NoteMeta>; r: LinkResolver } | null = null;
  private blCache: { index: Record<string, NoteMeta>; entries: Entry[]; map: Map<string, { from: string; links: LinkRef[] }[]> } | null = null;
  private notesCache: { entries: Entry[]; index: Record<string, NoteMeta>; v: { path: string; basename: string; aliases: string[] }[] } | null = null;
  private persistFileTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private indexEtag: string | undefined;
  private indexTimer: ReturnType<typeof setTimeout> | null = null;
  private indexPersistAt = 0;
  private treePersistTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingBlobUrls = new Map<string, string>();
  private initStarted = false;
  private bootTimer: ReturnType<typeof setTimeout> | null = null;

  /* ------------------------------ state getters ------------------------------ */
  get entries(): Entry[] { return store.getState().entries; }
  get index(): Record<string, NoteMeta> { return store.getState().index; }
  get config(): AppConfig { return store.getState().config; }
  get ready(): boolean { return store.getState().ready; }

  /* ------------------------------ boot ------------------------------ */
  async init() {
    if (this.initStarted) return; this.initStarted = true;
    this.db = new LocalDb('keesidian:' + serverKey());
    this.engine = new SyncEngine(this.db, {
      hasTree: () => this.treeLoaded,
      getFileForPut: (p) => { const f = this.files.get(p); return f ? { content: f.content, baseHash: f.hash } : null; },
      onPutResult: (p, sent, res) => this.onPutResult(p, sent, res),
      getConfigData: (n) => store.getState().configs[n],
      onUploadResult: (op, actual) => this.onUploadResult(op.path, actual),
      onMoveResult: () => this.scheduleIndex(500),
      applyRemote: (c) => this.applyRemote(c),
      replaceTree: (e, _rev, reason) => this.replaceTree(e, reason),
      onConfig: (n) => { void this.loadConfig(n, true); },
      onThemes: () => fire('themes'),
      onOpError: (op, err) => this.onOpError(op, err),
      onOnline: () => { void this.loadAllConfigs(); this.scheduleIndex(0); },
      onStatus: (s) => {
        if (!deepEqual(syncStore.getState(), s)) syncStore.setState(s, true);
        if (!store.getState().ready && !this.treeLoaded && s.state === 'offline') set({ bootError: 'Cannot reach the Keesidian server.' });
      },
    });
    await this.engine.load();
    const tree = await this.db.getMeta<Entry[]>('tree');
    const treeRev = (await this.db.getMeta<number>('treeRev')) ?? 0;
    this.engine.lastRev = treeRev;   // the persisted tree is only valid as of treeRev; catch up from there
    if (tree && tree.length && this.engine.lastRev > 0) {
      for (const e of tree) this.entryMap.set(e.path, e);
      this.treeLoaded = true;
    }
    for (const f of await this.db.allFiles()) if (f.dirty || this.engine.hasPut(f.path)) this.files.set(f.path, f);
    for (const p of this.engine.pendingPutPaths()) this.ensureEntry(p, 'file');
    for (const o of this.engine.ops) if (o.type === 'upload' || o.type === 'mkdir') this.ensureEntry(o.path, o.type === 'mkdir' ? 'folder' : 'file');
    const idx = await this.db.getMeta<IndexResponse>('index');
    const cfgs: Record<string, Record<string, unknown>> = {};
    for (const n of CONFIG_NAMES) { const c = await this.db.getMeta<Record<string, unknown>>('cfg:' + n); if (c) cfgs[n] = c; }
    set({
      entries: [...this.entryMap.values()].sort(cmpEntry), index: idx?.notes ?? {}, configs: cfgs,
      config: { ...DEFAULT_APP_CONFIG, ...(cfgs.app ?? {}) } as AppConfig,
      ready: this.treeLoaded,
    });
    if (this.treeLoaded) fire('ready');
    this.engine.start();
    void this.loadAllConfigs();
    this.scheduleIndex(0);
    // surface an error screen if the server never answers and nothing is cached
    this.bootTimer = setTimeout(() => { if (!store.getState().ready) set({ bootError: 'Cannot reach the Keesidian server.' }); }, 9000);
  }
  /** retry after a boot failure */
  retryBoot() { set({ bootError: null }); this.engine.kick('retry'); }

  /* ------------------------------ entries ------------------------------ */
  private commit() {
    if (this.commitQueued) return; this.commitQueued = true;
    queueMicrotask(() => {
      this.commitQueued = false;
      set({ entries: [...this.entryMap.values()].sort(cmpEntry) });
      if (this.treePersistTimer) clearTimeout(this.treePersistTimer);
      this.treePersistTimer = setTimeout(() => { void this.db.setMeta('tree', [...this.entryMap.values()]); void this.db.setMeta('treeRev', this.engine.lastRev); }, 1000);
    });
  }
  private ensureParents(path: string) {
    let d = dirname(path);
    while (d) { if (!this.entryMap.has(d)) this.entryMap.set(d, { path: d, type: 'folder', size: 0, mtime: Date.now() }); d = dirname(d); }
  }
  private ensureEntry(path: string, type: 'file' | 'folder', size = 0) {
    this.ensureParents(path);
    if (!this.entryMap.has(path)) this.entryMap.set(path, { path, type, size, mtime: Date.now() });
  }
  private removeEntries(root: string) {
    for (const k of [...this.entryMap.keys()]) if (under(k, root)) this.entryMap.delete(k);
  }
  private touchEntry(path: string, content: string, mtime?: number) {
    const e = this.entryMap.get(path);
    const size = content.length;
    if (e) this.entryMap.set(path, { ...e, size, mtime: mtime ?? Date.now() });
    else { this.ensureParents(path); this.entryMap.set(path, { path, type: 'file', size, mtime: mtime ?? Date.now() }); }
    this.commit();
  }
  exists(path: string): boolean { return this.resolver().exists(path) || this.entryMap.has(path); }
  getEntry(path: string): Entry | undefined { return this.entryMap.get(path); }
  isFolder(path: string): boolean { return path === '' || this.entryMap.get(path)?.type === 'folder'; }
  /** unique "dir/base.ext" ("base 1.ext", …) that doesn't collide case-insensitively */
  uniquePath(dir: string, base: string, ext = 'md'): string {
    const r = this.resolver();
    return dedupe(join(dir, ext ? `${base}.${ext}` : base), (p) => r.exists(p) || this.entryMap.has(p));
  }
  private moveLocal(from: string, to: string) {
    const moved: [string, Entry][] = [];
    for (const [k, e] of this.entryMap) if (under(k, from)) moved.push([k, e]);
    for (const [k] of moved) this.entryMap.delete(k);
    for (const [k, e] of moved) { const nk = to + k.slice(from.length); this.entryMap.set(nk, { ...e, path: nk }); }
    this.ensureParents(to);
    for (const [k, f] of [...this.files]) if (under(k, from)) {
      const nk = to + k.slice(from.length);
      this.files.delete(k); this.files.set(nk, { ...f, path: nk });
      void this.db.deleteFile(k); if (f.dirty) void this.db.putFile({ ...f, path: nk });
    }
    const idx = this.index; const nidx: Record<string, NoteMeta> = { ...idx }; let changed = false;
    for (const k of Object.keys(idx)) if (under(k, from)) { const nk = to + k.slice(from.length); delete nidx[k]; nidx[nk] = { ...idx[k], path: nk }; changed = true; }
    if (changed) set({ index: nidx });
    this.engine.remap(from, to);
    this.commit();
  }

  /* ------------------------------ link graph ------------------------------ */
  private resolver(): LinkResolver {
    // entryMap may be ahead of the committed array; rebuild from the map when a commit is pending
    const entries = this.commitQueued ? [...this.entryMap.values()] : this.entries;
    const c = this.resolverCache;
    if (c && !this.commitQueued && c.entries === entries && c.index === this.index) return c.r;
    const r = new LinkResolver(entries, this.index);
    if (!this.commitQueued) this.resolverCache = { entries, index: this.index, r };
    return r;
  }
  resolveLink(linkTarget: string, from: string): string | null { return this.resolver().resolve(linkTarget, from); }
  listNotes() {
    const c = this.notesCache;
    if (c && c.entries === this.entries && c.index === this.index) return c.v;
    const v = this.entries.filter((e) => e.type === 'file' && e.path.toLowerCase().endsWith('.md'))
      .map((e) => ({ path: e.path, basename: stem(e.path), aliases: (this.index[e.path]?.aliases ?? []).filter((a) => typeof a === 'string') }))
      .sort((a, b) => a.basename.localeCompare(b.basename, undefined, { sensitivity: 'base' }));
    this.notesCache = { entries: this.entries, index: this.index, v };
    return v;
  }
  backlinksOf(path: string): { from: string; links: LinkRef[] }[] {
    let c = this.blCache;
    if (!c || c.index !== this.index || c.entries !== this.entries) {
      const map = new Map<string, { from: string; links: LinkRef[] }[]>();
      for (const [from, meta] of Object.entries(this.index)) {
        const per = new Map<string, LinkRef[]>();
        for (const l of meta.links ?? []) {
          const target = l.resolved ?? (l.target ? this.resolveLink(l.target, from) : null);
          if (!target || target === from) continue;
          let a = per.get(target); if (!a) { a = []; per.set(target, a); } a.push(l);
        }
        for (const [t, links] of per) { let a = map.get(t); if (!a) { a = []; map.set(t, a); } a.push({ from, links }); }
      }
      c = { index: this.index, entries: this.entries, map }; this.blCache = c;
    }
    return c.map.get(path) ?? [];
  }

  /* ------------------------------ reading & writing ------------------------------ */
  async read(path: string): Promise<string> {
    const m = this.files.get(path); if (m) return m.content;
    const inflight = this.reading.get(path); if (inflight) return inflight;
    const p = (async () => {
      const c = await this.db.getFile(path);
      if (c && !this.files.has(path)) { this.files.set(path, c); return c.content; }
      const cur = this.files.get(path); if (cur) return cur.content;
      const f = await api.getFile(path);
      const again = this.files.get(path); if (again) return again.content;   // written while fetching
      const cf: CachedFile = { path, content: f.content, hash: f.hash, mtime: f.mtime };
      this.files.set(path, cf); void this.db.putFile(cf);
      this.trimCache();
      return f.content;
    })();
    this.reading.set(path, p);
    try { return await p; } finally { this.reading.delete(path); }
  }
  /** cached text (sync) – undefined when not loaded yet */
  peek(path: string): string | undefined { return this.files.get(path)?.content; }
  private trimCache() {
    if (this.files.size < 400) return;
    for (const [k, f] of this.files) { if (this.files.size < 300) break; if (!f.dirty && !this.engine.hasPut(k)) this.files.delete(k); }
  }
  private persistFile(path: string) {
    if (this.persistFileTimers.has(path)) return;
    this.persistFileTimers.set(path, setTimeout(() => {
      this.persistFileTimers.delete(path);
      const f = this.files.get(path); if (f) void this.db.putFile(f);
    }, 250));
  }
  async write(path: string, content: string): Promise<void> {
    const f = this.files.get(path);
    if (f && f.content === content) return;
    const known = this.entryMap.has(path);
    if (!f && known) {
      // we never loaded the base version: fetch its hash so the server can merge instead of overwriting
      try { await this.read(path); } catch { /* new/offline: last-writer-wins */ }
      const g = this.files.get(path); if (g && g.content === content) return;
    }
    const cur = this.files.get(path);
    if (cur) { cur.content = content; cur.dirty = true; cur.mtime = Date.now(); }
    else this.files.set(path, { path, content, mtime: Date.now(), dirty: true });
    this.touchEntry(path, content);
    this.persistFile(path);
    this.engine.queuePut(path);
    this.emit({ op: known ? 'modify' : 'create', path, local: true });
  }
  async create(path: string, content = ''): Promise<void> {
    path = normalize(path);
    if (!path) throw new Error('Invalid file name.');
    if (this.exists(path)) throw new Error('A file with that name already exists.');
    this.files.set(path, { path, content, mtime: Date.now(), dirty: true });
    this.ensureEntry(path, 'file'); this.touchEntry(path, content);
    this.persistFile(path);
    this.engine.queuePut(path); this.engine.flush();
    this.emit({ op: 'create', path, local: true });
    this.scheduleIndex(1200);
  }
  async createFolder(path: string): Promise<void> {
    path = normalize(path);
    if (!path || this.entryMap.has(path)) return;
    this.ensureEntry(path, 'folder'); this.commit();
    this.engine.queue({ type: 'mkdir', path });
    this.emit({ op: 'mkdir', path, local: true });
  }
  async rename(from: string, to: string): Promise<void> {
    from = normalize(from); to = normalize(to);
    if (from === to) return;
    if (!this.entryMap.has(from)) throw new Error('Source does not exist.');
    if (under(to, from)) throw new Error('Cannot move a folder into itself.');
    if (this.resolver().exists(to) && to.toLowerCase() !== from.toLowerCase()) throw new Error('A file with that name already exists.');
    const pendingPuts = this.engine.pendingPutPaths().filter((p) => under(p, from));
    this.engine.dropPuts(from);
    this.moveLocal(from, to);
    this.engine.queue({ type: 'move', from, to, updateLinks: this.config.alwaysUpdateLinks !== false });
    for (const p of pendingPuts) this.engine.queuePut(to + p.slice(from.length));
    this.emit({ op: 'rename', path: to, from, local: true });
    this.scheduleIndex(1500);
  }
  async remove(path: string): Promise<void> {
    const e = this.entryMap.get(path);
    this.engine.dropPuts(path);
    this.removeEntries(path); this.commit();
    for (const k of [...this.files.keys()]) if (under(k, path)) { this.files.delete(k); void this.db.deleteFile(k); }
    this.engine.queue({ type: 'delete', path, folder: e?.type === 'folder' });
    const idx = { ...this.index }; let ch = false;
    for (const k of Object.keys(idx)) if (under(k, path)) { delete idx[k]; ch = true; }
    if (ch) set({ index: idx });
    this.emit({ op: e?.type === 'folder' ? 'rmdir' : 'delete', path, local: true });
    this.scheduleIndex(800);
  }
  async copy(from: string, to: string): Promise<void> {
    const e = this.entryMap.get(from); if (!e || e.type !== 'file') throw new Error('Can only copy files.');
    if (['md', 'txt', 'json', 'css', 'canvas'].includes(extname(from))) await this.create(to, await this.read(from));
    else {
      const r = await rawApiFetch('/api/raw?path=' + q(from)); const blob = await r.blob();
      await this.upload(blob, { dir: dirname(to), name: basename(to) });
    }
  }

  /* ------------------------------ uploads ------------------------------ */
  attachmentDirFor(notePath: string): string {
    const cfg = String(this.config.attachmentFolderPath ?? 'attachments').trim();
    const noteDir = dirname(notePath);
    if (cfg === '' || cfg === '/') return '';
    if (cfg === './' || cfg === '.') return noteDir;
    if (cfg.startsWith('./')) return join(noteDir, cfg.slice(2));
    return normalize(cfg);
  }
  async upload(file: File | Blob, opts?: { dir?: string; name?: string }): Promise<string> {
    const dir = normalize(opts?.dir ?? this.attachmentDirFor(''));
    let name = (opts?.name ?? (file as File).name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim();
    if (!name) name = 'file';
    if (!extname(name)) { const ext = mimeExt(file.type); if (ext) name += '.' + ext; }
    const provisional = dedupe(join(dir, name), (p) => this.exists(p));
    if (this.engine.reachable) {
      try {
        const r = await api.upload(file, basename(provisional), dir);
        this.ensureParents(r.path);
        this.entryMap.set(r.path, { path: r.path, type: 'file', size: r.size, mtime: Date.now() }); this.commit();
        this.emit({ op: 'create', path: r.path, local: true });
        return r.path;
      } catch (e) { if (!isNetworkError(e)) throw e; }
    }
    this.pendingBlobUrls.set(provisional, URL.createObjectURL(file));
    this.ensureEntry(provisional, 'file', file.size); this.commit();
    this.engine.queue({ type: 'upload', path: provisional, dir, name: basename(provisional), blob: file });
    this.emit({ op: 'create', path: provisional, local: true });
    return provisional;
  }
  private onUploadResult(provisional: string, actual: string) {
    const url = this.pendingBlobUrls.get(provisional);
    if (url) { this.pendingBlobUrls.delete(provisional); setTimeout(() => URL.revokeObjectURL(url), 60000); }
    if (actual !== provisional) {
      const e = this.entryMap.get(provisional); this.entryMap.delete(provisional);
      this.entryMap.set(actual, { ...(e ?? { type: 'file' as const, size: 0, mtime: Date.now() }), path: actual });
    }
    this.commit();
  }
  rawUrl(path: string): string { return this.pendingBlobUrls.get(path) ?? apiUrl('/api/raw?path=' + q(path)); }
  apiFetch(path: string, init?: RequestInit): Promise<Response> { return rawApiFetch(path, init); }

  async search(query: string, limit = 100): Promise<SearchResult[]> {
    try {
      const r = await rawApiFetch('/api/search?q=' + q(query) + '&limit=' + limit);
      if (!r.ok) throw new HttpError(r.status, 'Search failed');
      return ((await r.json()) as { results: SearchResult[] }).results;
    } catch (e) {
      if (!isNetworkError(e)) throw e;
      const ql = query.toLowerCase();
      return this.entries.filter((en) => en.type === 'file' && en.path.toLowerCase().includes(ql)).slice(0, limit).map((en) => ({ path: en.path, score: 1, matches: [] }));
    }
  }

  /* ------------------------------ events ------------------------------ */
  onChange(cb: Listener): () => void { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }
  private emit(c: Parameters<Listener>[0]) { for (const l of [...this.listeners]) { try { l(c); } catch (e) { console.error(e); } } }

  /* ------------------------------ server results ------------------------------ */
  private onPutResult(path: string, sent: string, res: PutResult) {
    const f = this.files.get(path); if (!f) return;
    f.hash = res.hash; f.mtime = res.mtime;
    let remoteChanged = false;
    if (res.merged && typeof res.content === 'string' && res.content !== sent) {
      if (f.content === sent) f.content = res.content;
      else f.content = rebase(sent, f.content, res.content);
      remoteChanged = true;
    }
    f.dirty = f.content !== sent || this.engine.ops.filter((o) => o.type === 'put' && o.path === path).length > 1;
    this.persistFile(path);
    const e = this.entryMap.get(path);
    if (e) { this.entryMap.set(path, { ...e, size: res.size, mtime: res.mtime }); this.commit(); }
    if (remoteChanged) this.emit({ op: 'modify', path, local: false });
    this.scheduleIndex(600);
  }
  private onOpError(op: Op, err: Error) {
    const what = op.type === 'put' ? `saving "${op.path}"` : op.type === 'move' ? `moving "${op.from}"` : op.type === 'delete' ? `deleting "${op.path}"` : op.type === 'upload' ? `uploading "${op.path}"` : 'syncing';
    fire('error', `Sync problem while ${what}: ${err.message}`);
    if (op.type === 'put') { const f = this.files.get(op.path); if (f) f.dirty = false; }
    void this.engine.fullResync('operation failed').catch(() => undefined);
  }
  private applyRemote(c: Change) {
    const me = clientId(); const path = c.path;
    switch (c.op) {
      case 'create': case 'modify': {
        const own = c.origin === me;
        const old = this.entryMap.get(path);
        this.ensureParents(path);
        this.entryMap.set(path, { path, type: 'file', size: old?.size ?? 0, mtime: c.mtime ?? Date.now() });
        this.commit();
        if (own) { this.scheduleIndex(800); return; }
        const f = this.files.get(path);
        if (f) {
          if (c.hash && f.hash === c.hash) return;
          if (this.engine.hasPut(path)) { this.scheduleIndex(800); return; }   // server merges when our put lands
          void this.refetch(path);
        } else { void this.db.deleteFile(path); this.emit({ op: c.op, path, local: false }); }
        this.scheduleIndex(800);
        return;
      }
      case 'delete': case 'rmdir': {
        if (c.op === 'delete' && this.engine.hasPut(path)) return;           // local unsynced edits recreate the file
        this.removeEntries(path); this.commit();
        for (const k of [...this.files.keys()]) if (under(k, path)) this.files.delete(k);
        void this.db.deleteFile(path);
        this.emit({ op: c.op, path, local: false });
        this.scheduleIndex(500);
        return;
      }
      case 'rename': {
        const from = c.from; if (!from) return;
        if (c.origin !== me && this.entryMap.has(from)) { this.moveLocal(from, path); this.emit({ op: 'rename', path, from, local: false }); }
        else if (!this.entryMap.has(path)) { this.ensureEntry(path, 'file'); this.commit(); }
        this.scheduleIndex(500);
        return;
      }
      case 'mkdir': this.ensureEntry(path, 'folder'); this.commit(); this.emit({ op: 'mkdir', path, local: false }); return;
    }
  }
  private async refetch(path: string, attempt = 0): Promise<void> {
    const before = this.files.get(path); if (!before) return;
    try {
      const r = await api.getFile(path);
      const cur = this.files.get(path);
      if (!cur || this.engine.hasPut(path) || cur.dirty || cur.hash !== before.hash) return;
      const changed = cur.content !== r.content;
      cur.content = r.content; cur.hash = r.hash; cur.mtime = r.mtime;
      void this.db.putFile(cur);
      const e = this.entryMap.get(path); if (e) { this.entryMap.set(path, { ...e, size: r.size, mtime: r.mtime }); this.commit(); }
      if (changed) this.emit({ op: 'modify', path, local: false });
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return;
      if (attempt < 3) setTimeout(() => void this.refetch(path, attempt + 1), 2500 * (attempt + 1));
    }
  }
  private replaceTree(entries: Entry[], reason: string) {
    const prevFiles = [...this.files.keys()];
    this.entryMap = new Map(entries.map((e) => [e.path, e]));
    for (const p of this.engine.pendingPutPaths()) this.ensureEntry(p, 'file');
    for (const o of this.engine.ops) if (o.type === 'upload' || o.type === 'mkdir') this.ensureEntry(o.path, o.type === 'mkdir' ? 'folder' : 'file');
    this.treeLoaded = true;
    set({ entries: [...this.entryMap.values()].sort(cmpEntry), ready: true, bootError: null });
    if (this.bootTimer) { clearTimeout(this.bootTimer); this.bootTimer = null; }
    void this.db.setMeta('tree', entries); void this.db.setMeta('treeRev', this.engine.lastRev);
    void this.db.clearCleanFiles();
    // files held in memory may be stale: reload the clean ones, drop the vanished
    for (const p of prevFiles) {
      const f = this.files.get(p); if (!f) continue;
      if (!this.entryMap.has(p)) { if (!f.dirty && !this.engine.hasPut(p)) { this.files.delete(p); this.emit({ op: 'delete', path: p, local: false }); } continue; }
      if (!f.dirty && !this.engine.hasPut(p) && reason !== 'initial') void this.refetch(p);
    }
    this.indexEtag = undefined;
    this.scheduleIndex(0);
    fire('ready');
  }

  /* ------------------------------ metadata index ------------------------------ */
  scheduleIndex(delay = 700) {
    if (this.indexTimer) clearTimeout(this.indexTimer);
    this.indexTimer = setTimeout(() => { this.indexTimer = null; void this.refreshIndex(); }, delay);
  }
  async refreshIndex() {
    try {
      const r = await api.index(this.indexEtag);
      if (r.notModified || !r.data) return;
      this.indexEtag = r.etag;
      set({ index: r.data.notes });
      if (Date.now() - this.indexPersistAt > 20000) { this.indexPersistAt = Date.now(); void this.db.setMeta('index', r.data); }
    } catch (e) { if (!isNetworkError(e)) console.warn('[keesidian] index refresh failed', e); }
  }

  /* ------------------------------ configs ------------------------------ */
  getConfig(name: string): Record<string, unknown> {
    const c = store.getState().configs[name];
    if (name === 'core-plugins') return { ...DEFAULT_CORE_PLUGINS, ...normalizePlugins(c) };
    return c ?? {};
  }
  isPluginEnabled(id: string): boolean { return this.getConfig('core-plugins')[id] === true; }
  setConfig(name: string, data: Record<string, unknown>) {
    const configs = { ...store.getState().configs, [name]: data };
    const patch: Partial<VState> = { configs };
    if (name === 'app') patch.config = { ...DEFAULT_APP_CONFIG, ...data } as AppConfig;
    set(patch);
    void this.db.setMeta('cfg:' + name, data);
    this.engine.queue({ type: 'config', name });
    fire('config', name);
  }
  patchConfig(name: string, patch: Record<string, unknown>) {
    const cur = name === 'app' ? { ...this.config } : { ...this.getConfig(name) };
    const merged: Record<string, unknown> = { ...cur, ...patch };
    for (const k of Object.keys(merged)) if (merged[k] === undefined) delete merged[k];
    this.setConfig(name, merged);
  }
  private async loadConfig(name: string, fromRemote = false) {
    if (this.engine.ops.some((o) => o.type === 'config' && o.name === name)) return;   // local change wins until sent
    try {
      const data = await api.config(name);
      const cur = store.getState().configs[name];
      if (cur && deepEqual(cur, data, 6)) return;
      const configs = { ...store.getState().configs, [name]: data };
      set(name === 'app' ? { configs, config: { ...DEFAULT_APP_CONFIG, ...data } as AppConfig } : { configs });
      void this.db.setMeta('cfg:' + name, data);
      fire('config', name);
    } catch (e) { if (!isNetworkError(e) && !fromRemote) console.warn('[keesidian] config load failed', name, e); }
  }
  loadAllConfigs() { return Promise.all(CONFIG_NAMES.map((n) => this.loadConfig(n))); }
  loadExtraConfig(name: string) { return this.loadConfig(name); }

  /* ------------------------------ maintenance ------------------------------ */
  async forceResync() {
    this.indexEtag = undefined;
    await this.db.clearCleanFiles();
    for (const [k, f] of [...this.files]) if (!f.dirty && !this.engine.hasPut(k)) this.files.delete(k);
    await this.engine.fullResync('manual');
    await this.loadAllConfigs();
    await this.refreshIndex();
    this.engine.flush();
  }
  async clearLocalData() { this.engine.stop(); await this.db.clearAll(); }
  pendingCount(): number { return this.engine.ops.length; }
  flush() { this.engine.flush(); }
}

function normalizePlugins(c: unknown): Record<string, boolean> {
  if (Array.isArray(c)) return Object.fromEntries((c as string[]).map((n) => [n, true]));
  return (c as Record<string, boolean>) ?? {};
}
function rebase(sent: string, local: string, merged: string): string {
  const dmp = new DiffMatchPatch();
  const patches = dmp.patch_make(sent, local);
  const [out] = dmp.patch_apply(patches, merged);
  return out;
}
function mimeExt(mime: string): string {
  const m: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/avif': 'avif', 'image/bmp': 'bmp', 'application/pdf': 'pdf', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/webm': 'webm', 'video/mp4': 'mp4', 'video/webm': 'webm' };
  return m[mime] ?? '';
}

export const vault = new Vault();
export type VaultImpl = Vault;
