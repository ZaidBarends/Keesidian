// Full PDF viewer tab (opened for .pdf files from the explorer or "open full PDF").
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, Minus, PanelLeft, Plus, Search, ArrowLeftRight } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { vault } from '../../store/vault';
import { loadPdfDoc, takePdfPage } from './pdfjs';
import { PdfPages } from './pdfPages';
import '../editor.css';

const STEP = 1.2;

export default function PdfViewerView({ path, page: initialPage }: { path: string; page?: number }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'fit' | 'page' | number>('fit');
  const [pct, setPct] = useState(100);
  const [cur, setCur] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [thumbs, setThumbs] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<number[]>([]);
  const [hitIdx, setHitIdx] = useState(0);
  const [searching, setSearching] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const thumbScroller = useRef<HTMLDivElement>(null);
  const thumbHost = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<PdfPages | null>(null);
  const lastQuery = useRef('');
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const total = doc?.numPages ?? 0;

  useEffect(() => {
    let dead = false;
    setDoc(null); setError(null);
    loadPdfDoc(vault.rawUrl(path)).then(d => { if (!dead) setDoc(d); }).catch(e => { if (!dead) setError((e as Error)?.message || 'Failed to load PDF'); });
    return () => { dead = true; };
  }, [path]);

  const computeScale = useCallback((): number => {
    const sc = scroller.current, pg = pagesRef.current;
    if (!sc || !pg) return 1;
    const m = modeRef.current;
    if (typeof m === 'number') return m;
    const fw = (sc.clientWidth - 32) / pg.baseWidth;
    if (m === 'fit') return Math.max(0.2, fw);
    return Math.max(0.2, Math.min(fw, (sc.clientHeight - 24) / pg.baseHeight));
  }, []);

  const apply = useCallback(() => {
    const pg = pagesRef.current;
    if (!pg) return;
    const s = computeScale();
    pg.setScale(s);
    setPct(Math.round(s * 100));
  }, [computeScale]);

  useEffect(() => {
    if (!doc || !scroller.current || !host.current) return;
    const list = Array.from({ length: doc.numPages }, (_, i) => i + 1);
    const pg = new PdfPages({ scroller: scroller.current, host: host.current, doc, pages: list, scale: 1, onCurrentPage: p => { setCur(p); setPageInput(String(p)); } });
    pagesRef.current = pg;
    let dead = false;
    void pg.init().then(() => {
      if (dead) return;
      apply();
      const want = initialPage ?? takePdfPage(path);
      if (want) requestAnimationFrame(() => pg.scrollToPage(Math.min(Math.max(1, want), doc.numPages)));
    });
    const ro = new ResizeObserver(() => { if (modeRef.current === 'fit' || modeRef.current === 'page') apply(); });
    ro.observe(scroller.current);
    return () => { dead = true; ro.disconnect(); pg.destroy(); pagesRef.current = null; };
  }, [doc, apply, path, initialPage]);

  useEffect(() => { apply(); }, [mode, apply]);

  // thumbnails sidebar
  useEffect(() => {
    if (!doc || !thumbs || !thumbScroller.current || !thumbHost.current) return;
    const list = Array.from({ length: doc.numPages }, (_, i) => i + 1);
    const tp = new PdfPages({
      scroller: thumbScroller.current, host: thumbHost.current, doc, pages: list, scale: 0.18, textLayer: false, maxDpr: 1.5,
      onClickPage: p => pagesRef.current?.scrollToPage(p),
    });
    void tp.init();
    return () => tp.destroy();
  }, [doc, thumbs]);

  const goPage = (p: number) => {
    if (!doc) return;
    const n = Math.min(doc.numPages, Math.max(1, Math.floor(p) || 1));
    pagesRef.current?.scrollToPage(n);
    setCur(n); setPageInput(String(n));
  };

  const zoom = (f: number) => setMode(Math.min(6, Math.max(0.2, (pagesRef.current?.getScale() ?? 1) * f)));

  const runSearch = async () => {
    const q = query.trim().toLowerCase();
    if (!doc || !q) { setHits([]); return; }
    setSearching(true);
    const found: number[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      try {
        const page = await doc.getPage(p);
        const tc = await page.getTextContent();
        const text = tc.items.map(i => ('str' in i ? i.str : '')).join(' ').toLowerCase();
        if (text.includes(q)) found.push(p);
      } catch { /* skip page */ }
    }
    setSearching(false);
    setHits(found);
    setHitIdx(0);
    if (found.length) goPage(found[0]);
  };
  const stepHit = (d: number) => {
    if (!hits.length) return;
    const i = (hitIdx + d + hits.length) % hits.length;
    setHitIdx(i);
    goPage(hits[i]);
  };

  return (
    <div className="k-pdf-viewer">
      <div className="k-pdf-viewer-toolbar">
        <button type="button" className={'clickable-icon' + (thumbs ? ' is-active' : '')} aria-label="Toggle thumbnails" onClick={() => setThumbs(t => !t)}><PanelLeft size={18} /></button>
        <button type="button" className="clickable-icon" aria-label="Previous page" onClick={() => goPage(cur - 1)}><ChevronLeft size={18} /></button>
        <input className="k-pdf-page-input" value={pageInput} inputMode="numeric" aria-label="Page number"
          onChange={e => setPageInput(e.target.value.replace(/\D/g, ''))}
          onKeyDown={e => { if (e.key === 'Enter') goPage(parseInt(pageInput, 10)); }}
          onBlur={() => setPageInput(String(cur))} />
        <span className="k-pdf-total">/ {total || '–'}</span>
        <button type="button" className="clickable-icon" aria-label="Next page" onClick={() => goPage(cur + 1)}><ChevronRight size={18} /></button>
        <span className="k-pdf-spacer" />
        <div className="k-pdf-search">
          <Search size={14} />
          <input type="search" placeholder="Search" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key !== 'Enter') return; const q = query.trim().toLowerCase(); if (hits.length && q === lastQuery.current) stepHit(e.shiftKey ? -1 : 1); else { lastQuery.current = q; void runSearch(); } }} />
          {searching ? <span className="k-pdf-total">…</span> : query && <span className="k-pdf-total">{hits.length ? `${hitIdx + 1}/${hits.length} pages` : 'no results'}</span>}
        </div>
        <button type="button" className="clickable-icon" aria-label="Zoom out" onClick={() => zoom(1 / STEP)}><Minus size={18} /></button>
        <span className="k-pdf-zoom">{pct}%</span>
        <button type="button" className="clickable-icon" aria-label="Zoom in" onClick={() => zoom(STEP)}><Plus size={18} /></button>
        <button type="button" className={'clickable-icon' + (mode === 'fit' ? ' is-active' : '')} aria-label="Fit width" onClick={() => setMode('fit')}><ArrowLeftRight size={18} /></button>
        <button type="button" className={'clickable-icon' + (mode === 'page' ? ' is-active' : '')} aria-label="Fit page" onClick={() => setMode('page')}><Maximize2 size={18} /></button>
      </div>
      <div className="k-pdf-viewer-body">
        {thumbs && <div className="k-pdf-thumbs" ref={thumbScroller}><div className="k-pdf-pages" ref={thumbHost} /></div>}
        <div className="k-pdf-viewer-scroll" ref={scroller}>
          {error ? <div className="k-pdf-error">Could not load PDF: {error}</div> : <div className="k-pdf-pages" ref={host}>{!doc && <div className="k-pdf-loading">Loading…</div>}</div>}
        </div>
      </div>
    </div>
  );
}
