// Markdown metadata extraction: links, tags, headings, blocks, frontmatter, aliases, tasks, words.
import YAML from 'yaml';
import type { HeadingRef, LinkRef, NoteMeta } from './types.js';

export interface ScannedLink {
  kind: 'wiki' | 'md';
  embed: boolean;
  /** absolute offsets in the original text */
  start: number;
  end: number;
  line: number;
  col: number;
  /** wiki: text between [[ ]] ; md: raw target text between ( ) (without title) */
  raw: string;
  /** target path part as written (decoded for md links) */
  target: string;
  /** "#Heading" | "#^block" (with leading #) */
  subpath?: string;
  display?: string;
  /** wiki: raw text after the first unescaped '|' ; kept for rewriting */
  aliasRaw?: string;
  /** md link specifics for rewriting */
  angle?: boolean;
  encoded?: boolean;
  /** offsets of the target text inside the original (md only) */
  targetStart?: number;
  targetEnd?: number;
}

export interface Frontmatter { data: Record<string, unknown> | null; endLine: number; raw: string }

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** Locate and parse a leading YAML frontmatter block. endLine = index of the closing fence line (-1 when none). */
export function readFrontmatter(lines: string[]): Frontmatter {
  if (lines.length < 2 || !/^---\s*$/.test(lines[0])) return { data: null, endLine: -1, raw: '' };
  for (let i = 1; i < lines.length; i++) {
    if (/^(---|\.\.\.)\s*$/.test(lines[i])) {
      const raw = lines.slice(1, i).join('\n');
      let data: Record<string, unknown> | null = null;
      try {
        const v = raw.trim() === '' ? {} : YAML.parse(raw, { strict: false, uniqueKeys: false, maxAliasCount: 50 });
        if (v && typeof v === 'object' && !Array.isArray(v)) data = JSON.parse(JSON.stringify(v));
        else if (v == null) data = {};
      } catch { data = null; }
      return { data, endLine: i, raw };
    }
  }
  return { data: null, endLine: -1, raw: '' };
}

/** Replace inline code spans and %%comments%% with spaces (same length) so regexes ignore them. */
function maskInline(line: string, inComment: { v: boolean }): string {
  // comments (may span lines)
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (line.startsWith('%%', i)) {
      inComment.v = !inComment.v;
      out += '  ';
      i += 2;
    } else {
      out += inComment.v ? ' ' : line[i];
      i++;
    }
  }
  // inline code
  return out.replace(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, (m) => ' '.repeat(m.length));
}

const WIKI_RE = /(!?)\[\[([^\[\]\n]+?)\]\]/g;
const MD_RE = /(!?)\[((?:[^\[\]\n]|\[[^\[\]\n]*\])*)\]\((<[^>\n]*>|[^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\)/g;

function splitWiki(inner: string): { targetPart: string; alias?: string } {
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === '|' ) {
      const targetPart = inner.slice(0, i).replace(/\\$/, '');
      return { targetPart, alias: inner.slice(i + 1) };
    }
  }
  return { targetPart: inner };
}

function splitSub(t: string): { target: string; subpath?: string } {
  const h = t.indexOf('#');
  if (h < 0) return { target: t.trim() };
  const sub = t.slice(h).trim();
  return { target: t.slice(0, h).trim(), subpath: sub.length > 1 ? sub : undefined };
}

interface LineCtx { text: string; masked: string; offset: number; index: number; skip: boolean; inFrontmatter: boolean }

