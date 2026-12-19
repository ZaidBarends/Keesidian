// Reading view / read-only markdown renderer. Used for the "Reading" mode, hover previews and transclusions.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ReadingViewProps } from '../contract';
import { vault, useVault } from '../store/vault';
import { disposeCtx, newCtx, renderInto, toggleTaskInFile, type PostCtx } from './render/postprocess';
import { extractSection, normalizeHeading } from './lib/sections';
import './editor.css';

export interface ReadingBodyProps extends ReadingViewProps {
  /** rendered above the content inside .markdown-preview-sizer (inline title, properties) */
  header?: ReactNode;
  /** scroll target applied after render ("#Heading" | "#^block") – not an extraction filter */
  scrollTo?: string;
  onToggleTask?: (line: number, checked: boolean) => void;
  onEditPdf?: PostCtx['onEditPdf'];
  /** class of the outermost element (default none) */
  rootClass?: string;
  readable?: boolean;
}
export interface ReadingHandle {
  scrollToSubpath(sub: string): void;
  scrollToLine(line: number): void;
  scroller(): HTMLElement | null;
}

export const ReadingBody = forwardRef<ReadingHandle, ReadingBodyProps>(function ReadingBody(props, ref) {
  const { path, content, subpath, embedDepth = 0, className, header, scrollTo, onToggleTask, onEditPdf, rootClass, readable } = props;
  const [text, setText] = useState<string | null>(content ?? null);
  const strict = useVault(v => !!v.config?.strictLineBreaks);
  const scroller = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const firstRender = useRef(true);
  const toggleRef = useRef(onToggleTask);
  toggleRef.current = onToggleTask;
  const editPdfRef = useRef(onEditPdf);
  editPdfRef.current = onEditPdf;

  // source of text
  useEffect(() => {
    if (content !== undefined) { setText(content); return; }
    let dead = false;
    const load = () => { vault.read(path).then(t => { if (!dead) setText(t); }).catch(() => { if (!dead) setText(t => t ?? ''); }); };
    load();
    const off = vault.onChange(c => { if (c.path === path) load(); });
    return () => { dead = true; off(); };
  }, [path, content]);

  const scrollToSubpath = useCallback((sub: string) => {
    const el = body.current, sc = scroller.current;
    if (!el || !sub) return;
    let target: HTMLElement | null = null;
    if (sub.startsWith('#^')) {
      const id = sub.slice(2);
      target = Array.from(el.querySelectorAll<HTMLElement>('[data-block-id]')).find(x => x.getAttribute('data-block-id')?.toLowerCase() === id.toLowerCase()) ?? null;
    } else {
      const parts = sub.replace(/^#/, '').split('#').map(normalizeHeading).filter(Boolean);
      const last = parts[parts.length - 1];
      target = Array.from(el.querySelectorAll<HTMLElement>('[data-heading]')).find(x => normalizeHeading(x.getAttribute('data-heading') || '') === last) ?? null;
    }
    if (!target) return;
    if (sc) {
      const r = target.getBoundingClientRect(), s = sc.getBoundingClientRect();
      sc.scrollTo({ top: sc.scrollTop + (r.top - s.top) - 12 });
    } else target.scrollIntoView({ block: 'start' });
    target.classList.add('is-flashing');
    setTimeout(() => target?.classList.remove('is-flashing'), 1500);
  }, []);

  useImperativeHandle(ref, () => ({
    scrollToSubpath,
    scrollToLine(line: number) {
      const sc = scroller.current; if (!sc) return;
      const total = Math.max(1, (text ?? '').split('\n').length);
      sc.scrollTo({ top: Math.max(0, (line / total) * (sc.scrollHeight - sc.clientHeight)) });
    },
    scroller: () => scroller.current,
  }), [scrollToSubpath, text]);

  // render
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || text == null) return;
    const sc = scroller.current;
    const top = sc ? sc.scrollTop : 0;
    let md = text, offset = 0;
    let missing = false;
    if (subpath) {
      const sec = extractSection(text, subpath);
      if (sec) { md = sec.text; offset = sec.startLine; } else { md = ''; missing = true; }
    }
    const ctx = newCtx(path, embedDepth, {
      strictLineBreaks: strict,
      onToggleTask: (line, checked) => { if (toggleRef.current) toggleRef.current(line, checked); else void toggleTaskInFile(path, line, checked); },
      onEditPdf: editPdfRef.current ? info => editPdfRef.current?.(info) : undefined,
    });
    renderInto(el, md, ctx, { lineOffset: offset });
    if (missing) {
      const m = document.createElement('div');
      m.className = 'k-embed-missing';
      m.textContent = `Unable to find section ${subpath!.replace(/^#/, '')}.`;
      el.appendChild(m);
    }
    if (sc && !firstRender.current) sc.scrollTop = top;
    if (firstRender.current && scrollTo) requestAnimationFrame(() => scrollToSubpath(scrollTo));
    firstRender.current = false;
    return () => disposeCtx(ctx);
  }, [text, subpath, path, embedDepth, strict, scrollTo, scrollToSubpath]);

  return (
    <div ref={scroller} className={['markdown-preview-view markdown-rendered', readable ? 'is-readable-line-width' : '', className ?? '', rootClass ?? ''].filter(Boolean).join(' ')}>
      <div className="markdown-preview-sizer markdown-preview-section">
        {header}
        <div className="k-rendered-body" ref={body} />
      </div>
    </div>
  );
});

/** Embeddable read-only renderer (hover preview, panels). */
export default function ReadingView(props: ReadingViewProps) {
  return <ReadingBody {...props} />;
}
