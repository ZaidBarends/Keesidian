// Persistent monotonic change journal. Lines of JSON in DATA_DIR/journal.jsonl, state in state.json.
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Change } from './types.js';
import { writeFileAtomic } from './vault.js';

const DEFAULT_RETAIN = 20000;
const DEFAULT_COMPACT_AT = 40000;

export class Journal {
  rev = 0;
  serverId = crypto.randomUUID();
  /** oldest revision NOT available any more: changes with rev <= floor were dropped */
  floor = 0;
  private changes: Change[] = [];
  private queue: Promise<void> = Promise.resolve();
  private stateTimer: NodeJS.Timeout | null = null;
  private linesOnDisk = 0;
  private readonly logFile: string;
  private readonly stateFile: string;

  constructor(private dir: string, private opts: { retain?: number; compactAt?: number } = {}) {
    this.logFile = path.join(dir, 'journal.jsonl');
    this.stateFile = path.join(dir, 'state.json');
  }

  async load(): Promise<void> {
    await fsp.mkdir(this.dir, { recursive: true });
    try {
      const st = JSON.parse(await fsp.readFile(this.stateFile, 'utf8'));
      if (typeof st.serverId === 'string') this.serverId = st.serverId;
      if (Number.isInteger(st.rev)) this.rev = st.rev;
      if (Number.isInteger(st.floor)) this.floor = st.floor;
    } catch { /* first start */ }
    try {
      const text = await fsp.readFile(this.logFile, 'utf8');
      for (const line of text.split('\n')) {
        if (!line) continue;
        try {
          const c = JSON.parse(line) as Change;
          if (Number.isInteger(c.rev)) { this.changes.push(c); this.linesOnDisk++; }
        } catch { /* torn last line */ }
      }
    } catch { /* none */ }
    const last = this.changes.at(-1);
    if (last && last.rev > this.rev) this.rev = last.rev;
    this.changes = this.changes.filter((c) => c.rev > this.floor);
    if (this.changes.length && this.changes[0].rev > this.floor + 1 && this.floor === 0 && this.changes[0].rev > 1) {
      // log lost its head (manual truncation): be safe
      this.floor = this.changes[0].rev - 1;
    }
    await this.saveState();
  }

  /** Append a change; assigns the next rev. Synchronous in memory, durable shortly after. */
  append(c: Omit<Change, 'rev'>): Change {
    const change: Change = { rev: ++this.rev, ...c };
    for (const k of Object.keys(change) as (keyof Change)[]) if (change[k] === undefined) delete change[k];
    this.changes.push(change);
    this.linesOnDisk++;
    const line = JSON.stringify(change) + '\n';
    this.queue = this.queue.then(() => fsp.appendFile(this.logFile, line)).catch((e) => console.error('journal write failed', e));
    if (this.changes.length > (this.opts.compactAt ?? DEFAULT_COMPACT_AT)) this.compact();
    this.scheduleState();
    return change;
  }

  since(rev: number): { rev: number; reset: boolean; changes: Change[] } {
    if (!Number.isInteger(rev) || rev < 0) return { rev: this.rev, reset: true, changes: [] };
    if (rev > this.rev || rev < this.floor) return { rev: this.rev, reset: true, changes: [] };
    // binary search first change with rev > since
    let lo = 0, hi = this.changes.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.changes[mid].rev <= rev) lo = mid + 1; else hi = mid; }
    return { rev: this.rev, reset: false, changes: this.changes.slice(lo) };
  }

  /** Drop the oldest entries; clients older than the new floor must do a full re-sync. */
  private compact() {
    const dropped = this.changes.splice(0, this.changes.length - (this.opts.retain ?? DEFAULT_RETAIN));
    if (dropped.length) this.floor = dropped[dropped.length - 1].rev;
    const body = this.changes.map((c) => JSON.stringify(c)).join('\n') + '\n';
    this.linesOnDisk = this.changes.length;
    this.queue = this.queue.then(() => writeFileAtomic(this.logFile, body)).catch((e) => console.error('journal compact failed', e));
  }

  private scheduleState() {
    if (this.stateTimer) return;
    this.stateTimer = setTimeout(() => { this.stateTimer = null; void this.saveState(); }, 1000);
    this.stateTimer.unref?.();
  }

  async saveState(): Promise<void> {
    const body = JSON.stringify({ serverId: this.serverId, rev: this.rev, floor: this.floor });
    this.queue = this.queue.then(() => writeFileAtomic(this.stateFile, body)).catch((e) => console.error('state write failed', e));
    await this.queue;
  }

  async flush(): Promise<void> {
    if (this.stateTimer) { clearTimeout(this.stateTimer); this.stateTimer = null; }
    await this.saveState();
  }
}

