// Low-level, path-safe filesystem operations for the vault.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Entry } from './types.js';
import { badRequest, forbidden } from './errors.js';

const BAD_CHARS = /[\u0000-\u001f<>:"|?*\\]/;

export interface NormalizeOpts { allowEmpty?: boolean; allowHidden?: boolean }

/**
 * Validate and normalise a client supplied vault-relative path.
 * Rejects traversal, absolute paths, backslashes, NULs, drive letters, hidden segments (unless allowed).
 */
export function normalizeRel(input: unknown, opts: NormalizeOpts = {}): string {
  if (typeof input !== 'string') throw badRequest('path must be a string');
  if (input.length > 4096) throw badRequest('path too long');
  if (input.includes('\u0000')) throw badRequest('invalid path (NUL byte)');
  if (input.includes('\\')) throw badRequest('invalid path (backslash)');
  if (input.startsWith('/')) throw badRequest('absolute paths are not allowed');
  if (/^[A-Za-z]:/.test(input)) throw badRequest('absolute paths are not allowed');
  const segs: string[] = [];
  for (const seg of input.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') throw forbidden('path traversal is not allowed');
    let decoded = seg;
    try { decoded = decodeURIComponent(seg); } catch { /* not encoded */ }
    if (decoded === '..' || decoded.includes('/') || decoded.includes('\\') || decoded.includes('\u0000')) {
      throw forbidden('path traversal is not allowed');
    }
    if (BAD_CHARS.test(seg)) throw badRequest(`invalid character in path segment "${seg}"`);
    if (seg.endsWith(' ') || seg.endsWith('.')) throw badRequest('path segments may not end with a space or dot');
    if (seg.startsWith('.') && !opts.allowHidden) throw forbidden('hidden paths are not accessible');
    if (seg.length > 255) throw badRequest('path segment too long');
    segs.push(seg);
  }
  if (segs.length === 0 && !opts.allowEmpty) throw badRequest('empty path');
  return segs.join('/');
}

export function sha1(data: string | Buffer): string {
  return crypto.createHash('sha1').update(data).digest('hex');
}

export const isHiddenRel = (rel: string) => rel.split('/').some((s) => s.startsWith('.'));
export const dirnameRel = (rel: string) => { const i = rel.lastIndexOf('/'); return i < 0 ? '' : rel.slice(0, i); };
export const basenameRel = (rel: string) => rel.slice(rel.lastIndexOf('/') + 1);
export const extOf = (rel: string) => { const b = basenameRel(rel); const i = b.lastIndexOf('.'); return i <= 0 ? '' : b.slice(i + 1).toLowerCase(); };
export const joinRel = (...parts: string[]) => parts.filter(Boolean).join('/');

const TEXT_EXTS = new Set(['md', 'markdown', 'txt', 'css', 'json', 'canvas', 'base', 'csv', 'tsv', 'xml', 'yaml', 'yml', 'js', 'ts', 'html', 'htm', 'svg', 'log', 'ini', 'toml', 'tex', 'bib']);
export const isMarkdown = (rel: string) => /\.(md|markdown)$/i.test(rel);
export const isTextExt = (rel: string) => TEXT_EXTS.has(extOf(rel));

export class Vault {
  readonly root: string;
  private realRoot: string | null = null;
  constructor(root: string) { this.root = path.resolve(root); }

  async init(): Promise<void> {
    await fsp.mkdir(this.root, { recursive: true });
    this.realRoot = await fsp.realpath(this.root);
  }

  /** Absolute path for an already-normalised relative path (no symlink check). */
  abs(rel: string): string { return rel ? path.join(this.root, ...rel.split('/')) : this.root; }

  /** Absolute path with symlink-escape protection: the deepest existing ancestor must live inside the vault. */
  async safeAbs(rel: string): Promise<string> {
    const abs = this.abs(rel);
    if (abs !== this.root && !abs.startsWith(this.root + path.sep)) throw forbidden('path escapes vault');
    if (!this.realRoot) this.realRoot = await fsp.realpath(this.root);
    let cur = abs;
    for (;;) {
      try {
        const real = await fsp.realpath(cur);
        if (real !== this.realRoot && !real.startsWith(this.realRoot + path.sep)) throw forbidden('path escapes vault');
        return abs;
      } catch (e: any) {
        if (e?.status) throw e;
        if (e?.code !== 'ENOENT' && e?.code !== 'ENOTDIR') throw e;
        const parent = path.dirname(cur);
        if (parent === cur) return abs;
        cur = parent;
      }
    }
  }

  async stat(rel: string): Promise<fs.Stats | null> {
    try { return await fsp.stat(await this.safeAbs(rel)); } catch (e: any) {
      if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') return null;
      throw e;
    }
  }

  /** Recursively list every visible file + folder (hidden entries and symlinks skipped). */
  async scan(): Promise<Entry[]> {
    const out: Entry[] = [];
    const walk = async (rel: string): Promise<void> => {
      let dirents: fs.Dirent[];
      try { dirents = await fsp.readdir(this.abs(rel), { withFileTypes: true }); } catch { return; }
      const subdirs: string[] = [];
      await Promise.all(dirents.map(async (d) => {
        if (d.name.startsWith('.') || d.isSymbolicLink()) return;
        const r = rel ? `${rel}/${d.name}` : d.name;
        if (d.isDirectory()) {
          let st: fs.Stats | null = null;
          try { st = await fsp.stat(this.abs(r)); } catch { /* ignore */ }
          out.push({ path: r, type: 'folder', size: 0, mtime: Math.floor(st?.mtimeMs ?? 0) });
          subdirs.push(r);
        } else if (d.isFile()) {
          try {
            const st = await fsp.stat(this.abs(r));
            out.push({ path: r, type: 'file', size: st.size, mtime: Math.floor(st.mtimeMs) });
          } catch { /* vanished */ }
        }
      }));
      for (let i = 0; i < subdirs.length; i += 16) await Promise.all(subdirs.slice(i, i + 16).map(walk));
    };
    await walk('');
    return out;
  }

  async readText(rel: string): Promise<string> {
    return fsp.readFile(await this.safeAbs(rel), 'utf8');
  }

  async writeAtomic(rel: string, data: string | Buffer): Promise<fs.Stats> {
    const abs = await this.safeAbs(rel);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await writeFileAtomic(abs, data);
    return fsp.stat(abs);
  }
}

export async function writeFileAtomic(abs: string, data: string | Buffer): Promise<void> {
  const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.kees-${crypto.randomBytes(5).toString('hex')}.tmp`);
  const fh = await fsp.open(tmp, 'w');
  try {
    await fh.writeFile(data);
    await fh.sync().catch(() => undefined);
  } finally { await fh.close(); }
  try {
    await renameRetry(tmp, abs);
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

export async function renameRetry(from: string, to: string): Promise<void> {
  for (let i = 0; ; i++) {
    try { await fsp.rename(from, to); return; } catch (e: any) {
      if (i < 5 && (e?.code === 'EPERM' || e?.code === 'EBUSY' || e?.code === 'EACCES')) { await new Promise((r) => setTimeout(r, 30 * (i + 1))); continue; }
      throw e;
    }
  }
}

/** Move a file across volumes safely: copy to a temp sibling of dest then atomic rename. */
export async function moveFileInto(src: string, dest: string): Promise<void> {
  try { await renameRetry(src, dest); return; } catch (e: any) { if (e?.code !== 'EXDEV') throw e; }
  const tmp = path.join(path.dirname(dest), `.${path.basename(dest)}.kees-${crypto.randomBytes(5).toString('hex')}.tmp`);
  await fsp.copyFile(src, tmp);
  await renameRetry(tmp, dest);
  await fsp.rm(src, { force: true });
}

/** Make an uploaded file name safe: drop directories, replace illegal characters. */
export function sanitizeFileName(name: string): string {
  let n = name.replace(/\\/g, '/').split('/').pop() ?? '';
  n = n.replace(/[\u0000-\u001f<>:"|?*]/g, '-').replace(/[ .]+$/g, '').trim();
  while (n.startsWith('.')) n = n.slice(1);
  if (!n) n = 'file';
  if (n.length > 200) { const e = path.extname(n); n = n.slice(0, 200 - e.length) + e; }
  return n;
}
