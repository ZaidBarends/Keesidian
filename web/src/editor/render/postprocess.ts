// DOM post-processing of rendered markdown: link resolution, embeds (images/audio/video/pdf/notes), math, mermaid,
// code highlighting, callout folding, task toggling, hover previews. Shared by Reading view, hover previews and CM widgets.
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vault } from '../../store/vault';
import { workspace } from '../../layout/workspace';
import { searchUi } from '../../panels/searchStore';
import { renderMarkdown } from './markdown';
import { highlightToHtml, renderMathInto, renderMermaidInto } from './lazy';
import { svgIcon } from './icons';
import { extractSection } from '../lib/sections';
import { resolveTarget } from '../lib/vaultUtil';
import { basename, classifyPath, isModEvent, noteTitle, parseLinkText, parseSize, debounce } from '../lib/util';
import { clampRange, parsePdfParams } from '../pdf/pdfSyntax';
import PdfEmbed from '../pdf/PdfEmbed';

export const MAX_EMBED_DEPTH = 4;

export interface PostCtx {
  /** path of the note the content belongs to (for link resolution) */
  sourcePath: string;
  embedDepth: number;
  /** cleanup callbacks (unsubscribe, unmount roots...) */
  disposers: Array<() => void>;
  /** task checkbox toggled (absolute line in the source file) */
  onToggleTask?: (line: number, checked: boolean, ch: string) => void;
  /** reading view of a whole note: allows hover previews etc. (always true in practice) */
  strictLineBreaks?: boolean;
  /** when set, PDF embeds get a gear button */
  onEditPdf?: (info: { path: string; start: number; end: number; height?: number; el: HTMLElement }) => void;
  /** called after the user resized an embedded PDF window */
  onPdfHeight?: (info: { path: string; el: HTMLElement }, height: number) => void;
}

export function newCtx(sourcePath: string, embedDepth = 0, extra: Partial<PostCtx> = {}): PostCtx {
  return { sourcePath, embedDepth, disposers: [], ...extra };
}
export function disposeCtx(ctx: PostCtx): void {
  const d = ctx.disposers.splice(0);
  for (const fn of d) { try { fn(); } catch { /* ignore */ } }
}

/** unmount React roots outside of React's render/commit phase */
function unmountLater(root: Root): void { setTimeout(() => { try { root.unmount(); } catch { /* */ } }, 0); }

/* ----------------------------- task toggling ----------------------------- */

export async function toggleTaskInFile(path: string, line: number, checked: boolean): Promise<void> {
  const text = await vault.read(path);
  const lines = text.split('\n');
  if (line < 0 || line >= lines.length) return;
  const re = /^(\s*(?:[-*+]|\d+[.)])\s+\[)(.)(\])/;
  const m = re.exec(lines[line]);
  if (!m) return;
  lines[line] = lines[line].replace(re, `$1${checked ? 'x' : ' '}$3`);
  await vault.write(path, lines.join('\n'));
}

/* ------------------------------ main entry ------------------------------- */

/** Render markdown into `el` (replacing content) and post-process it. */
export function renderInto(el: HTMLElement, md: string, ctx: PostCtx, opts?: { lineOffset?: number }): void {
  el.innerHTML = renderMarkdown(md, { strictLineBreaks: !!ctx.strictLineBreaks || !!vault.config?.strictLineBreaks, lineOffset: opts?.lineOffset });
  postProcess(el, ctx);
}

