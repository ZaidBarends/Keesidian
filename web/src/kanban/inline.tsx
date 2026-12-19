// Tiny wikilink-aware markdown renderer used for kanban card text (and reusable for panels).
import { Fragment, type ReactNode, type MouseEvent } from 'react';
import { vault } from '../store/vault';
import { workspace } from '../layout/workspace';
import { searchUi } from '../panels/searchStore';

export interface InlineCtx {
  /** vault path of the note that owns the text (link resolution base) */
  from: string;
  /** toggle the sub-task on the given (0-based) line of the text */
  onToggleLine?: (line: number) => void;
}

const IMG_EXT = /\.(png|jpe?g|gif|svg|webp|avif|bmp)$/i;

function splitWiki(raw: string) {
  const bar = raw.indexOf('|');
  const link = bar >= 0 ? raw.slice(0, bar) : raw;
  const alias = bar >= 0 ? raw.slice(bar + 1) : undefined;
  const hash = link.indexOf('#');
  const target = hash >= 0 ? link.slice(0, hash) : link;
  const subpath = hash >= 0 ? link.slice(hash) : '';
  return { link, alias, target: target.trim(), subpath };
}

function WikiLink({ raw, ctx }: { raw: string; ctx: InlineCtx }) {
  const { link, alias, target, subpath } = splitWiki(raw);
  const resolved = target ? vault.resolveLink(target, ctx.from) : ctx.from;
  const label = alias ?? (subpath ? `${target}${target ? ' > ' : ''}${subpath.replace(/^#\^?/, '')}` : target);
  const open = (e: MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    workspace.openLink(link, ctx.from, { newTab: e.ctrlKey || e.metaKey || e.button === 1, createIfMissing: true });
  };
  return (
    <a className={'internal-link' + (resolved ? '' : ' is-unresolved')} data-href={link} href={link} target="_blank" rel="noopener"
       onClick={open} onAuxClick={e => { if (e.button === 1) open(e); }}
       onMouseOver={e => { if ((e.ctrlKey || e.metaKey) && resolved) workspace.showPreview(resolved, e.currentTarget, subpath || undefined); }}>
      {label}
    </a>
  );
}

function Embed({ raw, ctx }: { raw: string; ctx: InlineCtx }) {
  const { link, alias, target } = splitWiki(raw);
  const resolved = vault.resolveLink(target, ctx.from);
  if (resolved && IMG_EXT.test(resolved)) {
    const size = alias && /^\d+(x\d+)?$/.test(alias) ? alias.split('x') : null;
    return <img className="internal-embed" src={vault.rawUrl(resolved)} alt={alias && !size ? alias : target} loading="lazy"
                style={size ? { width: size[0] + 'px', height: size[1] ? size[1] + 'px' : undefined } : { maxWidth: '100%' }} />;
  }
  return <WikiLink raw={link + (alias ? '|' + alias : '')} ctx={ctx} />;
}

