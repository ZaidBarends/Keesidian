// Build the same <span class="internal-embed"> the markdown renderer emits, from raw embed source (used by CM widgets).
import { parseLinkText, parseSize, safeDecode } from '../lib/util';

/** Matches `![[...]]` */
export const WIKI_EMBED_RE = /!\[\[([^\[\]\n]+?)\]\]/g;
/** Matches `![alt](url)` (url may be <...> and contain one level of parentheses) */
export const MD_IMG_RE = /!\[([^\[\]\n]*)\]\((<[^>\n]*>|[^()\n]*(?:\([^()\n]*\)[^()\n]*)*)\)/g;

export interface EmbedSource { src: string; alt: string; width?: number; height?: number; external: boolean; }

export function parseEmbedSource(raw: string): EmbedSource | null {
  let m = /^!\[\[([^\[\]\n]+?)\]\]$/.exec(raw);
  if (m) {
    const p = parseLinkText(m[1]);
    const size = parseSize(p.alias);
    return { src: p.target + p.subpath, alt: size ? '' : (p.alias ?? ''), width: size?.width, height: size?.height, external: false };
  }
  m = /^!\[([^\[\]\n]*)\]\((.*)\)$/.exec(raw);
  if (!m) return null;
  let url = m[2].trim();
  const titleM = /^(<[^>]*>|\S+)\s+"[^"]*"$/.exec(url);
  if (titleM) url = titleM[1];
  if (url.startsWith('<') && url.endsWith('>')) url = url.slice(1, -1);
  let alt = m[1], size: ReturnType<typeof parseSize> = null;
  const bar = alt.lastIndexOf('|');
  if (bar >= 0 && parseSize(alt.slice(bar + 1))) { size = parseSize(alt.slice(bar + 1)); alt = alt.slice(0, bar); }
  else if (parseSize(alt)) { size = parseSize(alt); alt = ''; }
  const external = /^(https?:)?\/\//i.test(url) || /^data:image\//i.test(url);
  return { src: external ? url : safeDecode(url), alt, width: size?.width, height: size?.height, external };
}

export function buildEmbedElement(raw: string): HTMLElement | null {
  const e = parseEmbedSource(raw);
  if (!e) return null;
  if (e.external) {
    const img = document.createElement('img');
    img.className = 'external-image';
    img.src = e.src; img.alt = e.alt; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
    if (e.width) img.width = e.width;
    if (e.height) img.height = e.height;
    const span = document.createElement('span');
    span.className = 'k-external-image';
    span.appendChild(img);
    return span;
  }
  const span = document.createElement('span');
  span.className = 'internal-embed';
  span.setAttribute('src', e.src);
  if (e.alt) span.setAttribute('alt', e.alt);
  if (e.width) span.setAttribute('width', String(e.width));
  if (e.height) span.setAttribute('height', String(e.height));
  return span;
}