export function postProcess(root: HTMLElement, ctx: PostCtx): void {
  root.setAttribute('data-k-root', '');
  try { resolveLinks(root, ctx); } catch (e) { console.warn('[keesidian] link resolve failed', e); }
  for (const span of Array.from(root.querySelectorAll<HTMLElement>('span.internal-embed'))) {
    if (span.closest('[data-k-root]') !== root) continue;
    void renderEmbed(span, ctx).catch(e => { span.classList.add('is-unresolved'); span.textContent = String((e as Error)?.message ?? e); });
  }
  for (const m of Array.from(root.querySelectorAll<HTMLElement>('.math[data-tex]'))) {
    void renderMathInto(m, m.getAttribute('data-tex') || '', m.classList.contains('math-block'));
  }
  for (const m of Array.from(root.querySelectorAll<HTMLElement>('div.mermaid[data-src]'))) {
    void renderMermaidInto(m, m.getAttribute('data-src') || '');
  }
  for (const code of Array.from(root.querySelectorAll<HTMLElement>('pre > code'))) setupCode(code);
  attachInteractions(root, ctx);
}

/* ------------------------------- links ------------------------------- */

function resolveLinks(root: HTMLElement, ctx: PostCtx): void {
  for (const a of Array.from(root.querySelectorAll<HTMLAnchorElement>('a.internal-link'))) {
    const href = a.getAttribute('data-href') ?? '';
    const p = parseLinkText(href);
    if (!p.target) continue; // same-note heading/block link
    const resolved = resolveTarget(p.target, ctx.sourcePath);
    if (!resolved) a.classList.add('is-unresolved');
    else { a.classList.remove('is-unresolved'); a.setAttribute('data-resolved', resolved); }
  }
}

function setupCode(code: HTMLElement): void {
  const pre = code.parentElement as HTMLElement;
  if (pre.dataset.kCode) return;
  pre.dataset.kCode = '1';
  const lang = code.getAttribute('data-lang') || '';
  const text = code.textContent || '';
  if (lang) {
    const flair = document.createElement('div');
    flair.className = 'code-block-flair';
    flair.textContent = lang;
    pre.appendChild(flair);
    void highlightToHtml(text, lang).then(html => { if (html != null && code.isConnected) code.innerHTML = html; });
  }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'copy-code-button';
  btn.textContent = 'Copy';
  btn.addEventListener('click', e => {
    e.preventDefault(); e.stopPropagation();
    void navigator.clipboard?.writeText(text).then(() => { btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = 'Copy'; }, 1200); });
  });
  pre.appendChild(btn);
}

/* ------------------------------- embeds ------------------------------- */

async function renderEmbed(span: HTMLElement, ctx: PostCtx): Promise<void> {
  const src = span.getAttribute('src') ?? '';
  const p = parseLinkText(src);
  const resolved = p.target ? resolveTarget(p.target, ctx.sourcePath) : ctx.sourcePath;
  const alt = span.getAttribute('alt') || '';
  const w = span.getAttribute('width'), h = span.getAttribute('height');
  span.textContent = '';
  if (!resolved) {
    span.classList.add('is-unresolved');
    span.textContent = src;
    span.setAttribute('aria-label', 'File not found');
    return;
  }
  const kind = classifyPath(resolved);
  const url = kind === 'note' ? '' : vault.rawUrl(resolved);
  switch (kind) {
    case 'image': {
      span.classList.add('image-embed', 'is-loaded');
      const img = document.createElement('img');
      img.src = url;
      img.alt = alt || basename(resolved);
      img.loading = 'lazy';
      img.decoding = 'async';
      if (w) img.width = +w;
      if (h) img.height = +h;
      img.addEventListener('error', () => { span.classList.add('is-unresolved'); span.textContent = src; });
      span.appendChild(img);
      return;
    }
    case 'audio': {
      span.classList.add('media-embed', 'is-loaded');
      const a = document.createElement('audio');
      a.controls = true; a.preload = 'metadata'; a.src = url;
      span.appendChild(a);
      return;
    }
    case 'video': {
      span.classList.add('media-embed', 'is-loaded');
      const v = document.createElement('video');
      v.controls = true; v.preload = 'metadata'; v.src = url;
      if (w) v.width = +w;
      span.appendChild(v);
      return;
    }
    case 'pdf': {
      span.classList.add('pdf-embed', 'is-loaded');
      const params = parsePdfParams(p.subpath);
      const size = parseSize(alt) ?? undefined;
      const container = document.createElement('div');
      container.className = 'k-pdf-embed-host';
      span.appendChild(container);
      const root = createRoot(container);
      const pagesProp: [number, number] | undefined = params.start ? [params.start, params.end ?? params.start] : undefined;
      const [s0, e0] = pagesProp ? clampRange(pagesProp[0], pagesProp[1], 1e9) : [0, 0]; // 0,0 = whole document
      root.render(createElement(PdfEmbed, {
        path: resolved, pages: pagesProp, height: params.height ?? size?.height,
        onEdit: ctx.onEditPdf ? () => ctx.onEditPdf!({ path: resolved, start: s0, end: e0, height: params.height, el: span }) : undefined,
        onHeightChange: ctx.onPdfHeight ? h => ctx.onPdfHeight!({ path: resolved, el: span }, h) : undefined,
      }));
      ctx.disposers.push(() => unmountLater(root));
      return;
    }
    case 'note': {
      await renderNoteEmbed(span, resolved, p.subpath, alt, ctx);
      return;
    }
    default: {
      const a = document.createElement('a');
      a.className = 'internal-link';
      a.setAttribute('data-href', resolved);
      a.setAttribute('data-resolved', resolved);
      a.href = resolved;
      a.textContent = alt || basename(resolved);
      span.appendChild(a);
    }
  }
}

