// JSON Canvas (Obsidian .canvas) format: parse / serialize / helpers. Unknown fields are preserved on round trip.
// Pure module (no DOM / React) so it can be tested with tsx.

export type Side = 'top' | 'right' | 'bottom' | 'left';
export type EndStyle = 'none' | 'arrow';
export type NodeType = 'text' | 'file' | 'link' | 'group';

export interface CNode {
  id: string; type: NodeType | string;
  x: number; y: number; width: number; height: number;
  color?: string;
  text?: string; file?: string; subpath?: string; url?: string; label?: string;
  collapsed?: boolean;
  [k: string]: unknown;
}
export interface CEdge {
  id: string; fromNode: string; toNode: string;
  fromSide?: Side; toSide?: Side; fromEnd?: EndStyle; toEnd?: EndStyle;
  color?: string; label?: string;
  [k: string]: unknown;
}
export interface Doc {
  nodes: CNode[]; edges: CEdge[];
  /** unknown top-level keys (metadata, ...) kept verbatim */
  extra: Record<string, unknown>;
}

export const PRESET_COLORS = ['1', '2', '3', '4', '5', '6'] as const;
export const DEFAULT_TEXT_SIZE = { width: 250, height: 60 };
export const DEFAULT_FILE_SIZE = { width: 400, height: 400 };
export const DEFAULT_LINK_SIZE = { width: 360, height: 120 };
export const DEFAULT_GROUP_SIZE = { width: 400, height: 300 };
export const MIN_NODE = { width: 40, height: 30 };

export const emptyDoc = (): Doc => ({ nodes: [], edges: [], extra: {} });

let idCounter = 0;
export function newId(taken?: { has(id: string): boolean }): string {
  for (;;) {
    let s = '';
    for (let i = 0; i < 16; i++) s += Math.floor(Math.random() * 16).toString(16);
    idCounter++;
    if (!taken || !taken.has(s)) return s;
  }
}

const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];
const num = (v: unknown, d: number): number => (typeof v === 'number' && isFinite(v) ? v : d);

/** parse file text; never throws (invalid JSON -> null so the caller can refuse to overwrite it) */
export function parseCanvas(text: string): Doc | null {
  const t = text.trim();
  if (!t) return emptyDoc();
  let raw: unknown;
  try { raw = JSON.parse(t); } catch { return null; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const { nodes, edges, ...extra } = r;
  const seen = new Set<string>();
  const outNodes: CNode[] = [];
  if (Array.isArray(nodes)) {
    for (const n of nodes) {
      if (!n || typeof n !== 'object') continue;
      const o = n as Record<string, unknown>;
      let id = typeof o.id === 'string' && o.id ? o.id : '';
      if (!id || seen.has(id)) id = newId(seen);
      seen.add(id);
      const type = typeof o.type === 'string' ? o.type : 'text';
      const dflt = type === 'file' ? DEFAULT_FILE_SIZE : type === 'link' ? DEFAULT_LINK_SIZE : type === 'group' ? DEFAULT_GROUP_SIZE : DEFAULT_TEXT_SIZE;
      for (const k of ['text', 'file', 'subpath', 'url', 'label', 'color']) if (k in o && typeof o[k] !== 'string') { if (typeof o[k] === 'number') o[k] = String(o[k]); else delete o[k]; }
      if ('collapsed' in o && typeof o.collapsed !== 'boolean') delete o.collapsed;
      outNodes.push({ ...o, id, type, x: num(o.x, 0), y: num(o.y, 0), width: Math.max(1, num(o.width, dflt.width)), height: Math.max(1, num(o.height, dflt.height)) } as CNode);
    }
  }
  const eseen = new Set<string>();
  const outEdges: CEdge[] = [];
  if (Array.isArray(edges)) {
    for (const e of edges) {
      if (!e || typeof e !== 'object') continue;
      const o = e as Record<string, unknown>;
      if (typeof o.fromNode !== 'string' || typeof o.toNode !== 'string') continue;
      let id = typeof o.id === 'string' && o.id ? o.id : '';
      if (!id || eseen.has(id)) id = newId(eseen);
      eseen.add(id);
      for (const k of ['label', 'color']) if (k in o && typeof o[k] !== 'string') { if (typeof o[k] === 'number') o[k] = String(o[k]); else delete o[k]; }
      for (const k of ['fromSide', 'toSide']) if (k in o && !isSide(o[k])) delete o[k];
      for (const k of ['fromEnd', 'toEnd']) if (k in o && o[k] !== 'none' && o[k] !== 'arrow') delete o[k];
      outEdges.push({ ...o, id } as CEdge);
    }
  }
  return { nodes: outNodes, edges: outEdges, extra };
}

/** Obsidian layout: tab indentation, one node / edge per line, nodes then edges then any extra keys */
export function serializeCanvas(doc: Doc): string {
  const line = (o: unknown) => JSON.stringify(o);
  const parts: string[] = [];
  parts.push('\t"nodes":[' + (doc.nodes.length ? '\n' + doc.nodes.map((n) => '\t\t' + line(orderNode(n))).join(',\n') + '\n\t' : '') + ']');
  parts.push('\t"edges":[' + (doc.edges.length ? '\n' + doc.edges.map((e) => '\t\t' + line(orderEdge(e))).join(',\n') + '\n\t' : '') + ']');
  for (const [k, v] of Object.entries(doc.extra)) parts.push('\t' + JSON.stringify(k) + ':' + JSON.stringify(v));
  return '{\n' + parts.join(',\n') + '\n}';
}
const NODE_ORDER = ['id', 'type', 'x', 'y', 'width', 'height'];
function orderNode(n: CNode): CNode {
  const out: Record<string, unknown> = {};
  for (const k of NODE_ORDER) if (k in n) { const v = n[k]; out[k] = typeof v === 'number' ? Math.round(v * 100) / 100 : v; }
  out.id = n.id; out.type = n.type;
  for (const [k, v] of Object.entries(n)) if (!(k in out) && v !== undefined && !(k === 'collapsed' && v === false)) out[k] = v;
  return out as CNode;
}
const EDGE_ORDER = ['id', 'fromNode', 'fromSide', 'fromEnd', 'toNode', 'toSide', 'toEnd', 'color', 'label'];
function orderEdge(e: CEdge): CEdge {
  const out: Record<string, unknown> = {};
  for (const k of EDGE_ORDER) if (e[k] !== undefined) out[k] = e[k];
  for (const [k, v] of Object.entries(e)) if (!(k in out) && v !== undefined) out[k] = v;
  return out as CEdge;
}

export function newMindmapTemplate(): string {
  const id = newId();
  return serializeCanvas({
    nodes: [{ id, type: 'text', text: 'Central idea', x: -125, y: -30, width: 250, height: 60, color: '6' }],
    edges: [], extra: {},
  });
}

/* ------------------------------ geometry helpers ------------------------------ */
export interface Rect { x: number; y: number; width: number; height: number; }
export function bounds(nodes: Rect[]): Rect | null {
  if (!nodes.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + n.width); y1 = Math.max(y1, n.y + n.height); }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}
