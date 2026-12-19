// Parsing / building the PDF-preview embed syntax: ![[doc.pdf#page=5-7&height=480]] and ![](doc.pdf#page=5-7)

export interface PdfParams { start?: number; end?: number; height?: number; }

/** Parse the subpath part ("#page=5-7&height=480"). Works with or without the leading "#". */
export function parsePdfParams(subpath: string): PdfParams {
  const out: PdfParams = {};
  const s = subpath.replace(/^#/, '');
  for (const part of s.split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim().toLowerCase();
    const v = part.slice(eq + 1).trim();
    if (k === 'page' || k === 'pages') {
      const m = /^(\d+)(?:\s*(?:-|–|—|\.\.|:)\s*(\d+))?$/.exec(v);
      if (m) {
        const a = Math.max(1, parseInt(m[1], 10));
        const b = m[2] ? Math.max(1, parseInt(m[2], 10)) : a;
        out.start = Math.min(a, b);
        out.end = Math.max(a, b);
      }
    } else if (k === 'height') {
      const n = parseInt(v, 10);
      if (n > 40) out.height = Math.min(n, 4000);
    }
  }
  return out;
}

export function buildPdfSubpath(p: PdfParams): string {
  const parts: string[] = [];
  if (p.start) parts.push(`page=${p.end && p.end !== p.start ? `${p.start}-${p.end}` : p.start}`);
  if (p.height) parts.push(`height=${Math.round(p.height)}`);
  return parts.length ? '#' + parts.join('&') : '';
}

export function formatPdfEmbed(o: { link: string; start?: number; end?: number; height?: number; markdown?: boolean }): string {
  const sub = buildPdfSubpath(o);
  if (o.markdown) {
    const target = /[\s()]/.test(o.link) ? `<${o.link}${sub}>` : o.link + sub;
    return `![](${target})`;
  }
  return `![[${o.link}${sub}]]`;
}

/** Clamp a requested page range against the real page count. */
export function clampRange(start: number | undefined, end: number | undefined, total: number): [number, number] {
  let s = start ?? 1;
  let e = end ?? (start ? start : total);
  if (!start && !end) { s = 1; e = total; }
  s = Math.min(Math.max(1, Math.floor(s)), Math.max(1, total));
  e = Math.min(Math.max(s, Math.floor(e)), Math.max(1, total));
  return [s, e];
}

/** Rewrite pdf params inside an existing embed syntax string (wiki or markdown form). */
export function rewritePdfEmbed(syntax: string, patch: PdfParams): string {
  const wiki = /^!\[\[([^\]|#]*)(#[^\]|]*)?(\|[^\]]*)?\]\]$/.exec(syntax);
  if (wiki) {
    const cur = parsePdfParams(wiki[2] ?? '');
    return `![[${wiki[1]}${buildPdfSubpath({ ...cur, ...patch })}${wiki[3] ?? ''}]]`;
  }
  const md = /^!\[([^\]]*)\]\((<)?([^)>#]*)(#[^)>]*)?(>)?\)$/.exec(syntax);
  if (md) {
    const cur = parsePdfParams(md[4] ?? '');
    return `![${md[1]}](${md[2] ?? ''}${md[3]}${buildPdfSubpath({ ...cur, ...patch })}${md[5] ?? ''})`;
  }
  return syntax;
}
