import { api, apiUrl, clientId, wsUrl, isNetworkError, HttpError } from '../api/client';
import type { Change, Entry, PutResult } from '../contract';
import { LocalDb, type Op, type StoredOp } from './db';

export type SyncState = 'synced' | 'syncing' | 'offline';
export interface SyncStatus {
  state: SyncState; pending: number; connected: boolean; lastRev: number; lastSyncAt: number | null; error: string | null;
}

export interface EngineHooks {
  hasTree(): boolean;
  /** content + base hash of the local copy to send for a queued 'put' (null = nothing to send any more) */
  getFileForPut(path: string): { content: string; baseHash?: string } | null;
  onPutResult(path: string, sentContent: string, res: PutResult): void;
  getConfigData(name: string): unknown | undefined;
  onUploadResult(op: Extract<Op, { type: 'upload' }>, actualPath: string): void;
  onMoveResult(res: { moved: { from: string; to: string }[]; updated: string[] }): void;
  applyRemote(c: Change): void;
  replaceTree(entries: Entry[], rev: number, reason: string): void;
  onConfig(name: string): void;
  onThemes(): void;
  onOpError(op: Op, err: Error): void;
  onOnline(): void;
  onStatus(s: SyncStatus): void;
}

const DEBOUNCE_MS = 400;
const MAX_WAIT_MS = 3000;

function under(p: string, root: string): boolean { return p === root || p.startsWith(root + '/'); }
function opTouches(o: Op, path: string): boolean {
  switch (o.type) {
    case 'put': case 'mkdir': case 'upload': return under(o.path, path) || under(path, o.path);
    case 'delete': return under(path, o.path) || under(o.path, path);
    case 'move': return under(path, o.from) || under(o.from, path) || under(path, o.to) || under(o.to, path);
    default: return false;
  }
}

export class SyncEngine {
  ops: StoredOp[] = [];
  lastRev = 0;
  serverId: string | null = null;
  lastSyncAt: number | null = null;
  error: string | null = null;
  reachable = true;
  connected = false;

  private seq = 0;
  private inflight: StoredOp | null = null;
  private due = new Map<number, number>();
  private firstAt = new Map<number, number>();
  private attempts = new Map<number, number>();
  private pumping = false;
  private pumpTimer: ReturnType<typeof setTimeout> | null = null;
  private retryDelay = 1000;
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelay = 1000;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private lastMsgAt = 0;
  private reconciling = false;
  private reconcileAgain = false;
  private buffered: Change[] = [];
  private stopped = true;
  private metaTimer: ReturnType<typeof setTimeout> | null = null;
  private listenersBound = false;

  constructor(private db: LocalDb, private hooks: EngineHooks) {}

