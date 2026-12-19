// DOM-based HTML sanitizer (allow-list). Runs on markdown-it output, which may contain raw user HTML.
// Works on an inert document produced by DOMParser (scripts never execute, images never load).

const TAGS = new Set((
  'a abbr b bdi bdo blockquote br caption cite code col colgroup dd del details dfn div dl dt em figcaption figure ' +
  'h1 h2 h3 h4 h5 h6 hr i img input ins kbd li mark ol p pre q rp rt ruby s samp section small span strong sub summary sup ' +
  'table tbody td tfoot th thead time tr u ul var wbr audio video source ' +
  'svg g path circle line rect polygon polyline ellipse'
).split(' '));

const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'textarea', 'select', 'option', 'form', 'frame', 'frameset', 'applet', 'link', 'meta', 'base', 'title', 'head']);

const ATTRS = new Set((
  'class id title lang dir align role colspan rowspan width height alt open start reversed value type checked disabled ' +
  'controls loop muted preload poster src href target rel name datetime cite headers scope span ' +
  'viewbox fill stroke stroke-width stroke-linecap stroke-linejoin d cx cy r x y x1 x2 y1 y2 rx ry points transform xmlns fill-rule clip-rule opacity'
).split(' '));

const STYLE_PROPS = new Set((
  'color background background-color font-size font-weight font-style font-family text-decoration text-align text-transform letter-spacing line-height ' +
  'width height max-width max-height min-width min-height margin margin-top margin-bottom margin-left margin-right padding padding-top padding-bottom padding-left padding-right ' +
  'border border-top border-bottom border-left border-right border-radius border-color border-style border-width display vertical-align white-space float text-indent ' +
  'opacity overflow word-break list-style-type'
).split(' '));

function safeUrl(tag: string, attr: string, v: string): boolean {
  const s = v.trim().replace(/[\u0000-\u001f\u007f\s]+/g, '');
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(s);
  if (!scheme) return true; // relative / fragment
  const sc = scheme[1].toLowerCase();
  if (tag === 'a') return ['http', 'https', 'mailto', 'tel', 'obsidian', 'app'].includes(sc);
  if (attr === 'src' || attr === 'poster') {
    if (sc === 'data') return /^data:(image\/(png|jpe?g|gif|webp|avif|bmp)|audio\/|video\/)/i.test(s);
    return ['http', 'https', 'blob', 'app'].includes(sc);
  }
  return false;
}

function cleanStyle(style: string): string {
  const out: string[] = [];
  for (const decl of style.split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim();
    if (!STYLE_PROPS.has(prop)) continue;
    if (/url\s*\(|expression|javascript:|@import|behaviou?r|-moz-binding|\\/i.test(val)) continue;
    if (prop === 'display' && !/^(block|inline|inline-block|none|flex|inline-flex|grid)$/i.test(val)) continue;
    out.push(`${prop}:${val}`);
  }
  return out.join(';');
}

function cleanNode(node: Element): void {
  const kids = Array.from(node.childNodes);
  for (const child of kids) {
    if (child.nodeType === 8) { child.remove(); continue; } // comments
    if (child.nodeType !== 1) continue;
    const el = child as Element;
    const tag = el.localName.toLowerCase();
    if (DROP_WITH_CONTENT.has(tag)) { el.remove(); continue; }
    if (!TAGS.has(tag)) {
      // unwrap unknown element, keeping (sanitized) children
      cleanNode(el);
      while (el.firstChild) el.parentNode!.insertBefore(el.firstChild, el);
      el.remove();
      continue;
    }
    if (tag === 'input' && (el.getAttribute('type') || '').toLowerCase() !== 'checkbox') { el.remove(); continue; }
    for (const attr of Array.from(el.attributes)) {
      const n = attr.name.toLowerCase();
      const v = attr.value;
      let keep = false;
      if (n.startsWith('data-') || n.startsWith('aria-')) keep = true;
      else if (n === 'style') {
        const cs = cleanStyle(v);
        if (cs) el.setAttribute('style', cs); else el.removeAttribute('style');
        continue;
      } else if (ATTRS.has(n)) {
        keep = true;
        if ((n === 'href' || n === 'src' || n === 'poster') && !safeUrl(tag, n, v)) keep = false;
        if (n === 'src' && tag === 'span' && !el.classList.contains('internal-embed')) keep = false;
        if (n === 'name' || (n === 'type' && tag !== 'input' && tag !== 'source' && tag !== 'ol' && tag !== 'li')) keep = false;
      }
      if (!keep) el.removeAttribute(attr.name);
    }
    if (tag === 'a' && el.getAttribute('target') === '_blank') el.setAttribute('rel', 'noopener nofollow');
    cleanNode(el);
  }
}

/** Sanitize an HTML fragment string, returning a safe HTML string. */
export function sanitizeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}`, 'text/html');
  cleanNode(doc.body);
  return doc.body.innerHTML;
}
