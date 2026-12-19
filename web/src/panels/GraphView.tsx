import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type ForceLink } from 'd3-force';
import { Play, RotateCcw, Settings, X, Plus, Trash2 } from 'lucide-react';
import { vault, useVault } from '../store/vault';
import { workspace } from '../layout/workspace';
import { searchUi } from './searchStore';
import {
  buildGraph, cssToRgb, DEFAULT_GRAPH_SETTINGS, mergeSettings, nodeRadius, rgbToHex,
  type GLink, type GNode, type GraphSettings,
} from './graphModel';
import { CollapseIcon, cls } from './ui';
import './graph.css';

interface Colors { line: string; node: string; tag: string; attachment: string; unresolved: string; focused: string; text: string; bg: string; accent: string }
function readColors(el: HTMLElement): Colors {
  const cs = getComputedStyle(el);
  const v = (name: string, ...fallbacks: string[]) => {
    for (const n of [name, ...fallbacks]) { const x = cs.getPropertyValue(n).trim(); if (x) return x; }
    return '#888';
  };
  return {
    line: v('--graph-line', '--background-modifier-border-hover', '--background-modifier-border'),
    node: v('--graph-node', '--text-muted'),
    tag: v('--graph-node-tag', '--color-green', '--text-accent'),
    attachment: v('--graph-node-attachment', '--color-yellow', '--text-accent'),
    unresolved: v('--graph-node-unresolved', '--text-faint'),
    focused: v('--graph-node-focused', '--text-accent', '--interactive-accent'),
    text: v('--graph-text', '--text-normal'),
    bg: v('--background-primary'),
    accent: v('--interactive-accent', '--text-accent'),
  };
}

type SNode = GNode & { x: number; y: number };
const idOf = (e: string | GNode) => (typeof e === 'string' ? e : e.id);

function Toggle({ on, onChange, label }: { on: boolean; onChange(v: boolean): void; label: string }) {
  return (
    <div className={cls('checkbox-container', on && 'is-enabled')} role="switch" aria-checked={on} aria-label={label} tabIndex={0}
         onClick={() => onChange(!on)} onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onChange(!on); } }}><input type="checkbox" tabIndex={-1} checked={on} readOnly /></div>
  );
}
function Slider({ name, value, min, max, step, onChange }: { name: string; value: number; min: number; max: number; step: number; onChange(v: number): void }) {
  return (
    <div className="setting-item mod-slider">
      <div className="setting-item-info"><div className="setting-item-name">{name}</div></div>
      <div className="setting-item-control"><input className="slider" type="range" min={min} max={max} step={step} value={value} aria-label={name} onChange={e => onChange(parseFloat(e.target.value))} /></div>
    </div>
  );
}
function Section({ name, collapsed, onToggle, children, className }: { name: string; collapsed: boolean; onToggle(): void; children: React.ReactNode; className?: string }) {
  return (
    <div className={cls('tree-item graph-control-section', className, collapsed && 'is-collapsed')}>
      <div className="tree-item-self mod-collapsible" role="button" aria-expanded={!collapsed} onClick={onToggle}>
        <CollapseIcon collapsed={collapsed} />
        <div className="tree-item-inner"><header className="graph-control-section-header">{name}</header></div>
      </div>
      {!collapsed && <div className="tree-item-children">{children}</div>}
    </div>
  );
}

