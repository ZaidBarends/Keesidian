// Lazily rendered, scrollable list of PDF pages (canvas + text layer) used by PdfEmbed, PdfViewerView and thumbnails.
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { loadPdfjs } from './pdfjs';

export interface PdfPagesOptions {
  scroller: HTMLElement;
  host: HTMLElement;
  doc: PDFDocumentProxy;
  pages: number[];
  scale: number;
  textLayer?: boolean;
  maxDpr?: number;
  onCurrentPage?(page: number): void;
  onClickPage?(page: number): void;
}

interface Slot {
  page: number;
  el: HTMLDivElement;
  canvas: HTMLCanvasElement | null;
  text: HTMLDivElement | null;
  /** page size at scale 1 */
  w: number; h: number;
  rendered: number; // scale rendered at (0 = none)
  task: RenderTask | null;
  token: number;
  visible: boolean;
}

export class PdfPages {
  private slots: Slot[] = [];
  private io: IntersectionObserver | null = null;
  private scale: number;
  private destroyed = false;
  private raf = 0;
  private lastCurrent = 0;
  baseWidth = 612;
  baseHeight = 792;

  constructor(private o: PdfPagesOptions) { this.scale = o.scale; }

  async init(): Promise<void> {
    const { doc, pages, host } = this.o;
    try {
      const first = await doc.getPage(pages[0]);
      const vp = first.getViewport({ scale: 1 });
      this.baseWidth = vp.width; this.baseHeight = vp.height;
    } catch { /* keep defaults */ }
    if (this.destroyed) return;
    host.textContent = '';
    for (const p of pages) {
      const el = document.createElement('div');
      el.className = 'k-pdf-page';
      el.dataset.page = String(p);
      const s: Slot = { page: p, el, canvas: null, text: null, w: this.baseWidth, h: this.baseHeight, rendered: 0, task: null, token: 0, visible: false };
      this.size(s);
      if (this.o.onClickPage) el.addEventListener('click', () => this.o.onClickPage!(p));
      host.appendChild(el);
      this.slots.push(s);
    }
    this.io = new IntersectionObserver(entries => {
      for (const en of entries) {
        const s = this.slots.find(x => x.el === en.target);
        if (!s) continue;
        s.visible = en.isIntersecting;
        if (en.isIntersecting) void this.render(s);
        else if (this.slots.length > 10) this.release(s);
      }
    }, { root: this.o.scroller, rootMargin: '400px 0px' });
    for (const s of this.slots) this.io.observe(s.el);
    this.o.scroller.addEventListener('scroll', this.onScroll, { passive: true });
    this.onScroll();
  }

  private size(s: Slot): void {
    s.el.style.width = Math.floor(s.w * this.scale) + 'px';
    s.el.style.height = Math.floor(s.h * this.scale) + 'px';
    s.el.style.setProperty('--scale-factor', String(this.scale));
    s.el.style.setProperty('--total-scale-factor', String(this.scale));
  }

  private release(s: Slot): void {
    s.token++;
    try { s.task?.cancel(); } catch { /* */ }
    s.task = null;
    s.canvas?.remove(); s.canvas = null;
    s.text?.remove(); s.text = null;
    s.rendered = 0;
  }

  private async render(s: Slot): Promise<void> {
    if (this.destroyed || s.rendered === this.scale) return;
    const token = ++s.token;
    try { s.task?.cancel(); } catch { /* */ }
    let page: PDFPageProxy;
    try { page = await this.o.doc.getPage(s.page); } catch { return; }
    if (this.destroyed || token !== s.token) return;
    const scale = this.scale;
    const vp = page.getViewport({ scale });
    const base = page.getViewport({ scale: 1 });
    s.w = base.width; s.h = base.height;
    this.size(s);
    const dpr = Math.min(window.devicePixelRatio || 1, this.o.maxDpr ?? 2.5);
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    const task = page.render({ canvas, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined } as Parameters<PDFPageProxy['render']>[0]);
    s.task = task;
    try { await task.promise; } catch { return; } // cancelled
    if (this.destroyed || token !== s.token) return;
    s.task = null;
    s.canvas?.remove();
    s.canvas = canvas;
    s.el.insertBefore(canvas, s.el.firstChild);
    s.rendered = scale;
    if (this.o.textLayer !== false) {
      try {
        const lib = await loadPdfjs();
        const div = document.createElement('div');
        div.className = 'textLayer';
        const tl = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: div, viewport: vp });
        await tl.render();
        if (this.destroyed || token !== s.token) return;
        s.text?.remove();
        s.text = div;
        s.el.appendChild(div);
      } catch { /* text layer is optional */ }
    }
    this.onScroll();
  }

  setScale(scale: number): void {
    if (Math.abs(scale - this.scale) < 0.0005) return;
    this.scale = scale;
    for (const s of this.slots) {
      s.token++;
      try { s.task?.cancel(); } catch { /* */ }
      s.task = null;
      this.size(s);
      s.rendered = 0;
      // keep the old canvas stretched (cheap preview) until the new render replaces it
      if (s.text) { s.text.remove(); s.text = null; }
    }
    this.io?.disconnect();
    for (const s of this.slots) this.io?.observe(s.el);
  }

  getScale(): number { return this.scale; }

  private onScroll = (): void => {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (this.destroyed || !this.o.onCurrentPage) return;
      const sr = this.o.scroller.getBoundingClientRect();
      const probe = sr.top + Math.min(sr.height * 0.35, 200);
      let cur = this.slots[0]?.page ?? 1;
      for (const s of this.slots) {
        const r = s.el.getBoundingClientRect();
        if (r.top <= probe) cur = s.page; else break;
      }
      if (cur !== this.lastCurrent) { this.lastCurrent = cur; this.o.onCurrentPage(cur); }
    });
  };

  scrollToPage(page: number, smooth = false): void {
    const s = this.slots.find(x => x.page === page);
    if (!s) return;
    const sr = this.o.scroller.getBoundingClientRect();
    const r = s.el.getBoundingClientRect();
    this.o.scroller.scrollTo({ top: this.o.scroller.scrollTop + (r.top - sr.top) - 8, behavior: smooth ? 'smooth' : 'auto' });
  }

  destroy(): void {
    this.destroyed = true;
    this.io?.disconnect();
    this.o.scroller.removeEventListener('scroll', this.onScroll);
    if (this.raf) cancelAnimationFrame(this.raf);
    for (const s of this.slots) { try { s.task?.cancel(); } catch { /* */ } }
    this.slots = [];
    this.o.host.textContent = '';
  }
}
