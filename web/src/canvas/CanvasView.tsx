import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { MenuItem } from '../contract';
import { vault } from '../store/vault';
import { workspace } from '../layout/workspace';
import { Icon } from '../lib/icons';
import { useDevice } from '../lib/device';
import { clamp, fuzzyScore } from '../lib/util';
import { basename, dirname, extname, stem } from '../lib/path';
import { openSuggest, Highlighted } from '../modals/SuggestPrompt';
import { promptModal } from '../kanban/dialogs';
import {
  DEFAULT_FILE_SIZE, DEFAULT_GROUP_SIZE, DEFAULT_LINK_SIZE, DEFAULT_TEXT_SIZE, MIN_NODE, bounds, contains, edgeGeometry, hiddenNodes, intersects, mergeDocs,
  nearestSide, parseCanvas, serializeCanvas, sideNormal, sidePoint, treeGraph, descendants, hexToRgb, isPresetColor,
  type CEdge, type CNode, type Doc, type Rect, type Side,
} from './format';
import { autoLayout, childrenOf, layoutScope, parentIdOf, siblingsOf, spatialNeighbor } from './layout';
import { CanvasStore } from './store';
import { CanvasNode, colorProps } from './CanvasNode';
import { ColorPicker, HelpBody, Minimap, type Vp } from './CanvasUi';
import { canvasRegistry, type CanvasController } from './controller';
import './canvas.css';

const DRAG_TYPE = 'application/x-keesidian-path';
const MIN_Z = 0.04, MAX_Z = 4;
const GRID = 20;
const LS_VP = 'keesidian.canvas.vp:', LS_SNAP = 'keesidian.canvas.snap', LS_MAP = 'keesidian.canvas.minimap';

const lsGet = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* quota */ } };

/** --zoom drives handle sizes; changing it re-styles every mounted node (~50ms at 500 nodes), so freeze it below the low-detail threshold where handles are not usable anyway */
const cssZoom = (z: number) => Math.max(z, 0.22);
type Pt = { x: number; y: number };
interface Guide { x1: number; y1: number; x2: number; y2: number; }
type Gesture =
  | { t: 'pan'; sx: number; sy: number; ox: number; oy: number; moved: boolean; tap?: boolean; id: number; pointerType: string }
  | { t: 'pinch'; z0: number; d0: number; wx: number; wy: number }
  | { t: 'node'; id: number; nid: string; start: Pt; startClient: Pt; orig: Map<string, Pt>; moved: boolean; shift: boolean; wasSel: boolean; pointerType: string }
  | { t: 'resize'; id: number; nid: string; dir: string; orig: Rect; start: Pt; moved: boolean }
  | { t: 'marquee'; id: number; sx: number; sy: number; base: Set<string>; add: boolean; moved: boolean; pointerType: string }
  | { t: 'connect'; id: number; from: string; side: Side; moved: boolean };

interface Overlay {
  marquee?: { x: number; y: number; w: number; h: number };
  connect?: { from: string; side: Side; to: Pt; target: string | null };
  guides?: Guide[];
}

