// Locate headings / block ids inside markdown text and extract sections for transclusion.

export interface SubpathLocation { line: number; endLine: number; /** inclusive 0-based */ }

const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE_RE = /^\s{0,3}(```+|~~~+)/;

export function normalizeHeading(s: string): string {
  return s
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~=]|\^\[|\]/g, '')
    .replace(/[#|^:%[\]\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

interface Hd { line: number; level: number; text: string; }

export function listHeadings(lines: string[], startLine = 0): Hd[] {
  const out: Hd[] = [];
  let fence: string | null = null;
  for (let i = startLine; i < lines.length; i++) {
    const l = lines[i];
    const f = FENCE_RE.exec(l);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    const m = HEADING_RE.exec(l);
    if (m) out.push({ line: i, level: m[1].length, text: m[2] });
  }
  return out;
}

function frontmatterEndLine(lines: string[]): number {
  if (lines[0] !== '---' && !/^---[ \t]*$/.test(lines[0] ?? '')) return -1;
  for (let i = 1; i < lines.length; i++) if (/^(---|\.\.\.)[ \t]*$/.test(lines[i])) return i;
  return -1;
}

const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s/;
function indentOf(l: string): number { return /^\s*/.exec(l)![0].replace(/\t/g, '    ').length; }

function blockRangeAt(lines: string[], line: number): SubpathLocation {
  const lm = LIST_RE.exec(lines[line]);
  if (lm) {
    const base = indentOf(lines[line]);
    let end = line;
    for (let i = line + 1; i < lines.length; i++) {
      if (!lines[i].trim()) { // blank: continue only if next non-blank is deeper
        let j = i + 1; while (j < lines.length && !lines[j].trim()) j++;
        if (j < lines.length && indentOf(lines[j]) > base) { end = j; i = j; continue; }
        break;
      }
      if (indentOf(lines[i]) > base) end = i; else break;
    }
    return { line, endLine: end };
  }
  let s = line, e = line;
  while (s > 0 && lines[s - 1].trim() && !HEADING_RE.test(lines[s - 1])) s--;
  while (e + 1 < lines.length && lines[e + 1].trim() && !HEADING_RE.test(lines[e + 1])) e++;
  return { line: s, endLine: e };
}

/** Find `#Heading`, `#H1#H2` or `#^block` inside text. */
export function locateSubpath(text: string, subpath: string): SubpathLocation | null {
  if (!subpath || subpath === '#') return null;
  const lines = text.split(/\r?\n/);
  const fmEnd = frontmatterEndLine(lines);
  const start = fmEnd >= 0 ? fmEnd + 1 : 0;
  if (subpath.startsWith('#^')) {
    const id = subpath.slice(2).trim().toLowerCase();
    const re = new RegExp(`(^|\\s)\\^${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i');
    for (let i = start; i < lines.length; i++) {
      if (!re.test(lines[i])) continue;
      if (lines[i].trim().toLowerCase() === '^' + id) { // standalone id: refers to previous block
        let p = i - 1; while (p >= start && !lines[p].trim()) p--;
        if (p < start) return { line: i, endLine: i };
        const r = blockRangeAt(lines, p);
        // table / quote blocks: walk to block start
        return { line: r.line, endLine: i };
      }
      return blockRangeAt(lines, i);
    }
    return null;
  }
  const parts = subpath.replace(/^#/, '').split('#').map(normalizeHeading).filter(Boolean);
  if (!parts.length) return null;
  const heads = listHeadings(lines, start);
  let from = 0, found: Hd | null = null;
  for (const part of parts) {
    found = null;
    for (let i = from; i < heads.length; i++) {
      if (normalizeHeading(heads[i].text) === part) { found = heads[i]; from = i + 1; break; }
    }
    if (!found) return null;
  }
  const h = found!;
  let end = lines.length - 1;
  for (const o of heads) { if (o.line > h.line && o.level <= h.level) { end = o.line - 1; break; } }
  while (end > h.line && !lines[end].trim()) end--;
  return { line: h.line, endLine: end };
}

/** Return markdown for a heading section / block, or null when not found. `startLine` gives the first line index for task mapping. */
export function extractSection(text: string, subpath: string): { text: string; startLine: number } | null {
  const loc = locateSubpath(text, subpath);
  if (!loc) return null;
  const lines = text.split(/\r?\n/);
  let chunk = lines.slice(loc.line, loc.endLine + 1);
  if (subpath.startsWith('#^')) {
    const id = subpath.slice(2).trim();
    chunk = chunk.map(l => l.replace(new RegExp(`\\s*\\^${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i'), '')).filter((l, i, a) => !(i === a.length - 1 && !l.trim() && a.length > 1));
  }
  return { text: chunk.join('\n'), startLine: loc.line };
}
