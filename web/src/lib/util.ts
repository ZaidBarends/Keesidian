export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export function uid(prefix = ''): string {
  return prefix + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}
export function clamp(n: number, lo: number, hi: number): number { return Math.min(hi, Math.max(lo, n)); }
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface Debounced<A extends unknown[]> { (...a: A): void; flush(): void; cancel(): void; pending(): boolean; }
export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number): Debounced<A> {
  let t: ReturnType<typeof setTimeout> | null = null; let last: A | null = null;
  const d = ((...a: A) => { last = a; if (t) clearTimeout(t); t = setTimeout(() => { t = null; const l = last!; last = null; fn(...l); }, ms); }) as Debounced<A>;
  d.flush = () => { if (t) { clearTimeout(t); t = null; const l = last!; last = null; fn(...l); } };
  d.cancel = () => { if (t) clearTimeout(t); t = null; last = null; };
  d.pending = () => t !== null;
  return d;
}

export function fmtBytes(n: number): string {
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
  return (n / 1073741824).toFixed(2) + ' GB';
}
/** structural equality for plain JSON-like data, with identity shortcut and a depth limit (falls back to identity) */
export function deepEqual(a: unknown, b: unknown, depth = 5): boolean {
  if (Object.is(a, b)) return true;
  if (depth <= 0 || typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[]; if (a.length !== bb.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], bb[i], depth - 1)) return false;
    return true;
  }
  const ka = Object.keys(a as object); const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], depth - 1)) return false;
  return true;
}
export function fuzzyScore(query: string, text: string): { score: number; ranges: [number, number][] } | null {
  if (!query) return { score: 0, ranges: [] };
  const q = query.toLowerCase(); const t = text.toLowerCase();
  const idx = t.indexOf(q);
  if (idx >= 0) {
    let score = 100 - Math.min(idx, 50) - Math.min(t.length - q.length, 50) * 0.3;
    if (idx === 0) score += 30;
    else if (/[\s/_\-.]/.test(t[idx - 1])) score += 15;
    return { score, ranges: [[idx, idx + q.length]] };
  }
  // word-wise: every whitespace separated token must match somewhere
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) {
    const ranges: [number, number][] = []; let score = 40;
    for (const tk of tokens) { const i = t.indexOf(tk); if (i < 0) { score = -1; break; } ranges.push([i, i + tk.length]); }
    if (score > 0) return { score, ranges: ranges.sort((x, y) => x[0] - y[0]) };
  }
  // subsequence
  let qi = 0; const ranges: [number, number][] = []; let score = 20; let prev = -2;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] === q[qi]) {
      if (i === prev + 1) { ranges[ranges.length - 1][1] = i + 1; score += 4; } else { ranges.push([i, i + 1]); score -= 1; }
      if (i === 0 || /[\s/_\-.]/.test(t[i - 1])) score += 3;
      prev = i; qi++;
    }
  }
  if (qi < q.length) return null;
  return { score: score - t.length * 0.05, ranges };
}
export function copyText(s: string): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(s).catch(() => legacyCopy(s));
  legacyCopy(s); return Promise.resolve();
}
function legacyCopy(s: string) {
  const ta = document.createElement('textarea'); ta.value = s; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch { /* ignore */ } ta.remove();
}