const TOKEN = new RegExp([
  /!\[\[([^\]\n]+)\]\]/.source,            // 1 embed
  /\[\[([^\]\n]+)\]\]/.source,             // 2 wikilink
  /!\[([^\]\n]*)\]\(([^)\n]+)\)/.source,   // 3,4 image
  /\[([^\]\n]+)\]\(([^)\n]+)\)/.source,    // 5,6 link
  /`([^`\n]+)`/.source,                    // 7 code
  /==(?=\S)(.+?)(?<=\S)==/.source,         // 8 highlight
  /\*\*(?=\S)(.+?)(?<=\S)\*\*|__(?=\S)(.+?)(?<=\S)__/.source, // 9,10 bold
  /~~(?=\S)(.+?)(?<=\S)~~/.source,         // 11 strike
  /\*(?=[^\s*])(.+?)(?<=[^\s*])\*|(?<![\w])_(?=[^\s_])(.+?)(?<=[^\s_])_(?![\w])/.source, // 12,13 italic
  /(?<=^|[\s(])#([^\s#.,;:!?'"()[\]{}<>\\]*[^\s#.,;:!?'"()[\]{}<>\\\d][^\s#.,;:!?'"()[\]{}<>\\]*)/.source, // 14 tag
  /(https?:\/\/[^\s<>)\]]+)/.source,       // 15 url
  /<mark[^>]*>(.+?)<\/mark>/.source,       // 16 html mark
].join('|'), 'g');

export function renderInline(text: string, ctx: InlineCtx, keyBase = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0; let n = 0;
  TOKEN.lastIndex = 0;
  const re = new RegExp(TOKEN.source, 'g');
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = `${keyBase}${n++}`;
    if (m[1] !== undefined) out.push(<Embed key={key} raw={m[1]} ctx={ctx} />);
    else if (m[2] !== undefined) out.push(<WikiLink key={key} raw={m[2]} ctx={ctx} />);
    else if (m[3] !== undefined) {
      const src = /^https?:|^data:/.test(m[4]) ? m[4] : (() => { const r = vault.resolveLink(decodeURI(m[4].replace(/^<|>$/g, '')), ctx.from); return r ? vault.rawUrl(r) : m[4]; })();
      out.push(<img key={key} src={src} alt={m[3]} loading="lazy" style={{ maxWidth: '100%' }} />);
    } else if (m[5] !== undefined) {
      const href = m[6].replace(/^<|>$/g, '').split(/\s+"/)[0];
      if (/^[a-z][a-z0-9+.-]*:/i.test(href)) out.push(<a key={key} className="external-link" href={href} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>{renderInline(m[5], ctx, key)}</a>);
      else out.push(<WikiLink key={key} raw={decodeURI(href) + '|' + m[5]} ctx={ctx} />);
    }
    else if (m[7] !== undefined) out.push(<code key={key}>{m[7]}</code>);
    else if (m[8] !== undefined) out.push(<mark key={key} className="cm-highlight">{renderInline(m[8], ctx, key)}</mark>);
    else if (m[9] !== undefined || m[10] !== undefined) out.push(<strong key={key}>{renderInline((m[9] ?? m[10])!, ctx, key)}</strong>);
    else if (m[11] !== undefined) out.push(<del key={key}>{renderInline(m[11], ctx, key)}</del>);
    else if (m[12] !== undefined || m[13] !== undefined) out.push(<em key={key}>{renderInline((m[12] ?? m[13])!, ctx, key)}</em>);
    else if (m[14] !== undefined) {
      const tag = '#' + m[14];
      out.push(<a key={key} className="tag" href={tag} onClick={e => { e.preventDefault(); e.stopPropagation(); searchUi.open('tag:' + tag); }}>{tag}</a>);
    } else if (m[15] !== undefined) out.push(<a key={key} className="external-link" href={m[15]} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>{m[15]}</a>);
    else if (m[16] !== undefined) out.push(<mark key={key} className="cm-highlight">{renderInline(m[16], ctx, key)}</mark>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;

/** Block-level: paragraphs (line breaks kept), nested bullet / numbered / task lists, headings, blockquotes. */
export function MiniMarkdown({ text, ctx, className }: { text: string; ctx: InlineCtx; className?: string }) {
  const lines = text.split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') { i++; continue; }
    if (LIST_RE.test(line)) {
      const items: { depth: number; ordered: boolean; mark: string | null; text: string; line: number }[] = [];
      const base = LIST_RE.exec(line)![1].length;
      while (i < lines.length) {
        const m = LIST_RE.exec(lines[i]);
        if (!m) break;
        items.push({ depth: Math.max(0, Math.floor((m[1].length - base) / 2)), ordered: /\d/.test(m[2]), mark: m[3] ?? null, text: m[4], line: i });
        i++;
      }
      blocks.push(<List key={'l' + blocks.length} items={items} ctx={ctx} />);
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const Tag = `h${h[1].length}` as 'h1';
      blocks.push(<Tag key={'h' + blocks.length}>{renderInline(h[2], ctx, 'h')}</Tag>); i++; continue;
    }
    if (/^>\s?/.test(line)) {
      const q: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''));
      blocks.push(<blockquote key={'q' + blocks.length}><MiniMarkdown text={q.join('\n')} ctx={ctx} /></blockquote>);
      continue;
    }
    if (/^(---+|\*\*\*+)\s*$/.test(line)) { blocks.push(<hr key={'r' + blocks.length} />); i++; continue; }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() !== '' && !LIST_RE.test(lines[i]) && !/^(#{1,6})\s/.test(lines[i]) && !/^>\s?/.test(lines[i])) para.push(lines[i++]);
    blocks.push(
      <p key={'p' + blocks.length}>
        {para.map((l, k) => <Fragment key={k}>{k > 0 && <br />}{renderInline(l, ctx, 'p' + k)}</Fragment>)}
      </p>,
    );
  }
  return <div className={className ?? 'markdown-preview-view markdown-rendered'}>{blocks}</div>;
}

function List({ items, ctx }: { items: { depth: number; ordered: boolean; mark: string | null; text: string; line: number }[]; ctx: InlineCtx }) {
  // build nested structure
  const render = (start: number, depth: number): [ReactNode, number] => {
    const ordered = items[start].ordered;
    const lis: ReactNode[] = [];
    let i = start;
    while (i < items.length && items[i].depth >= depth) {
      if (items[i].depth > depth) { const [sub, next] = render(i, items[i].depth); lis.push(<li key={'s' + i} style={{ listStyle: 'none' }}>{sub}</li>); i = next; continue; }
      const it = items[i];
      const task = it.mark !== null;
      lis.push(
        <li key={i} className={task ? 'task-list-item' + (it.mark !== ' ' ? ' is-checked' : '') : undefined} data-task={task ? it.mark!.trim() : undefined}>
          {task && <input type="checkbox" className="task-list-item-checkbox" checked={it.mark !== ' '} onChange={() => ctx.onToggleLine?.(it.line)} onClick={e => e.stopPropagation()} />}
          {renderInline(it.text, ctx, 'li' + i)}
        </li>,
      );
      i++;
    }
    const Tag = ordered ? 'ol' : 'ul';
    return [<Tag key={start} className={items.some(x => x.mark !== null) ? 'contains-task-list' : undefined}>{lis}</Tag>, i];
  };
  return <>{render(0, items[0].depth)[0]}</>;
}