export default function CanvasView({ path }: { path: string }) {
  const store = useMemo(() => new CanvasStore(), [path]);
  const version = useSyncExternalStore(store.subscribe, store.getVersion);
  const dev = useDevice();
  void version;
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [overlay, setOverlay] = useState<Overlay>({});
  const [popup, setPopup] = useState<null | 'color'>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [snap, setSnapState] = useState(() => lsGet(LS_SNAP) === '1');
  const [minimap, setMinimapState] = useState(() => (lsGet(LS_MAP) ?? (window.innerWidth >= 768 ? '1' : '0')) === '1');
  const [, bump] = useState(0);

  const wrapRef = useRef<HTMLDivElement>(null);
  const surfRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const vp = useRef<Vp>({ x: 0, y: 0, z: 1 });
  const vpRaf = useRef(0);
  const vpAnim = useRef(0);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Pt>());
  const longPress = useRef(0);
  const lastTap = useRef<{ t: number; x: number; y: number; nid: string | null } | null>(null);
  const space = useRef(false);
  const lastWorld = useRef<Pt | null>(null);
  const fresh = useRef(new Set<string>());
  const cpDone = useRef(false);
  const clip = useRef<{ nodes: CNode[]; edges: CEdge[] } | null>(null);
  const saveTimer = useRef(0);
  const lastText = useRef<string | null>(null);
  const remoteTimer = useRef(0);
  const readOnly = useRef(false);
  const animating = useRef(false);
  const pasteSeen = useRef(false);
  const snapRef = useRef(snap); snapRef.current = snap;
  const sizeRef = useRef(size); sizeRef.current = size;
  const overlayRef = useRef(overlay);
  const setOv = (o: Overlay) => { overlayRef.current = o; setOverlay(o); };
  const connectRef = useRef(connectFrom); connectRef.current = connectFrom;

  /* ------------------------------ viewport ------------------------------ */
  const applyVp = useCallback(() => {
    const l = layerRef.current; const v = vp.current;
    if (l) { l.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.z})`; l.style.setProperty('--zoom', String(cssZoom(v.z))); }
    if (!vpRaf.current) vpRaf.current = requestAnimationFrame(() => { vpRaf.current = 0; bump((n) => n + 1); });
    saveVp();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const saveVpTimer = useRef(0);
  function saveVp() {
    window.clearTimeout(saveVpTimer.current);
    saveVpTimer.current = window.setTimeout(() => lsSet(LS_VP + path, JSON.stringify(vp.current)), 300);
  }
  const setVp = useCallback((v: Vp) => { vp.current = { x: v.x, y: v.y, z: clamp(v.z, MIN_Z, MAX_Z) }; applyVp(); }, [applyVp]);
  const surfRect = () => surfRef.current!.getBoundingClientRect();
  const toWorld = (cx: number, cy: number): Pt => { const r = surfRect(); const v = vp.current; return { x: (cx - r.left - v.x) / v.z, y: (cy - r.top - v.y) / v.z }; };
  const zoomAt = (sx: number, sy: number, nz: number) => {
    const v = vp.current; const z = clamp(nz, MIN_Z, MAX_Z);
    const wx = (sx - v.x) / v.z, wy = (sy - v.y) / v.z;
    setVp({ x: sx - wx * z, y: sy - wy * z, z });
  };
  const animateVp = (to: Vp, ms = 260) => {
    cancelAnimationFrame(vpAnim.current);
    const from = { ...vp.current }; const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms); const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      // interpolate zoom logarithmically for a natural feel
      const z = Math.exp(Math.log(from.z) + (Math.log(to.z) - Math.log(from.z)) * e);
      setVp({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, z });
      if (k < 1) vpAnim.current = requestAnimationFrame(step);
    };
    vpAnim.current = requestAnimationFrame(step);
  };
  const fitRect = (r: Rect | null, anim = true, maxZ = 1.25) => {
    const { w, h } = sizeRef.current;
    if (!r) { const t = { x: w / 2, y: h / 2, z: 1 }; anim ? animateVp(t) : setVp(t); return; }
    const pad = Math.min(80, Math.min(w, h) * 0.12);
    const z = clamp(Math.min((w - pad * 2) / Math.max(r.width, 1), (h - pad * 2) / Math.max(r.height, 1)), MIN_Z, maxZ);
    const t = { x: w / 2 - (r.x + r.width / 2) * z, y: h / 2 - (r.y + r.height / 2) * z, z };
    anim ? animateVp(t) : setVp(t);
  };
  const zoomToFit = (anim = true) => fitRect(bounds(visibleDocNodes()), anim);
  const zoomToSelection = () => { const s = store.selected(); if (s.length) fitRect(bounds(s), true, 1.5); else zoomToFit(); };
  const centerOn = (wx: number, wy: number) => { const { w, h } = sizeRef.current; setVp({ x: w / 2 - wx * vp.current.z, y: h / 2 - wy * vp.current.z, z: vp.current.z }); };
  const viewCenterWorld = (): Pt => { const { w, h } = sizeRef.current; const v = vp.current; return { x: (w / 2 - v.x) / v.z, y: (h / 2 - v.y) / v.z }; };
  const doc = store.doc;
  const hidden = useMemo(() => hiddenNodes(doc), [doc.nodes, doc.edges]); // eslint-disable-line react-hooks/exhaustive-deps
  const tree = useMemo(() => treeGraph(doc), [doc.edges]); // eslint-disable-line react-hooks/exhaustive-deps
  const visibleDocNodes = () => { const h = hiddenNodes(store.doc); return store.doc.nodes.filter((n) => !h.has(n.id)); };

  /* ------------------------------ load / save / remote ------------------------------ */
  useEffect(() => {
    let alive = true;
    setLoaded(false); setError(null); readOnly.current = false;
    vault.read(path).then((text) => {
      if (!alive) return;
      const d = parseCanvas(text);
      if (!d) { readOnly.current = true; setError('This file is not valid JSON Canvas data, so it was not opened to avoid overwriting it.'); setLoaded(true); return; }
      lastText.current = text;
      store.load(d, false);
      const saved = lsGet(LS_VP + path);
      let restored = false;
      if (saved) { try { const v = JSON.parse(saved) as Vp; if (isFinite(v.x) && isFinite(v.y) && isFinite(v.z)) { vp.current = { x: v.x, y: v.y, z: clamp(v.z, MIN_Z, MAX_Z) }; restored = true; } } catch { /* ignore */ } }
      setLoaded(true);
      if (!restored) requestAnimationFrame(() => { if (alive) fitRect(bounds(d.nodes), false); });
      else applyVp();
    }).catch((e) => { if (alive) { readOnly.current = true; setError(String((e as Error)?.message ?? e)); setLoaded(true); } });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, store]);

  const flush = useCallback(() => {
    window.clearTimeout(saveTimer.current); saveTimer.current = 0;
    if (readOnly.current || !store.dirty) return;
    const text = serializeCanvas(store.doc);
    store.dirty = false;
    if (text === lastText.current) { store.base = store.doc; return; }
    lastText.current = text; store.base = store.doc;
    vault.write(path, text).catch((e) => workspace.notice(`Could not save ${basename(path)}: ${(e as Error)?.message ?? e}`, 6000));
  }, [path, store]);
  useEffect(() => {
    store.onChange = () => { window.clearTimeout(saveTimer.current); saveTimer.current = window.setTimeout(flush, 400); };
    const hideFlush = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', hideFlush);
    window.addEventListener('pagehide', flush);
    return () => { document.removeEventListener('visibilitychange', hideFlush); window.removeEventListener('pagehide', flush); store.onChange = null;
      // drop brand-new cards that were never typed into
      const dead = new Set([...fresh.current].filter((id) => { const n = store.node(id); return n && n.type === 'text' && !(n.text ?? '').trim(); }));
      if (dead.size) store.removeNodes(dead);
      flush(); };
  }, [store, flush]);

  const reloadRemote = useCallback(async () => {
    let text: string;
    try { text = await vault.read(path); } catch { return; }
    if (text === lastText.current) return;
    const remote = parseCanvas(text); if (!remote) return;
    lastText.current = text;
    if (!store.dirty && !store.editing && !gesture.current) { store.load(remote); readOnly.current = false; setError(null); return; }
    const merged = mergeDocs(store.base, store.doc, remote);
    store.applyMerged(merged, remote, serializeCanvas(merged) !== text);
  }, [path, store]);
  useEffect(() => {
    const off = vault.onChange((c) => {
      if (c.local || (c.path !== path && c.from !== path)) return;
      window.clearTimeout(remoteTimer.current);
      remoteTimer.current = window.setTimeout(() => void reloadRemote(), 150);
    });
    return () => { off(); window.clearTimeout(remoteTimer.current); };
  }, [path, reloadRemote]);

  useEffect(() => () => { cancelAnimationFrame(vpAnim.current); cancelAnimationFrame(vpRaf.current); window.clearTimeout(saveVpTimer.current); lsSet(LS_VP + path, JSON.stringify(vp.current)); }, [path]);

  // size tracking
  useLayoutEffect(() => {
    const el = surfRef.current; if (!el) return;
    const upd = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    upd();
    const ro = new ResizeObserver(upd); ro.observe(el);
    return () => ro.disconnect();
  }, [loaded, error]);

  /* ------------------------------ node helpers ------------------------------ */
  const nodeRect = (n: CNode): Rect => n;
  const overlapsAny = (r: Rect, ignore?: Set<string>): CNode | null => {
    const g = 10;
    for (const o of store.doc.nodes) {
      if (o.type === 'group' || ignore?.has(o.id)) continue;
      if (intersects({ x: r.x - g, y: r.y - g, width: r.width + g * 2, height: r.height + g * 2 }, o)) return o;
    }
    return null;
  };
  const freeSpot = (x: number, y: number, w: number, h: number): Pt => {
    let yy = y;
    for (let i = 0; i < 60; i++) {
      const o = overlapsAny({ x, y: yy, width: w, height: h });
      if (!o) break;
      yy = o.y + o.height + 24;
    }
    return { x, y: yy };
  };
  const snapV = (v: number) => (snapRef.current ? Math.round(v / GRID) * GRID : Math.round(v));
  const startEdit = (id: string, isFresh = false) => {
    const n = store.node(id); if (!n || readOnly.current) return;
    if (n.type !== 'text' && n.type !== 'group') return;
    cpDone.current = isFresh;
    if (isFresh) fresh.current.add(id);
    store.select([id]);
    store.setEditing(id);
  };
  const addNode = (n: Omit<CNode, 'id'>, edit = false): CNode => {
    const node = { ...n, id: store.newNodeId() } as CNode;
    store.checkpoint();
    store.addNodes([node]);
    store.select([node.id]);
    if (edit) startEdit(node.id, true);
    return node;
  };
  const addTextAt = (wx: number, wy: number, centered = true) => {
    if (readOnly.current) return;
    const w = DEFAULT_TEXT_SIZE.width, h = DEFAULT_TEXT_SIZE.height;
    addNode({ type: 'text', text: '', x: snapV(centered ? wx - w / 2 : wx), y: snapV(centered ? wy - h / 2 : wy), width: w, height: h }, true);
  };
  const addGroupAt = (wx: number, wy: number) => {
    if (readOnly.current) return;
    const sel = store.selected().filter((n) => n.type !== 'group');
    const b = sel.length ? bounds(sel) : null;
    const g: Omit<CNode, 'id'> = b
      ? { type: 'group', label: '', x: b.x - 30, y: b.y - 50, width: b.width + 60, height: b.height + 80 }
      : { type: 'group', label: '', x: snapV(wx - DEFAULT_GROUP_SIZE.width / 2), y: snapV(wy - DEFAULT_GROUP_SIZE.height / 2), width: DEFAULT_GROUP_SIZE.width, height: DEFAULT_GROUP_SIZE.height };
    const node = addNode(g);
    startEdit(node.id, false);
  };
  const addFileNode = (file: string, wx: number, wy: number, offset = 0): CNode => {
    const ext = extname(file);
    const sz = ext === 'pdf' ? { width: 420, height: 540 } : ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp'].includes(ext) ? { width: 400, height: 300 } : DEFAULT_FILE_SIZE;
    return addNode({ type: 'file', file, x: snapV(wx - sz.width / 2 + offset), y: snapV(wy - sz.height / 2 + offset), width: sz.width, height: sz.height });
  };
  const normUrl = (s: string) => { const t = s.trim(); return /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : 'https://' + t; };
  const addLinkNode = (url: string, wx: number, wy: number) => {
    addNode({ type: 'link', url: normUrl(url), x: snapV(wx - DEFAULT_LINK_SIZE.width / 2), y: snapV(wy - DEFAULT_LINK_SIZE.height / 2), width: DEFAULT_LINK_SIZE.width, height: DEFAULT_LINK_SIZE.height });
  };
  const pickNote = (at?: Pt) => {
    const w = at ?? viewCenterWorld();
    const exts = new Set(['md', 'pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'mp3', 'wav', 'm4a', 'ogg', 'mp4', 'webm', 'canvas']);
    openSuggest<{ path: string; ranges: [number, number][] }>({
      placeholder: 'Find a note or file to add...',
      getItems: (q) => {
        const files = vault.entries.filter((e) => e.type === 'file' && exts.has(extname(e.path)) && e.path !== path);
        const t = (p: string) => (extname(p) === 'md' ? stem(p) : basename(p));
        if (!q.trim()) return files.sort((a, b) => b.mtime - a.mtime).slice(0, 50).map((e) => ({ path: e.path, ranges: [] }));
        const out: { path: string; score: number; ranges: [number, number][] }[] = [];
        for (const e of files) { const m = fuzzyScore(q.trim(), t(e.path)); if (m) out.push({ path: e.path, score: m.score, ranges: m.ranges }); else { const pm = fuzzyScore(q.trim(), e.path); if (pm) out.push({ path: e.path, score: pm.score - 25, ranges: [] }); } }
        return out.sort((a, b) => b.score - a.score).slice(0, 50);
      },
      render: (it) => (<div className="suggestion-content"><div className="suggestion-title"><Highlighted text={extname(it.path) === 'md' ? stem(it.path) : basename(it.path)} ranges={it.ranges} /></div>{dirname(it.path) && <div className="suggestion-note">{dirname(it.path)}</div>}</div>),
      onChoose: (it) => { addFileNode(it.path, w.x, w.y); },
    });
  };
  const askLink = (at?: Pt) => {
    const w = at ?? viewCenterWorld();
    promptModal({ title: 'Add web link', placeholder: 'https://example.com', cta: 'Add', onSubmit: (v) => addLinkNode(v, w.x, w.y) });
  };

  /* mindmap operations */
  const edgeColorOf = (n: CNode) => n.color;
  const addChild = (parentId?: string) => {
    if (readOnly.current) return;
    const pid = parentId ?? [...store.sel][0]; const p = pid ? store.node(pid) : undefined;
    if (!p || p.type === 'group') { if (!store.doc.nodes.length) addTextAt(viewCenterWorld().x, viewCenterWorld().y); return; }
    const w = 230, h = DEFAULT_TEXT_SIZE.height;
    const kids = childrenOf(store.doc, p.id).map((id) => store.node(id)!).filter(Boolean);
    const x = p.x + p.width + 90;
    const wantY = kids.length ? Math.max(...kids.map((k) => k.y + k.height)) + 24 : p.y + p.height / 2 - h / 2;
    const spot = freeSpot(x, wantY, w, h);
    const node: CNode = { id: store.newNodeId(), type: 'text', text: '', x: spot.x, y: spot.y, width: w, height: h, ...(p.color ? { color: p.color } : {}) };
    const edge: CEdge = { id: store.newEdgeId(), fromNode: p.id, fromSide: 'right', toNode: node.id, toSide: 'left', toEnd: 'none', ...(edgeColorOf(p) ? { color: edgeColorOf(p) } : {}) };
    store.checkpoint();
    if (p.collapsed) store.patchNode(p.id, { collapsed: false });
    store.addNodes([node]); store.addEdges([edge]);
    startEdit(node.id, true);
    ensureVisible(node);
  };
  const addSibling = (id?: string) => {
    if (readOnly.current) return;
    const nid = id ?? [...store.sel][0]; const n = nid ? store.node(nid) : undefined;
    if (!n || n.type === 'group') return;
    const pid = parentIdOf(store.doc, n.id);
    const p = pid ? store.node(pid) : undefined;
    const sibs = pid ? siblingsOf(store.doc, n.id).map((s) => store.node(s)!).filter(Boolean) : [n];
    const below = Math.max(...sibs.map((s) => s.y + s.height)) + 24;
    const spot = freeSpot(n.x, Math.max(below, n.y + n.height + 24), n.width, DEFAULT_TEXT_SIZE.height);
    const node: CNode = { id: store.newNodeId(), type: 'text', text: '', x: spot.x, y: spot.y, width: n.width, height: DEFAULT_TEXT_SIZE.height, ...(n.color ? { color: n.color } : {}) };
    store.checkpoint();
    store.addNodes([node]);
    if (p) store.addEdges([{ id: store.newEdgeId(), fromNode: p.id, fromSide: 'right', toNode: node.id, toSide: 'left', toEnd: 'none', ...(edgeColorOf(p) ? { color: edgeColorOf(p) } : {}) }]);
    startEdit(node.id, true);
    ensureVisible(node);
  };
  const ensureVisible = (n: Rect) => {
    const { w, h } = sizeRef.current; const v = vp.current;
    const l = n.x * v.z + v.x, t = n.y * v.z + v.y, r = (n.x + n.width) * v.z + v.x, b = (n.y + n.height) * v.z + v.y;
    let dx = 0, dy = 0; const m = 60;
    if (l < m) dx = m - l; else if (r > w - m) dx = w - m - r;
    if (t < m) dy = m - t; else if (b > h - m) dy = h - m - b;
    if (dx || dy) animateVp({ x: v.x + dx, y: v.y + dy, z: v.z }, 180);
  };
  const toggleCollapse = (id?: string) => {
    const ids = id ? [id] : [...store.sel];
    const targets = ids.map((i) => store.node(i)).filter((n): n is CNode => !!n && (tree.kids.get(n.id)?.length ?? 0) > 0);
    if (!targets.length) return;
    store.checkpoint();
    const to = !targets[0].collapsed;
    store.patchNodes(new Map(targets.map((n) => [n.id, { collapsed: to ? true : undefined }])));
  };
  const setColor = (color: string | undefined) => {
    const ids = new Set(store.sel);
    if (store.selEdge) { store.checkpoint(); store.patchEdge(store.selEdge, { color }); return; }
    if (!ids.size) return;
    store.checkpoint();
    // children inherit: uncolored descendants (or ones sharing the old color) follow, and edges leaving recolored nodes
    const oldColors = new Set([...ids].map((id) => store.node(id)?.color));
    const patches = new Map<string, Partial<CNode>>([...ids].map((id) => [id, { color }]));
    for (const id of ids) for (const d of descendants(tree.kids, id)) { const dn = store.node(d); if (dn && !ids.has(d) && dn.type !== 'group' && (!dn.color || oldColors.has(dn.color))) patches.set(d, { color }); }
    store.patchNodes(patches);
    const edgeIds = new Set(store.doc.edges.filter((e) => patches.has(e.fromNode) && patches.has(e.toNode)).map((e) => e.id));
    for (const e of store.doc.edges) if (ids.has(e.fromNode) && patches.has(e.toNode)) edgeIds.add(e.id);
    if (edgeIds.size) store.patchEdges(edgeIds, { color });
  };
  const deleteSelection = (withBranch = false) => {
    if (readOnly.current) return;
    if (store.selEdge && !store.sel.size) { store.checkpoint(); store.removeEdges(new Set([store.selEdge])); return; }
    if (!store.sel.size) return;
    const ids = new Set(store.sel);
    if (withBranch) for (const id of [...ids]) for (const d of descendants(tree.kids, id)) ids.add(d);
    const parent = ids.size === 1 ? parentIdOf(store.doc, [...ids][0]) : null;
    store.checkpoint();
    store.removeNodes(ids);
    if (parent && store.node(parent)) store.select([parent]);
  };
  const runAutoLayout = () => {
    if (readOnly.current || animating.current) return;
    const sel = [...store.sel];
    const pos = autoLayout(store.doc, sel);
    if (!pos.size) { workspace.notice(sel.length || store.doc.edges.length ? 'Already tidy.' : 'Connect cards with edges first, then auto-layout arranges the tree.', 2500); return; }
    store.checkpoint();
    const from = new Map<string, Pt>(); for (const id of pos.keys()) { const n = store.node(id)!; from.set(id, { x: n.x, y: n.y }); }
    const { ids } = layoutScope(store.doc, sel);
    animating.current = true;
    const t0 = performance.now(); const ms = 320;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms); const e = 1 - Math.pow(1 - k, 3);
      store.patchNodes(new Map([...pos].map(([id, p]) => { const f = from.get(id)!; return [id, { x: Math.round(f.x + (p.x - f.x) * e), y: Math.round(f.y + (p.y - f.y) * e) }]; })));
      if (k < 1) requestAnimationFrame(step);
      else {
        animating.current = false;
        store.setEdges(store.doc.edges.map((e2) => (ids.has(e2.fromNode) && ids.has(e2.toNode) ? { ...e2, fromSide: 'right' as Side, toSide: 'left' as Side } : e2)));
      }
    };
    requestAnimationFrame(step);
    // keep the arranged tree in view
    const target = bounds([...pos].map(([id, p]) => ({ x: p.x, y: p.y, width: store.node(id)!.width, height: store.node(id)!.height })));
    if (target) { const v = vp.current; const { w, h } = sizeRef.current; const l = target.x * v.z + v.x, r = (target.x + target.width) * v.z + v.x, tp = target.y * v.z + v.y, b = (target.y + target.height) * v.z + v.y; if (l < 0 || tp < 0 || r > w || b > h) fitRect(bounds([...store.doc.nodes.filter((n) => ids.has(n.id) && !pos.has(n.id)), ...[...pos].map(([id, p]) => ({ x: p.x, y: p.y, width: store.node(id)!.width, height: store.node(id)!.height }))]), true, v.z > 1 ? 1 : v.z); }
  };
  const selectNode = (id: string | null | undefined, additive = false) => { if (!id) return; store.select([id], additive); const n = store.node(id); if (n) ensureVisible(n); };

  /* ------------------------------ copy / paste ------------------------------ */
  const selectionPayload = () => {
    const ids = new Set(store.sel);
    for (const id of [...ids]) { const n = store.node(id); if (n?.type === 'group') for (const o of store.doc.nodes) if (o.id !== id && contains(n, o)) ids.add(o.id); }
    const nodes = store.doc.nodes.filter((n) => ids.has(n.id));
    const edges = store.doc.edges.filter((e) => ids.has(e.fromNode) && ids.has(e.toNode));
    return { nodes, edges };
  };
  const doCopy = () => { if (!store.sel.size) return false; const p = selectionPayload(); clip.current = p; return JSON.stringify(p); };
  const pasteData = (data: { nodes: CNode[]; edges: CEdge[] }, at?: Pt) => {
    if (readOnly.current || !data.nodes.length) return;
    const b = bounds(data.nodes)!;
    const target = at ?? { x: b.x + 40, y: b.y + 40 };
    const dx = at ? target.x - b.width / 2 - b.x : 40, dy = at ? target.y - b.height / 2 - b.y : 40;
    const used = new Set(store.doc.nodes.map((n) => n.id)); const map = new Map<string, string>();
    const nodes = data.nodes.map((n) => { let id = store.newNodeId(); while (used.has(id)) id = store.newNodeId(); used.add(id); map.set(n.id, id); return { ...n, id, x: snapV(n.x + dx), y: snapV(n.y + dy) }; });
    const eused = new Set(store.doc.edges.map((e) => e.id));
    const edges = data.edges.filter((e) => map.has(e.fromNode) && map.has(e.toNode)).map((e) => { let id = store.newEdgeId(); while (eused.has(id)) id = store.newEdgeId(); eused.add(id); return { ...e, id, fromNode: map.get(e.fromNode)!, toNode: map.get(e.toNode)! }; });
    store.checkpoint();
    store.addNodes(nodes); store.addEdges(edges);
    store.select(nodes.map((n) => n.id));
  };
  const duplicate = () => { if (!store.sel.size) return; pasteData(selectionPayload()); };
  const uploadAndAdd = async (files: File[], at: Pt) => {
    let i = 0;
    for (const f of files) {
      try { const p = await vault.upload(f, { dir: vault.attachmentDirFor(path) }); addFileNode(p, at.x, at.y, i * 30); i++; } catch (e) { workspace.notice('Upload failed: ' + (e as Error).message); }
    }
  };
  useEffect(() => {
    const inCanvas = () => !!surfRef.current && (document.activeElement === surfRef.current) && !store.editing;
    const onCopy = (e: ClipboardEvent) => { if (!inCanvas()) return; const s = doCopy(); if (s) { e.clipboardData?.setData('text/plain', s); e.preventDefault(); } };
    const onCut = (e: ClipboardEvent) => { if (!inCanvas()) return; const s = doCopy(); if (s) { e.clipboardData?.setData('text/plain', s); e.preventDefault(); deleteSelection(); } };
    const onPaste = (e: ClipboardEvent) => {
      if (!inCanvas() || readOnly.current) return;
      pasteSeen.current = true;
      e.preventDefault();
      const at = lastWorld.current ?? viewCenterWorld();
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length) { void uploadAndAdd(files, at); return; }
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (text) {
        try { const j = JSON.parse(text) as { nodes?: CNode[]; edges?: CEdge[] }; if (j && Array.isArray(j.nodes)) { const d = parseCanvas(text); if (d) { pasteData({ nodes: d.nodes, edges: d.edges }, lastWorld.current ?? undefined); return; } } } catch { /* plain text */ }
        if (/^https?:\/\/\S+$/i.test(text.trim())) { addLinkNode(text.trim(), at.x, at.y); return; }
        const w = DEFAULT_TEXT_SIZE.width; const lines = Math.max(1, text.split('\n').length);
        addNode({ type: 'text', text, x: snapV(at.x - w / 2), y: snapV(at.y - 30), width: w, height: Math.min(600, Math.max(60, 28 + lines * 24)) });
      } else if (clip.current) pasteData(clip.current, lastWorld.current ?? undefined);
    };
    document.addEventListener('copy', onCopy); document.addEventListener('cut', onCut); document.addEventListener('paste', onPaste);
    return () => { document.removeEventListener('copy', onCopy); document.removeEventListener('cut', onCut); document.removeEventListener('paste', onPaste); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);

  /* ------------------------------ menus ------------------------------ */
  const colorMenu = (apply: (c: string | undefined) => void): MenuItem[] => [
    { title: 'No color', icon: 'x', onClick: () => apply(undefined) },
    ...['Red', 'Orange', 'Yellow', 'Green', 'Cyan', 'Purple'].map((t, i) => ({ title: t, icon: 'circle', onClick: () => apply(String(i + 1)) })),
  ];
  const showCanvasMenu = (cx: number, cy: number) => {
    const w = toWorld(cx, cy);
    const items: MenuItem[] = [
      { title: 'Add text card here', icon: 'file-text', onClick: () => addTextAt(w.x, w.y) },
      { title: 'Add note from vault...', icon: 'file-plus', onClick: () => pickNote(w) },
      { title: 'Add web link...', icon: 'globe', onClick: () => askLink(w) },
      { title: 'Add group', icon: 'square-dashed', onClick: () => addGroupAt(w.x, w.y) },
      { separator: true, title: '' },
      { title: 'Paste', icon: 'clipboard-paste', disabled: !clip.current, onClick: () => { if (clip.current) pasteData(clip.current, w); } },
      { title: 'Select all', icon: 'check', onClick: () => store.select(store.doc.nodes.map((n) => n.id)) },
      { separator: true, title: '' },
      { title: 'Auto-layout mindmap', icon: 'sparkles', onClick: runAutoLayout },
      { title: 'Zoom to fit', icon: 'maximize-2', onClick: () => zoomToFit() },
      { title: 'Snap to grid', icon: 'grid-3x3', checked: snapRef.current, onClick: toggleSnap },
      { title: 'Minimap', icon: 'map', checked: minimap, onClick: toggleMinimap },
    ];
    workspace.showMenu(items, { x: cx, y: cy });
  };
  const showNodeMenu = (id: string, cx: number, cy: number) => {
    const n = store.node(id); if (!n) return;
    const multi = store.sel.size > 1;
    const hasKids = (tree.kids.get(id)?.length ?? 0) > 0;
    const items: MenuItem[] = [];
    if (!multi && (n.type === 'text' || n.type === 'group')) items.push({ title: n.type === 'group' ? 'Edit label' : 'Edit', icon: 'pencil', onClick: () => startEdit(id) });
    if (!multi && n.type === 'file' && n.file) items.push({ title: 'Open note', icon: 'external-link', onClick: () => workspace.openFile(n.file!, { newTab: true }) });
    if (!multi && n.type === 'link' && n.url) items.push({ title: 'Open link', icon: 'external-link', onClick: () => window.open(n.url, '_blank', 'noopener') },
      { title: 'Edit URL...', icon: 'pencil', onClick: () => promptModal({ title: 'Edit link', value: n.url, cta: 'Save', onSubmit: (v) => { store.checkpoint(); store.patchNode(id, { url: normUrl(v) }); } }) });
    if (!multi && n.type !== 'group') items.push({ title: 'Add child', icon: 'corner-down-right', onClick: () => addChild(id) }, { title: 'Add sibling', icon: 'list-plus', onClick: () => addSibling(id) });
    if (!multi && hasKids) items.push({ title: n.collapsed ? 'Expand branch' : 'Collapse branch', icon: n.collapsed ? 'chevrons-up-down' : 'chevrons-down-up', onClick: () => toggleCollapse(id) });
    if (items.length) items.push({ separator: true, title: '' });
    items.push({ title: 'Color', icon: 'palette', submenu: colorMenu(setColor) });
    if (n.type === 'text') items.push({ title: 'Fit height to text', icon: 'maximize-2', onClick: () => fitText(id) });
    items.push({ title: 'Create group around', icon: 'square-dashed', onClick: () => addGroupAt(0, 0) },
      { title: 'Auto-layout branch', icon: 'sparkles', disabled: !hasKids && !multi, onClick: runAutoLayout },
      { separator: true, title: '' },
      { title: 'Copy', icon: 'copy', onClick: () => { const s = doCopy(); if (s) void navigator.clipboard?.writeText(s).catch(() => undefined); } },
      { title: 'Duplicate', icon: 'files', onClick: duplicate },
      { separator: true, title: '' },
      { title: 'Delete', icon: 'trash-2', danger: true, onClick: () => deleteSelection() });
    if (hasKids) items.push({ title: 'Delete with branch', icon: 'trash-2', danger: true, onClick: () => deleteSelection(true) });
    workspace.showMenu(items, { x: cx, y: cy });
  };
  const cycleDirection = (id: string) => {
    const e = store.doc.edges.find((x) => x.id === id); if (!e) return;
    const f = e.fromEnd ?? 'none', t = e.toEnd ?? 'arrow';
    const next = f === 'none' && t === 'arrow' ? { fromEnd: 'arrow', toEnd: 'arrow' } : f === 'arrow' && t === 'arrow' ? { fromEnd: 'arrow', toEnd: 'none' } : f === 'arrow' ? { fromEnd: 'none', toEnd: 'none' } : { fromEnd: 'none', toEnd: 'arrow' };
    store.checkpoint(); store.patchEdge(id, next as Partial<CEdge>);
  };
  const showEdgeMenu = (id: string, cx: number, cy: number) => {
    store.selectEdge(id);
    workspace.showMenu([
      { title: 'Edit label', icon: 'pencil', onClick: () => store.setEditingEdge(id) },
      { title: 'Change direction', icon: 'arrow-left-right', onClick: () => cycleDirection(id) },
      { title: 'Color', icon: 'palette', submenu: colorMenu((c) => { store.checkpoint(); store.patchEdge(id, { color: c }); }) },
      { separator: true, title: '' },
      { title: 'Delete edge', icon: 'trash-2', danger: true, onClick: () => { store.checkpoint(); store.removeEdges(new Set([id])); } },
    ], { x: cx, y: cy });
  };
  const fitText = (id: string) => {
    const el = surfRef.current?.querySelector<HTMLElement>(`[data-node-id="${id}"] .canvas-node-content`);
    const inner = el?.firstElementChild as HTMLElement | null; if (!el || !inner) return;
    const h = Math.ceil(inner.scrollHeight / vp.current.z * vp.current.z) + 24;
    store.checkpoint(); store.patchNode(id, { height: Math.max(MIN_NODE.height, h) });
  };
  function toggleSnap() { const v = !snapRef.current; setSnapState(v); lsSet(LS_SNAP, v ? '1' : '0'); }
  function toggleMinimap() { const v = !minimap; setMinimapState(v); lsSet(LS_MAP, v ? '1' : '0'); }
  const openHelp = () => workspace.openModal(() => <HelpBody />, { title: 'Canvas shortcuts', className: 'mod-canvas-help' });

  /* ------------------------------ hit testing ------------------------------ */
  const nodeAt = (w: Pt, ignore?: string): CNode | null => {
    const ns = store.doc.nodes;
    for (let i = ns.length - 1; i >= 0; i--) {
      const n = ns[i];
      if (n.type === 'group' || n.id === ignore || hidden.has(n.id)) continue;
      if (w.x >= n.x && w.x <= n.x + n.width && w.y >= n.y && w.y <= n.y + n.height) return n;
    }
    return null;
  };

  /* ------------------------------ pointer gestures ------------------------------ */
  const cancelLongPress = () => { window.clearTimeout(longPress.current); longPress.current = 0; };
  const capture = (e: React.PointerEvent) => { try { surfRef.current?.setPointerCapture(e.pointerId); } catch { /* ignore */ } };
  const beginPinch = () => {
    const pts = [...pointers.current.values()]; if (pts.length < 2) return;
    cancelLongPress();
    const r = surfRect(); const [a, b] = pts;
    const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top; const v = vp.current;
    gesture.current = { t: 'pinch', z0: v.z, d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, wx: (mx - v.x) / v.z, wy: (my - v.y) / v.z };
    setOv({});
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const tgt = e.target as HTMLElement;
    if (tgt.closest('[data-canvas-editor]')) return;
    if (e.pointerType === 'mouse' && e.button === 2) return;
    surfRef.current?.focus({ preventScroll: true });
    if (popup) setPopup(null);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cancelLongPress();
    if (e.pointerType !== 'mouse' && pointers.current.size === 2) { capture(e); beginPinch(); return; }
    if (pointers.current.size > 1) return;
    const w = toWorld(e.clientX, e.clientY); lastWorld.current = w;
    const mouse = e.pointerType === 'mouse';
    const nodeEl = tgt.closest<HTMLElement>('[data-node-id]');
    const nid = nodeEl?.dataset.nodeId ?? null;

    if (e.button === 1 || (e.button === 0 && space.current)) {
      e.preventDefault(); capture(e);
      gesture.current = { t: 'pan', sx: e.clientX, sy: e.clientY, ox: vp.current.x, oy: vp.current.y, moved: false, id: e.pointerId, pointerType: e.pointerType };
      return;
    }
    // tap-to-connect mode (touch friendly)
    if (connectRef.current) {
      const target = nid && store.node(nid)?.type !== 'group' ? nid : null;
      const from = connectRef.current; setConnectFrom(null);
      if (target && target !== from) { const a = store.node(from)!, b = store.node(target)!; connect(a, nearestSide(a, b.x + b.width / 2, b.y + b.height / 2), b, nearestSide(b, a.x + a.width / 2, a.y + a.height / 2)); }
      return;
    }
    if (tgt.closest('[data-collapse]') && nid) { toggleCollapse(nid); e.stopPropagation(); return; }
    const urlBtn = tgt.closest<HTMLElement>('[data-open-url]');
    if (urlBtn) { const n = store.node(urlBtn.dataset.openUrl!); if (n?.url && /^https?:/i.test(n.url)) window.open(n.url, '_blank', 'noopener'); return; }
    const handle = tgt.closest<HTMLElement>('[data-handle]');
    if (handle && nid) {
      capture(e); store.select([nid]);
      gesture.current = { t: 'connect', id: e.pointerId, from: nid, side: handle.dataset.handle as Side, moved: false };
      setOv({ connect: { from: nid, side: handle.dataset.handle as Side, to: w, target: null } });
      return;
    }
    const rz = tgt.closest<HTMLElement>('[data-resize]');
    if (rz && nid) {
      const n = store.node(nid)!; capture(e);
      gesture.current = { t: 'resize', id: e.pointerId, nid, dir: rz.dataset.resize!, orig: { x: n.x, y: n.y, width: n.width, height: n.height }, start: w, moved: false };
      return;
    }
    if (nid) {
      const n = store.node(nid); if (!n) return;
      // interact with embedded content (pdf scroll, media controls, links) of an already focused card
      if (store.sel.size === 1 && store.sel.has(nid) && tgt.closest('.canvas-node-pdf, audio, video, .canvas-node-markdown a, .canvas-node-markdown input, .canvas-node-markdown summary, .canvas-node-markdown .callout-title')) { return; }
      const additive = e.shiftKey || e.ctrlKey || e.metaKey;
      const wasSel = store.sel.has(nid);
      if (additive) store.toggle(nid); else if (!wasSel) store.select([nid]);
      if (!store.sel.has(nid)) { gesture.current = null; return; }
      const ids = new Set(store.sel);
      for (const id of [...ids]) { const g = store.node(id); if (g?.type === 'group') for (const o of store.doc.nodes) if (o.id !== id && contains(g, o)) ids.add(o.id); }
      const orig = new Map<string, Pt>(); for (const id of ids) { const o = store.node(id); if (o) orig.set(id, { x: o.x, y: o.y }); }
      gesture.current = { t: 'node', id: e.pointerId, nid, start: w, startClient: { x: e.clientX, y: e.clientY }, orig, moved: false, shift: additive, wasSel, pointerType: e.pointerType };
      if (!mouse) startLongPress(e.clientX, e.clientY, () => showNodeMenu(nid, e.clientX, e.clientY));
      return;
    }
    const edgeEl = tgt.closest<SVGElement>('[data-edge-id]');
    if (edgeEl) { store.selectEdge(edgeEl.getAttribute('data-edge-id')); gesture.current = null; if (!mouse) startLongPress(e.clientX, e.clientY, () => showEdgeMenu(edgeEl.getAttribute('data-edge-id')!, e.clientX, e.clientY)); return; }
    // empty space
    if (mouse) {
      const r = surfRect();
      gesture.current = { t: 'marquee', id: e.pointerId, sx: e.clientX - r.left, sy: e.clientY - r.top, base: new Set(e.shiftKey ? store.sel : []), add: e.shiftKey, moved: false, pointerType: e.pointerType };
    } else {
      gesture.current = { t: 'pan', sx: e.clientX, sy: e.clientY, ox: vp.current.x, oy: vp.current.y, moved: false, tap: true, id: e.pointerId, pointerType: e.pointerType };
      startLongPress(e.clientX, e.clientY, () => showCanvasMenu(e.clientX, e.clientY));
    }
  };
  const startLongPress = (cx: number, cy: number, fn: () => void) => {
    longPress.current = window.setTimeout(() => {
      longPress.current = 0;
      const g = gesture.current;
      if (g && 'moved' in g && g.moved) return;
      gesture.current = null; pointers.current.clear(); fn();
    }, 520);
    void cx; void cy;
  };
  const connect = (a: CNode, as: Side, b: CNode, bs: Side) => {
    if (a.id === b.id) return;
    store.checkpoint();
    const edge: CEdge = { id: store.newEdgeId(), fromNode: a.id, fromSide: as, toNode: b.id, toSide: bs, toEnd: 'arrow', ...(a.color ? { color: a.color } : {}) };
    store.addEdges([edge]); store.selectEdge(edge.id);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const w = toWorld(e.clientX, e.clientY); lastWorld.current = w;
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current; if (!g) return;
    if (g.t === 'pinch') {
      const pts = [...pointers.current.values()]; if (pts.length < 2) return;
      const [a, b] = pts; const r = surfRect();
      const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top; const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const z = clamp(g.z0 * d / g.d0, MIN_Z, MAX_Z);
      setVp({ x: mx - g.wx * z, y: my - g.wy * z, z });
      return;
    }
    if (e.pointerId !== g.id) return;
    if (g.t === 'pan') {
      const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
      if (!g.moved && Math.hypot(dx, dy) < 6) return;
      if (!g.moved) { g.moved = true; cancelLongPress(); capture(e); }
      setVp({ x: g.ox + dx, y: g.oy + dy, z: vp.current.z });
    } else if (g.t === 'node') {
      const thr = g.pointerType === 'mouse' ? 3 : 8;
      if (!g.moved) { if (Math.hypot(e.clientX - g.startClient.x, e.clientY - g.startClient.y) < thr) return; g.moved = true; cancelLongPress(); capture(e); store.checkpoint(); }
      let dx = w.x - g.start.x, dy = w.y - g.start.y;
      const origRects = [...g.orig].flatMap(([id, p]) => { const n = store.node(id); return n ? [{ x: p.x, y: p.y, width: n.width, height: n.height }] : []; });
      const bb = bounds(origRects); if (!bb) return;
      let guides: Guide[] = [];
      if (!e.altKey) {
        if (snapRef.current) { dx = Math.round((bb.x + dx) / GRID) * GRID - bb.x; dy = Math.round((bb.y + dy) / GRID) * GRID - bb.y; }
        else { const r = alignGuides(bb, dx, dy, new Set(g.orig.keys())); dx = r.dx; dy = r.dy; guides = r.guides; }
      }
      const patches = new Map<string, Partial<CNode>>();
      for (const [id, p] of g.orig) patches.set(id, { x: p.x + dx, y: p.y + dy });
      store.patchNodes(patches);
      setOv(guides.length ? { guides } : {});
    } else if (g.t === 'resize') {
      if (!g.moved) { g.moved = true; store.checkpoint(); }
      let dx = w.x - g.start.x, dy = w.y - g.start.y; const o = g.orig; const d = g.dir;
      let { x, y, width, height } = o;
      if (d.includes('e')) { width = Math.max(MIN_NODE.width, snapV(o.x + o.width + dx) - o.x); }
      if (d.includes('s')) { height = Math.max(MIN_NODE.height, snapV(o.y + o.height + dy) - o.y); }
      if (d.includes('w')) { const nx = Math.min(snapV(o.x + dx), o.x + o.width - MIN_NODE.width); x = nx; width = o.x + o.width - nx; }
      if (d.includes('n')) { const ny = Math.min(snapV(o.y + dy), o.y + o.height - MIN_NODE.height); y = ny; height = o.y + o.height - ny; }
      dx = 0; dy = 0;
      store.patchNode(g.nid, { x, y, width, height });
    } else if (g.t === 'marquee') {
      const r = surfRect(); const cx = e.clientX - r.left, cy = e.clientY - r.top;
      if (!g.moved) { if (Math.hypot(cx - g.sx, cy - g.sy) < 4) return; g.moved = true; capture(e); }
      const sx = Math.min(g.sx, cx), sy = Math.min(g.sy, cy), sw = Math.abs(cx - g.sx), sh = Math.abs(cy - g.sy);
      const v = vp.current; const wr: Rect = { x: (sx - v.x) / v.z, y: (sy - v.y) / v.z, width: sw / v.z, height: sh / v.z };
      const ids = store.doc.nodes.filter((n) => !hidden.has(n.id) && (n.type === 'group' ? contains(wr, n) : intersects(wr, n))).map((n) => n.id);
      const next = new Set(g.base); for (const id of ids) next.add(id);
      store.sel = next; store.selEdge = null; store.emit();
      setOv({ marquee: { x: sx, y: sy, w: sw, h: sh } });
    } else if (g.t === 'connect') {
      g.moved = true;
      const t = nodeAt(w, g.from);
      setOv({ connect: { from: g.from, side: g.side, to: w, target: t?.id ?? null } });
    }
  };

  const alignGuides = (bb: Rect, dx: number, dy: number, moving: Set<string>): { dx: number; dy: number; guides: Guide[] } => {
    const th = 6 / vp.current.z;
    const v = vp.current; const { w, h } = sizeRef.current;
    const view: Rect = { x: -v.x / v.z - 300, y: -v.y / v.z - 300, width: w / v.z + 600, height: h / v.z + 600 };
    const others = store.doc.nodes.filter((n) => !moving.has(n.id) && !hidden.has(n.id) && intersects(view, n));
    const mx = [bb.x + dx, bb.x + dx + bb.width / 2, bb.x + dx + bb.width], my = [bb.y + dy, bb.y + dy + bb.height / 2, bb.y + dy + bb.height];
    let bestX = Infinity, bestY = Infinity;
    for (const o of others) {
      for (const ox of [o.x, o.x + o.width / 2, o.x + o.width]) for (const m of mx) { const d = ox - m; if (Math.abs(d) < Math.abs(bestX) && Math.abs(d) <= th) bestX = d; }
      for (const oy of [o.y, o.y + o.height / 2, o.y + o.height]) for (const m of my) { const d = oy - m; if (Math.abs(d) < Math.abs(bestY) && Math.abs(d) <= th) bestY = d; }
    }
    const sdx = isFinite(bestX) ? dx + bestX : dx, sdy = isFinite(bestY) ? dy + bestY : dy;
    const guides: Guide[] = [];
    const fx = [bb.x + sdx, bb.x + sdx + bb.width / 2, bb.x + sdx + bb.width], fy = [bb.y + sdy, bb.y + sdy + bb.height / 2, bb.y + sdy + bb.height];
    const top = bb.y + sdy, bot = bb.y + sdy + bb.height, left = bb.x + sdx, right = bb.x + sdx + bb.width;
    for (const o of others) {
      if (isFinite(bestX)) for (const ox of [o.x, o.x + o.width / 2, o.x + o.width]) if (fx.some((m) => Math.abs(m - ox) < 0.5)) guides.push({ x1: ox, x2: ox, y1: Math.min(top, o.y) - 10, y2: Math.max(bot, o.y + o.height) + 10 });
      if (isFinite(bestY)) for (const oy of [o.y, o.y + o.height / 2, o.y + o.height]) if (fy.some((m) => Math.abs(m - oy) < 0.5)) guides.push({ y1: oy, y2: oy, x1: Math.min(left, o.x) - 10, x2: Math.max(right, o.x + o.width) + 10 });
    }
    return { dx: sdx, dy: sdy, guides: guides.slice(0, 12) };
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    cancelLongPress();
    const g = gesture.current;
    try { surfRef.current?.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (!g) return;
    if (g.t === 'pinch') { if (pointers.current.size < 2) gesture.current = null; return; }
    if (e.pointerId !== g.id) return;
    gesture.current = null;
    const w = toWorld(e.clientX, e.clientY);
    if (g.t === 'pan') {
      if (!g.moved && g.tap) { handleTap(e, null, w); }
    } else if (g.t === 'node') {
      if (!g.moved) {
        if (!g.shift && store.sel.size > 1 && g.wasSel) store.select([g.nid]);
        handleTap(e, g.nid, w);
      } else setOv({});
    } else if (g.t === 'resize') {
      // grow-only auto sizing isn't applied on manual resize
    } else if (g.t === 'marquee') {
      if (!g.moved) { if (!g.add) { store.clearSelection(); } handleTap(e, null, w); } else setOv({});
    } else if (g.t === 'connect') {
      const ov = overlayRef.current.connect; setOv({});
      const a = store.node(g.from); if (!a) return;
      if (!g.moved) return;
      const target = ov?.target ? store.node(ov.target) : null;
      if (target) connect(a, g.side, target, nearestSide(target, w.x, w.y));
      else {
        // drop on empty space: create a connected card there
        const nw = DEFAULT_TEXT_SIZE.width, nh = DEFAULT_TEXT_SIZE.height;
        const opp = oppositeOf(g.side);
        const pos = { x: w.x - (opp === 'left' ? 0 : opp === 'right' ? nw : nw / 2), y: w.y - (opp === 'top' ? 0 : opp === 'bottom' ? nh : nh / 2) };
        const node: CNode = { id: store.newNodeId(), type: 'text', text: '', x: snapV(pos.x), y: snapV(pos.y), width: nw, height: nh, ...(a.color ? { color: a.color } : {}) };
        store.checkpoint();
        store.addNodes([node]);
        store.addEdges([{ id: store.newEdgeId(), fromNode: a.id, fromSide: g.side, toNode: node.id, toSide: opp, toEnd: 'arrow', ...(a.color ? { color: a.color } : {}) }]);
        startEdit(node.id, true);
      }
    }
  };
  const oppositeOf = (s: Side): Side => (s === 'left' ? 'right' : s === 'right' ? 'left' : s === 'top' ? 'bottom' : 'top');
  const onPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId); cancelLongPress();
    if (!pointers.current.size) { gesture.current = null; setOv({}); }
  };

  /** tap = click without movement; two taps in a row = double tap (own detection so it works with touch and pointer capture) */
  const handleTap = (e: React.PointerEvent, nid: string | null, w: Pt) => {
    const now = performance.now(); const lt = lastTap.current;
    if (lt && now - lt.t < 380 && Math.hypot(lt.x - e.clientX, lt.y - e.clientY) < 14 && lt.nid === nid) {
      lastTap.current = null;
      if (nid) {
        const n = store.node(nid); if (!n) return;
        if (n.type === 'text' || n.type === 'group') startEdit(nid);
        else if (n.type === 'file' && n.file) workspace.openFile(n.file, { newTab: true });
        else if (n.type === 'link' && n.url && /^https?:/i.test(n.url)) window.open(n.url, '_blank', 'noopener');
      } else addTextAt(w.x, w.y);
      return;
    }
    lastTap.current = { t: now, x: e.clientX, y: e.clientY, nid };
  };

  const onDoubleClickEdge = (id: string) => store.setEditingEdge(id);

  const onContextMenu = (e: React.MouseEvent) => {
    const tgt = e.target as HTMLElement;
    if (tgt.closest('[data-canvas-editor]')) return;
    e.preventDefault();
    cancelLongPress(); gesture.current = null; setOv({});
    const nodeEl = tgt.closest<HTMLElement>('[data-node-id]');
    const edgeEl = tgt.closest<SVGElement>('[data-edge-id]');
    if (nodeEl) { const id = nodeEl.dataset.nodeId!; if (!store.sel.has(id)) store.select([id]); showNodeMenu(id, e.clientX, e.clientY); }
    else if (edgeEl) showEdgeMenu(edgeEl.getAttribute('data-edge-id')!, e.clientX, e.clientY);
    else showCanvasMenu(e.clientX, e.clientY);
  };

  // wheel: zoom (mouse wheel / ctrl+pinch) or pan (trackpad two-finger scroll)
  useEffect(() => {
    const el = surfRef.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('textarea, input, .canvas-node.is-focused .canvas-node-pdf')) return;
      e.preventDefault();
      cancelAnimationFrame(vpAnim.current);
      const r = el.getBoundingClientRect(); const sx = e.clientX - r.left, sy = e.clientY - r.top; const v = vp.current;
      let dx = e.deltaX, dy = e.deltaY;
      if (e.deltaMode === 1) { dx *= 32; dy *= 32; } else if (e.deltaMode === 2) { dx *= r.width; dy *= r.height; }
      const mouseWheel = e.deltaMode !== 0 || (dx === 0 && Math.abs(dy) >= 50 && Number.isInteger(dy));
      if (e.ctrlKey || e.metaKey) zoomAt(sx, sy, v.z * Math.exp(-dy * 0.01));
      else if (mouseWheel && !e.shiftKey) zoomAt(sx, sy, v.z * Math.exp(-Math.sign(dy) * Math.min(Math.abs(dy), 120) * 0.0016));
      else if (e.shiftKey && dx === 0) setVp({ x: v.x - dy, y: v.y, z: v.z });
      else setVp({ x: v.x - dx, y: v.y - dy, z: v.z });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, error]);

  /* ------------------------------ drag & drop from explorer / OS ------------------------------ */
  const onDragOver = (e: React.DragEvent) => {
    const t = e.dataTransfer.types;
    if (t.includes(DRAG_TYPE) || t.includes('Files') || t.includes('text/uri-list')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; }
  };
  const onDrop = (e: React.DragEvent) => {
    if (readOnly.current) return;
    e.stopPropagation();
    const w = toWorld(e.clientX, e.clientY);
    const p = e.dataTransfer.getData(DRAG_TYPE);
    if (p) { e.preventDefault(); if (!vault.isFolder(p)) { if (p !== path) addFileNode(p, w.x, w.y); } return; }
    const files = [...e.dataTransfer.files];
    if (files.length) { e.preventDefault(); void uploadAndAdd(files, w); return; }
    const uri = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    if (/^https?:\/\/\S+$/i.test(uri.trim())) { e.preventDefault(); addLinkNode(uri.trim(), w.x, w.y); }
  };

  /* ------------------------------ keyboard ------------------------------ */
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-canvas-editor]') || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return;
    if (e.nativeEvent.isComposing) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key;
    const one = store.sel.size === 1 ? store.node([...store.sel][0]) : undefined;
    if (key === ' ' && !mod) { e.preventDefault(); if (!space.current) { space.current = true; surfRef.current?.classList.add('is-space'); } return; }
    if (mod && !e.altKey) {
      const k = key.toLowerCase();
      if (k === 'z') { e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo(); return; }
      if (k === 'y') { e.preventDefault(); store.redo(); return; }
      if (k === 'a') { e.preventDefault(); store.select(store.doc.nodes.filter((n) => !hidden.has(n.id)).map((n) => n.id)); return; }
      if (k === 'd') { e.preventDefault(); duplicate(); return; }
      if (k === 'c' || k === 'x') { doCopy(); return; }                       // native copy/cut event writes the clipboard
      if (k === 'v') {                                                        // native paste event normally; fall back to the internal clipboard
        pasteSeen.current = false;
        window.setTimeout(() => { if (!pasteSeen.current && clip.current && document.activeElement === surfRef.current && !store.editing) pasteData(clip.current, lastWorld.current ?? undefined); }, 120);
        return;
      }
      if (key === '0') { e.preventDefault(); zoomToFit(); return; }
      if (key === '=' || key === '+') { e.preventDefault(); const r = surfRect(); zoomAt(r.width / 2, r.height / 2, vp.current.z * 1.25); return; }
      if (key === '-') { e.preventDefault(); const r = surfRect(); zoomAt(r.width / 2, r.height / 2, vp.current.z / 1.25); return; }
      if (key === '.') { e.preventDefault(); toggleCollapse(); return; }
      return;
    }
    if (e.altKey) return;
    switch (key) {
      case 'Tab': e.preventDefault(); if (e.shiftKey) { if (one) selectNode(parentIdOf(store.doc, one.id)); } else addChild(); return;
      case 'Enter': e.preventDefault(); if (!one) return; if (e.shiftKey || !parentIdOf(store.doc, one.id)) { if (one.type === 'text' || one.type === 'group') startEdit(one.id); else if (one.type === 'file' && one.file) workspace.openFile(one.file, { newTab: true }); } else addSibling(); return;
      case 'F2': e.preventDefault(); if (one) startEdit(one.id); return;
      case 'Backspace': case 'Delete': {
        e.preventDefault();
        if (key === 'Backspace' && one && one.type === 'text' && !(one.text ?? '').trim() && parentIdOf(store.doc, one.id) && !(tree.kids.get(one.id)?.length)) { selectAfterDelete(one.id); return; }
        deleteSelection(e.shiftKey); return;
      }
      case 'Escape': if (connectRef.current) setConnectFrom(null); else { store.clearSelection(); setPopup(null); } return;
      case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown': {
        e.preventDefault();
        if (e.shiftKey && store.sel.size) { const d = key === 'ArrowLeft' ? [-GRID, 0] : key === 'ArrowRight' ? [GRID, 0] : key === 'ArrowUp' ? [0, -GRID] : [0, GRID]; store.checkpoint(); store.patchNodes(new Map([...store.sel].map((id) => { const n = store.node(id)!; return [id, { x: n.x + d[0], y: n.y + d[1] }]; }))); return; }
        navigate(key); return;
      }
      case '=': case '+': { const r = surfRect(); zoomAt(r.width / 2, r.height / 2, vp.current.z * 1.25); return; }
      case '-': { const r = surfRect(); zoomAt(r.width / 2, r.height / 2, vp.current.z / 1.25); return; }
      case '0': zoomToFit(); return;
      case '1': zoomToSelection(); return;
    }
  };
  const selectAfterDelete = (id: string) => { const p = parentIdOf(store.doc, id); store.checkpoint(); store.removeNodes(new Set([id])); if (p && store.node(p)) store.select([p]); };
  const onKeyUp = (e: React.KeyboardEvent) => { if (e.key === ' ') { space.current = false; surfRef.current?.classList.remove('is-space'); } };
  const navigate = (key: string) => {
    const cur = [...store.sel][0];
    if (!cur) { const first = store.doc.nodes.find((n) => n.type !== 'group' && !hidden.has(n.id)); if (first) selectNode(first.id); return; }
    const d = store.doc;
    const dir = key === 'ArrowLeft' ? 'left' : key === 'ArrowRight' ? 'right' : key === 'ArrowUp' ? 'up' : 'down';
    let next: string | null = null;
    if (dir === 'left') next = parentIdOf(d, cur);
    else if (dir === 'right') next = childrenOf(d, cur).find((c) => !hidden.has(c)) ?? null;
    else { const sibs = siblingsOf(d, cur); const i = sibs.indexOf(cur); if (i >= 0) next = sibs[i + (dir === 'down' ? 1 : -1)] ?? null; }
    if (!next || hidden.has(next)) next = spatialNeighbor({ ...d, nodes: d.nodes.filter((n) => !hidden.has(n.id)) }, cur, dir);
    selectNode(next);
  };

  useEffect(() => {
    const up = () => { space.current = false; surfRef.current?.classList.remove('is-space'); };
    window.addEventListener('blur', up); return () => window.removeEventListener('blur', up);
  }, []);

  // after an edit ends keep keyboard focus on the canvas
  useEffect(() => {
    if (!store.editing && loaded) { const a = document.activeElement; if (!a || a === document.body || a === surfRef.current || !wrapRef.current?.contains(a)) { if (wrapRef.current?.closest('.workspace-leaf.mod-active, .workspace-leaf-content') && a !== surfRef.current && (!a || a === document.body)) surfRef.current?.focus({ preventScroll: true }); } }
  });

  /* ------------------------------ edit callbacks ------------------------------ */
  const onText = useCallback((id: string, text: string) => {
    if (!cpDone.current) { store.checkpoint(); cpDone.current = true; }
    if (text.trim()) fresh.current.delete(id);
    store.patchNode(id, { text });
  }, [store]);
  const onGrow = useCallback((id: string, h: number) => { store.patchNode(id, { height: Math.ceil(h) }); }, [store]);
  const onLabel = useCallback((id: string, label: string) => { if (!cpDone.current) { store.checkpoint(); cpDone.current = true; } store.patchNode(id, { label: label || undefined }); }, [store]);
  const onFinish = useCallback((id: string, how: 'blur' | 'escape' | 'child' | 'sibling' | 'parent' | 'backspace') => {
    if (store.editing !== id) return;
    const n = store.node(id);
    const empty = !!n && n.type === 'text' && !(n.text ?? '').trim();
    const isFresh = fresh.current.has(id);
    store.setEditing(null);
    cpDone.current = false;
    const hasKids = childrenOf(store.doc, id).length > 0;
    if (n && isFresh && empty && how !== 'child' && how !== 'sibling') {
      // discard an untouched, brand new empty card
      fresh.current.delete(id);
      const p = parentIdOf(store.doc, id);
      if (!hasKids) { store.removeNodes(new Set([id])); if (p && store.node(p)) store.select([p]); surfRef.current?.focus({ preventScroll: true }); return; }
    }
    fresh.current.delete(id);
    if (how === 'child') addChild(id);
    else if (how === 'sibling') addSibling(id);
    else if (how === 'parent') { const p = parentIdOf(store.doc, id); store.select([p ?? id]); }
    else if (how === 'backspace') {
      const p = parentIdOf(store.doc, id);
      if (p && !(tree.kids.get(id)?.length)) { store.checkpoint(); store.removeNodes(new Set([id])); store.select([p]); } else store.select([id]);
    } else if (how === 'escape') store.select([id]);
    if (how !== 'blur') surfRef.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, tree]);

  /* ------------------------------ controller for commands ------------------------------ */
  const ctl = useRef<CanvasController>(null as unknown as CanvasController);
  ctl.current = {
    addChild: () => addChild(), addSibling: () => addSibling(), addText: () => { const c = viewCenterWorld(); addTextAt(c.x, c.y); },
    addNote: () => pickNote(), addLink: () => askLink(), addGroup: () => { const c = viewCenterWorld(); addGroupAt(c.x, c.y); },
    autoLayout: runAutoLayout, zoomToFit: () => zoomToFit(), zoomToSelection, toggleSnap, toggleCollapse: () => toggleCollapse(), toggleMinimap,
    selectAll: () => store.select(store.doc.nodes.map((n) => n.id)), undo: () => store.undo(), redo: () => store.redo(), focus: () => surfRef.current?.focus(),
  };
  useEffect(() => {
    const proxy: CanvasController = new Proxy({} as CanvasController, { get: (_t, k) => (ctl.current as unknown as Record<string, unknown>)[k as string] });
    canvasRegistry.set(path, proxy);
    return () => canvasRegistry.set(path, null);
  }, [path]);

  /* ------------------------------ render ------------------------------ */
  const v = vp.current;
  const nodesById = useMemo(() => new Map(doc.nodes.map((n) => [n.id, n])), [doc.nodes]);
  const view: Rect = { x: -v.x / v.z - 120 / v.z, y: -v.y / v.z - 120 / v.z, width: size.w / v.z + 240 / v.z, height: size.h / v.z + 240 / v.z };
  const sel = store.sel;
  const single = sel.size === 1;
  const lowDetail = v.z < 0.22;
  const visible: CNode[] = [];
  for (const n of doc.nodes) {
    if (hidden.has(n.id)) continue;
    if (sel.has(n.id) || store.editing === n.id || intersects(view, n)) visible.push(n);
  }
  const connectTarget = overlay.connect?.target ?? null;

  const edgeEls: React.ReactNode[] = []; const labelEls: React.ReactNode[] = [];
  for (const e of doc.edges) {
    const a = nodesById.get(e.fromNode), b = nodesById.get(e.toNode);
    if (!a || !b || hidden.has(a.id) || hidden.has(b.id)) continue;
    if (!intersects(view, a) && !intersects(view, b) && !intersects(view, bounds([a, b])!)) continue;
    const fs = e.fromSide ?? autoSide(a, b), ts = e.toSide ?? autoSide(b, a);
    const g = edgeGeometry(sidePoint(a, fs), fs, sidePoint(b, ts), ts);
    const cp = colorProps(e.color);
    const selE = store.selEdge === e.id;
    const fromArrow = e.fromEnd === 'arrow', toArrow = (e.toEnd ?? 'arrow') === 'arrow';
    edgeEls.push(
      <g key={e.id} className={'canvas-edge' + (selE ? ' is-focused' : '') + (e.color ? ' is-themed' : '')} data-edge-id={e.id} data-color={cp['data-color']} style={cp.style}>
        <path className="canvas-interaction-path" d={g.d} data-edge-id={e.id} />
        <path className="canvas-display-path" d={g.d} />
        {toArrow && <polygon className="canvas-path-arrow" points={arrowPoints(g.x2, g.y2, g.n2)} />}
        {fromArrow && <polygon className="canvas-path-arrow" points={arrowPoints(g.x1, g.y1, g.n1)} />}
      </g>);
    if (e.label || store.editingEdge === e.id) {
      labelEls.push(
        <div key={e.id} className={'canvas-path-label-wrapper' + (selE ? ' is-focused' : '')} data-edge-id={e.id} data-color={cp['data-color']} style={{ ...cp.style, transform: `translate(${g.mid.x}px, ${g.mid.y}px) translate(-50%, -50%)` }}
          onDoubleClick={() => onDoubleClickEdge(e.id)}>
          {store.editingEdge === e.id ? <EdgeLabelInput value={e.label ?? ''} onDone={(val, cancel) => { store.setEditingEdge(null); if (!cancel && val !== (e.label ?? '')) { store.checkpoint(); store.patchEdge(e.id, { label: val || undefined }); } surfRef.current?.focus({ preventScroll: true }); }} />
            : <div className="canvas-path-label">{e.label}</div>}
        </div>);
    }
  }
  // edge being created / selected edge without label: add label editor position when editing an unlabeled edge handled above

  const conn = overlay.connect; let connPath: string | null = null;
  if (conn) { const a = nodesById.get(conn.from); if (a) { const tn = conn.target ? nodesById.get(conn.target) : null; const ts = tn ? nearestSide(tn, conn.to.x, conn.to.y) : undefined; const end = tn && ts ? sidePoint(tn, ts) : conn.to; connPath = edgeGeometry(sidePoint(a, conn.side), conn.side, end, ts).d; } }

  const selNodes = doc.nodes.filter((n) => sel.has(n.id));
  const selBox = selNodes.length > 1 ? bounds(selNodes) : null;
  const tbNode = selNodes.length && !store.editing && !gesture.current ? bounds(selNodes) : null;
  const selEdgeObj = store.selEdge ? doc.edges.find((e) => e.id === store.selEdge) : undefined;
  let toolbarPos: { left: number; top: number } | null = null;
  if (tbNode) toolbarPos = toolbarPlace(tbNode, v, size);
  else if (selEdgeObj) { const a = nodesById.get(selEdgeObj.fromNode), b = nodesById.get(selEdgeObj.toNode); if (a && b) { const g = edgeGeometry(sidePoint(a, selEdgeObj.fromSide ?? autoSide(a, b)), selEdgeObj.fromSide ?? autoSide(a, b), sidePoint(b, selEdgeObj.toSide ?? autoSide(b, a)), selEdgeObj.toSide ?? autoSide(b, a)); toolbarPos = toolbarPlace({ x: g.mid.x, y: g.mid.y, width: 0, height: 0 }, v, size); } }
  const selColor = selNodes.length ? selNodes[0].color : selEdgeObj?.color;
  const anyKids = selNodes.some((n) => (tree.kids.get(n.id)?.length ?? 0) > 0);

  if (error) {
    return (
      <div className="canvas-wrapper"><div className="canvas-error empty-state"><div className="empty-state-container">
        <div className="empty-state-title">{basename(path)}</div>
        <div className="setting-item-description" style={{ marginBottom: 12 }}>{error}</div>
        <div className="empty-state-action-list"><div className="empty-state-action" onClick={() => workspace.openFile(path, { newTab: true })}>Retry</div></div>
      </div></div></div>
    );
  }

  return (
    <div className={'canvas-wrapper is-themed' + (dev.mobile ? ' is-mobile' : '') + (lowDetail ? ' is-zoomed-out' : '') + (connectFrom ? ' is-connecting' : '')} ref={wrapRef}
      data-path={path}>
      <div ref={surfRef} className="canvas-surface" tabIndex={0} role="application" aria-label={'Canvas ' + basename(path)}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
        onContextMenu={onContextMenu} onKeyDown={onKeyDown} onKeyUp={onKeyUp} onDragOver={onDragOver} onDrop={onDrop}>
        <div className="canvas-dot-grid" style={{ backgroundSize: `${GRID * 2 * v.z}px ${GRID * 2 * v.z}px`, backgroundPosition: `${v.x}px ${v.y}px`, opacity: v.z < 0.35 ? 0 : 1 }} />
        <div ref={layerRef} className="canvas" style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.z})`, ['--zoom' as string]: cssZoom(v.z) }}>
          <svg className="canvas-edges" width="1" height="1">{edgeEls}</svg>
          <div className="canvas-nodes">
            {visible.map((n) => (
              <CanvasNode key={n.id} node={n} canvasPath={path} selected={sel.has(n.id)} single={single} editing={store.editing === n.id}
                childCount={tree.kids.get(n.id)?.length ?? 0} connectTarget={connectTarget === n.id || connectFrom === n.id} lod={lowDetail} onText={onText} onGrow={onGrow} onFinish={onFinish} onLabel={onLabel} />
            ))}
          </div>
          <div className="canvas-edge-labels">{labelEls}</div>
          {selBox && <div className="canvas-selection-box" style={{ transform: `translate(${selBox.x - 8}px, ${selBox.y - 8}px)`, width: selBox.width + 16, height: selBox.height + 16 }} />}
          <svg className="canvas-overlay-svg" width="1" height="1">
            {connPath && <path className="canvas-connect-preview" d={connPath} />}
            {overlay.guides?.map((gd, i) => <line key={i} className="canvas-guide" x1={gd.x1} y1={gd.y1} x2={gd.x2} y2={gd.y2} />)}
          </svg>
        </div>
        {overlay.marquee && <div className="canvas-selection-marquee" style={{ left: overlay.marquee.x, top: overlay.marquee.y, width: overlay.marquee.w, height: overlay.marquee.h }} />}
        {loaded && !doc.nodes.length && <div className="canvas-empty-hint">Double-click to add a card<br /><span>or press Tab / use the toolbar below</span></div>}
      </div>

      {toolbarPos && (
        <div className="canvas-menu canvas-floating-menu" style={{ left: toolbarPos.left, top: toolbarPos.top }} onPointerDown={(e) => e.stopPropagation()}>
          <div className="canvas-menu-row">
            <TbBtn icon="palette" label="Color" active={popup === 'color'} onClick={() => setPopup(popup === 'color' ? null : 'color')} />
            {selNodes.length === 1 && (selNodes[0].type === 'text' || selNodes[0].type === 'group') && <TbBtn icon="pencil" label="Edit" onClick={() => startEdit(selNodes[0].id)} />}
            {selNodes.length === 1 && selNodes[0].type === 'file' && selNodes[0].file && <TbBtn icon="external-link" label="Open note" onClick={() => workspace.openFile(selNodes[0].file!, { newTab: true })} />}
            {selNodes.length === 1 && selNodes[0].type === 'link' && <TbBtn icon="external-link" label="Open link" onClick={() => window.open(selNodes[0].url, '_blank', 'noopener')} />}
            {selNodes.length === 1 && selNodes[0].type !== 'group' && <TbBtn icon="corner-down-right" label="Add child (Tab)" onClick={() => addChild()} />}
            {selNodes.length === 1 && selNodes[0].type !== 'group' && <TbBtn icon="link" label="Connect to another card" active={!!connectFrom} onClick={() => { setConnectFrom(connectFrom ? null : selNodes[0].id); if (!connectFrom) workspace.notice('Tap the card to connect to', 2500); }} />}
            {anyKids && <TbBtn icon={selNodes[0].collapsed ? 'chevrons-up-down' : 'chevrons-down-up'} label={selNodes[0].collapsed ? 'Expand branch' : 'Collapse branch'} onClick={() => toggleCollapse()} />}
            {selNodes.length > 1 && <TbBtn icon="square-dashed" label="Group selection" onClick={() => addGroupAt(0, 0)} />}
            {selNodes.length > 0 && <TbBtn icon="zoom-in" label="Zoom to selection" onClick={zoomToSelection} />}
            {selEdgeObj && <TbBtn icon="arrow-left-right" label="Change direction" onClick={() => cycleDirection(selEdgeObj.id)} />}
            {selEdgeObj && <TbBtn icon="type" label="Edit label" onClick={() => store.setEditingEdge(selEdgeObj.id)} />}
            <TbBtn icon="trash-2" label="Delete" danger onClick={() => deleteSelection()} />
          </div>
          {popup === 'color' && <ColorPicker value={selColor} onPick={(c) => { setColor(c); }} />}
        </div>
      )}

      <div className="canvas-controls" onPointerDown={(e) => e.stopPropagation()}>
        <div className="canvas-control-group">
          <TbBtn icon="plus" label="Zoom in" onClick={() => zoomAt(size.w / 2, size.h / 2, v.z * 1.3)} />
          <TbBtn icon="maximize-2" label="Zoom to fit (Ctrl+0)" onClick={() => zoomToFit()} />
          <TbBtn icon="minus" label="Zoom out" onClick={() => zoomAt(size.w / 2, size.h / 2, v.z / 1.3)} />
        </div>
        <div className="canvas-control-group">
          <TbBtn icon="undo-2" label="Undo (Ctrl+Z)" disabled={!store.canUndo()} onClick={() => store.undo()} />
          <TbBtn icon="redo-2" label="Redo (Ctrl+Y)" disabled={!store.canRedo()} onClick={() => store.redo()} />
        </div>
        <div className="canvas-control-group">
          <TbBtn icon="sparkles" label="Auto-layout mindmap" onClick={runAutoLayout} />
          <TbBtn icon="grid-3x3" label={snap ? 'Snap to grid: on' : 'Snap to grid: off'} active={snap} onClick={toggleSnap} />
          <TbBtn icon="map" label="Minimap" active={minimap} onClick={toggleMinimap} />
          <TbBtn icon="circle-help" label="Shortcuts" onClick={openHelp} />
        </div>
      </div>

      <div className="canvas-card-menu" onPointerDown={(e) => e.stopPropagation()}>
        <TbBtn icon="file-text" label="Add text card" onClick={() => { const c = viewCenterWorld(); addTextAt(c.x, c.y); }} />
        <TbBtn icon="file-plus" label="Add note from vault" onClick={() => pickNote()} />
        <TbBtn icon="globe" label="Add web link" onClick={() => askLink()} />
        <TbBtn icon="square-dashed" label="Add group" onClick={() => { const c = viewCenterWorld(); addGroupAt(c.x, c.y); }} />
      </div>
      {minimap && loaded && doc.nodes.length > 0 && <Minimap nodes={doc.nodes.filter((n) => !hidden.has(n.id))} vp={v} size={size} onJump={centerOn} />}
    </div>
  );
}