export function contains(outer: Rect, inner: Rect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}
export function sidePoint(n: Rect, side: Side): { x: number; y: number } {
  switch (side) {
    case 'top': return { x: n.x + n.width / 2, y: n.y };
    case 'bottom': return { x: n.x + n.width / 2, y: n.y + n.height };
    case 'left': return { x: n.x, y: n.y + n.height / 2 };
    default: return { x: n.x + n.width, y: n.y + n.height / 2 };
  }
}
export function sideNormal(side: Side | undefined): { x: number; y: number } {
  switch (side) {
    case 'top': return { x: 0, y: -1 };
    case 'bottom': return { x: 0, y: 1 };
    case 'left': return { x: -1, y: 0 };
    case 'right': return { x: 1, y: 0 };
    default: return { x: 0, y: 0 };
  }
}
/** side of a node closest to a world point (relative to node centre, aspect-normalised) */
export function nearestSide(n: Rect, px: number, py: number): Side {
  const dx = (px - (n.x + n.width / 2)) / (n.width / 2 || 1);
  const dy = (py - (n.y + n.height / 2)) / (n.height / 2 || 1);
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'bottom' : 'top';
}
export const oppositeSide = (s: Side): Side => (s === 'left' ? 'right' : s === 'right' ? 'left' : s === 'top' ? 'bottom' : 'top');
export function isSide(s: unknown): s is Side { return typeof s === 'string' && (SIDES as string[]).includes(s); }

export interface EdgeGeom { x1: number; y1: number; x2: number; y2: number; c1x: number; c1y: number; c2x: number; c2y: number; d: string; mid: { x: number; y: number }; n1: { x: number; y: number }; n2: { x: number; y: number }; }
/** cubic bezier between two anchor points that leave perpendicular to their sides */
export function edgeGeometry(p1: { x: number; y: number }, s1: Side | undefined, p2: { x: number; y: number }, s2: Side | undefined): EdgeGeom {
  const n1 = sideNormal(s1), n2 = sideNormal(s2);
  const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const off = Math.max(30, Math.min(dist * 0.5, 220));
  const c1x = p1.x + n1.x * off, c1y = p1.y + n1.y * off;
  const c2x = p2.x + n2.x * off, c2y = p2.y + n2.y * off;
  // midpoint of cubic at t=.5
  const mx = (p1.x + 3 * c1x + 3 * c2x + p2.x) / 8, my = (p1.y + 3 * c1y + 3 * c2y + p2.y) / 8;
  const r = (v: number) => Math.round(v * 10) / 10;
  return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, c1x, c1y, c2x, c2y, mid: { x: mx, y: my }, n1, n2,
    d: `M${r(p1.x)},${r(p1.y)} C${r(c1x)},${r(c1y)} ${r(c2x)},${r(c2y)} ${r(p2.x)},${r(p2.y)}` };
}

