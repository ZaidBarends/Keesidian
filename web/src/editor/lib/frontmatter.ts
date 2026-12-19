// Frontmatter (YAML properties) detection, parsing and comment-preserving edits.
import YAML from 'yaml';

export interface FmSplit {
  has: boolean;
  /** offset of the opening `---` (always 0) */
  from: number;
  /** offset of the end of the closing `---` line (excluding its newline) */
  to: number;
  /** YAML text between the fences (no trailing newline) */
  yaml: string;
  /** offset where the body begins (after closing fence newline) */
  bodyFrom: number;
}

const FM_RE = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

export function splitFrontmatter(text: string): FmSplit {
  const m = FM_RE.exec(text);
  if (!m) return { has: false, from: 0, to: 0, yaml: '', bodyFrom: 0 };
  const whole = m[0];
  const nl = /\r?\n$/.exec(whole);
  return { has: true, from: 0, to: whole.length - (nl ? nl[0].length : 0), yaml: m[1] ?? '', bodyFrom: whole.length };
}

export interface ParsedFm { data: Record<string, unknown>; error: string | null; }
export function parseFrontmatter(yaml: string): ParsedFm {
  try {
    const doc = YAML.parseDocument(yaml, { prettyErrors: false });
    if (doc.errors.length) return { data: {}, error: doc.errors[0].message };
    const v = doc.toJS({ maxAliasCount: 100 });
    if (v == null) return { data: {}, error: null };
    if (typeof v !== 'object' || Array.isArray(v)) return { data: {}, error: 'Frontmatter must be a map' };
    return { data: v as Record<string, unknown>, error: null };
  } catch (e) {
    return { data: {}, error: (e as Error).message };
  }
}

function toDoc(yaml: string): YAML.Document {
  const doc = YAML.parseDocument(yaml);
  if (!YAML.isMap(doc.contents)) doc.contents = doc.createNode({}) as unknown as typeof doc.contents;
  return doc;
}

function out(doc: YAML.Document): string {
  return String(doc).replace(/\s+$/, '');
}

export function setProperty(yaml: string, key: string, value: unknown): string {
  const doc = toDoc(yaml);
  doc.set(key, value);
  return out(doc);
}
export function deleteProperty(yaml: string, key: string): string {
  const doc = toDoc(yaml);
  doc.delete(key);
  const s = out(doc);
  return s === '{}' ? '' : s;
}
export function renameProperty(yaml: string, from: string, to: string): string {
  if (from === to) return yaml;
  const doc = toDoc(yaml);
  const map = doc.contents as YAML.YAMLMap;
  for (const pair of map.items) {
    const k = YAML.isScalar(pair.key) ? pair.key.value : pair.key;
    if (k === from) { pair.key = doc.createNode(to) as YAML.Scalar; break; }
  }
  return out(doc);
}

/** Rebuild the full `---\n…\n---\n` block ('' when yaml empty). */
export function buildFrontmatterBlock(yaml: string): string {
  const y = yaml.trim() === '{}' ? '' : yaml;
  return y.trim() ? `---\n${y}\n---\n` : '';
}

/** Replace/insert frontmatter in a document text. */
export function withFrontmatter(text: string, yaml: string): string {
  const s = splitFrontmatter(text);
  const block = buildFrontmatterBlock(yaml);
  return block + text.slice(s.has ? s.bodyFrom : 0);
}

export type PropType = 'text' | 'list' | 'number' | 'checkbox' | 'date' | 'datetime' | 'tags' | 'object';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?/;

export function inferType(key: string, value: unknown): PropType {
  const k = key.toLowerCase();
  if (k === 'tags' || k === 'tag') return 'tags';
  if (k === 'aliases' || k === 'alias' || k === 'cssclasses' || k === 'cssclass') return 'list';
  if (Array.isArray(value)) return 'list';
  if (typeof value === 'boolean') return 'checkbox';
  if (typeof value === 'number') return 'number';
  if (value instanceof Date) return 'datetime';
  if (typeof value === 'string') {
    if (DATE_RE.test(value)) return 'date';
    if (DATETIME_RE.test(value)) return 'datetime';
    return 'text';
  }
  if (value && typeof value === 'object') return 'object';
  return 'text';
}
