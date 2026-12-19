// Inline PDF preview window: shows only pages start..end of a vault PDF in a bordered, scrollable, resizable box.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Maximize2, Minus, Plus, Settings, ChevronLeft, ChevronRight } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { vault } from '../../store/vault';
import { workspace } from '../../layout/workspace';
import { loadPdfDoc, requestPdfPage } from './pdfjs';
import { PdfPages } from './pdfPages';
import { clampRange } from './pdfSyntax';
import { basename } from '../lib/util';
import '../editor.css';

export interface PdfEmbedProps {
  path: string;
  /** inclusive 1-based range; omitted = whole document */
  pages?: [number, number];
  height?: number;
  /** show the gear (edit range) button */
  onEdit?(): void;
  /** called when the user finishes dragging the resize handle */
  onHeightChange?(h: number): void;
}

const MIN_H = 120;
const STEP = 1.2;

export default function PdfEmbed({ path, pages, height, onEdit, onHeightChange }: PdfEmbedProps) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [h, setH] = useState(height && height > 40 ? height : 420);
  const [mode, setMode] = useState<'fit' | number>('fit');
  const [cur, setCur] = useState(0);
  const [pct, setPct] = useState(100);
  const scroller = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<PdfPages | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const total = doc?.numPages ?? 0;
  const [start, end] = doc ? clampRange(pages?.[0], pages?.[1], total) : [pages?.[0] ?? 1, pages?.[1] ?? 1];

  useEffect(() => { if (height && height > 40) setH(height); }, [height]);

  useEffect(() => {
    let dead = false;
    setDoc(null); setError(null);
    loadPdfDoc(vault.rawUrl(path)).then(d => { if (!dead) setDoc(d); }).catch(e => { if (!dead) setError((e as Error)?.message || 'Failed to load PDF'); });
    return () => { dead = true; };
  }, [path]);

  const fitScale = useCallback((): number => {
    const sc = scroller.current, pg = pagesRef.current;
    if (!sc || !pg) return 1;
    return Math.max(0.2, (sc.clientWidth - 16) / pg.baseWidth);
  }, []);

  const applyScale = useCallback(() => {
    const pg = pagesRef.current;
    if (!pg) return;
    const s = modeRef.current === 'fit' ? fitScale() : modeRef.current;
    pg.setScale(s);
    setPct(Math.round(s * 100));
  }, [fitScale]);

  useEffect(() => {
    if (!doc || !scroller.current || !host.current) return;
    const list: number[] = [];
    for (let p = start; p <= end; p++) list.push(p);
    const pg = new PdfPages({ scroller: scroller.current, host: host.current, doc, pages: list, scale: 1, onCurrentPage: setCur });
    pagesRef.current = pg;
    let dead = false;
    void pg.init().then(() => { if (!dead) { applyScale(); setCur(start); } });
    const ro = new ResizeObserver(() => { if (modeRef.current === 'fit') applyScale(); });
    ro.observe(scroller.current);
    return () => { dead = true; ro.disconnect(); pg.destroy(); pagesRef.current = null; };
  }, [doc, start, end, applyScale]);

  useEffect(() => { applyScale(); }, [mode, applyScale]);

  const zoom = (f: number) => {
    const s = pagesRef.current?.getScale() ?? 1;
    setMode(Math.min(5, Math.max(0.25, s * f)));
  };

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const y0 = e.clientY, h0 = h;
    let last = h0;
    const move = (ev: PointerEvent) => { last = Math.max(MIN_H, Math.min(4000, Math.round(h0 + ev.clientY - y0))); setH(last); };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (last !== h0) onHeightChange?.(last);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const openFull = () => {
    requestPdfPage(path, cur || start);
    workspace.openFile(path, { newTab: true, subpath: `#page=${cur || start}` });
  };

  const whole = doc != null && start === 1 && end === total;
  const range = start === end ? `Page ${start}` : `Pages ${start}–${end}`;
  const goto = (d: number) => {
    const p = Math.min(end, Math.max(start, (cur || start) + d));
    pagesRef.current?.scrollToPage(p, true);
  };

  return (
    <div className="k-pdf-embed" data-path={path}>
      <div className="k-pdf-toolbar">
        <span className="k-pdf-title" title={path}>{basename(path)}</span>
        <span className="k-pdf-spacer" />
        {doc && end > start && (
          <>
            <button type="button" className="clickable-icon" aria-label="Previous page" onClick={() => goto(-1)}><ChevronLeft size={16} /></button>
            <button type="button" className="clickable-icon" aria-label="Next page" onClick={() => goto(1)}><ChevronRight size={16} /></button>
          </>
        )}
        <span className="k-pdf-pageinfo">{doc ? (whole ? `${cur || start} / ${total}` : `${range}${end > start ? ` (${cur || start})` : ''} of ${total}`) : error ? '' : 'Loading…'}</span>
        <button type="button" className="clickable-icon" aria-label="Zoom out" onClick={() => zoom(1 / STEP)}><Minus size={16} /></button>
        <span className="k-pdf-zoom">{pct}%</span>
        <button type="button" className="clickable-icon" aria-label="Zoom in" onClick={() => zoom(STEP)}><Plus size={16} /></button>
        <button type="button" className={'clickable-icon' + (mode === 'fit' ? ' is-active' : '')} aria-label="Fit width" onClick={() => setMode('fit')}><Maximize2 size={16} /></button>
        {onEdit && <button type="button" className="clickable-icon" aria-label="Edit page range" onClick={onEdit}><Settings size={16} /></button>}
        <button type="button" className="clickable-icon" aria-label="Open full PDF" onClick={openFull}><ExternalLink size={16} /></button>
      </div>
      <div className="k-pdf-scroll" ref={scroller} style={{ height: h }}>
        {error ? <div className="k-pdf-error">Could not load “{basename(path)}”: {error}</div> : <div className="k-pdf-pages" ref={host} />}
      </div>
      <div className="k-pdf-resize" onPointerDown={startResize} role="separator" aria-label="Resize" aria-orientation="horizontal"><span /></div>
    </div>
  );
}