export default function GraphView({ local, activePath }: { local?: boolean; activePath: string | null }) {
  const index = useVault(v => v.index);
  const entries = useVault(v => v.entries);
  const [settings, setSettings] = useState<GraphSettings>(DEFAULT_GRAPH_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [controls, setControls] = useState(false);
  const [animating, setAnimating] = useState(false);
  const [info, setInfo] = useState({ nodes: 0, links: 0 });

  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sim = useRef<Simulation<GNode, GLink> | null>(null);
  const linkForce = useRef<ForceLink<GNode, GLink> | null>(null);
  const t = useRef({ x: 0, y: 0, k: 1 });
  const size = useRef({ w: 300, h: 300, dpr: 1 });
  const dirty = useRef(true);
  const colors = useRef<Colors | null>(null);
  const colorsStale = useRef(true);
  const hover = useRef<string | null>(null);
  const adj = useRef<Map<string, Set<string>>>(new Map());
  const data = useRef<{ nodes: GNode[]; links: GLink[] }>({ nodes: [], links: [] });
  const shown = useRef<{ nodes: GNode[]; links: GLink[] }>({ nodes: [], links: [] });
  const sig = useRef('');
  const pos = useRef(new Map<string, { x: number; y: number }>());
  const cfg = useRef(settings); cfg.current = settings;
  const centerId = useRef<string | null>(null);
  const animTimer = useRef<number | null>(null);
  const saveTimer = useRef<number | null>(null);
  const rawConfig = useRef<Record<string, unknown>>({});

  /* ---------- settings persistence ---------- */
  useEffect(() => {
    let alive = true;
    vault.apiFetch('/api/config/graph').then(r => (r.ok ? r.json() : {})).then(j => {
      if (!alive) return;
      rawConfig.current = (j && typeof j === 'object' ? j : {}) as Record<string, unknown>;
      setSettings(mergeSettings(rawConfig.current));
      setLoaded(true);
    }).catch(() => alive && setLoaded(true));
    return () => { alive = false; };
  }, []);
  const persist = useCallback((s: GraphSettings) => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      const body = { ...rawConfig.current, ...s };
      rawConfig.current = body;
      vault.apiFetch('/api/config/graph', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => { /* offline: next change retries */ });
    }, 700);
  }, []);
  const upd = useCallback((patch: Partial<GraphSettings>) => setSettings(s => { const n = { ...s, ...patch }; if (loaded) persist(n); return n; }), [persist, loaded]);
  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); if (animTimer.current) clearInterval(animTimer.current); }, []);

  /* ---------- simulation + canvas setup ---------- */
  useEffect(() => {
    const s = forceSimulation<GNode>().alphaDecay(0.028).velocityDecay(0.35).stop();
    const lf = forceLink<GNode, GLink>([]).id(n => n.id);
    s.force('link', lf).force('charge', forceManyBody<GNode>().theta(0.9).distanceMax(900)).force('x', forceX<GNode>(0)).force('y', forceY<GNode>(0));
    s.on('tick', () => { dirty.current = true; });
    sim.current = s; linkForce.current = lf;
    return () => { s.stop(); sim.current = null; linkForce.current = null; };
  }, []);

  const applyForces = useCallback((reheat: number) => {
    const s = sim.current, lf = linkForce.current;
    if (!s || !lf) return;
    const c = cfg.current;
    const deg = new Map<string, number>();
    for (const l of shown.current.links) { deg.set(idOf(l.source), (deg.get(idOf(l.source)) ?? 0) + 1); deg.set(idOf(l.target), (deg.get(idOf(l.target)) ?? 0) + 1); }
    lf.distance(c.linkDistance / 3.6).strength(l => (c.linkStrength * 0.75) / Math.max(1, Math.min(deg.get(idOf(l.source)) ?? 1, deg.get(idOf(l.target)) ?? 1)));
    (s.force('charge') as ReturnType<typeof forceManyBody<GNode>>).strength(-c.repelStrength * 30);
    (s.force('x') as ReturnType<typeof forceX<GNode>>).strength(c.centerStrength * 0.1);
    (s.force('y') as ReturnType<typeof forceY<GNode>>).strength(c.centerStrength * 0.1);
    if (shown.current.nodes.length < 2500) s.force('collide', forceCollide<GNode>().radius(n => nodeRadius(n, c.nodeSizeMultiplier) + 2).strength(0.7)); else s.force('collide', null);
    if (reheat > 0) s.alpha(Math.max(s.alpha(), reheat)).restart();
    dirty.current = true;
  }, []);

  // graph data
  const buildKey = JSON.stringify([settings.search, settings.showTags, settings.showAttachments, settings.hideUnresolved, settings.showOrphans, settings.colorGroups, local ? settings.localJumps : 0, local ? activePath : 0]);
  const graph = useMemo(() => {
    if (!loaded) return { nodes: [] as GNode[], links: [] as GLink[] };
    return buildGraph(index, entries, settings, local ? { center: activePath, depth: settings.localJumps } : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, entries, buildKey, loaded]);

  const setVisible = useCallback((nodes: GNode[], links: GLink[]) => {
    const s = sim.current, lf = linkForce.current;
    if (!s || !lf) return;
    shown.current = { nodes, links };
    s.nodes(nodes);
    lf.links(links);
    const a = new Map<string, Set<string>>();
    for (const l of links) { const x = idOf(l.source), y = idOf(l.target); (a.get(x) ?? a.set(x, new Set()).get(x)!).add(y); (a.get(y) ?? a.set(y, new Set()).get(y)!).add(x); }
    adj.current = a;
    setInfo({ nodes: nodes.length, links: links.length });
  }, []);

  useEffect(() => {
    if (!sim.current) return;
    // remember positions of the nodes we are about to replace
    for (const n of data.current.nodes) if (n.x !== undefined && n.y !== undefined) pos.current.set(n.id, { x: n.x, y: n.y });
    const nodes = graph.nodes.map(n => ({ ...n }));
    const links = graph.links.map(l => ({ source: idOf(l.source), target: idOf(l.target) }));
    const byId = new Map(nodes.map(n => [n.id, n]));
    let fresh = 0;
    for (const n of nodes) {
      const p = pos.current.get(n.id);
      if (p) { n.x = p.x; n.y = p.y; }
      else {
        fresh++;
        const nb = links.find(l => l.source === n.id || l.target === n.id);
        const o = nb ? pos.current.get(nb.source === n.id ? (nb.target as string) : (nb.source as string)) ?? byId.get(nb.source === n.id ? (nb.target as string) : (nb.source as string)) : undefined;
        const ox = (o && 'x' in o && o.x) || 0, oy = (o && 'y' in o && o.y) || 0;
        const r = 20 + Math.random() * 40, a = Math.random() * Math.PI * 2;
        n.x = ox + Math.cos(a) * r; n.y = oy + Math.sin(a) * r;
      }
    }
    data.current = { nodes, links };
    const signature = nodes.map(n => n.id).sort().join('|') + '#' + links.length;
    const changed = signature !== sig.current;
    sig.current = signature;
    centerId.current = local ? activePath : null;
    if (animTimer.current) { clearInterval(animTimer.current); animTimer.current = null; setAnimating(false); }
    setVisible(nodes, links as GLink[]);
    applyForces(changed ? (fresh > 0 && fresh < nodes.length / 2 ? 0.4 : 0.9) : 0);
    dirty.current = true;
    if (changed && fresh === nodes.length) { t.current = { x: size.current.w / 2, y: size.current.h / 2, k: 1 }; }
  }, [graph, setVisible, applyForces, local, activePath]);

  useEffect(() => { applyForces(0.35); }, [settings.centerStrength, settings.repelStrength, settings.linkStrength, settings.linkDistance, settings.nodeSizeMultiplier, applyForces]);
  useEffect(() => { dirty.current = true; }, [settings.showArrow, settings.textFadeMultiplier, settings.lineSizeMultiplier, settings.nodeSizeMultiplier]);

  /* ---------- theme colors ---------- */
  useEffect(() => {
    const mark = () => { colorsStale.current = true; dirty.current = true; };
    const mo = new MutationObserver(mark);
    mo.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
    mo.observe(document.head, { childList: true, subtree: true, characterData: true });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
    return () => mo.disconnect();
  }, []);

  /* ---------- drawing ---------- */
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (!dirty.current) return;
      const cv = canvas.current, host = wrap.current;
      if (!cv || !host) return;
      dirty.current = false;
      if (colorsStale.current || !colors.current) { colors.current = readColors(host); colorsStale.current = false; }
      const C = colors.current;
      const { w, h, dpr } = size.current;
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      const c = cfg.current, tr = t.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.translate(tr.x, tr.y);
      ctx.scale(tr.k, tr.k);
      const { nodes, links } = shown.current;
      const hov = hover.current;
      const nb = hov ? adj.current.get(hov) : undefined;
      const x0 = -tr.x / tr.k - 60, y0 = -tr.y / tr.k - 60, x1 = (w - tr.x) / tr.k + 60, y1 = (h - tr.y) / tr.k + 60;
      const lw = Math.max(0.5, c.lineSizeMultiplier) / tr.k;
      // links
      ctx.lineWidth = lw; ctx.strokeStyle = C.line;
      ctx.globalAlpha = hov ? 0.12 : 1;
      ctx.beginPath();
      for (const l of links) {
        const a = l.source as SNode, b = l.target as SNode;
        if (typeof a !== 'object' || typeof b !== 'object' || a.x === undefined || b.x === undefined) continue;
        if (hov && (a.id === hov || b.id === hov)) continue;
        if ((a.x < x0 && b.x < x0) || (a.x > x1 && b.x > x1) || (a.y < y0 && b.y < y0) || (a.y > y1 && b.y > y1)) continue;
        ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
      if (hov) {
        ctx.globalAlpha = 1; ctx.strokeStyle = C.accent; ctx.lineWidth = lw * 1.6;
        ctx.beginPath();
        for (const l of links) {
          const a = l.source as SNode, b = l.target as SNode;
          if (typeof a !== 'object' || typeof b !== 'object') continue;
          if (a.id === hov || b.id === hov) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      if (c.showArrow && tr.k > 0.35) {
        ctx.fillStyle = C.line;
        ctx.beginPath();
        for (const l of links) {
          const a = l.source as SNode, b = l.target as SNode;
          if (typeof a !== 'object' || typeof b !== 'object' || a.x === undefined) continue;
          if (a.x < x0 || a.x > x1 || a.y < y0 || a.y > y1) continue;
          const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
          const r = nodeRadius(b, c.nodeSizeMultiplier) + 2, ux = dx / d, uy = dy / d, sz = 5 / tr.k;
          const px = b.x - ux * r, py = b.y - uy * r;
          ctx.moveTo(px, py); ctx.lineTo(px - ux * sz - uy * sz * 0.5, py - uy * sz + ux * sz * 0.5); ctx.lineTo(px - ux * sz + uy * sz * 0.5, py - uy * sz - ux * sz * 0.5);
        }
        ctx.fill();
      }
      // nodes
      const active = local ? centerId.current : workspace.activeFilePath?.() ?? null;
      for (const n0 of nodes) {
        const n = n0 as SNode;
        if (n.x === undefined || n.x < x0 || n.x > x1 || n.y < y0 || n.y > y1) continue;
        const r = nodeRadius(n, c.nodeSizeMultiplier);
        const dim = hov && n.id !== hov && !nb?.has(n.id);
        ctx.globalAlpha = dim ? 0.18 : 1;
        ctx.fillStyle = n.id === active ? C.focused : n.color ?? (n.kind === 'tag' ? C.tag : n.kind === 'attachment' ? C.attachment : n.kind === 'unresolved' ? C.unresolved : C.node);
        ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, Math.PI * 2); ctx.fill();
        if (n.id === hov) { ctx.lineWidth = 2 / tr.k; ctx.strokeStyle = C.accent; ctx.stroke(); }
      }
      // labels
      const threshold = 0.9 - c.textFadeMultiplier * 0.25;
      ctx.font = `${12 / tr.k}px var(--font-interface, system-ui, sans-serif)`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = C.text;
      for (const n0 of nodes) {
        const n = n0 as SNode;
        if (n.x === undefined || n.x < x0 || n.x > x1 || n.y < y0 || n.y > y1) continue;
        const related = hov && (n.id === hov || nb?.has(n.id));
        let a = Math.min(1, Math.max(0, (tr.k * (1 + Math.min(n.degree, 20) * 0.06) - threshold) / 0.35));
        if (related) a = 1; else if (hov) a *= 0.15;
        if (a < 0.04) continue;
        ctx.globalAlpha = a;
        ctx.fillText(n.label, n.x, n.y + nodeRadius(n, c.nodeSizeMultiplier) + 3 / tr.k);
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [local]);

  /* ---------- sizing ---------- */
  useEffect(() => {
    const host = wrap.current, cv = canvas.current;
    if (!host || !cv) return;
    const resize = () => {
      const r = host.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const first = size.current.w === 300 && size.current.h === 300;
      size.current = { w: Math.max(1, r.width), h: Math.max(1, r.height), dpr };
      cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
      cv.style.width = r.width + 'px'; cv.style.height = r.height + 'px';
      if (first || (t.current.x === 0 && t.current.y === 0)) t.current = { x: r.width / 2, y: r.height / 2, k: t.current.k };
      dirty.current = true;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);

  /* ---------- interaction ---------- */
  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const pointers = new Map<number, { x: number; y: number }>();
    let dragNode: SNode | null = null;
    let panning = false;
    let moved = 0;
    let pinch: { d: number; k: number; mx: number; my: number; wx: number; wy: number } | null = null;
    let downNode: SNode | null = null;

    const local2 = (e: { clientX: number; clientY: number }) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const toWorld = (p: { x: number; y: number }) => ({ x: (p.x - t.current.x) / t.current.k, y: (p.y - t.current.y) / t.current.k });
    const hit = (p: { x: number; y: number }, touch: boolean): SNode | null => {
      const w = toWorld(p);
      const slop = (touch ? 14 : 5) / t.current.k;
      let best: SNode | null = null, bd = Infinity;
      const s = sim.current;
      const cand = s ? s.find(w.x, w.y, 60 / t.current.k + 40) as SNode | undefined : undefined;
      const pool = cand ? [cand] : [];
      // d3 find returns only the closest by center; also test big neighbors for large nodes
      for (const n of pool.concat((shown.current.nodes.length < 400 ? shown.current.nodes : []) as SNode[])) {
        if (n.x === undefined) continue;
        const d = Math.hypot(n.x - w.x, n.y - w.y) - nodeRadius(n, cfg.current.nodeSizeMultiplier);
        if (d <= slop && d < bd) { bd = d; best = n; }
      }
      return best;
    };
    const setHover = (id: string | null) => { if (hover.current !== id) { hover.current = id; dirty.current = true; cv.style.cursor = id ? 'pointer' : ''; } };

    const open = (n: SNode, newTab: boolean) => {
      if (n.kind === 'note' || n.kind === 'attachment') workspace.openFile(n.path!, { newTab });
      else if (n.kind === 'tag') searchUi.open('tag:' + n.tag);
      else workspace.openLink(n.label, activePath ?? '', { newTab, createIfMissing: true });
    };

    const down = (e: PointerEvent) => {
      cv.setPointerCapture(e.pointerId);
      const p = local2(e);
      pointers.set(e.pointerId, p);
      if (pointers.size === 2) {
        if (dragNode) { dragNode.fx = null; dragNode.fy = null; dragNode = null; sim.current?.alphaTarget(0); }
        const [a, b] = [...pointers.values()];
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const w = toWorld({ x: mx, y: my });
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, k: t.current.k, mx, my, wx: w.x, wy: w.y };
        panning = false; downNode = null; moved = 99;
        return;
      }
      moved = 0;
      downNode = hit(p, e.pointerType !== 'mouse');
      if (downNode) { dragNode = downNode; }
      else panning = true;
      cv.focus({ preventScroll: true });
    };
    const move = (e: PointerEvent) => {
      const p = local2(e);
      const prev = pointers.get(e.pointerId);
      if (!prev) { if (e.pointerType === 'mouse') setHover(hit(p, false)?.id ?? null); return; }
      pointers.set(e.pointerId, p);
      if (pinch && pointers.size >= 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        const k = Math.min(8, Math.max(0.05, pinch.k * (d / pinch.d)));
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        t.current = { k, x: mx - pinch.wx * k, y: my - pinch.wy * k };
        dirty.current = true;
        return;
      }
      const dx = p.x - prev.x, dy = p.y - prev.y;
      moved += Math.abs(dx) + Math.abs(dy);
      if (dragNode) {
        if (moved > 4 || dragNode.fx != null) {
          const w = toWorld(p);
          dragNode.fx = w.x; dragNode.fy = w.y;
          if (dragNode.fx !== undefined && !sim.current?.alphaTarget()) sim.current?.alphaTarget(0.25).restart();
          setHover(dragNode.id);
        }
      } else if (panning) {
        t.current.x += dx; t.current.y += dy; dirty.current = true;
      }
    };
    const up = (e: PointerEvent) => {
      const wasDown = pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (!wasDown) return;
      if (dragNode) {
        const n = dragNode;
        n.fx = null; n.fy = null; dragNode = null;
        sim.current?.alphaTarget(0);
        if (moved <= 4 && downNode === n) open(n, e.ctrlKey || e.metaKey || e.button === 1);
        if (e.pointerType !== 'mouse') setHover(null);
      }
      panning = false; downNode = null;
      if (pointers.size === 1) { /* continue as pan with the remaining finger */ panning = true; }
    };
    const leave = () => { if (!pointers.size) setHover(null); };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = local2(e);
      const w = toWorld(p);
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015) * (e.deltaMode === 1 ? 16 : 1));
      const k = Math.min(8, Math.max(0.05, t.current.k * factor));
      t.current = { k, x: p.x - w.x * k, y: p.y - w.y * k };
      dirty.current = true;
    };
    const dbl = (e: MouseEvent) => { if (!hit(local2(e), false)) { t.current = { x: size.current.w / 2, y: size.current.h / 2, k: 1 }; dirty.current = true; } };
    const aux = (e: MouseEvent) => { if (e.button === 1) { const n = hit(local2(e), false); if (n) { e.preventDefault(); open(n, true); } } };

    cv.addEventListener('pointerdown', down);
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', leave);
    cv.addEventListener('wheel', wheel, { passive: false });
    cv.addEventListener('dblclick', dbl);
    cv.addEventListener('auxclick', aux);
    return () => {
      cv.removeEventListener('pointerdown', down); cv.removeEventListener('pointermove', move); cv.removeEventListener('pointerup', up);
      cv.removeEventListener('pointercancel', up); cv.removeEventListener('pointerleave', leave); cv.removeEventListener('wheel', wheel);
      cv.removeEventListener('dblclick', dbl); cv.removeEventListener('auxclick', aux);
    };
  }, [activePath]);

  /* ---------- animate (time-lapse by modification time) ---------- */
  const animate = () => {
    if (animTimer.current) { clearInterval(animTimer.current); animTimer.current = null; setAnimating(false); setVisible(data.current.nodes, data.current.links); applyForces(0.3); return; }
    const all = data.current;
    if (!all.nodes.length) return;
    const order = all.nodes.slice().sort((a, b) => (a.mtime || Infinity) - (b.mtime || Infinity));
    const rank = new Map(order.map((n, i) => [n.id, i]));
    const total = order.length;
    let count = 0;
    setAnimating(true);
    t.current = { x: size.current.w / 2, y: size.current.h / 2, k: Math.min(1, t.current.k) };
    const step = Math.max(1, Math.ceil(total / 90));
    animTimer.current = window.setInterval(() => {
      count = Math.min(total, count + step);
      const vis = new Set(order.slice(0, count).map(n => n.id));
      const nodes = all.nodes.filter(n => rank.get(n.id)! < count);
      const links = all.links.filter(l => vis.has(idOf(l.source)) && vis.has(idOf(l.target)));
      setVisible(nodes, links);
      applyForces(0.5);
      if (count >= total) { clearInterval(animTimer.current!); animTimer.current = null; setAnimating(false); }
    }, 66);
  };

  /* ---------- controls UI ---------- */
  const s = settings;
  const toggleSection = (k: 'collapse-filter' | 'collapse-color-groups' | 'collapse-display' | 'collapse-forces') => upd({ [k]: !s[k] } as Partial<GraphSettings>);
  const reset = () => { const next = { ...DEFAULT_GRAPH_SETTINGS, search: s.search }; setSettings(next); persist(next); };
  const defaultGroupColor = () => [0xff6b6b, 0x4dabf7, 0x51cf66, 0xffd43b, 0xcc5de8, 0xff922b][s.colorGroups.length % 6];

  return (
    <div className={cls('graph-view-container', local && 'is-local')} ref={wrap}>
      <canvas ref={canvas} className="graph-view-canvas" tabIndex={0} role="img" aria-label={`${local ? 'Local graph' : 'Graph view'}: ${info.nodes} notes, ${info.links} links. Drag to pan, scroll to zoom, click a node to open.`} />
      {loaded && info.nodes === 0 && <div className="graph-view-empty pane-empty">{local && !activePath ? 'Open a note to see its local graph.' : 'Nothing to show. Adjust the filters.'}</div>}
      <div className="graph-controls-wrapper">
        {!controls && <button className="clickable-icon graph-controls-button mod-open" aria-label="Open graph settings" onClick={() => setControls(true)}><Settings size={18} /></button>}
        {controls && (
          <div className="graph-controls">
            <div className="graph-controls-header">
              <button className="clickable-icon graph-controls-button mod-close" aria-label="Close" onClick={() => setControls(false)}><X size={18} /></button>
              <button className="clickable-icon graph-controls-button mod-reset" aria-label="Restore default settings" onClick={reset}><RotateCcw size={16} /></button>
              <button className={cls('clickable-icon graph-controls-button mod-animate', animating && 'is-active')} aria-label={animating ? 'Stop animation' : 'Start animation'} onClick={animate}><Play size={16} /></button>
            </div>
            <Section name="Filters" className="mod-filter" collapsed={s['collapse-filter']} onToggle={() => toggleSection('collapse-filter')}>
              <div className="search-input-container">
                <input type="search" placeholder="Search files…" spellCheck={false} value={s.search} onChange={e => upd({ search: e.target.value })} />
                <div className="search-input-clear-button" style={{ display: s.search ? undefined : 'none' }} onClick={() => upd({ search: '' })} />
              </div>
              <div className="setting-item mod-toggle"><div className="setting-item-info"><div className="setting-item-name">Tags</div></div><div className="setting-item-control"><Toggle label="Tags" on={s.showTags} onChange={v => upd({ showTags: v })} /></div></div>
              <div className="setting-item mod-toggle"><div className="setting-item-info"><div className="setting-item-name">Attachments</div></div><div className="setting-item-control"><Toggle label="Attachments" on={s.showAttachments} onChange={v => upd({ showAttachments: v })} /></div></div>
              <div className="setting-item mod-toggle"><div className="setting-item-info"><div className="setting-item-name">Existing files only</div></div><div className="setting-item-control"><Toggle label="Existing files only" on={s.hideUnresolved} onChange={v => upd({ hideUnresolved: v })} /></div></div>
              {!local && <div className="setting-item mod-toggle"><div className="setting-item-info"><div className="setting-item-name">Orphans</div></div><div className="setting-item-control"><Toggle label="Orphans" on={s.showOrphans} onChange={v => upd({ showOrphans: v })} /></div></div>}
              {local && <Slider name={`Depth (${s.localJumps})`} value={s.localJumps} min={1} max={5} step={1} onChange={v => upd({ localJumps: v })} />}
            </Section>
            <Section name="Groups" className="mod-group" collapsed={s['collapse-color-groups']} onToggle={() => toggleSection('collapse-color-groups')}>
              {s.colorGroups.map((g, i) => (
                <div key={i} className="graph-color-group">
                  <div className="search-input-container"><input type="search" spellCheck={false} placeholder="path:folder  tag:#x  file:name" value={g.query}
                         onChange={e => upd({ colorGroups: s.colorGroups.map((x, j) => (j === i ? { ...x, query: e.target.value } : x)) })} /></div>
                  <input type="color" className="graph-color-input" aria-label="Group color" value={rgbToHex(g.color.rgb)}
                         onChange={e => upd({ colorGroups: s.colorGroups.map((x, j) => (j === i ? { ...x, color: { a: 1, rgb: cssToRgb(e.target.value) } } : x)) })} />
                  <button className="clickable-icon" aria-label="Delete group" onClick={() => upd({ colorGroups: s.colorGroups.filter((_, j) => j !== i) })}><Trash2 size={14} /></button>
                </div>
              ))}
              <button className="mod-cta graph-new-group" onClick={() => upd({ colorGroups: [...s.colorGroups, { query: '', color: { a: 1, rgb: defaultGroupColor() } }] })}><Plus size={14} /> New group</button>
            </Section>
            <Section name="Display" className="mod-display" collapsed={s['collapse-display']} onToggle={() => toggleSection('collapse-display')}>
              <div className="setting-item mod-toggle"><div className="setting-item-info"><div className="setting-item-name">Arrows</div></div><div className="setting-item-control"><Toggle label="Arrows" on={s.showArrow} onChange={v => upd({ showArrow: v })} /></div></div>
              <Slider name="Text fade threshold" value={s.textFadeMultiplier} min={-3} max={3} step={0.1} onChange={v => upd({ textFadeMultiplier: v })} />
              <Slider name="Node size" value={s.nodeSizeMultiplier} min={0.2} max={3} step={0.05} onChange={v => upd({ nodeSizeMultiplier: v })} />
              <Slider name="Link thickness" value={s.lineSizeMultiplier} min={0.2} max={3} step={0.05} onChange={v => upd({ lineSizeMultiplier: v })} />
              <div className="setting-item"><div className="setting-item-info"><div className="setting-item-name">Animate</div></div><div className="setting-item-control"><button className={cls(animating && 'mod-cta')} onClick={animate}>{animating ? 'Stop' : 'Start'}</button></div></div>
            </Section>
            <Section name="Forces" className="mod-forces" collapsed={s['collapse-forces']} onToggle={() => toggleSection('collapse-forces')}>
              <Slider name="Center force" value={s.centerStrength} min={0} max={1} step={0.01} onChange={v => upd({ centerStrength: v })} />
              <Slider name="Repel force" value={s.repelStrength} min={0} max={20} step={0.1} onChange={v => upd({ repelStrength: v })} />
              <Slider name="Link force" value={s.linkStrength} min={0} max={1} step={0.01} onChange={v => upd({ linkStrength: v })} />
              <Slider name="Link distance" value={s.linkDistance} min={30} max={500} step={1} onChange={v => upd({ linkDistance: v })} />
            </Section>
          </div>
        )}
      </div>
    </div>
  );
}