async function renderNoteEmbed(span: HTMLElement, path: string, subpath: string, alt: string, ctx: PostCtx): Promise<void> {
  span.classList.add('markdown-embed', 'inline-embed', 'is-loaded');
  if (ctx.embedDepth >= MAX_EMBED_DEPTH) {
    span.classList.add('is-unresolved');
    span.textContent = 'Embed depth limit reached';
    return;
  }
  const title = document.createElement('div');
  title.className = 'markdown-embed-title';
  title.textContent = alt || noteTitle(path) + (subpath ? ' > ' + subpath.replace(/^#\^?/, '').replace(/#/g, ' > ') : '');
  const content = document.createElement('div');
  content.className = 'markdown-embed-content';
  const rendered = document.createElement('div');
  rendered.className = 'markdown-preview-view markdown-rendered';
  const sizer = document.createElement('div');
  sizer.className = 'markdown-preview-sizer markdown-preview-section';
  rendered.appendChild(sizer);
  content.appendChild(rendered);
  const link = document.createElement('div');
  link.className = 'markdown-embed-link';
  link.setAttribute('aria-label', 'Open link');
  link.innerHTML = svgIcon('link', 16);
  link.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); workspace.openFile(path, { newTab: isModEvent(e), subpath: subpath || undefined }); });
  span.append(title, content, link);

  let inner: PostCtx | null = null;
  let seq = 0;
  const load = async () => {
    const my = ++seq;
    let text: string;
    try { text = await vault.read(path); } catch { sizer.textContent = 'Unable to load note.'; return; }
    if (my !== seq) return;
    let body = text, offset = 0;
    if (subpath) {
      const sec = extractSection(text, subpath);
      if (!sec) { sizer.textContent = ''; const m = document.createElement('div'); m.className = 'k-embed-missing'; m.textContent = `Unable to find section ${subpath.replace(/^#/, '')} in ${noteTitle(path)}`; sizer.appendChild(m); return; }
      body = sec.text; offset = sec.startLine;
    }
    if (inner) disposeCtx(inner);
    inner = newCtx(path, ctx.embedDepth + 1, { onToggleTask: (line, checked) => { void toggleTaskInFile(path, line, checked); } });
    renderInto(sizer, body, inner, { lineOffset: offset });
  };
  await load();
  const reload = debounce(() => { void load(); }, 300);
  const off = vault.onChange(c => { if (c.path === path || c.from === path) reload(); });
  ctx.disposers.push(() => { off(); reload.cancel(); seq++; if (inner) disposeCtx(inner); });
}

/* ---------------------------- interactions ---------------------------- */

