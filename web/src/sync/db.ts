import { openDB, type IDBPDatabase } from 'idb';

export interface CachedFile { path: string; content: string; hash?: string; mtime: number; dirty?: boolean; }
export type Op =
  | { type: 'put'; path: string }                                   // content/baseHash are read from the file cache at send time
  | { type: 'delete'; path: string; folder: boolean }
  | { type: 'move'; from: string; to: string; updateLinks: boolean }
  | { type: 'mkdir'; path: string }
  | { type: 'upload'; path: string; dir: string; name: string; blob: Blob }
  | { type: 'config'; name: string };                               // data read from config state at send time
export type StoredOp = Op & { id: number };

/** Thin, failure-tolerant wrapper around IndexedDB (falls back to a no-op when storage is unavailable). */
export class LocalDb {
  private db: Promise<IDBPDatabase | null>;
  constructor(name: string) {
    this.db = (async () => {
      try {
        if (typeof indexedDB === 'undefined') return null;
        return await openDB(name, 1, {
          upgrade(db) {
            db.createObjectStore('meta');
            db.createObjectStore('files', { keyPath: 'path' });
            db.createObjectStore('outbox', { keyPath: 'id', autoIncrement: true });
          },
        });
      } catch (e) { console.warn('[keesidian] IndexedDB unavailable', e); return null; }
    })();
  }
  private async run<T>(fn: (db: IDBPDatabase) => Promise<T>, fallback: T): Promise<T> {
    try { const db = await this.db; if (!db) return fallback; return await fn(db); } catch (e) { console.warn('[keesidian] idb error', e); return fallback; }
  }
  getMeta<T>(k: string): Promise<T | undefined> { return this.run(async (d) => (await d.get('meta', k)) as T | undefined, undefined); }
  setMeta(k: string, v: unknown): Promise<void> { return this.run(async (d) => { await d.put('meta', v, k); }, undefined); }
  getFile(path: string): Promise<CachedFile | undefined> { return this.run(async (d) => (await d.get('files', path)) as CachedFile | undefined, undefined); }
  putFile(f: CachedFile): Promise<void> { return this.run(async (d) => { await d.put('files', f); }, undefined); }
  deleteFile(path: string): Promise<void> { return this.run(async (d) => { await d.delete('files', path); }, undefined); }
  allFiles(): Promise<CachedFile[]> { return this.run(async (d) => (await d.getAll('files')) as CachedFile[], []); }
  /** remove every cached file that is not dirty (keeps unsynced edits) */
  clearCleanFiles(): Promise<void> {
    return this.run(async (d) => {
      const tx = d.transaction('files', 'readwrite');
      let cur = await tx.store.openCursor();
      while (cur) { if (!(cur.value as CachedFile).dirty) await cur.delete(); cur = await cur.continue(); }
      await tx.done;
    }, undefined);
  }
  outboxAll(): Promise<StoredOp[]> { return this.run(async (d) => ((await d.getAll('outbox')) as StoredOp[]).sort((a, b) => a.id - b.id), []); }
  outboxPut(op: StoredOp): Promise<void> { return this.run(async (d) => { await d.put('outbox', op); }, undefined); }
  outboxDelete(id: number): Promise<void> { return this.run(async (d) => { await d.delete('outbox', id); }, undefined); }
  outboxReplace(ops: StoredOp[]): Promise<void> {
    return this.run(async (d) => { const tx = d.transaction('outbox', 'readwrite'); await tx.store.clear(); for (const o of ops) await tx.store.put(o); await tx.done; }, undefined);
  }
  clearAll(): Promise<void> {
    return this.run(async (d) => { const tx = d.transaction(['meta', 'files', 'outbox'], 'readwrite'); for (const s of ['meta', 'files', 'outbox']) await tx.objectStore(s).clear(); await tx.done; }, undefined);
  }
}
