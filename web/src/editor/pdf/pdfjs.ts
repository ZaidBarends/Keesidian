// Lazy pdf.js loader + document cache + a tiny "open at page" mailbox used by PdfViewerView.
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import 'pdfjs-dist/web/pdf_viewer.css';

type PdfLib = typeof import('pdfjs-dist');
let libP: Promise<PdfLib> | null = null;
export function loadPdfjs(): Promise<PdfLib> {
  return (libP ??= import('pdfjs-dist').then(m => {
    m.GlobalWorkerOptions.workerSrc = workerUrl;
    return m;
  }));
}

const docCache = new Map<string, Promise<PDFDocumentProxy>>();
/** Load (and cache) a document by URL. Range requests are used automatically by pdf.js when the server supports them. */
export function loadPdfDoc(url: string): Promise<PDFDocumentProxy> {
  let p = docCache.get(url);
  if (p) { docCache.delete(url); docCache.set(url, p); return p; } // LRU touch
  p = loadPdfjs().then(lib => lib.getDocument({ url, withCredentials: false }).promise);
  docCache.set(url, p);
  p.catch(() => docCache.delete(url));
  while (docCache.size > 8) {
    const oldest = docCache.keys().next().value as string;
    const old = docCache.get(oldest);
    docCache.delete(oldest);
    // do not destroy: an embed might still hold it; the worker is released when the page unloads
    void old;
  }
  return p;
}
/** Drop cached doc for a url (after the file changed on the server). */
export function invalidatePdf(url: string): void { docCache.delete(url); }

/** Load from in-memory data (local preview of a not-yet-uploaded file). Not cached. */
export async function loadPdfData(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  const lib = await loadPdfjs();
  return lib.getDocument({ data: new Uint8Array(data) }).promise;
}

const pending = new Map<string, number>();
export function requestPdfPage(path: string, page: number): void { pending.set(path, page); }
export function takePdfPage(path: string): number | undefined { const p = pending.get(path); pending.delete(path); return p; }
