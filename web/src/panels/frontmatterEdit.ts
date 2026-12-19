// Comment/order preserving frontmatter editing for the Properties panel.
import YAML from 'yaml';

export interface Split { fm: string | null; body: string; /** text between the --- fences */ }

export function splitFrontmatter(content: string): Split {
  const m = /^---[ \t]*\r?\n([\s\S]*?)(?:\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(content);
  if (!m) return { fm: null, body: content };
  return { fm: m[1], body: content.slice(m[0].length) };
}

/** Apply `fn` to the parsed YAML document of the note's frontmatter (created when missing) and return the new note text. */
export function editFrontmatter(content: string, fn: (doc: YAML.Document) => void): string {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const { fm, body } = splitFrontmatter(content);
  const doc = fm !== null && fm.trim() ? YAML.parseDocument(fm) : new YAML.Document({});
  if (doc.errors.length) throw new Error('Frontmatter YAML is invalid: ' + doc.errors[0].message);
  if (!YAML.isMap(doc.contents)) doc.contents = doc.createNode({}) as never;
  fn(doc);
  const map = doc.contents as YAML.YAMLMap;
  if (map.items.length === 0) return body.replace(/^\r?\n/, '');   // drop an emptied frontmatter block
  const text = doc.toString({ lineWidth: 0 }).replace(/\n$/, '');
  return `---${eol}${text.replace(/\n/g, eol)}${eol}---${eol}${body}`;
}

export type PropType = 'text' | 'number' | 'checkbox' | 'date' | 'datetime' | 'list' | 'tags';

export function inferType(key: string, v: unknown): PropType {
  if (Array.isArray(v)) return key === 'tags' ? 'tags' : 'list';
  if (typeof v === 'boolean') return 'checkbox';
  if (typeof v === 'number') return 'number';
  if (typeof v === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return 'date';
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return 'datetime';
    if (key === 'tags') return 'tags';
  }
  if (v === null && key === 'tags') return 'tags';
  return 'text';
}

export function convertValue(v: unknown, to: PropType): unknown {
  const asText = Array.isArray(v) ? v.join(', ') : v === null || v === undefined ? '' : String(v);
  switch (to) {
    case 'list': case 'tags': return Array.isArray(v) ? v : asText.split(/\s*,\s*/).filter(Boolean);
    case 'number': { const n = parseFloat(asText); return Number.isFinite(n) ? n : 0; }
    case 'checkbox': return v === true || /^(true|yes|1)$/i.test(asText);
    case 'date': return /^\d{4}-\d{2}-\d{2}/.test(asText) ? asText.slice(0, 10) : new Date().toISOString().slice(0, 10);
    case 'datetime': return /^\d{4}-\d{2}-\d{2}T/.test(asText) ? asText : new Date().toISOString().slice(0, 16);
    default: return asText;
  }
}
