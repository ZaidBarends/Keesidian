// Pure graph data model for GraphView (no React / DOM) so it can be unit tested under node.
import type { Entry, NoteMeta } from '../contract';

export interface ColorGroup { query: string; color: { a: number; rgb: number } }
export interface GraphSettings {
  search: string;
  showTags: boolean; showAttachments: boolean; hideUnresolved: boolean; showOrphans: boolean;
  colorGroups: ColorGroup[];
  showArrow: boolean; textFadeMultiplier: number; nodeSizeMultiplier: number; lineSizeMultiplier: number;
  centerStrength: number; repelStrength: number; linkStrength: number; linkDistance: number;
  localJumps: number;
  /** collapsed state of the control sections */
  'collapse-filter': boolean; 'collapse-color-groups': boolean; 'collapse-display': boolean; 'collapse-forces': boolean;
  [k: string]: unknown;
}
export const DEFAULT_GRAPH_SETTINGS: GraphSettings = {
  search: '', showTags: false, showAttachments: false, hideUnresolved: false, showOrphans: true, colorGroups: [],
  showArrow: false, textFadeMultiplier: 0, nodeSizeMultiplier: 1, lineSizeMultiplier: 1,
  centerStrength: 0.518713248970312, repelStrength: 10, linkStrength: 1, linkDistance: 250, localJumps: 1,
  'collapse-filter': false, 'collapse-color-groups': true, 'collapse-display': true, 'collapse-forces': true,
};
export function mergeSettings(raw: unknown): GraphSettings {
  const out: GraphSettings = { ...DEFAULT_GRAPH_SETTINGS };
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (k in DEFAULT_GRAPH_SETTINGS ? typeof v === typeof DEFAULT_GRAPH_SETTINGS[k] || (k === 'colorGroups' && Array.isArray(v)) : true) out[k] = v;
    }
    if (!Array.isArray(out.colorGroups)) out.colorGroups = [];
  }
  return out;
}

export type NodeKind = 'note' | 'tag' | 'attachment' | 'unresolved';
export interface GNode {
  id: string; kind: NodeKind; label: string; path?: string; tag?: string;
  degree: number; mtime: number; color?: string;
  x?: number; y?: number; vx?: number; vy?: number; fx?: number | null; fy?: number | null; index?: number;
}
export interface GLink { source: string | GNode; target: string | GNode }
export interface GraphData { nodes: GNode[]; links: GLink[] }

/* ------------------------------ query matching ------------------------------ */
type Pred = (n: GNode, meta?: NoteMeta) => boolean;

