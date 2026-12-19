// Obsidian themes (.obsidian/themes/<name>/{theme.css,manifest.json}), CSS snippets and the community theme catalogue.
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { CommunityTheme, ThemeInfo } from './types.js';
import { badRequest, HttpError, notFound } from './errors.js';
import { writeFileAtomic } from './vault.js';

export const COMMUNITY_URL = 'https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-css-themes.json';
const MAX_CSS = 8 * 1024 * 1024;
const REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,98})\/[A-Za-z0-9_.-]{1,100}$/;

export type FetchLike = (url: string, init?: any) => Promise<{ ok: boolean; status: number; url?: string; arrayBuffer(): Promise<ArrayBuffer>; text(): Promise<string> }>;

/** Validate a theme / snippet directory name (single path segment). */
export function validateName(name: unknown, what = 'name'): string {
  if (typeof name !== 'string') throw badRequest(`${what} is required`);
  const n = name.trim();
  if (!n || n.length > 100) throw badRequest(`invalid ${what}`);
  if (n.startsWith('.') || /[\u0000-\u001f<>:"|?*\\/]/.test(n) || n.endsWith('.') || n === '..') throw badRequest(`invalid ${what}`);
  return n;
}

export function sanitizeName(name: string): string {
  const n = name.replace(/[\u0000-\u001f<>:"|?*\\/]/g, '-').replace(/^\.+/, '').replace(/[. ]+$/, '').trim().slice(0, 100);
  return n || 'theme';
}

function assertCss(buf: Buffer): string {
  if (buf.length === 0) throw badRequest('theme.css is empty');
  if (buf.length > MAX_CSS) throw new HttpError(413, 'theme.css too large');
  if (buf.includes(0)) throw badRequest('theme.css must be text');
  const text = buf.toString('utf8');
  if (/<\s*script/i.test(text.slice(0, 2000))) throw badRequest('theme.css does not look like CSS');
  return text;
}

type Manifest = ThemeInfo['manifest'];

function normalizeManifest(raw: unknown, fallbackName: string): Manifest {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  return {
    name: s(o.name) ?? fallbackName,
    version: s(o.version) ?? '1.0.0',
    minAppVersion: s(o.minAppVersion) ?? '0.16.0',
    author: s(o.author),
    authorUrl: s(o.authorUrl),
  };
}

export class ThemeStore {
  constructor(private root: string) {}
  private get themesDir() { return path.join(this.root, '.obsidian', 'themes'); }
  private get snippetsDir() { return path.join(this.root, '.obsidian', 'snippets'); }

  async list(): Promise<ThemeInfo[]> {
    let dirs: string[] = [];
    try { dirs = (await fsp.readdir(this.themesDir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return []; }
    const out: ThemeInfo[] = [];
    for (const dir of dirs.sort((a, b) => a.localeCompare(b))) {
      let manifest: Manifest = { name: dir };
      try { manifest = normalizeManifest(JSON.parse(await fsp.readFile(path.join(this.themesDir, dir, 'manifest.json'), 'utf8')), dir); } catch { /* none */ }
      let hasCss = false;
      try { hasCss = (await fsp.stat(path.join(this.themesDir, dir, 'theme.css'))).isFile(); } catch { /* none */ }
      out.push({ name: manifest.name || dir, dir, manifest, hasCss });
    }
    return out;
  }

  async css(name: string): Promise<string> {
    const dir = validateName(name);
    for (const candidate of [dir, ...(await this.list()).filter((t) => t.name === dir).map((t) => t.dir)]) {
      try { return await fsp.readFile(path.join(this.themesDir, candidate, 'theme.css'), 'utf8'); } catch { /* try next */ }
    }
    throw notFound('theme not found');
  }

  /** Install (or overwrite) a theme. */
  async install(opts: { name?: string; css: Buffer; manifest?: Buffer | string | null }): Promise<ThemeInfo> {
    const css = assertCss(opts.css);
    let manifestRaw: unknown = undefined;
    if (opts.manifest !== undefined && opts.manifest !== null) {
      const txt = typeof opts.manifest === 'string' ? opts.manifest : opts.manifest.toString('utf8');
      if (txt.trim()) {
        try { manifestRaw = JSON.parse(txt); } catch { throw badRequest('manifest.json is not valid JSON'); }
        if (!manifestRaw || typeof manifestRaw !== 'object' || Array.isArray(manifestRaw)) throw badRequest('manifest.json must be an object');
      }
    }
    const mName = manifestRaw && typeof (manifestRaw as any).name === 'string' ? (manifestRaw as any).name : undefined;
    const given = opts.name?.trim() ? opts.name : mName;
    if (!given) throw badRequest('theme name is required');
    const dirName = validateName(sanitizeName(given), 'theme name');
    const manifest = normalizeManifest(manifestRaw ?? {}, dirName);
    if (!manifest.name) manifest.name = dirName;
    const dir = path.join(this.themesDir, dirName);
    await fsp.mkdir(dir, { recursive: true });
    await writeFileAtomic(path.join(dir, 'theme.css'), css);
    await writeFileAtomic(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    return { name: manifest.name, dir: dirName, manifest, hasCss: true };
  }

  async remove(name: string): Promise<void> {
    const dir = validateName(name);
    const target = path.join(this.themesDir, dir);
    try { await fsp.access(target); } catch { throw notFound('theme not found'); }
    await fsp.rm(target, { recursive: true, force: true });
  }

  /* ---------------- snippets ---------------- */
  private snippetName(name: string): string {
    const n = validateName(name.replace(/\.css$/i, ''), 'snippet name');
    return n;
  }
  async listSnippets(): Promise<{ name: string }[]> {
    try {
      return (await fsp.readdir(this.snippetsDir, { withFileTypes: true }))
        .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.css') && !d.name.startsWith('.'))
        .map((d) => ({ name: d.name.slice(0, -4) }))
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch { return []; }
  }
  async snippetCss(name: string): Promise<string> {
    try { return await fsp.readFile(path.join(this.snippetsDir, this.snippetName(name) + '.css'), 'utf8'); } catch (e: any) {
      if (e?.status) throw e;
      throw notFound('snippet not found');
    }
  }
  async putSnippet(name: string, css: unknown): Promise<void> {
    if (typeof css !== 'string') throw badRequest('css must be a string');
    if (Buffer.byteLength(css) > MAX_CSS) throw new HttpError(413, 'snippet too large');
    const n = this.snippetName(name);
    await fsp.mkdir(this.snippetsDir, { recursive: true });
    await writeFileAtomic(path.join(this.snippetsDir, n + '.css'), css);
  }
  async removeSnippet(name: string): Promise<void> {
    try { await fsp.unlink(path.join(this.snippetsDir, this.snippetName(name) + '.css')); } catch (e: any) {
      if (e?.status) throw e;
      throw notFound('snippet not found');
    }
  }
}

/* ---------------- community themes ---------------- */
let communityCache: { at: number; data: CommunityTheme[] } | null = null;

export async function communityThemes(fetchImpl: FetchLike = fetch as unknown as FetchLike, now = Date.now()): Promise<CommunityTheme[]> {
  if (communityCache && now - communityCache.at < 3600_000) return communityCache.data;
  try {
    const res = await fetchImpl(COMMUNITY_URL, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = JSON.parse(await res.text());
    if (!Array.isArray(json)) throw new Error('unexpected catalogue format');
    const data: CommunityTheme[] = json
      .filter((x: any) => x && typeof x.name === 'string' && typeof x.repo === 'string')
      .map((x: any) => ({ name: x.name, author: String(x.author ?? ''), repo: x.repo, screenshot: String(x.screenshot ?? ''), modes: Array.isArray(x.modes) ? x.modes.filter((m: unknown) => m === 'dark' || m === 'light') : ['dark', 'light'] }));
    communityCache = { at: now, data };
    return data;
  } catch {
    return communityCache?.data ?? [];
  }
}
export function resetCommunityCache() { communityCache = null; }

async function download(fetchImpl: FetchLike, url: string): Promise<Buffer | null> {
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(20_000), redirect: 'follow' });
    if (!res.ok) return null;
    if (res.url) { try { if (new URL(res.url).hostname !== 'raw.githubusercontent.com') return null; } catch { return null; } }
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > MAX_CSS ? null : buf;
  } catch { return null; }
}

/** Download manifest.json + theme.css of a community theme repo ("owner/name") and install it. */
export async function installFromRepo(store: ThemeStore, repo: unknown, fetchImpl: FetchLike = fetch as unknown as FetchLike): Promise<ThemeInfo> {
  if (typeof repo !== 'string' || !REPO_RE.test(repo) || repo.includes('..')) throw badRequest('repo must look like "owner/name"');
  for (const ref of ['HEAD', 'master', 'main']) {
    const base = `https://raw.githubusercontent.com/${repo}/${ref}/`;
    const css = await download(fetchImpl, base + 'theme.css');
    if (!css) continue;
    const manifest = await download(fetchImpl, base + 'manifest.json');
    return store.install({ css, manifest: manifest ?? undefined, name: manifest ? undefined : repo.split('/')[1] });
  }
  throw new HttpError(502, `could not download theme.css from github.com/${repo}`);
}
