// "Insert PDF preview…" modal: pick (or upload) a PDF, choose the page range, see a live thumbnail, insert the embed syntax.
import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Upload } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { vault } from '../../store/vault';
import { workspace } from '../../layout/workspace';
import { loadPdfDoc, loadPdfData } from './pdfjs';
import { formatPdfEmbed } from './pdfSyntax';
import { linkTextFor } from '../lib/vaultUtil';
import { basename } from '../lib/util';
import '../editor.css';

export interface InsertPdfOptions {
  notePath: string;
  initial?: { path: string; start: number; end: number; height?: number };
  onInsert: (syntax: string) => void;
}

export function openInsertPdfModal(opts: InsertPdfOptions): void {
  workspace.openModal(close => <InsertPdfDialog {...opts} close={close} />, {
    className: 'k-insert-pdf-modal',
    title: opts.initial ? 'Edit PDF preview' : 'Insert PDF preview',
  });
}

/** simple subsequence fuzzy score; -1 = no match */
export function fuzzyScore(q: string, s: string): number {
  q = q.toLowerCase(); s = s.toLowerCase();
  if (!q) return 0;
  const idx = s.indexOf(q);
  if (idx >= 0) return 1000 - idx - s.length * 0.1;
  let qi = 0, score = 0, last = -2;
  for (let i = 0; i < s.length && qi < q.length; i++) {
    if (s[i] === q[qi]) { score += i === last + 1 ? 3 : 1; last = i; qi++; }
  }
  return qi === q.length ? score - s.length * 0.05 : -1;
}