  /* ------------------------------ lifecycle ------------------------------ */
  async load() {
    this.lastRev = (await this.db.getMeta<number>('lastRev')) ?? 0;
    this.serverId = (await this.db.getMeta<string>('serverId')) ?? null;
    const stored = await this.db.outboxAll();
    this.ops = stored;
    this.seq = stored.reduce((m, o) => Math.max(m, o.id), 0);
    for (const o of this.ops) this.due.set(o.id, 0);
  }
  start() {
    if (!this.stopped) return;
    this.stopped = false;
    if (!this.listenersBound) {
      this.listenersBound = true;
      window.addEventListener('online', () => this.kick('online'));
      window.addEventListener('offline', () => { this.setReachable(false); this.emit(); });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') this.flush(); else this.kick('visible');
      });
      window.addEventListener('pagehide', () => this.flush());
      window.addEventListener('blur', () => this.flush());
    }
    void this.reconcile();
    this.connect();
    this.pump();
    this.emit();
  }
  stop() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pumpTimer) clearTimeout(this.pumpTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.pollTimer) clearInterval(this.pollTimer);
    const ws = this.ws; this.ws = null;
    if (ws) { ws.onclose = null; ws.onerror = null; ws.onmessage = null; try { ws.close(); } catch { /* ignore */ } }
    this.connected = false;
  }
  /** called when connectivity might be back: retry everything now */
  kick(_why?: string) {
    if (this.stopped) return;
    this.retryDelay = 1000; this.reconnectDelay = 1000;
    if (!this.ws) { if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; } this.connect(); }
    void this.reconcile();
    this.pump();
  }

  /* ------------------------------ status ------------------------------ */
  status(): SyncStatus {
    const pending = this.ops.length;
    const state: SyncState = !this.reachable && !this.connected ? 'offline' : pending > 0 || this.reconciling ? 'syncing' : 'synced';
    return { state, pending, connected: this.connected, lastRev: this.lastRev, lastSyncAt: this.lastSyncAt, error: this.error };
  }
  private emit() { this.hooks.onStatus(this.status()); }
  private setReachable(v: boolean) {
    if (this.reachable === v) return;
    this.reachable = v;
    if (v) { this.error = null; this.hooks.onOnline(); }
    this.emit();
  }
  private persistMeta() {
    if (this.metaTimer) return;
    this.metaTimer = setTimeout(() => {
      this.metaTimer = null;
      void this.db.setMeta('lastRev', this.lastRev); void this.db.setMeta('serverId', this.serverId);
    }, 300);
  }
  setRev(rev: number) { if (rev > this.lastRev) { this.lastRev = rev; this.persistMeta(); } }
  setRevForce(rev: number) { this.lastRev = rev; this.persistMeta(); }
  setServerId(id: string) { this.serverId = id; this.persistMeta(); }

  /* ------------------------------ outbox ------------------------------ */
  private add(op: Op): StoredOp {
    const so = { ...op, id: ++this.seq } as StoredOp;
    this.ops.push(so);
    void this.db.outboxPut(so);
    return so;
  }
  /** queue a file upload of the local copy; coalesces with an earlier unsent put of the same path */
  queuePut(path: string) {
    const now = Date.now();
    for (let i = this.ops.length - 1; i >= 0; i--) {
      const o = this.ops[i];
      if (o === this.inflight) break;
      if (o.type === 'put' && o.path === path) {
        const first = this.firstAt.get(o.id) ?? now;
        this.due.set(o.id, Math.min(now + DEBOUNCE_MS, first + MAX_WAIT_MS));
        this.schedulePump(); this.emit(); return;
      }
      if (opTouches(o, path)) break;
    }
    const so = this.add({ type: 'put', path });
    this.due.set(so.id, now + DEBOUNCE_MS); this.firstAt.set(so.id, now);
    this.schedulePump(); this.emit();
  }
  queue(op: Op) {
    if (op.type === 'config') {
      // coalesce config writes by name
      const existing = this.ops.find((o) => o.type === 'config' && o.name === op.name && o !== this.inflight);
      if (existing) { this.schedulePump(); return; }
    }
    this.add(op); this.due.set(this.seq, 0);
    this.pump(); this.emit();
  }
  hasPut(path: string): boolean { return this.ops.some((o) => o.type === 'put' && o.path === path); }
  hasPutUnder(prefix: string): boolean { return this.ops.some((o) => o.type === 'put' && under(o.path, prefix)); }
  pendingPutPaths(): string[] { return this.ops.filter((o): o is Extract<StoredOp, { type: 'put' }> => o.type === 'put').map((o) => o.path); }
  /** drop unsent put ops at/under a path (the file was deleted or moved) */
  dropPuts(root: string) {
    const keep = this.ops.filter((o) => !(o.type === 'put' && under(o.path, root) && o !== this.inflight));
    if (keep.length !== this.ops.length) { this.ops = keep; void this.db.outboxReplace(keep); this.emit(); }
  }
  /** rewrite path-addressed ops after a rename (remote or local) */
  remap(from: string, to: string) {
    let changed = false;
    const fix = (p: string) => (under(p, from) ? to + p.slice(from.length) : p);
    for (const o of this.ops) {
      if ((o.type === 'put' || o.type === 'delete' || o.type === 'mkdir' || o.type === 'upload') && under(o.path, from)) { o.path = fix(o.path); changed = true; }
    }
    if (changed) void this.db.outboxReplace(this.ops);
  }
  flush() {
    for (const o of this.ops) if (o.type === 'put') this.due.set(o.id, 0);
    this.pump();
  }
  private schedulePump() {
    if (this.pumpTimer) clearTimeout(this.pumpTimer);
    let next = Infinity; const now = Date.now();
    for (const o of this.ops) { next = Math.min(next, (this.due.get(o.id) ?? 0) - now); break; }
    if (!isFinite(next)) return;
    this.pumpTimer = setTimeout(() => { this.pumpTimer = null; this.pump(); }, Math.max(0, next));
  }
  pump() {
    if (this.pumping || this.stopped) return;
    void this.runPump();
  }
  private async runPump() {
    this.pumping = true;
    try {
      while (this.ops.length && !this.stopped) {
        const op = this.ops[0];
        const due = this.due.get(op.id) ?? 0;
        if (due > Date.now()) { this.schedulePump(); break; }
        this.inflight = op; this.emit();
        try {
          await this.execute(op);
          this.ops.shift(); this.inflight = null;
          this.due.delete(op.id); this.firstAt.delete(op.id); this.attempts.delete(op.id);
          void this.db.outboxDelete(op.id);
          this.retryDelay = 1000;
          this.setReachable(true); this.lastSyncAt = Date.now();
        } catch (e) {
          this.inflight = null;
          if (isNetworkError(e)) {
            this.setReachable(false);
            this.pumpTimer = setTimeout(() => { this.pumpTimer = null; this.pump(); }, this.retryDelay);
            this.retryDelay = Math.min(this.retryDelay * 2, 30000);
            break;
          }
          const n = (this.attempts.get(op.id) ?? 0) + 1; this.attempts.set(op.id, n);
          const definitive = e instanceof HttpError && e.status >= 400 && e.status < 500;
          if (definitive || n >= 3) {
            this.ops.shift(); this.due.delete(op.id); this.attempts.delete(op.id); void this.db.outboxDelete(op.id);
            this.error = (e as Error).message;
            try { this.hooks.onOpError(op, e as Error); } catch (err) { console.error(err); }
          } else {
            this.pumpTimer = setTimeout(() => { this.pumpTimer = null; this.pump(); }, 1500 * n);
            break;
          }
        }
        this.emit();
      }
    } finally { this.pumping = false; this.emit(); }
  }
  private async execute(op: StoredOp) {
    switch (op.type) {
      case 'put': {
        const f = this.hooks.getFileForPut(op.path);
        if (!f) return;
        const res = await api.putFile(op.path, f.content, f.baseHash);
        this.hooks.onPutResult(op.path, f.content, res);
        return;
      }
      case 'delete':
        try { if (op.folder) await api.deleteFolder(op.path); else await api.deleteFile(op.path); } catch (e) { if (e instanceof HttpError && e.status === 404) return; throw e; }
        return;
      case 'move': { const r = await api.move(op.from, op.to, op.updateLinks); this.hooks.onMoveResult(r); return; }
      case 'mkdir': await api.mkdir(op.path); return;
      case 'upload': { const r = await api.upload(op.blob, op.name, op.dir); this.hooks.onUploadResult(op, r.path); return; }
      case 'config': { const d = this.hooks.getConfigData(op.name); if (d !== undefined) await api.putConfig(op.name, d); return; }
    }
  }

  /* ------------------------------ remote changes ------------------------------ */
  async fullResync(reason: string) {
    const t = await api.tree();
    this.setRevForce(t.rev);
    this.hooks.replaceTree(t.entries, t.rev, reason);
  }
  /** HTTP catch-up: journal since lastRev, or full tree when needed. Safe to call at any time. */
  async reconcile() {
    if (this.reconciling) { this.reconcileAgain = true; return; }
    this.reconciling = true; this.emit();
    try {
      if (!this.hooks.hasTree() || this.lastRev <= 0) await this.fullResync('initial');
      else {
        const r = await api.changes(this.lastRev);
        if (r.reset) await this.fullResync('journal reset');
        else { for (const c of r.changes) this.applyChange(c); this.setRev(r.rev); }
      }
      this.setReachable(true); this.lastSyncAt = Date.now();
      const buf = this.buffered; this.buffered = [];
      for (const c of buf) this.applyChange(c);
      this.pump();
    } catch (e) {
      if (isNetworkError(e)) this.setReachable(false); else { this.error = (e as Error).message; console.warn('[keesidian] reconcile failed', e); }
    } finally {
      this.reconciling = false; this.emit();
      if (this.reconcileAgain) { this.reconcileAgain = false; void this.reconcile(); }
    }
  }
  private applyChange(c: Change) {
    if (c.rev <= this.lastRev) return;
    try { this.hooks.applyRemote(c); } catch (e) { console.error('[keesidian] applyRemote', e); }
    this.setRev(c.rev);
  }

  /* ------------------------------ websocket ------------------------------ */
  private connect() {
    if (this.stopped || this.ws) return;
    let ws: WebSocket;
    try { ws = new WebSocket(wsUrl()); } catch { this.scheduleReconnect(); return; }
    this.ws = ws;
    const openTimer = setTimeout(() => { if (ws.readyState !== WebSocket.OPEN) { try { ws.close(); } catch { /* ignore */ } } }, 8000);
    ws.onopen = () => {
      clearTimeout(openTimer);
      this.connected = true; this.reconnectDelay = 1000; this.lastMsgAt = Date.now();
      try { ws.send(JSON.stringify({ type: 'hello', clientId: clientId() })); } catch { /* ignore */ }
      if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null; }
      this.pingTimer = setInterval(() => {
        if (Date.now() - this.lastMsgAt > 45000) { try { ws.close(); } catch { /* ignore */ } return; }
        try { ws.send(JSON.stringify({ type: 'ping' })); } catch { /* ignore */ }
      }, 20000);
      this.setReachable(true); this.emit();
    };
    ws.onmessage = (ev) => {
      this.lastMsgAt = Date.now();
      let m: { type: string } & Record<string, unknown>;
      try { m = JSON.parse(String(ev.data)); } catch { return; }
      void this.onMessage(m);
    };
    const closed = () => {
      clearTimeout(openTimer);
      if (this.ws !== ws) return;
      this.ws = null; this.connected = false;
      if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
      if (this.stopped) return;
      void this.probe();
      this.startPolling();
      this.scheduleReconnect();
      this.emit();
    };
    ws.onclose = closed; ws.onerror = () => { /* onclose follows */ };
  }
  private scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    const d = this.reconnectDelay; this.reconnectDelay = Math.min(d * 2, 30000);
    this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this.connect(); }, d);
  }
  /** WS is down: find out whether the server is reachable over plain HTTP */
  private async probe() {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000);
    try { const r = await fetch(apiUrl('/api/health'), { signal: ctl.signal, cache: 'no-store' }); this.setReachable(r.ok); }
    catch { this.setReachable(false); }
    finally { clearTimeout(t); this.emit(); }
  }
  /** WS blocked but HTTP works: poll the change journal */
  private startPolling() {
    if (this.pollTimer || this.stopped) return;
    this.pollTimer = setInterval(() => { if (!this.connected) { void this.reconcile(); this.pump(); } else if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null; } }, 5000);
  }
  private async onMessage(m: { type: string } & Record<string, unknown>) {
    switch (m.type) {
      case 'hello': {
        const sid = String(m.serverId ?? ''); const rev = Number(m.rev ?? 0);
        if (this.serverId && sid && sid !== this.serverId) {
          this.serverId = sid; this.persistMeta();
          try { await this.fullResync('server changed'); } catch (e) { if (isNetworkError(e)) this.setReachable(false); }
        } else {
          if (sid) { this.serverId = sid; this.persistMeta(); }
          if (rev < this.lastRev) { try { await this.fullResync('server rev went backwards'); } catch { /* retry later */ } }
          else await this.reconcile();
        }
        this.pump();
        break;
      }
      case 'change': {
        const c: Change = { rev: Number(m.rev), op: m.op as Change['op'], path: String(m.path), from: m.from as string | undefined, hash: m.hash as string | undefined, mtime: m.mtime as number | undefined, origin: m.origin as string | undefined };
        if (this.reconciling) this.buffered.push(c); else this.applyChange(c);
        this.emit();
        break;
      }
      case 'config': this.hooks.onConfig(String(m.name)); break;
      case 'themes': this.hooks.onThemes(); break;
      default: break;
    }
  }
}
