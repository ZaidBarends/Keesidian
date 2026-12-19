// In-memory model of one open canvas: document, selection, undo/redo. Framework-free so gestures can mutate it freely.
import { emptyDoc, newId, type CEdge, type CNode, type Doc } from './format';

interface Snap { nodes: CNode[]; edges: CEdge[]; sel: string[]; }
const MAX_HISTORY = 200;

export class CanvasStore {
  doc: Doc = emptyDoc();
  /** last text state known to equal the file on disk (3-way merge base) */
  base: Doc = emptyDoc();
  sel = new Set<string>();
  selEdge: string | null = null;
  editing: string | null = null;
  editingEdge: string | null = null;
  version = 0;
  past: Snap[] = [];
  future: Snap[] = [];
  /** document changed since last save */
  dirty = false;
  private listeners = new Set<() => void>();
  onChange: (() => void) | null = null;

  subscribe = (cb: () => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  getVersion = () => this.version;
  emit() { this.version++; for (const l of [...this.listeners]) l(); }

  private snap(): Snap { return { nodes: this.doc.nodes, edges: this.doc.edges, sel: [...this.sel] }; }
  /** call once before a (group of) mutation(s) the user may want to undo */
  checkpoint() {
    this.past.push(this.snap());
    if (this.past.length > MAX_HISTORY) this.past.shift();
    this.future = [];
  }
  canUndo() { return this.past.length > 0; }
  canRedo() { return this.future.length > 0; }
  private restore(s: Snap) {
    this.doc = { ...this.doc, nodes: s.nodes, edges: s.edges };
    const ids = new Set(s.nodes.map((n) => n.id));
    this.sel = new Set(s.sel.filter((id) => ids.has(id)));
    this.selEdge = null;
    if (this.editing && !ids.has(this.editing)) this.editing = null;
    this.touched();
  }
  undo() { const s = this.past.pop(); if (!s) return; this.future.push(this.snap()); this.restore(s); }
  redo() { const s = this.future.pop(); if (!s) return; this.past.push(this.snap()); this.restore(s); }

  private touched() { this.dirty = true; this.emit(); this.onChange?.(); }

  /* ----- replace wholesale (remote reload) ----- */
  load(doc: Doc, keepSelection = true) {
    this.doc = doc; this.base = doc; this.dirty = false;
    const ids = new Set(doc.nodes.map((n) => n.id));
    this.sel = keepSelection ? new Set([...this.sel].filter((id) => ids.has(id))) : new Set();
    if (this.selEdge && !doc.edges.some((e) => e.id === this.selEdge)) this.selEdge = null;
    if (this.editing && !ids.has(this.editing)) this.editing = null;
    this.emit();
  }
  /** apply merged remote content without creating history; stays dirty when it differs from the remote */
  applyMerged(doc: Doc, remote: Doc, differs: boolean) {
    this.doc = doc; this.base = remote;
    const ids = new Set(doc.nodes.map((n) => n.id));
    this.sel = new Set([...this.sel].filter((id) => ids.has(id)));
    if (this.editing && !ids.has(this.editing)) this.editing = null;
    this.dirty = differs;
    this.emit(); if (differs) this.onChange?.();
  }

  /* ----- selection ----- */
  select(ids: Iterable<string>, additive = false) {
    const next = additive ? new Set(this.sel) : new Set<string>();
    for (const id of ids) next.add(id);
    this.sel = next; this.selEdge = null; this.emit();
  }
  toggle(id: string) { const next = new Set(this.sel); if (next.has(id)) next.delete(id); else next.add(id); this.sel = next; this.selEdge = null; this.emit(); }
  clearSelection() { if (!this.sel.size && !this.selEdge) return; this.sel = new Set(); this.selEdge = null; this.emit(); }
  selectEdge(id: string | null) { this.sel = new Set(); this.selEdge = id; this.emit(); }
  setEditing(id: string | null) { if (this.editing === id) return; this.editing = id; if (id) this.editingEdge = null; this.emit(); }
  setEditingEdge(id: string | null) { this.editingEdge = id; if (id) this.editing = null; this.emit(); }

  /* ----- queries ----- */
  node(id: string): CNode | undefined { return this.doc.nodes.find((n) => n.id === id); }
  nodeMap(): Map<string, CNode> { return new Map(this.doc.nodes.map((n) => [n.id, n])); }
  selected(): CNode[] { return this.doc.nodes.filter((n) => this.sel.has(n.id)); }

  /* ----- mutations (no implicit checkpoint; callers decide) ----- */
  patchNodes(patches: Map<string, Partial<CNode>>) {
    if (!patches.size) return;
    this.doc = { ...this.doc, nodes: this.doc.nodes.map((n) => { const p = patches.get(n.id); return p ? this.applyPatch(n, p) : n; }) };
    this.touched();
  }
  private applyPatch<T extends object>(n: T, p: Partial<T>): T {
    const out = { ...n, ...p } as Record<string, unknown>;
    for (const k of Object.keys(p)) if ((p as Record<string, unknown>)[k] === undefined) delete out[k];
    return out as T;
  }
  patchNode(id: string, p: Partial<CNode>) { this.patchNodes(new Map([[id, p]])); }
  patchEdge(id: string, p: Partial<CEdge>) {
    this.doc = { ...this.doc, edges: this.doc.edges.map((e) => (e.id === id ? this.applyPatch(e, p) : e)) };
    this.touched();
  }
  patchEdges(ids: Set<string>, p: Partial<CEdge>) {
    this.doc = { ...this.doc, edges: this.doc.edges.map((e) => (ids.has(e.id) ? this.applyPatch(e, p) : e)) };
    this.touched();
  }
  addNodes(nodes: CNode[]) {
    if (!nodes.length) return;
    const groups = nodes.filter((n) => n.type === 'group'), others = nodes.filter((n) => n.type !== 'group');
    // groups render below everything else
    let firstNonGroup = this.doc.nodes.findIndex((n) => n.type !== 'group'); if (firstNonGroup < 0) firstNonGroup = this.doc.nodes.length;
    const list = [...this.doc.nodes]; list.splice(firstNonGroup, 0, ...groups);
    this.doc = { ...this.doc, nodes: [...list, ...others] };
    this.touched();
  }
  setEdges(edges: CEdge[]) { this.doc = { ...this.doc, edges }; this.touched(); }
  addEdges(edges: CEdge[]) { if (!edges.length) return; this.doc = { ...this.doc, edges: [...this.doc.edges, ...edges] }; this.touched(); }
  removeNodes(ids: Set<string>) {
    if (!ids.size) return;
    this.doc = { ...this.doc, nodes: this.doc.nodes.filter((n) => !ids.has(n.id)), edges: this.doc.edges.filter((e) => !ids.has(e.fromNode) && !ids.has(e.toNode)) };
    this.sel = new Set([...this.sel].filter((id) => !ids.has(id)));
    if (this.editing && ids.has(this.editing)) this.editing = null;
    this.touched();
  }
  removeEdges(ids: Set<string>) {
    if (!ids.size) return;
    this.doc = { ...this.doc, edges: this.doc.edges.filter((e) => !ids.has(e.id)) };
    if (this.selEdge && ids.has(this.selEdge)) this.selEdge = null;
    if (this.editingEdge && ids.has(this.editingEdge)) this.editingEdge = null;
    this.touched();
  }
  /** move a node to the end (top of z-order) without marking dirty-history */
  newNodeId(): string { return newId(new Set(this.doc.nodes.map((n) => n.id))); }
  newEdgeId(): string { return newId(new Set(this.doc.edges.map((n) => n.id))); }
}
