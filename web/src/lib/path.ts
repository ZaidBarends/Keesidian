/** POSIX vault-path helpers. Vault paths never start with '/'. */
export function basename(p: string): string { const i = p.lastIndexOf('/'); return i < 0 ? p : p.slice(i + 1); }
export function dirname(p: string): string { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); }
export function extname(p: string): string {
  const b = basename(p); const i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i + 1).toLowerCase();
}
/** file name without its extension */
export function stem(p: string): string {
  const b = basename(p); const i = b.lastIndexOf('.');
  return i <= 0 ? b : b.slice(0, i);
}
export function join(...parts: string[]): string {
  return normalize(parts.filter((x) => x !== '').join('/'));
}
/** collapse ./ ../ // and strip leading/trailing slashes */
export function normalize(p: string): string {
  const out: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') { out.pop(); continue; }
    out.push(seg);
  }
  return out.join('/');
}
export function isMarkdown(p: string): boolean { return extname(p) === 'md'; }

export const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'avif', 'bmp', 'ico'];
export const AUDIO_EXT = ['mp3', 'wav', 'm4a', 'ogg', 'flac', 'webm', 'aac', '3gp', 'opus'];
export const VIDEO_EXT = ['mp4', 'webm', 'ogv', 'mov', 'mkv', 'm4v'];
export const TEXT_EXT = ['md', 'txt', 'css', 'json', 'canvas', 'js', 'ts', 'csv', 'html', 'xml', 'yaml', 'yml', 'log', 'ini', 'toml', 'sh', 'py', 'tsx', 'jsx'];

export type FileKind = 'markdown' | 'pdf' | 'image' | 'audio' | 'video' | 'text' | 'binary';
export function fileKind(p: string): FileKind {
  const e = extname(p);
  if (e === 'md' || e === '') return 'markdown';
  if (e === 'pdf') return 'pdf';
  if (IMAGE_EXT.includes(e)) return 'image';
  if (AUDIO_EXT.includes(e)) return e === 'webm' ? 'audio' : 'audio';
  if (VIDEO_EXT.includes(e)) return 'video';
  if (TEXT_EXT.includes(e)) return 'text';
  return 'binary';
}

/** Insert a numeric suffix before the extension until `exists(candidate)` is false: "a.md" -> "a 1.md". */
export function dedupe(path: string, exists: (p: string) => boolean): string {
  if (!exists(path)) return path;
  const dir = dirname(path); const name = stem(path); const ext = extname(path);
  for (let i = 1; i < 10000; i++) {
    const cand = (dir ? dir + '/' : '') + `${name} ${i}` + (ext ? '.' + basename(path).split('.').pop() : '');
    if (!exists(cand)) return cand;
  }
  return path;
}
/** Characters that may not appear in a file name. */
export const ILLEGAL_NAME = /[\\/:*?"<>|\u0000-\u001f]/;
