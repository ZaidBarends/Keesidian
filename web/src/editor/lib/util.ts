// Small shared helpers for the editor package (paths, link text parsing, embed classification).

export const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'avif', 'bmp'];
export const AUDIO_EXT = ['mp3', 'wav', 'm4a', 'ogg', 'oga', '3gp', 'flac', 'aac'];
export const VIDEO_EXT = ['mp4', 'webm', 'ogv', 'mov', 'mkv', 'm4v'];

export function extOf(p: string): string {
  const base = p.slice(p.lastIndexOf('/') + 1);
  const i = base.lastIndexOf('.');
  return i < 0 ? '' : base.slice(i + 1).toLowerCase();
}
export function basename(p: string): string { return p.slice(p.lastIndexOf('/') + 1); }
export function dirname(p: string): string { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); }
export function stripExt(name: string): string { const i = name.lastIndexOf('.'); return i <= 0 ? name : name.slice(0, i); }
export function noteTitle(path: string): string { return stripExt(basename(path)); }

export type EmbedKind = 'image' | 'audio' | 'video' | 'pdf' | 'note' | 'other';
export function classifyPath(path: string): EmbedKind {
  const e = extOf(path);
  if (!e || e === 'md') return 'note';
  if (IMAGE_EXT.includes(e)) return 'image';
  if (AUDIO_EXT.includes(e)) return 'audio';
  if (VIDEO_EXT.includes(e)) return 'video';
  if (e === 'pdf') return 'pdf';
  return 'other';
}

export interface ParsedLink {
  /** path part ("" for [[#Heading]]) */
  target: string;
  /** "#Heading" | "#^block" | "" */
  subpath: string;
  /** alias / display text after the pipe (undefined if none) */
  alias?: string;
}

/** Parse the text between `[[` and `]]` (or a markdown link destination). */
export function parseLinkText(raw: string): ParsedLink {
  let s = raw.replace(/\\\|/g, '|');
  let alias: string | undefined;
  const pipe = s.indexOf('|');
  if (pipe >= 0) { alias = s.slice(pipe + 1); s = s.slice(0, pipe); }
  const hash = s.indexOf('#');
  let target = s, subpath = '';
  if (hash >= 0) { target = s.slice(0, hash); subpath = s.slice(hash); }
  return { target: target.trim(), subpath: subpath.trim(), alias: alias?.trim() };
}

/** `300` or `300x200` -> {width,height} */
export function parseSize(s: string | undefined): { width?: number; height?: number } | null {
  if (!s) return null;
  const m = /^\s*(\d+)(?:\s*x\s*(\d+))?\s*$/.exec(s);
  if (!m) return null;
  return { width: +m[1], height: m[2] ? +m[2] : undefined };
}

export function safeDecode(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

export function isExternalUrl(s: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[a-z]:[\\/]/i.test(s) || s.startsWith('//');
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function isMac(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}

/** true when the event carries the "new tab" modifier (Ctrl, or Cmd on mac) */
export function isModEvent(e: { ctrlKey: boolean; metaKey: boolean }): boolean {
  return isMac() ? e.metaKey : e.ctrlKey;
}

export function timestampName(prefix: string, ext: string): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${prefix} ${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
}

export function countWords(text: string): number {
  // CJK: count each ideograph as a word (Obsidian behaviour)
  const cjkRe = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g;
  const cjk = text.match(cjkRe);
  const rest = text.replace(cjkRe, ' ').match(/[\p{L}\p{N}_'’-]+/gu);
  return (rest ? rest.length : 0) + (cjk ? cjk.length : 0);
}

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number): ((...a: A) => void) & { cancel(): void; flush(): void } {
  let t: ReturnType<typeof setTimeout> | null = null;
  let last: A | null = null;
  const d = ((...a: A) => { last = a; if (t) clearTimeout(t); t = setTimeout(() => { t = null; const l = last!; last = null; fn(...l); }, ms); }) as ((...a: A) => void) & { cancel(): void; flush(): void };
  d.cancel = () => { if (t) clearTimeout(t); t = null; last = null; };
  d.flush = () => { if (t) { clearTimeout(t); t = null; const l = last!; last = null; fn(...l); } };
  return d;
}

/** Shortest link text that unambiguously resolves to `path` (Obsidian "shortest path" link style). */
export function shortestLinkPath(path: string, allPaths: string[]): string {
  const withoutMd = path.endsWith('.md') ? path.slice(0, -3) : path;
  const name = basename(path);
  const lower = name.toLowerCase();
  const clashes = allPaths.filter(p => p !== path && basename(p).toLowerCase() === lower).length;
  if (clashes === 0) return path.endsWith('.md') ? stripExt(name) : name;
  return withoutMd === path ? path : withoutMd;
}
