// Lazy loaders for heavy libraries (katex, mermaid, highlight.js).

let katexP: Promise<typeof import('katex')> | null = null;
export function loadKatex() {
  return (katexP ??= (async () => {
    const [k] = await Promise.all([import('katex'), import('katex/dist/katex.min.css')]);
    return (k as unknown as { default: typeof import('katex') }).default ?? k;
  })());
}

const mathCache = new Map<string, string>();
/** Render TeX into el (cached HTML so re-created widgets keep their size). */
export async function renderMathInto(el: HTMLElement, tex: string, display: boolean): Promise<void> {
  const key = (display ? 'D:' : 'I:') + tex;
  const cached = mathCache.get(key);
  if (cached !== undefined) { el.innerHTML = cached; el.classList.add('is-loaded'); return; }
  try {
    const katex = await loadKatex();
    const html = katex.renderToString(tex, { displayMode: display, throwOnError: false, output: 'html', trust: false, strict: 'ignore' });
    if (mathCache.size > 500) mathCache.clear();
    mathCache.set(key, html);
    el.innerHTML = html;
    el.classList.add('is-loaded');
  } catch (e) {
    el.textContent = tex;
    el.classList.add('math-error');
    el.title = (e as Error).message;
  }
}

let mermaidP: Promise<typeof import('mermaid').default> | null = null;
let mermaidTheme = '';
let mermaidSeq = 0;
const mermaidCache = new Map<string, string>();
export async function renderMermaidInto(el: HTMLElement, src: string): Promise<void> {
  const dark = document.body.classList.contains('theme-dark');
  const theme = dark ? 'dark' : 'default';
  const key = theme + '\u0000' + src;
  const cached = mermaidCache.get(key);
  if (cached !== undefined) { el.innerHTML = cached; el.classList.add('is-loaded'); return; }
  const id = `k-mermaid-${Date.now().toString(36)}-${mermaidSeq++}`;
  try {
    const mermaid = await (mermaidP ??= import('mermaid').then(m => m.default));
    if (mermaidTheme !== theme) {
      mermaid.initialize({ startOnLoad: false, theme, securityLevel: 'strict', fontFamily: 'var(--font-text)' });
      mermaidTheme = theme;
    }
    const { svg } = await mermaid.render(id, src);
    if (mermaidCache.size > 100) mermaidCache.clear();
    mermaidCache.set(key, svg);
    el.innerHTML = svg;
    el.classList.add('is-loaded');
  } catch (e) {
    el.classList.add('mermaid-error');
    const msg = (e as Error).message || String(e);
    el.innerHTML = '';
    const pre = document.createElement('pre');
    pre.className = 'k-mermaid-error';
    pre.textContent = 'Mermaid: ' + msg.split('\n')[0];
    el.appendChild(pre);
    document.getElementById('d' + id)?.remove();
  }
}

let hljsP: Promise<typeof import('highlight.js/lib/common').default> | null = null;
export function loadHljs() { return (hljsP ??= import('highlight.js/lib/common').then(m => m.default)); }

/** highlight.js -> Obsidian/Prism style `token` classes */
export function toTokenClasses(html: string): string {
  return html.replace(/class="([^"]*)"/g, (_m, c: string) => {
    const names = c.split(/\s+/).filter(Boolean).map(n => n.replace(/^hljs-/, '').replace(/_$/, ''));
    return `class="token ${names.join(' ')}"`;
  });
}

export async function highlightToHtml(code: string, lang: string): Promise<string | null> {
  try {
    const hljs = await loadHljs();
    const l = lang === 'js' ? 'javascript' : lang;
    if (!l || !hljs.getLanguage(l)) return null;
    return toTokenClasses(hljs.highlight(code, { language: l, ignoreIllegals: true }).value);
  } catch { return null; }
}