function tokenize(q: string): string[] {
  return q.match(/-?(?:[a-z-]+:)?(?:"[^"]*"|\([^)]*\)|\S+)/gi) ?? [];
}
const unquote = (s: string) => s.replace(/^"(.*)"$/, '$1').replace(/^\((.*)\)$/, '$1');

function termPred(tok: string): Pred | null {
  const neg = tok.startsWith('-') && tok.length > 1;
  const body = neg ? tok.slice(1) : tok;
  const m = /^([a-z-]+):(.*)$/i.exec(body);
  let p: Pred;
  if (m && ['path', 'file', 'tag', 'line', 'content', 'section', 'match-case', 'ignore-case'].includes(m[1].toLowerCase())) {
    const op = m[1].toLowerCase();
    const val = unquote(m[2]).toLowerCase();
    if (!val) return null;
    if (op === 'path') p = n => (n.path ?? n.label).toLowerCase().includes(val);
    else if (op === 'file') p = n => n.label.toLowerCase().includes(val);
    else if (op === 'tag') {
      const t = val.replace(/^#/, '');
      p = (n, meta) => n.kind === 'tag' ? (n.tag ?? '').toLowerCase().replace(/^#/, '') === t || (n.tag ?? '').toLowerCase().replace(/^#/, '').startsWith(t + '/')
        : !!meta?.tags.some(x => { const y = x.tag.toLowerCase().replace(/^#/, ''); return y === t || y.startsWith(t + '/'); });
    } else p = n => (n.path ?? n.label).toLowerCase().includes(val);
  } else {
    const val = unquote(body).toLowerCase();
    if (!val) return null;
    if (val.startsWith('/') && val.endsWith('/') && val.length > 2) {
      let re: RegExp | null = null;
      try { re = new RegExp(val.slice(1, -1), 'i'); } catch { /* invalid regex matches nothing */ }
      p = n => !!re && re.test(n.path ?? n.label);
    } else p = n => (n.path ?? n.label).toLowerCase().includes(val) || (n.kind === 'tag' && (n.tag ?? '').toLowerCase().includes(val));
  }
  return neg ? (n, meta) => !p(n, meta) : p;
}

/** Compile an Obsidian-like query: space = AND, `OR` splits alternatives, `-x` negates. Empty query => matches all (null). */
export function compileQuery(q: string): Pred | null {
  const toks = tokenize(q.trim());
  if (!toks.length) return null;
  const groups: Pred[][] = [[]];
  for (const t of toks) {
    if (t === 'OR') { groups.push([]); continue; }
    const p = termPred(t);
    if (p) groups[groups.length - 1].push(p);
  }
  const alts = groups.filter(g => g.length);
  if (!alts.length) return null;
  return (n, meta) => alts.some(g => g.every(p => p(n, meta)));
}

export function rgbCss(c: { a?: number; rgb: number }): string {
  const r = (c.rgb >> 16) & 255, g = (c.rgb >> 8) & 255, b = c.rgb & 255;
  return c.a !== undefined && c.a < 1 ? `rgba(${r},${g},${b},${c.a})` : `rgb(${r},${g},${b})`;
}
export function cssToRgb(hex: string): number { const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim()); return m ? parseInt(m[1], 16) : 0x888888; }
export function rgbToHex(rgb: number): string { return '#' + (rgb & 0xffffff).toString(16).padStart(6, '0'); }

/* ------------------------------ build ------------------------------ */
const basename = (p: string) => p.replace(/^.*\//, '').replace(/\.[^.]+$/, '');
const isHidden = (p: string) => p.split('/').some(s => s.startsWith('.'));

export function buildGraph(
  index: Record<string, NoteMeta>, entries: Entry[], s: GraphSettings,
  local?: { center: string | null; depth: number },
): GraphData {
  const nodes = new Map<string, GNode>();
  const links: GLink[] = [];
  const seenLink = new Set<string>();
  const metaOf = (n: GNode) => (n.kind === 'note' ? index[n.path!] : undefined);
  const mtimes = new Map(entries.map(e => [e.path, e.mtime]));

  const noteNode = (path: string): GNode => {
    let n = nodes.get(path);
    if (!n) { n = { id: path, kind: 'note', label: basename(path), path, degree: 0, mtime: index[path]?.mtime ?? mtimes.get(path) ?? 0 }; nodes.set(path, n); }
    return n;
  };
  const addLink = (a: GNode, b: GNode) => {
    if (a === b) return;
    const key = a.id < b.id ? a.id + '\u0000' + b.id : b.id + '\u0000' + a.id;
    if (seenLink.has(key)) return;
    seenLink.add(key);
    links.push({ source: a.id, target: b.id });
    a.degree++; b.degree++;
  };

  for (const path of Object.keys(index)) if (!isHidden(path)) noteNode(path);
  if (s.showAttachments) {
    for (const e of entries) if (e.type === 'file' && !/\.md$/i.test(e.path) && !isHidden(e.path) && !nodes.has(e.path)) {
      nodes.set(e.path, { id: e.path, kind: 'attachment', label: e.path.replace(/^.*\//, ''), path: e.path, degree: 0, mtime: e.mtime });
    }
  }

  for (const [path, meta] of Object.entries(index)) {
    if (isHidden(path)) continue;
    const from = noteNode(path);
    for (const l of meta.links) {
      if (l.resolved) {
        if (l.resolved === path) continue;
        if (/\.md$/i.test(l.resolved)) { if (nodes.has(l.resolved)) addLink(from, nodes.get(l.resolved)!); }
        else if (s.showAttachments) {
          let t = nodes.get(l.resolved);
          if (!t) { t = { id: l.resolved, kind: 'attachment', label: l.resolved.replace(/^.*\//, ''), path: l.resolved, degree: 0, mtime: mtimes.get(l.resolved) ?? 0 }; nodes.set(l.resolved, t); }
          addLink(from, t);
        }
      } else if (!s.hideUnresolved && l.target) {
        const id = 'unresolved:' + l.target.toLowerCase();
        let t = nodes.get(id);
        if (!t) { t = { id, kind: 'unresolved', label: l.target.replace(/^.*\//, ''), path: undefined, degree: 0, mtime: 0 }; nodes.set(id, t); }
        addLink(from, t);
      }
    }
    if (s.showTags) {
      for (const tg of meta.tags) {
        const id = 'tag:' + tg.tag.toLowerCase();
        let t = nodes.get(id);
        if (!t) { t = { id, kind: 'tag', label: tg.tag, tag: tg.tag, degree: 0, mtime: 0 }; nodes.set(id, t); }
        addLink(from, t);
      }
    }
  }

  // search filter (applies to every node; edges to removed nodes disappear)
  const pred = compileQuery(s.search);
  let keep = new Set<string>(nodes.keys());
  if (pred) {
    keep = new Set([...nodes.values()].filter(n => pred(n, metaOf(n))).map(n => n.id));
  }
  let outLinks = links.filter(l => keep.has(l.source as string) && keep.has(l.target as string));

  // local graph: BFS around the active note
  if (local) {
    const adj = new Map<string, string[]>();
    for (const l of links) {
      const a = l.source as string, b = l.target as string;
      (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
      (adj.get(b) ?? adj.set(b, []).get(b)!).push(a);
    }
    const seen = new Set<string>();
    if (local.center && nodes.has(local.center)) {
      let frontier = [local.center]; seen.add(local.center);
      for (let d = 0; d < Math.max(1, local.depth) && frontier.length; d++) {
        const next: string[] = [];
        for (const id of frontier) for (const nb of adj.get(id) ?? []) if (!seen.has(nb)) { seen.add(nb); next.push(nb); }
        frontier = next;
      }
    }
    keep = new Set([...keep].filter(id => seen.has(id)));
    outLinks = links.filter(l => keep.has(l.source as string) && keep.has(l.target as string));
  }

  // recompute degree on the visible graph, then drop orphans if requested
  const deg = new Map<string, number>();
  for (const l of outLinks) { deg.set(l.source as string, (deg.get(l.source as string) ?? 0) + 1); deg.set(l.target as string, (deg.get(l.target as string) ?? 0) + 1); }
  let outNodes = [...nodes.values()].filter(n => keep.has(n.id));
  if (!s.showOrphans && !local) outNodes = outNodes.filter(n => (deg.get(n.id) ?? 0) > 0);
  const ids = new Set(outNodes.map(n => n.id));
  outLinks = outLinks.filter(l => ids.has(l.source as string) && ids.has(l.target as string));
  const fresh = outNodes.map(n => ({ ...n, degree: deg.get(n.id) ?? 0 }));

  // color groups (first match wins)
  const groups = s.colorGroups.map(g => ({ pred: compileQuery(g.query), color: rgbCss(g.color) })).filter(g => g.pred);
  if (groups.length) for (const n of fresh) { const meta = metaOf(n); const g = groups.find(x => x.pred!(n, meta)); if (g) n.color = g.color; }
  return { nodes: fresh, links: outLinks };
}

export function nodeRadius(n: GNode, mult: number): number {
  return (3.2 + Math.sqrt(n.degree) * 1.9) * mult;
}