function InsertPdfDialog({ notePath, initial, onInsert, close }: InsertPdfOptions & { close: () => void }) {
  const [query, setQuery] = useState('');
  const [path, setPath] = useState<string | null>(initial?.path ?? null);
  const [localDoc, setLocalDoc] = useState<PDFDocumentProxy | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const initialWhole = !!initial && !initial.start;
  const [start, setStart] = useState(String(initial?.start || 1));
  const [end, setEnd] = useState(String(initial?.end || initial?.start || 1));
  const [whole, setWhole] = useState(initialWhole);
  const [height, setHeight] = useState(initial?.height ? String(initial.height) : '');
  const fileInput = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const entries = vault.entries;

  const pdfs = useMemo(() => entries.filter(e => e.type === 'file' && /\.pdf$/i.test(e.path)).map(e => e.path), [entries]);
  const shown = useMemo(() => {
    if (!query.trim()) return pdfs.slice(0, 200);
    return pdfs.map(p => ({ p, s: fuzzyScore(query.trim(), p) })).filter(x => x.s >= 0).sort((a, b) => b.s - a.s).slice(0, 100).map(x => x.p);
  }, [pdfs, query]);

  // load the selected document
  useEffect(() => {
    if (!path) { setDoc(null); return; }
    if (localDoc && uploadedPathRef.current === path) { setDoc(localDoc); return; }
    let dead = false;
    setLoadErr(null);
    loadPdfDoc(vault.rawUrl(path)).then(d => { if (!dead) setDoc(d); }).catch(e => { if (!dead) { setDoc(null); setLoadErr((e as Error)?.message || 'Could not open PDF'); } });
    return () => { dead = true; };
  }, [path, localDoc]);
  const uploadedPathRef = useRef<string | null>(null);

  const total = doc?.numPages ?? 0;
  const s = parseInt(start, 10), e = parseInt(end, 10);
  const rangeOk = whole || (Number.isFinite(s) && Number.isFinite(e) && s >= 1 && e >= s && (!total || e <= total));
  const previewPage = whole ? 1 : Math.min(Math.max(1, Number.isFinite(s) ? s : 1), total || 1);

  // live thumbnail
  useEffect(() => {
    const c = canvas.current;
    if (!doc || !c) return;
    let dead = false;
    let task: { cancel(): void; promise: Promise<unknown> } | null = null;
    (async () => {
      try {
        const page = await doc.getPage(previewPage);
        if (dead) return;
        const base = page.getViewport({ scale: 1 });
        const scale = 240 / base.width;
        const vp = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        c.width = Math.floor(vp.width * dpr); c.height = Math.floor(vp.height * dpr);
        c.style.width = Math.floor(vp.width) + 'px'; c.style.height = Math.floor(vp.height) + 'px';
        task = page.render({ canvas: c, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined } as Parameters<typeof page.render>[0]);
        await task.promise;
      } catch { /* cancelled or failed */ }
    })();
    return () => { dead = true; try { task?.cancel(); } catch { /* */ } };
  }, [doc, previewPage]);

  // when a doc loads, make the end not exceed the page count
  useEffect(() => {
    if (!total) return;
    setStart(v => { const n = parseInt(v, 10); return Number.isFinite(n) && n >= 1 && n <= total ? v : '1'; });
    setEnd(v => { const n = parseInt(v, 10); return Number.isFinite(n) && n >= 1 && n <= total ? v : String(Math.min(total, parseInt(start, 10) || 1)); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total]);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setUploadErr(null);
    setUploading(true);
    try {
      let local: PDFDocumentProxy | null = null;
      try { local = await loadPdfData(await f.arrayBuffer()); } catch { local = null; }
      if (!local) throw new Error('This file is not a readable PDF.');
      const dest = await vault.upload(f, { dir: vault.attachmentDirFor(notePath) });
      uploadedPathRef.current = dest;
      setLocalDoc(local);
      setPath(dest);
      setStart('1'); setEnd('1');
    } catch (err) {
      setUploadErr((err as Error).message || 'Upload failed');
    } finally { setUploading(false); }
  };

  const insert = () => {
    if (!path || !rangeOk) return;
    const h = parseInt(height, 10);
    const syntax = formatPdfEmbed({
      link: vault.config?.useMarkdownLinks ? path : linkTextFor(path),
      start: whole ? undefined : s, end: whole ? undefined : e,
      height: Number.isFinite(h) && h > 80 ? h : undefined,
      markdown: !!vault.config?.useMarkdownLinks,
    });
    onInsert(syntax);
    close();
  };

  return (
    <div className="k-insert-pdf">
      <div className="k-insert-pdf-cols">
        <div className="k-insert-pdf-left">
          <div className="setting-item-name">PDF file</div>
          <input className="prompt-input k-insert-pdf-search" type="text" placeholder="Search PDFs in vault…" value={query} onChange={ev => setQuery(ev.target.value)} autoFocus={!initial} />
          <div className="k-insert-pdf-list suggestion-container">
            {shown.length === 0 && <div className="suggestion-empty">{pdfs.length ? 'No matching PDFs' : 'No PDFs in the vault yet — upload one below'}</div>}
            {shown.map(p => (
              <div key={p} className={'suggestion-item' + (p === path ? ' is-selected' : '')} onClick={() => { setPath(p); if (p !== path) { setStart('1'); setEnd('1'); } }}>
                <FileText size={14} className="k-insert-pdf-icon" />
                <span className="suggestion-content"><span className="suggestion-title">{basename(p)}</span>{p.includes('/') && <span className="suggestion-note">{p.slice(0, p.lastIndexOf('/'))}</span>}</span>
              </div>
            ))}
          </div>
          <div className="k-insert-pdf-upload">
            <input ref={fileInput} type="file" accept="application/pdf,.pdf" hidden onChange={ev => { void onFile(ev.target.files?.[0]); ev.target.value = ''; }} />
            <button type="button" onClick={() => fileInput.current?.click()} disabled={uploading}><Upload size={14} /> {uploading ? 'Uploading…' : 'Upload PDF from device'}</button>
            {uploadErr && <div className="k-insert-pdf-error">{uploadErr}</div>}
          </div>
        </div>
        <div className="k-insert-pdf-right">
          <div className="k-insert-pdf-thumb">
            {doc ? <canvas ref={canvas} /> : <div className="k-insert-pdf-thumb-empty">{loadErr ? loadErr : path ? 'Loading…' : 'Select a PDF'}</div>}
          </div>
          <div className="k-insert-pdf-range">
            <div className="setting-item-description">{doc ? `${total} page${total === 1 ? '' : 's'} in this PDF` : '\u00a0'}</div>
            <label className="k-insert-pdf-whole"><input type="checkbox" checked={whole} onChange={ev => setWhole(ev.target.checked)} /> Whole document</label>
            <div className="k-insert-pdf-fields">
              <label>From page <input type="number" min={1} max={total || undefined} value={start} disabled={whole} onChange={ev => { setStart(ev.target.value); const n = parseInt(ev.target.value, 10); const en = parseInt(end, 10); if (Number.isFinite(n) && (!Number.isFinite(en) || en < n)) setEnd(ev.target.value); }} /></label>
              <label>To page <input type="number" min={1} max={total || undefined} value={end} disabled={whole} onChange={ev => setEnd(ev.target.value)} /></label>
              <label>Height (px) <input type="number" min={120} placeholder="420" value={height} onChange={ev => setHeight(ev.target.value)} /></label>
            </div>
            {!rangeOk && path && <div className="k-insert-pdf-error">{total ? `Enter a valid range between 1 and ${total}.` : 'Enter a valid page range.'}</div>}
          </div>
        </div>
      </div>
      <div className="modal-button-container">
        <button type="button" className="mod-cta" disabled={!path || !rangeOk || uploading} onClick={insert}>{initial ? 'Update' : 'Insert'}</button>
        <button type="button" onClick={close}>Cancel</button>
      </div>
    </div>
  );
}