function TbBtn({ icon, label, onClick, active, danger, disabled }: { icon: string; label: string; onClick(): void; active?: boolean; danger?: boolean; disabled?: boolean }) {
  return (
    <div role="button" tabIndex={-1} aria-label={label} title={label} onMouseDown={(e) => e.preventDefault()}
      className={'clickable-icon canvas-control-item' + (active ? ' is-active' : '') + (danger ? ' mod-warning' : '') + (disabled ? ' is-disabled' : '')}
      onClick={() => { if (!disabled) onClick(); }}><Icon name={icon} size={18} /></div>
  );
}

function EdgeLabelInput({ value, onDone }: { value: string; onDone(v: string, cancel: boolean): void }) {
  const [v, setV] = useState(value);
  const done = useRef(false);
  const fin = (cancel: boolean) => { if (done.current) return; done.current = true; onDone(v.trim(), cancel); };
  return <input className="canvas-path-label-input" autoFocus value={v} data-canvas-editor="1" onChange={(e) => setV(e.target.value)} onBlur={() => fin(false)} onPointerDown={(e) => e.stopPropagation()}
    onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') fin(false); else if (e.key === 'Escape') fin(true); }} onFocus={(e) => e.currentTarget.select()} />;
}

function autoSide(a: Rect, b: Rect): Side {
  const dx = b.x + b.width / 2 - (a.x + a.width / 2), dy = b.y + b.height / 2 - (a.y + a.height / 2);
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
  return dy > 0 ? 'bottom' : 'top';
}
function arrowPoints(x: number, y: number, n: { x: number; y: number }): string {
  const s = 11, hw = 6.5;
  if (!n.x && !n.y) return '';
  const bx = x + n.x * s, by = y + n.y * s; const px = -n.y * hw, py = n.x * hw;
  return `${x},${y} ${bx + px},${by + py} ${bx - px},${by - py}`;
}
function toolbarPlace(r: Rect, v: Vp, size: { w: number; h: number }): { left: number; top: number } {
  const cx = (r.x + r.width / 2) * v.z + v.x, top = r.y * v.z + v.y, bottom = (r.y + r.height) * v.z + v.y;
  const w = 330; const h = 44;
  let t = top - h - 10; if (t < 8) t = Math.min(bottom + 10, size.h - h - 8);
  return { left: clamp(cx - w / 2, 8, Math.max(8, size.w - w - 8)), top: clamp(t, 8, Math.max(8, size.h - h - 8)) };
}
void sideNormal; void hexToRgb; void isPresetColor;
export type { Doc };