function openInternal(href: string, from: string, e: MouseEvent | { ctrlKey: boolean; metaKey: boolean; altKey?: boolean; button?: number }): void {
  const newTab = isModEvent(e) || (e as MouseEvent).button === 1;
  const split = isModEvent(e) && (e as MouseEvent).altKey ? 'right' : undefined;
  const p = parseLinkText(href);
  if (!p.target) {
    if (p.subpath) workspace.getActiveEditor()?.scrollToSubpath(p.subpath);
    return;
  }
  workspace.openLink(href, from, { newTab, split, createIfMissing: true });
}
export { openInternal };

function attachInteractions(root: HTMLElement, ctx: PostCtx): void {
  const owns = (t: EventTarget | null): t is Element => t instanceof Element && t.closest('[data-k-root]') === root;

  const onClick = (e: MouseEvent) => {
    if (!owns(e.target)) return;
    const t = e.target;
    const title = t.closest('.callout-title');
    if (title) {
      const callout = title.parentElement;
      if (callout?.classList.contains('is-collapsible')) { callout.classList.toggle('is-collapsed'); return; }
    }
    const a = t.closest('a');
    if (!a) return;
    if (a.classList.contains('internal-link')) {
      e.preventDefault(); e.stopPropagation();
      openInternal(a.getAttribute('data-href') ?? '', ctx.sourcePath, e);
    } else if (a.classList.contains('tag')) {
      e.preventDefault(); e.stopPropagation();
      searchUi.open('tag:' + (a.getAttribute('href') || a.textContent || '').replace(/^#?/, '#'));
    } else {
      const href = a.getAttribute('href') || '';
      if (href.startsWith('#')) { // footnotes & in-page anchors
        e.preventDefault();
        const id = href.slice(1);
        const target = Array.from(root.querySelectorAll<HTMLElement>('[id]')).find(x => x.id === id);
        target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
  };
  const onAux = (e: MouseEvent) => {
    if (e.button !== 1 || !owns(e.target)) return;
    const a = e.target.closest('a.internal-link');
    if (a) { e.preventDefault(); openInternal(a.getAttribute('data-href') ?? '', ctx.sourcePath, e); }
  };
  const onChange = (e: Event) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement) || !t.classList.contains('task-list-item-checkbox') || !owns(t)) return;
    const line = parseInt(t.getAttribute('data-line') || '', 10);
    if (!Number.isFinite(line)) return;
    const li = t.closest('li');
    li?.classList.toggle('is-checked', t.checked);
    li?.setAttribute('data-task', t.checked ? 'x' : ' ');
    if (ctx.onToggleTask) ctx.onToggleTask(line, t.checked, t.checked ? 'x' : ' ');
  };

  let hoverEl: Element | null = null;
  let hoverMod = false;
  const onMove = (e: MouseEvent) => {
    const mod = isModEvent(e);
    const a = owns(e.target) ? e.target.closest('a.internal-link') : null;
    if (!a) { hoverEl = null; return; }
    if (a === hoverEl && mod === hoverMod) return;
    hoverEl = a; hoverMod = mod;
    if (!mod) return;
    const p = parseLinkText(a.getAttribute('data-href') ?? '');
    const path = p.target ? resolveTarget(p.target, ctx.sourcePath) : ctx.sourcePath;
    if (path && /\.(md|markdown)$/i.test(path) || (path && !/\.[a-z0-9]+$/i.test(path))) workspace.showPreview(path!, a as HTMLElement, p.subpath || undefined);
  };

  root.addEventListener('click', onClick);
  root.addEventListener('auxclick', onAux);
  root.addEventListener('change', onChange);
  root.addEventListener('mousemove', onMove);
  ctx.disposers.push(() => {
    root.removeEventListener('click', onClick);
    root.removeEventListener('auxclick', onAux);
    root.removeEventListener('change', onChange);
    root.removeEventListener('mousemove', onMove);
  });
}