/* ------------------------------ colors ------------------------------ */
export function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1]; if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
export function isPresetColor(c: string | undefined): boolean { return !!c && /^[1-6]$/.test(c); }

/* ------------------------------ graph helpers ------------------------------ */
export interface Graph { out: Map<string, CEdge[]>; inc: Map<string, CEdge[]>; }
export function buildGraph(doc: Pick<Doc, 'edges'>): Graph {
  const out = new Map<string, CEdge[]>(), inc = new Map<string, CEdge[]>();
  for (const e of doc.edges) {
    (out.get(e.fromNode) ?? out.set(e.fromNode, []).get(e.fromNode)!).push(e);
    (inc.get(e.toNode) ?? inc.set(e.toNode, []).get(e.toNode)!).push(e);
  }
  return { out, inc };
}
/** direction-aware: the node an edge points *away from* is the parent, unless the arrow points the other way (fromEnd=arrow, toEnd=none) */
export function parentOf(e: CEdge): { parent: string; child: string } {
  if (e.fromEnd === 'arrow' && (e.toEnd ?? 'arrow') === 'none') return { parent: e.toNode, child: e.fromNode };
  return { parent: e.fromNode, child: e.toNode };
}
export function treeGraph(doc: Pick<Doc, 'edges'>): { kids: Map<string, string[]>; parents: Map<string, string[]> } {
  const kids = new Map<string, string[]>(), parents = new Map<string, string[]>();
  for (const e of doc.edges) {
    if (e.fromNode === e.toNode) continue;
    const { parent, child } = parentOf(e);
    (kids.get(parent) ?? kids.set(parent, []).get(parent)!).push(child);
    (parents.get(child) ?? parents.set(child, []).get(child)!).push(parent);
  }
  return { kids, parents };
}
/** all descendants (excluding the start node) following parent->child edges */
export function descendants(kids: Map<string, string[]>, id: string): Set<string> {
  const seen = new Set<string>([id]); const out = new Set<string>(); const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const k of kids.get(cur) ?? []) if (!seen.has(k)) { seen.add(k); out.add(k); stack.push(k); }
  }
  return out;
}
/** ids hidden because an ancestor is collapsed */
export function hiddenNodes(doc: Doc): Set<string> {
  const hidden = new Set<string>();
  if (!doc.nodes.some((n) => n.collapsed)) return hidden;
  const { kids } = treeGraph(doc);
  for (const n of doc.nodes) if (n.collapsed) for (const d of descendants(kids, n.id)) hidden.add(d);
  // a collapsed node that is itself a descendant of nothing stays visible; nodes reachable only through hidden ones are hidden above
  return hidden;
}

/* ------------------------------ three way merge ------------------------------ */
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function mergeList<T extends { id: string }>(base: T[], local: T[], remote: T[]): T[] {
  const B = new Map(base.map((x) => [x.id, x])), L = new Map(local.map((x) => [x.id, x])), R = new Map(remote.map((x) => [x.id, x]));
  const out: T[] = []; const done = new Set<string>();
  const pick = (id: string): T | undefined => {
    const b = B.get(id), l = L.get(id), r = R.get(id);
    if (l && r) { if (!b) return same(l, r) ? l : l; if (same(l, b)) return r; return l; }
    if (l && !r) { if (!b) return l; return same(l, b) ? undefined : l; }   // deleted remotely: drop if untouched locally
    if (!l && r) { if (!b) return r; return same(r, b) ? undefined : r; }   // deleted locally: drop unless changed remotely
    return undefined;
  };
  for (const x of local) { const v = pick(x.id); done.add(x.id); if (v) out.push(v); }
  for (const x of remote) if (!done.has(x.id)) { const v = pick(x.id); done.add(x.id); if (v) out.push(v); }
  return out;
}
export function mergeDocs(base: Doc, local: Doc, remote: Doc): Doc {
  const nodes = mergeList(base.nodes, local.nodes, remote.nodes);
  const ids = new Set(nodes.map((n) => n.id));
  const edges = mergeList(base.edges, local.edges, remote.edges).filter((e) => ids.has(e.fromNode) && ids.has(e.toNode));
  const extra = same(local.extra, base.extra) ? remote.extra : local.extra;
  return { nodes, edges, extra };
}
