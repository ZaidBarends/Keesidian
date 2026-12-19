// 3-way text merge (diff-match-patch) and the on-disk version store used for merge bases + file history.
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import DiffMatchPatch from 'diff-match-patch';
import { sha1, writeFileAtomic } from './vault.js';

export interface MergeResult { text: string; ok: boolean }

/**
 * Apply the edits that turn `base` into `mine` onto `theirs` (the current server text).
 * ok=false when some hunk could not be applied (caller falls back to last-writer-wins + snapshot).
 */
export function merge3(base: string, mine: string, theirs: string): MergeResult {
  if (mine === theirs) return { text: theirs, ok: true };
  if (base === theirs) return { text: mine, ok: true };
  if (base === mine) return { text: theirs, ok: true };
  const dmp = new DiffMatchPatch();
  dmp.Match_Threshold = 0.5;
  dmp.Match_Distance = 1000;
  dmp.Patch_DeleteThreshold = 0.5;
  const diffs = dmp.diff_main(base, mine);
  dmp.diff_cleanupSemantic(diffs);
  const patches = dmp.patch_make(base, diffs);
  const [text, results] = dmp.patch_apply(patches, theirs);
  return { text, ok: results.every(Boolean) };
}

export interface VersionInfo { hash: string; time: number; size: number }
interface Entry { hash: string; time: number; size: number; hist: boolean }
interface Manifest { path: string; versions: Entry[] }

const MAX_HISTORY = 50;
const MAX_BASES = 20;
const HISTORY_INTERVAL_MS = 60_000;

/** Content-addressed per-file version store. Every PUT stores a merge base; history entries are throttled to 1/minute. */
export class VersionStore {
  private cache = new Map<string, Manifest>();
  private locks = new Map<string, Promise<unknown>>();
  constructor(private dir: string) {}

  private key(p: string) { return crypto.createHash('sha1').update(p).digest('hex'); }
  private dirFor(p: string) { return path.join(this.dir, this.key(p)); }

  private async load(p: string): Promise<Manifest> {
    const c = this.cache.get(p);
    if (c) return c;
    let m: Manifest = { path: p, versions: [] };
    try { m = JSON.parse(await fsp.readFile(path.join(this.dirFor(p), 'meta.json'), 'utf8')); } catch { /* new */ }
    if (this.cache.size > 2000) this.cache.clear();
    this.cache.set(p, m);
    return m;
  }

  private async serial<T>(p: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(p) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.locks.set(p, next.catch(() => undefined));
    try { return await next; } finally { if (this.locks.get(p) === (next as unknown)) this.locks.delete(p); }
  }

  /** Record `content` as a version. `forceHistory` bypasses the 1/minute throttle. */
  async record(p: string, content: string, opts: { forceHistory?: boolean; now?: number } = {}): Promise<string> {
    const hash = sha1(content);
    await this.serial(p, async () => {
      const m = await this.load(p);
      const now = opts.now ?? Date.now();
      const existing = m.versions.find((v) => v.hash === hash);
      const lastHist = [...m.versions].reverse().find((v) => v.hist);
      const wantHist = !!opts.forceHistory || !lastHist || now - lastHist.time >= HISTORY_INTERVAL_MS;
      const dir = this.dirFor(p);
      if (existing) {
        existing.time = now;
        if (wantHist) existing.hist = true;
        m.versions.sort((a, b) => a.time - b.time);
      } else {
        await fsp.mkdir(dir, { recursive: true });
        await writeFileAtomic(path.join(dir, hash + '.txt'), content);
        m.versions.push({ hash, time: now, size: Buffer.byteLength(content), hist: wantHist });
      }
      await this.prune(m, dir);
      await writeFileAtomic(path.join(dir, 'meta.json'), JSON.stringify(m));
    });
    return hash;
  }

  private async prune(m: Manifest, dir: string) {
    const hist = m.versions.filter((v) => v.hist);
    const nonHist = m.versions.filter((v) => !v.hist);
    const keep = new Set<string>([...hist.slice(-MAX_HISTORY), ...nonHist.slice(-MAX_BASES)].map((v) => v.hash));
    // history entries that fall out of the history window remain usable as bases if recent enough
    for (const v of hist.slice(0, -MAX_HISTORY)) { v.hist = false; if (m.versions.length - keep.size < MAX_BASES) keep.add(v.hash); }
    const dropped = m.versions.filter((v) => !keep.has(v.hash));
    m.versions = m.versions.filter((v) => keep.has(v.hash));
    for (const v of dropped) await fsp.rm(path.join(dir, v.hash + '.txt'), { force: true });
  }

  async has(p: string, hash: string): Promise<boolean> {
    return (await this.load(p)).versions.some((v) => v.hash === hash);
  }

  async get(p: string, hash: string): Promise<string | null> {
    if (!/^[0-9a-f]{40}$/.test(hash)) return null;
    const m = await this.load(p);
    if (!m.versions.some((v) => v.hash === hash)) return null;
    try { return await fsp.readFile(path.join(this.dirFor(p), hash + '.txt'), 'utf8'); } catch { return null; }
  }

  /** History list (newest first). */
  async list(p: string): Promise<VersionInfo[]> {
    const m = await this.load(p);
    return m.versions.filter((v) => v.hist).map(({ hash, time, size }) => ({ hash, time, size })).reverse();
  }

  /** Move a file's history when the file is renamed. */
  async rename(from: string, to: string): Promise<void> {
    const src = this.dirFor(from);
    try { await fsp.access(src); } catch { return; }
    const dst = this.dirFor(to);
    await fsp.rm(dst, { recursive: true, force: true });
    await fsp.rename(src, dst);
    this.cache.delete(from);
    this.cache.delete(to);
    try {
      const mp = path.join(dst, 'meta.json');
      const m = JSON.parse(await fsp.readFile(mp, 'utf8')) as Manifest;
      m.path = to;
      await writeFileAtomic(mp, JSON.stringify(m));
    } catch { /* ignore */ }
  }
}
