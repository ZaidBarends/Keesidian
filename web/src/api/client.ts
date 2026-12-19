import { uid } from '../lib/util';

const SERVER_KEY = 'keesidian.server';
const CLIENT_KEY = 'keesidian.clientId';

declare global { interface Window { KeesidianNative?: unknown } }

/** Normalise user input ("192.168.1.5:8787", "https://x/") to an origin-like base without trailing slash. */
export function normalizeServerUrl(input: string): string {
  let s = input.trim();
  if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:|$|\/)/i.test(s) ? 'http://' : 'https://') + s;
  return s.replace(/\/+$/, '');
}
export function serverBase(): string {
  try { return localStorage.getItem(SERVER_KEY) || ''; } catch { return ''; }
}
export function setServerBase(url: string) {
  const n = normalizeServerUrl(url);
  try { if (n) localStorage.setItem(SERVER_KEY, n); else localStorage.removeItem(SERVER_KEY); } catch { /* ignore */ }
}
/** Running inside the sideloaded Android WebView shell (assets served from a virtual host) rather than from the server itself. */
export function isNativeShell(): boolean {
  return Boolean(import.meta.env.VITE_NATIVE) || typeof window.KeesidianNative !== 'undefined' ||
    (location.protocol === 'https:' && location.hostname === 'appassets.androidplatform.net');
}
export function needsServerSetup(): boolean { return isNativeShell() && !serverBase(); }

export function clientId(): string {
  try {
    let id = localStorage.getItem(CLIENT_KEY);
    if (!id) { id = uid('c-'); localStorage.setItem(CLIENT_KEY, id); }
    return id;
  } catch { return 'c-ephemeral'; }
}
export function apiUrl(path: string): string { return serverBase() + path; }
export function wsUrl(): string {
  const b = serverBase();
  if (b) return b.replace(/^http/i, 'ws') + '/ws';
  return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
}
/** short stable key for the current server (separates IndexedDB mirrors) */
export function serverKey(): string { return serverBase() || location.origin; }

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
/** true for failures that mean "the server cannot be reached" (retry later) as opposed to a definitive HTTP rejection */
export function isNetworkError(e: unknown): boolean {
  if (e instanceof HttpError) return e.status === 0 || e.status === 502 || e.status === 503 || e.status === 504 || e.status === 408 || e.status === 429;
  return e instanceof TypeError || (e instanceof DOMException && e.name === 'AbortError');
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('X-Client-Id', clientId());
  return fetch(apiUrl(path), { ...init, headers });
}
async function check(r: Response): Promise<Response> {
  if (r.ok) return r;
  let msg = r.statusText || 'HTTP ' + r.status;
  try { const j = await r.clone().json(); if (j?.error) msg = String(j.error); } catch { /* not json */ }
  throw new HttpError(r.status, msg);
}
export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await check(await apiFetch(path, init));
  return (await r.json()) as T;
}
export function jsonInit(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}
export const q = (p: string) => encodeURIComponent(p);

/** GET /api/health against an arbitrary base (used by the connect screen / settings test). */
export async function testServer(base: string, timeoutMs = 6000): Promise<{ ok: boolean; version?: string; error?: string; ms?: number }> {
  const b = normalizeServerUrl(base);
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    const r = await fetch(b + '/api/health', { signal: ctl.signal, cache: 'no-store' });
    if (!r.ok) return { ok: false, error: 'Server answered HTTP ' + r.status };
    const j = await r.json();
    if (!j || j.name !== 'keesidian') return { ok: false, error: 'This does not look like a Keesidian server.' };
    return { ok: true, version: j.version, ms: Math.round(performance.now() - t0) };
  } catch (e) {
    return { ok: false, error: ctl.signal.aborted ? 'Connection timed out.' : 'Cannot reach the server (' + (e instanceof Error ? e.message : 'network error') + ').' };
  } finally { clearTimeout(t); }
}

import type { Entry, FileData, PutResult, Change, IndexResponse, ThemeInfo, CommunityTheme } from '../contract';
export const api = {
  health: () => apiJson<{ ok: boolean; name: string; version: string; rev: number }>('/api/health'),
  tree: () => apiJson<{ rev: number; entries: Entry[] }>('/api/tree'),
  getFile: (path: string) => apiJson<FileData>('/api/file?path=' + q(path)),
  putFile: (path: string, content: string, baseHash?: string) => apiJson<PutResult>('/api/file', jsonInit('PUT', { path, content, baseHash })),
  deleteFile: (path: string) => apiJson<{ ok: boolean }>('/api/file?path=' + q(path), { method: 'DELETE' }),
  deleteFolder: (path: string) => apiJson<{ ok: boolean }>('/api/folder?path=' + q(path), { method: 'DELETE' }),
  mkdir: (path: string) => apiJson<{ ok: boolean }>('/api/folder', jsonInit('POST', { path })),
  move: (from: string, to: string, updateLinks = true) => apiJson<{ moved: { from: string; to: string }[]; updated: string[] }>('/api/move', jsonInit('POST', { from, to, updateLinks })),
  changes: (since: number) => apiJson<{ rev: number; reset: boolean; changes: Change[] }>('/api/changes?since=' + since),
  config: (name: string) => apiJson<Record<string, unknown>>('/api/config/' + name),
  putConfig: (name: string, data: unknown) => apiJson<unknown>('/api/config/' + name, jsonInit('PUT', data)),
  themes: () => apiJson<ThemeInfo[]>('/api/themes'),
  themeCss: async (name: string) => (await check(await apiFetch('/api/themes/' + q(name) + '/css'))).text(),
  deleteTheme: (name: string) => apiJson<unknown>('/api/themes/' + q(name), { method: 'DELETE' }),
  communityThemes: () => apiJson<CommunityTheme[]>('/api/themes/community'),
  installTheme: (repo: string) => apiJson<unknown>('/api/themes/install', jsonInit('POST', { repo })),
  snippets: () => apiJson<{ name: string }[]>('/api/snippets'),
  snippetCss: async (name: string) => (await check(await apiFetch('/api/snippets/' + q(name) + '/css'))).text(),
  putSnippet: (name: string, css: string) => apiJson<unknown>('/api/snippets/' + q(name), jsonInit('PUT', { css })),
  deleteSnippet: (name: string) => apiJson<unknown>('/api/snippets/' + q(name), { method: 'DELETE' }),
  async uploadTheme(name: string, css: File | Blob, manifest?: Blob): Promise<unknown> {
    const fd = new FormData(); fd.append('name', name); fd.append('theme.css', css, 'theme.css'); if (manifest) fd.append('manifest.json', manifest, 'manifest.json');
    return apiJson('/api/themes/upload', { method: 'POST', body: fd });
  },
  async upload(file: Blob, name: string, dir: string): Promise<{ path: string; size: number; mime: string }> {
    const fd = new FormData(); fd.append('file', file, name);
    const r = await apiJson<{ path: string; size: number; mime: string }[]>('/api/upload?dir=' + q(dir) + '&name=' + q(name), { method: 'POST', body: fd });
    return r[0];
  },
  async index(etag?: string): Promise<{ data?: IndexResponse; etag?: string; notModified?: boolean }> {
    const r = await apiFetch('/api/index', etag ? { headers: { 'If-None-Match': etag } } : {});
    if (r.status === 304) return { notModified: true, etag };
    await check(r);
    return { data: (await r.json()) as IndexResponse, etag: r.headers.get('ETag') ?? undefined };
  },
};
