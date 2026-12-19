// markdown-it based renderer producing Obsidian-compatible DOM (classes: internal-link, internal-embed, callout, tag, task-list-item, ...).
// Pure (no vault access): link resolution / embeds / math / mermaid are resolved afterwards by postprocess.ts.
import MarkdownIt from 'markdown-it';
type Md = InstanceType<typeof MarkdownIt>;
import footnote from 'markdown-it-footnote';
import type { Token, StateInline, StateBlock, StateCore } from 'markdown-it';
import { calloutDef, svgIcon } from './icons';
import { sanitizeHtml } from './sanitize';
import { escapeHtml, isExternalUrl, parseLinkText, parseSize, safeDecode } from '../lib/util';
import { splitFrontmatter } from '../lib/frontmatter';

export interface RenderOptions {
  /** CommonMark strict line breaks (single newline does NOT produce <br>) */
  strictLineBreaks?: boolean;
  /** added to token line numbers (used for task toggling inside transcluded sections) */
  lineOffset?: number;
}

const TAG_PREV_OK = /[\s([{,;:>"'“‘]/;

function wikiInner(raw: string): string { return raw.replace(/\\\|/g, '|'); }

function displayForLink(p: ReturnType<typeof parseLinkText>): string {
  if (p.alias) return p.alias;
  const sub = p.subpath ? p.subpath.replace(/^#/, '').replace(/#/g, ' > ') : '';
  if (!p.target) return sub || '#';
  return sub ? `${p.target} > ${sub}` : p.target;
}

/* ------------------------------ inline rules ------------------------------ */

function wikilinkRule(state: StateInline, silent: boolean): boolean {
  const src = state.src, pos = state.pos;
  if (src.charCodeAt(pos) !== 0x5b || src.charCodeAt(pos + 1) !== 0x5b) return false;
  const end = src.indexOf(']]', pos + 2);
  if (end < 0 || end >= state.posMax) return false;
  const inner = src.slice(pos + 2, end);
  if (!inner.trim() || inner.includes('\n') || inner.includes('[[')) return false;
  if (!silent) {
    const t = state.push('wikilink', 'a', 0);
    t.content = wikiInner(inner);
  }
  state.pos = end + 2;
  return true;
}

function embedRule(state: StateInline, silent: boolean): boolean {
  const src = state.src, pos = state.pos;
  if (src.charCodeAt(pos) !== 0x21 || src.charCodeAt(pos + 1) !== 0x5b || src.charCodeAt(pos + 2) !== 0x5b) return false;
  const end = src.indexOf(']]', pos + 3);
  if (end < 0 || end >= state.posMax) return false;
  const inner = src.slice(pos + 3, end);
  if (!inner.trim() || inner.includes('\n') || inner.includes('[[')) return false;
  if (!silent) {
    const t = state.push('wikiembed', 'span', 0);
    t.content = wikiInner(inner);
  }
  state.pos = end + 2;
  return true;
}

function highlightRule(state: StateInline, silent: boolean): boolean {
  const src = state.src, start = state.pos, max = state.posMax;
  if (src.charCodeAt(start) !== 0x3d || src.charCodeAt(start + 1) !== 0x3d) return false;
  const after = src.charCodeAt(start + 2);
  if (Number.isNaN(after) || after === 0x20 || after === 0x3d || after === 0x0a) return false;
  let end = -1;
  for (let i = start + 2; i < max - 1; i++) {
    if (src.charCodeAt(i) === 0x5c) { i++; continue; }
    if (src.charCodeAt(i) === 0x3d && src.charCodeAt(i + 1) === 0x3d) {
      const prev = src.charCodeAt(i - 1);
      if (prev === 0x20 || prev === 0x0a) continue;
      end = i; break;
    }
  }
  if (end < 0) return false;
  if (!silent) {
    const o = state.push('mark_open', 'mark', 1);
    o.attrSet('class', 'cm-highlight');
    o.markup = '==';
    const oldMax = state.posMax;
    state.pos = start + 2;
    state.posMax = end;
    state.md.inline.tokenize(state);
    state.posMax = oldMax;
    const c = state.push('mark_close', 'mark', -1);
    c.markup = '==';
  }
  state.pos = end + 2;
  return true;
}

function tagRule(state: StateInline, silent: boolean): boolean {
  const src = state.src, pos = state.pos;
  if (src.charCodeAt(pos) !== 0x23) return false;
  if (pos > 0 && !TAG_PREV_OK.test(src[pos - 1])) return false;
  const m = /^#([\p{L}\p{N}_\-/]+)/u.exec(src.slice(pos, Math.min(state.posMax, pos + 200)));
  if (!m || !/[^\d/-]/.test(m[1])) return false;
  if (!silent) {
    const t = state.push('tag', 'a', 0);
    t.content = m[1].replace(/[/-]+$/, '');
    state.pos = pos + 1 + t.content.length;
    return true;
  }
  state.pos = pos + m[0].length;
  return true;
}

function mathInlineRule(state: StateInline, silent: boolean): boolean {
  const src = state.src, start = state.pos, max = state.posMax;
  if (src.charCodeAt(start) !== 0x24) return false;
  const display = src.charCodeAt(start + 1) === 0x24;
  const open = display ? 2 : 1;
  const first = src.charCodeAt(start + open);
  if (Number.isNaN(first) || first === 0x20 || first === 0x0a || first === 0x09) return false;
  if (!display && first === 0x24) return false;
  let end = -1;
  for (let i = start + open; i < max; i++) {
    const c = src.charCodeAt(i);
    if (c === 0x5c) { i++; continue; }
    if (c === 0x24 && (!display || src.charCodeAt(i + 1) === 0x24)) {
      const prev = src.charCodeAt(i - 1);
      if (prev === 0x20 || prev === 0x0a) continue;
      const next = src.charCodeAt(i + open);
      if (!display && next >= 0x30 && next <= 0x39) continue; // "$5 and $6"
      end = i; break;
    }
  }
  if (end < 0 || end === start + open) return false;
  if (!silent) {
    const t = state.push('math_inline', 'span', 0);
    t.content = src.slice(start + open, end);
    t.meta = { display };
  }
  state.pos = end + open;
  return true;
}

/* ------------------------------ block rules ------------------------------ */

function mathBlockRule(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  const src = state.src;
  const pos = state.bMarks[startLine] + state.tShift[startLine];
  const max = state.eMarks[startLine];
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;
  if (src.charCodeAt(pos) !== 0x24 || src.charCodeAt(pos + 1) !== 0x24) return false;
  const first = src.slice(pos + 2, max);
  let content = '';
  let nextLine = startLine;
  let found = false;
  const ft = first.trimEnd();
  if (ft.length >= 2 && ft.endsWith('$$')) {
    content = ft.slice(0, -2);
    found = true;
  } else {
    content = first;
    while (++nextLine < endLine) {
      const p = state.bMarks[nextLine] + state.tShift[nextLine];
      const m = state.eMarks[nextLine];
      const line = src.slice(p, m);
      if (line.trimEnd().endsWith('$$')) { content += '\n' + line.trimEnd().slice(0, -2); found = true; break; }
      content += '\n' + line;
    }
  }
  if (!found) return false;
  if (silent) return true;
  state.line = nextLine + 1;
  const t = state.push('math_block', 'div', 0);
  t.block = true;
  t.content = content.trim();
  t.map = [startLine, state.line];
  return true;
}

/* ------------------------------ core rules ------------------------------ */

const CALLOUT_RE = /^\[!([^\]\s]+)\]([+-]?)[ \t]*([^\n]*)(?:\n([\s\S]*))?$/;

function calloutCore(state: StateCore): void {
  const toks = state.tokens;
  for (let i = 0; i < toks.length; i++) {
    const open = toks[i];
    if (open.type !== 'blockquote_open') continue;
    const pOpen = toks[i + 1], inl = toks[i + 2];
    if (!pOpen || pOpen.type !== 'paragraph_open' || !inl || inl.type !== 'inline') continue;
    const m = CALLOUT_RE.exec(inl.content);
    if (!m) continue;
    let close = -1;
    for (let j = i + 1; j < toks.length; j++) if (toks[j].type === 'blockquote_close' && toks[j].level === open.level) { close = j; break; }
    if (close < 0) continue;
    const type = m[1].toLowerCase();
    const fold = m[2];
    const rawTitle = m[3].trim();
    const rest = m[4];
    const def = calloutDef(type);
    const title = rawTitle || type.charAt(0).toUpperCase() + type.slice(1).replace(/-/g, ' ');

    open.tag = 'div';
    open.attrs = [['class', 'callout' + (fold ? ' is-collapsible' : '') + (fold === '-' ? ' is-collapsed' : '')], ['data-callout', type], ['data-callout-fold', fold], ['data-callout-metadata', '']];
    toks[close].tag = 'div';

    const mk = (type: string, tag: string, nesting: 1 | 0 | -1, cls?: string): Token => {
      const t = new state.Token(type, tag, nesting);
      if (cls) t.attrs = [['class', cls]];
      t.block = true;
      t.level = open.level + 1;
      return t;
    };
    const html = (h: string): Token => { const t = new state.Token('html_block', '', 0); t.content = h; t.block = true; t.level = open.level + 1; return t; };
    const titleInline = new state.Token('inline', '', 0);
    titleInline.content = title;
    titleInline.children = [];
    titleInline.level = open.level + 2;
    const head: Token[] = [
      mk('callout_title_open', 'div', 1, 'callout-title'),
      html(`<div class="callout-icon">${svgIcon(def.icon, 24)}</div>`),
      mk('callout_title_inner_open', 'div', 1, 'callout-title-inner'),
      titleInline,
      mk('callout_title_inner_close', 'div', -1),
      ...(fold ? [html(`<div class="callout-fold">${svgIcon('chevronDown', 24)}</div>`)] : []),
      mk('callout_title_close', 'div', -1),
      mk('callout_content_open', 'div', 1, 'callout-content'),
    ];
    // body of first paragraph (after the title line)
    let removeFirstPara = false;
    if (rest !== undefined && rest.trim()) inl.content = rest;
    else removeFirstPara = true;
    const contentClose = mk('callout_content_close', 'div', -1);
    // insert content close before the blockquote close, then the head after the open
    toks.splice(close, 0, contentClose);
    if (removeFirstPara) {
      // pOpen, inl, paragraph_close are tokens i+1..i+3
      toks.splice(i + 1, 3, ...head);
    } else {
      toks.splice(i + 1, 0, ...head);
    }
  }
}

function taskCore(state: StateCore): void {
  const toks = state.tokens;
  const off = (state.env as { lineOffset?: number })?.lineOffset ?? 0;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.type !== 'list_item_open') continue;
    // find first inline in the item (skip paragraph_open)
    let j = i + 1;
    if (toks[j]?.type === 'paragraph_open') j++;
    const inl = toks[j];
    if (!inl || inl.type !== 'inline') continue;
    const m = /^\[(.)\](\s+|$)/.exec(inl.content);
    if (!m) continue;
    const ch = m[1];
    if (!/^[ xX\-/>!?*<"lbipSIcdfk~]$/.test(ch) && ch.length !== 1) continue;
    const line = (t.map ? t.map[0] : 0) + off;
    inl.content = inl.content.slice(m[0].length);
    const done = ch === 'x' || ch === 'X';
    t.attrJoin('class', 'task-list-item' + (done ? ' is-checked' : ''));
    t.attrSet('data-task', ch === 'X' ? 'x' : ch);
    t.attrSet('data-line', String(line));
    const cb = new state.Token('html_inline', '', 0);
    cb.content = `<input type="checkbox" class="task-list-item-checkbox" data-line="${line}"${done ? ' checked' : ''}> `;
    // inline tokens are parsed later (inline core rule), so we prepend a marker token via children after parse
    inl.meta = { ...(inl.meta || {}), prefix: cb };
    // mark parent list
    for (let k = i - 1; k >= 0; k--) {
      if ((toks[k].type === 'bullet_list_open' || toks[k].type === 'ordered_list_open') && toks[k].level === t.level - 1) { if (!String(toks[k].attrGet('class') || '').includes('contains-task-list')) toks[k].attrJoin('class', 'contains-task-list'); break; }
    }
  }
}

/** after inline parsing: attach task checkbox + extract block ids + heading data */
function postInlineCore(state: StateCore): void {
  const toks = state.tokens;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.type === 'heading_open') {
      const inl = toks[i + 1];
      if (inl?.type === 'inline') t.attrSet('data-heading', plain(inl).replace(/\s+\^[A-Za-z0-9-]+\s*$/, '').trim());
      continue;
    }
    if (t.type !== 'inline') continue;
    const prefix = t.meta?.prefix as Token | undefined;
    if (prefix && t.children) t.children.unshift(prefix);
    // block id: trailing ^id on the last text token
    const kids = t.children;
    if (!kids || !kids.length) continue;
    const last = kids[kids.length - 1];
    if (last.type !== 'text') continue;
    const m = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/.exec(last.content);
    if (!m) continue;
    const id = m[1];
    last.content = last.content.slice(0, m.index).replace(/\s+$/, '');
    // owner block opener
    let k = i - 1;
    while (k >= 0 && toks[k].type !== 'paragraph_open' && toks[k].type !== 'heading_open') k--;
    const standalone = !last.content && kids.length === 1;
    if (standalone && k >= 0 && toks[k].type === 'paragraph_open' && toks[k + 2]?.type === 'paragraph_close') {
      // a paragraph made only of "^id" refers to the previous block
      let p = k - 1;
      while (p >= 0 && !(toks[p].block && toks[p].nesting === -1 && toks[p].level === toks[k].level)) p--;
      if (p >= 0) {
        let q = p;
        while (q >= 0 && !(toks[q].nesting === 1 && toks[q].level === toks[p].level)) q--;
        if (q >= 0) { toks[q].attrSet('data-block-id', id); toks[q].attrSet('id', '^' + id); }
        toks.splice(k, 3);
        i = k - 1;
        continue;
      }
    }
    if (k >= 0) {
      toks[k].attrSet('data-block-id', id);
      // list items: also mark the li
      for (let l = k - 1; l >= 0 && l >= k - 2; l--) if (toks[l].type === 'list_item_open') toks[l].attrSet('data-block-id', id);
    }
  }
}

function plain(tok: Token): string {
  if (!tok.children) return tok.content;
  let s = '';
  for (const c of tok.children) {
    if (c.type === 'text' || c.type === 'code_inline') s += c.content;
    else if (c.type === 'wikilink') s += displayForLink(parseLinkText(c.content));
    else if (c.type === 'softbreak' || c.type === 'hardbreak') s += ' ';
  }
  return s;
}

/* ------------------------------ instance ------------------------------ */

function build(breaks: boolean): Md {
  const md = new MarkdownIt({ html: true, linkify: true, breaks, typographer: false });
  md.use(footnote);

  md.inline.ruler.before('link', 'wikilink', wikilinkRule);
  md.inline.ruler.before('image', 'wikiembed', embedRule);
  md.inline.ruler.before('emphasis', 'highlight', highlightRule);
  md.inline.ruler.before('text', 'obs_tag', tagRule);
  md.inline.ruler.before('escape', 'math_inline', mathInlineRule);
  md.block.ruler.before('fence', 'math_block', mathBlockRule, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
  md.core.ruler.after('block', 'callout', calloutCore);
  md.core.ruler.after('callout', 'task', taskCore);
  md.core.ruler.push('post_inline', postInlineCore);

  const r = md.renderer.rules;

  r.wikilink = (tokens, idx) => {
    const p = parseLinkText(tokens[idx].content);
    const href = p.target + p.subpath;
    return `<a class="internal-link" data-href="${escapeHtml(href)}" href="${escapeHtml(href)}" target="_blank" rel="noopener nofollow">${escapeHtml(displayForLink(p))}</a>`;
  };
  r.wikiembed = (tokens, idx) => {
    const p = parseLinkText(tokens[idx].content);
    const size = parseSize(p.alias);
    let attrs = `class="internal-embed" src="${escapeHtml(p.target + p.subpath)}"`;
    if (size) { attrs += ` width="${size.width}"`; if (size.height) attrs += ` height="${size.height}"`; }
    else if (p.alias) attrs += ` alt="${escapeHtml(p.alias)}"`;
    return `<span ${attrs}></span>`;
  };
  r.tag = (tokens, idx) => {
    const tag = tokens[idx].content;
    return `<a href="#${escapeHtml(tag)}" class="tag" target="_blank" rel="noopener nofollow">#${escapeHtml(tag)}</a>`;
  };
  r.math_inline = (tokens, idx) => {
    const t = tokens[idx];
    const display = (t.meta as { display: boolean }).display;
    return `<span class="math ${display ? 'math-block' : 'math-inline'}" data-tex="${escapeHtml(t.content)}">${escapeHtml(t.content)}</span>`;
  };
  r.math_block = (tokens, idx) => `<div class="math math-block" data-tex="${escapeHtml(tokens[idx].content)}">${escapeHtml(tokens[idx].content)}</div>\n`;

  r.link_open = (tokens, idx, opts, _env, self) => {
    const t = tokens[idx];
    const href = String(t.attrGet('href') ?? '');
    if (isExternalUrl(href)) {
      t.attrSet('class', 'external-link');
      t.attrSet('target', '_blank');
      t.attrSet('rel', 'noopener nofollow');
    } else {
      const dec = safeDecode(href);
      t.attrSet('class', 'internal-link');
      t.attrSet('data-href', dec);
      t.attrSet('href', dec);
      t.attrSet('target', '_blank');
      t.attrSet('rel', 'noopener nofollow');
    }
    return self.renderToken(tokens, idx, opts);
  };

  r.image = (tokens, idx) => {
    const t = tokens[idx];
    const src = String(t.attrGet('src') ?? '');
    const altRaw = (t.children ? plainChildren(t.children) : t.content) || '';
    // "alt|300" or "alt|300x200" or "300"
    let alt = altRaw, size: ReturnType<typeof parseSize> = null;
    const bar = altRaw.lastIndexOf('|');
    if (bar >= 0 && parseSize(altRaw.slice(bar + 1))) { size = parseSize(altRaw.slice(bar + 1)); alt = altRaw.slice(0, bar); }
    else if (parseSize(altRaw)) { size = parseSize(altRaw); alt = ''; }
    const w = size ? ` width="${size.width}"` : '';
    const h = size?.height ? ` height="${size.height}"` : '';
    if (/^(https?:)?\/\//i.test(src) || /^data:image\//i.test(src)) {
      return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${w}${h} class="external-image" loading="lazy" referrerpolicy="no-referrer">`;
    }
    const title = t.attrGet('title');
    return `<span class="internal-embed" src="${escapeHtml(safeDecode(src))}" alt="${escapeHtml(alt)}"${w}${h}${title ? ` title="${escapeHtml(String(title))}"` : ''}></span>`;
  };

  r.fence = (tokens, idx) => {
    const t = tokens[idx];
    const info = t.info.trim();
    const lang = info.split(/\s+/)[0].toLowerCase();
    if (lang === 'mermaid') return `<div class="mermaid" data-src="${escapeHtml(t.content)}"><pre>${escapeHtml(t.content)}</pre></div>\n`;
    const cls = lang ? ` language-${escapeHtml(lang)}` : '';
    return `<pre class="${cls.trim()}"><code class="${cls.trim()}" data-lang="${escapeHtml(lang)}">${escapeHtml(t.content)}</code></pre>\n`;
  };
  r.code_block = (tokens, idx) => `<pre><code>${escapeHtml(tokens[idx].content)}</code></pre>\n`;

  r.hr = () => '<hr>\n';
  return md;
}

function plainChildren(children: Token[]): string {
  let s = '';
  for (const c of children) if (c.type === 'text' || c.type === 'code_inline') s += c.content; else if (c.type === 'softbreak') s += ' ';
  return s;
}

let mdBreaks: Md | null = null, mdStrict: Md | null = null;
function instance(strict: boolean): Md {
  if (strict) return (mdStrict ??= build(false));
  return (mdBreaks ??= build(true));
}

/** Replace %%comments%% (outside code) while preserving line count. */
export function stripComments(src: string): string {
  if (!src.includes('%%')) return src;
  const parts = src.split(/(^[ \t]{0,3}(?:```+|~~~+)[^\n]*\n[\s\S]*?(?:^[ \t]{0,3}(?:```+|~~~+)[^\n]*$|(?![\s\S])))/m);
  return parts.map((p, i) => {
    if (i % 2 === 1) return p; // fenced code
    return p.replace(/%%[\s\S]*?%%/g, m => '\n'.repeat((m.match(/\n/g) || []).length));
  }).join('');
}

/** Remove frontmatter but keep line numbering. */
export function stripFrontmatter(src: string): string {
  const fm = splitFrontmatter(src);
  if (!fm.has) return src;
  return '\n'.repeat((src.slice(0, fm.bodyFrom).match(/\n/g) || []).length) + src.slice(fm.bodyFrom);
}

/** Render markdown to a sanitized HTML string. */
export function renderMarkdown(src: string, opts: RenderOptions = {}): string {
  const md = instance(!!opts.strictLineBreaks);
  const body = stripComments(stripFrontmatter(src.replace(/\r\n?/g, '\n')));
  const html = md.render(body, { lineOffset: opts.lineOffset ?? 0 });
  return sanitizeHtml(html);
}

/** Render a short inline snippet (no wrapping paragraph). */
export function renderInline(src: string): string {
  return sanitizeHtml(instance(false).renderInline(src));
}
