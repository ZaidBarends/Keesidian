// Mindmap helpers: tidy-tree auto layout (left -> right) and tree navigation. Pure functions.
import { treeGraph, descendants, type CNode, type Doc } from './format';

export interface LayoutOpts { hgap?: number; vgap?: number; }
export interface Pos { x: number; y: number; }

/** ids to lay out: selected roots (+ descendants). With no/one-without-children selection the whole connected canvas is used. */
export function layoutScope(doc: Doc, selected: string[]): { ids: Set<string>; roots: string[] } {
  const { kids, parents } = treeGraph(doc);
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  let ids: Set<string>;
  const sel = selected.filter((id) => byId.has(id) && byId.get(id)!.type !== 'group');
  const hasKids = (id: string) => (kids.get(id)?.length ?? 0) > 0;
  if (sel.length && sel.some(hasKids)) {
    ids = new Set(sel);
    for (const id of sel) for (const d of descendants(kids, id)) ids.add(d);
  } else {
    // everything that takes part in at least one edge
    ids = new Set<string>();
    for (const e of doc.edges) { if (byId.has(e.fromNode)) ids.add(e.fromNode); if (byId.has(e.toNode)) ids.add(e.toNode); }
    for (const id of [...ids]) if (byId.get(id)?.type === 'group') ids.delete(id);
  }
  // roots: nodes in scope without a parent in scope
  let roots = [...ids].filter((id) => !(parents.get(id) ?? []).some((p) => ids.has(p) && p !== id));
  if (!roots.length && ids.size) roots = [[...ids][0]]; // pure cycle
  const pos = (id: string) => byId.get(id)!;
  roots.sort((a, b) => pos(a).y - pos(b).y || pos(a).x - pos(b).x);
  return { ids, roots };
}

/** compute new top-left positions for nodes in scope. Collapsed nodes are leaves; their hidden descendants move with them. */
export function autoLayout(doc: Doc, selected: string[], opts: LayoutOpts = {}): Map<string, Pos> {
  const hgap = opts.hgap ?? 90, vgap = opts.vgap ?? 28;
  const byId = new Map<string, CNode>(doc.nodes.map((n) => [n.id, n]));
  const { kids } = treeGraph(doc);
  const { ids, roots } = layoutScope(doc, selected);
  const result = new Map<string, Pos>();
  if (!roots.length) return result;
  const visited = new Set<string>();
  // tree children (first visit wins, ordered by current y so manual ordering is respected)
  const treeKids = new Map<string, string[]>();
  const build = (id: string) => {
    visited.add(id);
    const n = byId.get(id)!;
    const list: string[] = [];
    if (!n.collapsed) {
      const cand = [...new Set(kids.get(id) ?? [])].filter((k) => ids.has(k) && byId.has(k) && !visited.has(k));
      cand.sort((a, b) => byId.get(a)!.y - byId.get(b)!.y || byId.get(a)!.x - byId.get(b)!.x);
      for (const k of cand) { if (visited.has(k)) continue; list.push(k); }
      for (const k of list) visited.add(k);
      for (const k of list) build(k);
    }
    treeKids.set(id, list);
  };
  for (const r of roots) if (!visited.has(r)) build(r);

  const sub = new Map<string, number>(); // subtree height
  const calc = (id: string): number => {
    const n = byId.get(id)!; const ks = treeKids.get(id) ?? [];
    if (!ks.length) { sub.set(id, n.height); return n.height; }
    let total = 0; for (const k of ks) total += calc(k);
    total += vgap * (ks.length - 1);
    const h = Math.max(n.height, total); sub.set(id, h); return h;
  };
  for (const r of roots) calc(r);

  const place = (id: string, x: number, top: number) => {
    const n = byId.get(id)!; const ks = treeKids.get(id) ?? [];
    const h = sub.get(id)!;
    if (!ks.length) { result.set(id, { x, y: top + (h - n.height) / 2 }); return; }
    let cursor = top;
    const total = ks.reduce((a, k) => a + sub.get(k)!, 0) + vgap * (ks.length - 1);
    cursor = top + (h - total) / 2;
    const childX = x + n.width + hgap;
    const centers: number[] = [];
    for (const k of ks) { place(k, childX, cursor); const p = result.get(k)!; centers.push(p.y + byId.get(k)!.height / 2); cursor += sub.get(k)! + vgap; }
    const mid = (centers[0] + centers[centers.length - 1]) / 2;
    result.set(id, { x, y: mid - n.height / 2 });
  };
  // keep the first root where it is; stack further roots below
  const first = byId.get(roots[0])!;
  const rootsH = roots.filter((r) => sub.has(r));
  let top = first.y + first.height / 2 - (sub.get(rootsH[0]) ?? first.height) / 2;
  for (const r of rootsH) {
    const n = byId.get(r)!;
    place(r, r === rootsH[0] ? n.x : first.x, top);
    top += sub.get(r)! + vgap * 2;
  }
  // hidden descendants of collapsed nodes follow their collapsed ancestor
  for (const id of [...result.keys()]) {
    const n = byId.get(id)!;
    if (!n.collapsed) continue;
    const p = result.get(id)!; const dx = p.x - n.x, dy = p.y - n.y;
    for (const d of descendants(kids, id)) { if (result.has(d)) continue; const dn = byId.get(d); if (dn) result.set(d, { x: dn.x + dx, y: dn.y + dy }); }
  }
  // drop no-ops
  for (const [id, p] of [...result]) { const n = byId.get(id)!; if (Math.abs(n.x - p.x) < 0.5 && Math.abs(n.y - p.y) < 0.5) result.delete(id); }
  return result;
}

/* ------------------------------ navigation ------------------------------ */
export function childrenOf(doc: Doc, id: string): string[] {
  const { kids } = treeGraph(doc);
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  return [...new Set(kids.get(id) ?? [])].filter((k) => byId.has(k)).sort((a, b) => byId.get(a)!.y - byId.get(b)!.y);
}
export function parentIdOf(doc: Doc, id: string): string | null {
  const { parents } = treeGraph(doc);
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const ps = (parents.get(id) ?? []).filter((p) => byId.has(p) && p !== id);
  return ps[0] ?? null;
}
export function siblingsOf(doc: Doc, id: string): string[] {
  const p = parentIdOf(doc, id);
  return p ? childrenOf(doc, p) : [];
}
/** nearest node in a direction (fallback when there is no connected node) */
export function spatialNeighbor(doc: Doc, id: string, dir: 'left' | 'right' | 'up' | 'down'): string | null {
  const n = doc.nodes.find((x) => x.id === id); if (!n) return null;
  const cx = n.x + n.width / 2, cy = n.y + n.height / 2;
  let best: string | null = null, bestScore = Infinity;
  for (const o of doc.nodes) {
    if (o.id === id || o.type === 'group') continue;
    const ox = o.x + o.width / 2 - cx, oy = o.y + o.height / 2 - cy;
    const along = dir === 'right' ? ox : dir === 'left' ? -ox : dir === 'down' ? oy : -oy;
    if (along <= 1) continue;
    const across = dir === 'left' || dir === 'right' ? Math.abs(oy) : Math.abs(ox);
    if (across > along * 2.5 + 40) continue;
    const score = along + across * 2;
    if (score < bestScore) { bestScore = score; best = o.id; }
  }
  return best;
}