/** Pass over the document to classify lines (code fences, math, frontmatter, comments). */
function classify(content: string): { lines: LineCtx[]; fm: Frontmatter } {
  const rawLines = content.split('\n');
  const fm = readFrontmatter(rawLines.map((l) => l.replace(/\r$/, '')));
  const out: LineCtx[] = [];
  let offset = 0;
  let fence: { ch: string; len: number } | null = null;
  let inMath = false;
  const comment = { v: false };
  for (let i = 0; i < rawLines.length; i++) {
    const text = rawLines[i].replace(/\r$/, '');
    const inFm = fm.endLine >= 0 && i <= fm.endLine;
    let skip = false;
    let masked = text;
    if (inFm) {
      masked = text;
    } else if (fence) {
      skip = true;
      const m = /^\s*(`{3,}|~{3,})\s*$/.exec(text);
      if (m && m[1][0] === fence.ch && m[1].length >= fence.len) fence = null;
    } else if (!comment.v && /^\s*(`{3,}|~{3,})/.test(text)) {
      const m = /^\s*(`{3,}|~{3,})/.exec(text)!;
      // a backtick fence info string may not contain backticks
      if (!(m[1][0] === '`' && text.slice(m[0].length).includes('`'))) { fence = { ch: m[1][0], len: m[1].length }; skip = true; }
    }
    if (!skip && !inFm) {
      if (inMath) {
        skip = true;
        if (text.includes('$$')) inMath = false;
      } else if (/^\s*\$\$/.test(text)) {
        const count = (text.match(/\$\$/g) || []).length;
        if (count % 2 === 1) { inMath = true; skip = true; }
      }
    }
    if (!skip) masked = maskInline(text, comment);
    else masked = ' '.repeat(text.length);
    out.push({ text, masked, offset, index: i, skip, inFrontmatter: inFm });
    offset += rawLines[i].length + 1;
  }
  return { lines: out, fm };
}

/** Scan for wiki + markdown links with precise offsets (used by both indexing and link rewriting). */
export function scanLinks(content: string, pre?: { lines: LineCtx[] }): ScannedLink[] {
  const { lines } = pre ?? classify(content);
  const res: ScannedLink[] = [];
  for (const L of lines) {
    if (L.skip) continue;
    const m = L.masked;
    if (!m.includes('[')) continue;
    for (const w of m.matchAll(WIKI_RE)) {
      const inner = L.text.slice(w.index! + w[1].length + 2, w.index! + w[0].length - 2);
      if (!inner.trim()) continue;
      const { targetPart, alias } = splitWiki(inner);
      const { target, subpath } = splitSub(targetPart);
      const col = w.index!;
      res.push({
        kind: 'wiki', embed: w[1] === '!', start: L.offset + col, end: L.offset + col + w[0].length,
        line: L.index, col, raw: inner, target, subpath, display: alias !== undefined ? alias : undefined, aliasRaw: alias,
      });
    }
    for (const w of m.matchAll(MD_RE)) {
      const col = w.index!;
      const text = L.text.slice(col + w[1].length + 1, col + w[1].length + 1 + w[2].length);
      let rawTarget = w[3];
      const angle = rawTarget.startsWith('<');
      if (angle) rawTarget = rawTarget.slice(1, -1);
      if (!rawTarget || SCHEME.test(rawTarget) || rawTarget.startsWith('//')) continue;
      let decoded = rawTarget;
      let encoded = false;
      try { const d = decodeURIComponent(rawTarget); if (d !== rawTarget) { decoded = d; encoded = true; } } catch { /* keep */ }
      const { target, subpath } = splitSub(decoded);
      // position of the target text within the line
      const parenStart = col + w[1].length + 1 + w[2].length + 2; // after "]("
      const tStart = parenStart + (angle ? 1 : 0);
      res.push({
        kind: 'md', embed: w[1] === '!', start: L.offset + col, end: L.offset + col + w[0].length, line: L.index, col,
        raw: rawTarget, target, subpath, display: text || undefined, angle, encoded,
        targetStart: L.offset + tStart, targetEnd: L.offset + tStart + rawTarget.length,
      });
    }
  }
  res.sort((a, b) => a.start - b.start);
  return res;
}

function fmTagList(v: unknown): string[] {
  if (v == null) return [];
  const arr = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,\s]+/) : [v];
  return arr.map((x) => String(x).trim().replace(/^#/, '')).filter((x) => x.length > 0 && /[^\d]/.test(x));
}

function fmStringList(v: unknown): string[] {
  if (v == null) return [];
  if (Array.isArray(v)) return v.filter((x) => x != null && typeof x !== 'object').map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === 'string') return v.split(',').map((x) => x.trim()).filter(Boolean);
  if (typeof v === 'number') return [String(v)];
  return [];
}

const TAG_RE = /(?<![\p{L}\p{N}_&#/\\])#([\p{L}\p{N}_\-/]+)/gu;

/** Parse a note into everything except link resolution. */
export function parseNote(path: string, content: string, mtime: number, size: number): NoteMeta {
  const { lines, fm } = classify(content);
  const links: LinkRef[] = scanLinks(content, { lines }).map((l) => ({
    raw: l.raw, target: l.target, subpath: l.subpath, display: l.display, resolved: null,
    embed: l.embed, line: l.line, col: l.col, kind: l.kind,
  }));
  const tags: { tag: string; line: number }[] = [];
  const headings: HeadingRef[] = [];
  const blocks: { id: string; line: number }[] = [];
  const tasks: { line: number; done: boolean; text: string }[] = [];

  for (const L of lines) {
    if (L.inFrontmatter || L.skip) continue;
    const hm = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(L.text);
    if (hm && hm[2].trim()) headings.push({ level: hm[1].length, heading: hm[2].trim(), line: L.index });
    const bm = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/.exec(L.masked);
    if (bm) blocks.push({ id: bm[1], line: L.index });
    const tm = /^\s*(?:[-*+]|\d+[.)])\s+\[(.)\]\s+(.*)$/.exec(L.text);
    if (tm) tasks.push({ line: L.index, done: tm[1].toLowerCase() === 'x', text: tm[2].trim() });
    if (L.masked.includes('#')) {
      // blank out links / urls so "#" inside them is not a tag
      const tagText = L.masked
        .replace(WIKI_RE, (s) => ' '.repeat(s.length))
        .replace(MD_RE, (s) => ' '.repeat(s.length))
        .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, (s) => ' '.repeat(s.length));
      for (const t of tagText.matchAll(TAG_RE)) {
        if (!/[^\d/]/.test(t[1])) continue;
        tags.push({ tag: '#' + t[1].replace(/\/+$/, ''), line: L.index });
      }
    }
  }

  const frontmatter = fm.data;
  let aliases: string[] = [];
  if (frontmatter) {
    const getKey = (...names: string[]) => {
      for (const k of Object.keys(frontmatter)) if (names.includes(k.toLowerCase())) return { k, v: frontmatter[k] };
      return null;
    };
    const tg = getKey('tags', 'tag');
    if (tg) {
      let line = 0;
      for (let i = 1; i < fm.endLine; i++) if (new RegExp('^' + tg.k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:').test(lines[i].text)) { line = i; break; }
      for (const t of fmTagList(tg.v)) tags.push({ tag: '#' + t, line });
    }
    const al = getKey('aliases', 'alias');
    if (al) aliases = fmStringList(al.v);
  }

  const body = fm.endLine >= 0 ? lines.slice(fm.endLine + 1).map((l) => l.text).join('\n') : content;
  let words = 0;
  for (const tok of body.split(/\s+/)) if (tok && /[\p{L}\p{N}]/u.test(tok)) words++;

  return { path, mtime, size, links, tags, headings, blocks, frontmatter, aliases, tasks, words };
}
