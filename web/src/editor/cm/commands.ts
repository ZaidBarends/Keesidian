// Formatting / structure commands operating on an EditorView. Used by the keymap, the toolbar and EditorController.exec.
import { EditorSelection, type ChangeSpec, type SelectionRange } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { indentLess, indentMore } from '@codemirror/commands';
import { foldAll, unfoldAll } from '@codemirror/language';
import type { EditorCommand } from '../../contract';
import { vault } from '../../store/vault';
import { workspace } from '../../layout/workspace';
import { openInsertPdfModal } from '../pdf/insertPdfModal';
import { formatEmbedLink } from '../lib/vaultUtil';
import { timestampName } from '../lib/util';
import { editorCtx } from './state';

export const HIGHLIGHT_COLORS = ['yellow', 'red', 'green', 'blue', 'purple'] as const;
export type HighlightColor = typeof HIGHLIGHT_COLORS[number];

/** Toggle an inline wrapper (`**`, `*`, `==`, ...) around each selection range. */
export function toggleWrap(view: EditorView, open: string, close = open): boolean {
  const { state } = view;
  const spec = state.changeByRange(range => {
    const n = open.length, k = close.length;
    const doc = state.doc;
    const text = doc.sliceString(range.from, range.to);
    const single = open.length === 1 && open === close && (open === '*' || open === '_' || open === '~');
    const before = doc.sliceString(Math.max(0, range.from - n), range.from);
    const after = doc.sliceString(range.to, Math.min(doc.length, range.to + k));
    const outerBefore = doc.sliceString(Math.max(0, range.from - n - 1), Math.max(0, range.from - n));
    const outerAfter = doc.sliceString(range.to + k, Math.min(doc.length, range.to + k + 1));
    const wrappedOutside = before === open && after === close && (!single || (outerBefore !== open && outerAfter !== close));
    if (wrappedOutside) {
      return {
        changes: [{ from: range.from - n, to: range.from }, { from: range.to, to: range.to + k }],
        range: EditorSelection.range(range.from - n, range.to - n),
      };
    }
    const wrappedInside = text.length >= n + k && text.startsWith(open) && text.endsWith(close) && (!single || (!text.startsWith(open + open) && !text.endsWith(close + close)));
    if (wrappedInside) {
      return {
        changes: [{ from: range.from, to: range.from + n }, { from: range.to - k, to: range.to }],
        range: EditorSelection.range(range.from, range.to - n - k),
      };
    }
    if (range.empty) {
      return { changes: { from: range.from, insert: open + close }, range: EditorSelection.cursor(range.from + n) };
    }
    return {
      changes: [{ from: range.from, insert: open }, { from: range.to, insert: close }],
      range: EditorSelection.range(range.from + n, range.to + n),
    };
  });
  view.dispatch(spec, { userEvent: 'input.format', scrollIntoView: true });
  view.focus();
  return true;
}

const HL_OPEN = /<mark(?:\s[^>]*)?>/;
/** Highlight selection: `==x==` for yellow, `<mark class="kh-color">x</mark>` for other colors (toggle / recolor). */
export function highlight(view: EditorView, color: HighlightColor = 'yellow'): boolean {
  const { state } = view;
  const doc = state.doc;
  const spec = state.changeByRange(range => {
    const text = doc.sliceString(range.from, range.to);
    // already wrapped (outside) by ==...== or <mark>...</mark>?
    const lineStart = doc.lineAt(range.from);
    const lineEnd = doc.lineAt(range.to);
    const pre = doc.sliceString(lineStart.from, range.from);
    const post = doc.sliceString(range.to, lineEnd.to);
    const mOpen = /<mark(?:\s[^>]*)?>$/.exec(pre);
    const wrapMark = mOpen && post.startsWith('</mark>');
    const wrapEq = pre.endsWith('==') && post.startsWith('==') && !pre.endsWith('===');
    const mk = (inner: string): string => color === 'yellow' ? `==${inner}==` : `<mark class="kh-${color}">${inner}</mark>`;
    const curColor = wrapMark ? (/kh-([a-z]+)/.exec(mOpen![0])?.[1] ?? 'yellow') : wrapEq ? 'yellow' : null;
    if (wrapMark || wrapEq) {
      const oFrom = wrapMark ? range.from - mOpen![0].length : range.from - 2;
      const cTo = wrapMark ? range.to + 7 : range.to + 2;
      if (curColor === color) return { changes: { from: oFrom, to: cTo, insert: text }, range: EditorSelection.range(oFrom, oFrom + text.length) };
      const rep = mk(text);
      return { changes: { from: oFrom, to: cTo, insert: rep }, range: EditorSelection.range(oFrom + rep.indexOf(text), oFrom + rep.indexOf(text) + text.length) };
    }
    // selection itself includes the markers
    if (text.startsWith('==') && text.endsWith('==') && text.length >= 4) {
      const inner = text.slice(2, -2);
      const rep = color === 'yellow' ? inner : mk(inner);
      return { changes: { from: range.from, to: range.to, insert: rep }, range: EditorSelection.range(range.from, range.from + rep.length) };
    }
    if (range.empty) {
      const ins = mk('');
      const cur = color === 'yellow' ? 2 : ins.indexOf('></mark>') + 1;
      return { changes: { from: range.from, insert: ins }, range: EditorSelection.cursor(range.from + cur) };
    }
    const rep = mk(text);
    const off = rep.indexOf(text);
    return { changes: { from: range.from, to: range.to, insert: rep }, range: EditorSelection.range(range.from + off, range.from + off + text.length) };
  });
  view.dispatch(spec, { userEvent: 'input.format', scrollIntoView: true });
  view.focus();
  void HL_OPEN;
  return true;
}

export function insertLink(view: EditorView, wiki = false): boolean {
  const { state } = view;
  const spec = state.changeByRange(range => {
    const text = state.sliceDoc(range.from, range.to);
    if (wiki) {
      if (range.empty) return { changes: { from: range.from, insert: '[[]]' }, range: EditorSelection.cursor(range.from + 2) };
      return { changes: { from: range.from, to: range.to, insert: `[[${text}]]` }, range: EditorSelection.range(range.from + 2, range.from + 2 + text.length) };
    }
    if (/^https?:\/\/\S+$/.test(text)) {
      return { changes: { from: range.from, to: range.to, insert: `[](${text})` }, range: EditorSelection.cursor(range.from + 1) };
    }
    if (range.empty) return { changes: { from: range.from, insert: '[]()' }, range: EditorSelection.cursor(range.from + 1) };
    const ins = `[${text}]()`;
    return { changes: { from: range.from, to: range.to, insert: ins }, range: EditorSelection.cursor(range.from + ins.length - 1) };
  });
  view.dispatch(spec, { userEvent: 'input.format', scrollIntoView: true });
  view.focus();
  return true;
}

interface LineInfo { from: number; to: number; text: string; }
function selectedLines(view: EditorView): LineInfo[] {
  const { state } = view;
  const seen = new Set<number>();
  const out: LineInfo[] = [];
  for (const r of state.selection.ranges) {
    const l1 = state.doc.lineAt(r.from), l2 = state.doc.lineAt(r.to);
    for (let n = l1.number; n <= l2.number; n++) {
      if (seen.has(n)) continue;
      // a range ending exactly at the start of a line doesn't include it
      if (n === l2.number && n !== l1.number && r.to === l2.from) continue;
      seen.add(n);
      const l = state.doc.line(n);
      out.push({ from: l.from, to: l.to, text: l.text });
    }
  }
  return out;
}

const PREFIX_RE = /^(\s*)(?:(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?|>\s?|#{1,6}\s+)?/;

export function setHeading(view: EditorView, level?: number): boolean {
  const changes: ChangeSpec[] = [];
  const lines = selectedLines(view);
  const cur = lines.length ? /^(#{1,6})\s/.exec(lines[0].text)?.[1].length ?? 0 : 0;
  const target = level === undefined ? (cur >= 6 ? 0 : cur + 1) : (level === cur ? 0 : level);
  for (const l of lines) {
    const m = /^(#{1,6})\s+/.exec(l.text);
    const len = m ? m[0].length : 0;
    changes.push({ from: l.from, to: l.from + len, insert: target ? '#'.repeat(target) + ' ' : '' });
  }
  view.dispatch({ changes, userEvent: 'input.format' });
  view.focus();
  return true;
}

type ListKind = 'bullet' | 'numbered' | 'task' | 'quote';
function stripMarker(text: string): { indent: string; rest: string; kind: ListKind | null } {
  let m = /^(\s*)[-*+]\s+\[.\]\s+/.exec(text);
  if (m) return { indent: m[1], rest: text.slice(m[0].length), kind: 'task' };
  m = /^(\s*)[-*+]\s+/.exec(text);
  if (m) return { indent: m[1], rest: text.slice(m[0].length), kind: 'bullet' };
  m = /^(\s*)\d+[.)]\s+/.exec(text);
  if (m) return { indent: m[1], rest: text.slice(m[0].length), kind: 'numbered' };
  m = /^(\s*)>\s?/.exec(text);
  if (m) return { indent: m[1], rest: text.slice(m[0].length), kind: 'quote' };
  const ws = /^\s*/.exec(text)![0];
  return { indent: ws, rest: text.slice(ws.length), kind: null };
}

export function toggleLinePrefix(view: EditorView, kind: ListKind): boolean {
  const lines = selectedLines(view);
  const nonEmpty = lines.filter(l => l.text.trim() || lines.length === 1);
  const allHave = nonEmpty.length > 0 && nonEmpty.every(l => stripMarker(l.text).kind === kind);
  const changes: ChangeSpec[] = [];
  let n = 1;
  for (const l of lines) {
    if (!l.text.trim() && lines.length > 1) continue;
    const { indent, rest } = stripMarker(l.text);
    let marker = '';
    if (!allHave) marker = kind === 'bullet' ? '- ' : kind === 'task' ? '- [ ] ' : kind === 'quote' ? '> ' : `${n++}. `;
    changes.push({ from: l.from, to: l.to, insert: indent + marker + rest });
  }
  view.dispatch({ changes, userEvent: 'input.format' });
  view.focus();
  return true;
}

export function toggleTaskDone(view: EditorView): boolean {
  const changes: ChangeSpec[] = [];
  for (const l of selectedLines(view)) {
    const m = /^(\s*(?:[-*+]|\d+[.)])\s+\[)(.)(\])/.exec(l.text);
    if (m) {
      const done = m[2] !== ' ';
      changes.push({ from: l.from + m[1].length, to: l.from + m[1].length + 1, insert: done ? ' ' : 'x' });
    } else {
      const { indent, rest, kind } = stripMarker(l.text);
      if (kind === 'bullet' || kind === 'numbered') {
        const mm = /^(\s*(?:[-*+]|\d+[.)])\s+)/.exec(l.text)!;
        changes.push({ from: l.from + mm[1].length, insert: '[ ] ' });
      } else changes.push({ from: l.from, to: l.to, insert: `${indent}- [ ] ${rest}` });
    }
  }
  view.dispatch({ changes, userEvent: 'input.format' });
  view.focus();
  return true;
}

export function insertCodeBlock(view: EditorView): boolean {
  const { state } = view;
  const r = state.selection.main;
  if (r.empty) {
    const line = state.doc.lineAt(r.from);
    const prefix = line.text.trim() ? '\n' : '';
    const ins = `${prefix}\`\`\`\n\n\`\`\`\n`;
    const at = line.text.trim() ? line.to : line.from;
    view.dispatch({ changes: { from: at, to: line.text.trim() ? line.to : line.to, insert: ins }, selection: { anchor: at + prefix.length + 4 }, userEvent: 'input.format' });
  } else {
    const l1 = state.doc.lineAt(r.from), l2 = state.doc.lineAt(r.to);
    view.dispatch({ changes: [{ from: l1.from, insert: '```\n' }, { from: l2.to, insert: '\n```' }], userEvent: 'input.format' });
  }
  view.focus();
  return true;
}

export function insertLineBlock(view: EditorView, text: string, cursorOffset?: number): boolean {
  const { state } = view;
  const pos = state.selection.main.head;
  const line = state.doc.lineAt(pos);
  const lead = line.text.trim() ? '\n' : '';
  const at = line.text.trim() ? line.to : line.from;
  const ins = lead + text + '\n';
  view.dispatch({
    changes: { from: at, to: line.text.trim() ? line.to : line.to, insert: ins },
    selection: { anchor: at + lead.length + (cursorOffset ?? text.length) },
    userEvent: 'input.format', scrollIntoView: true,
  });
  view.focus();
  return true;
}

export function insertTable(view: EditorView): boolean {
  const t = '| Column 1 | Column 2 |\n| --- | --- |\n|  |  |';
  return insertLineBlock(view, t, '| Column 1 | Column 2 |\n| --- | --- |\n| '.length);
}

export function insertCallout(view: EditorView, type = 'note'): boolean {
  const { state } = view;
  const lines = selectedLines(view);
  const sel = state.selection.main;
  if (!sel.empty && lines.length) {
    const changes: ChangeSpec[] = [{ from: lines[0].from, insert: `> [!${type}] Title\n` }];
    for (const l of lines) changes.push({ from: l.from, insert: '> ' });
    view.dispatch({ changes, userEvent: 'input.format' });
  } else {
    const head = `> [!${type}] Title\n> `;
    const line = state.doc.lineAt(sel.head);
    const at = line.text.trim() ? line.to : line.from;
    const lead = line.text.trim() ? '\n' : '';
    view.dispatch({ changes: { from: at, to: line.to, insert: lead + head + '\n' }, selection: { anchor: at + lead.length + head.length }, userEvent: 'input.format' });
  }
  view.focus();
  return true;
}

export function insertText(view: EditorView, text: string): boolean {
  const spec = view.state.replaceSelection(text);
  view.dispatch(spec, { userEvent: 'input.insert', scrollIntoView: true });
  view.focus();
  return true;
}

/** Tab: indent list items / selections, otherwise insert an indent unit at the cursor. */
export function tabIndent(view: EditorView): boolean {
  const { state } = view;
  const sel = state.selection.main;
  const line = state.doc.lineAt(sel.head);
  if (!sel.empty || /^\s*(?:[-*+]|\d+[.)])\s/.test(line.text)) return indentMore(view);
  const unit = state.facet(indentUnitFacet);
  view.dispatch(state.replaceSelection(unit), { userEvent: 'input.indent' });
  return true;
}
import { indentUnit as indentUnitFacet } from '@codemirror/language';

export function shiftTab(view: EditorView): boolean { return indentLess(view); }

/** Pick image/pdf/audio/video files from the device and insert them. */
export function pickAndInsertFiles(view: EditorView, accept: string): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.multiple = true;
  input.style.display = 'none';
  document.body.appendChild(input);
  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? []);
    input.remove();
    if (files.length) void insertFiles(view, files, view.state.selection.main.head);
  });
  input.addEventListener('cancel', () => input.remove());
  input.click();
}

function isGenericName(name: string): boolean { return !name || /^(image|screenshot|clipboard|blob)\.?\w*$/i.test(name); }

/** Upload files into the vault (copy-into-vault) and insert embeds/links at `pos`. */
export async function insertFiles(view: EditorView, files: File[], pos: number): Promise<void> {
  const path = view.state.facet(editorCtx).path;
  const dir = vault.attachmentDirFor(path);
  const parts: string[] = [];
  for (const f of files) {
    try {
      const ext = (f.name.split('.').pop() || '').toLowerCase() || (f.type.split('/')[1] || 'bin').replace('jpeg', 'jpg');
      const name = isGenericName(f.name) ? timestampName('Pasted image', ext === 'bin' ? 'png' : ext) : f.name;
      const dest = await vault.upload(f, { dir, name });
      const isEmbeddable = /^(image|audio|video)\//.test(f.type) || /\.(png|jpe?g|gif|svg|webp|avif|bmp|pdf|mp3|wav|m4a|ogg|flac|mp4|webm|mov|mkv)$/i.test(dest);
      if (isEmbeddable) parts.push(formatEmbedLink(dest));
      else parts.push(vault.config?.useMarkdownLinks ? `[${f.name}](${/\s/.test(dest) ? `<${dest}>` : dest})` : `[[${dest.split('/').pop()}]]`);
    } catch (e) {
      workspace.notice(`Failed to upload ${f.name}: ${(e as Error).message || e}`);
    }
  }
  if (!parts.length) return;
  const at = Math.min(pos, view.state.doc.length);
  const text = parts.join('\n');
  view.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length }, userEvent: 'input.paste', scrollIntoView: true });
  view.focus();
}

export function runCommand(view: EditorView, cmd: EditorCommand, arg?: unknown): void {
  switch (cmd) {
    case 'bold': toggleWrap(view, '**'); break;
    case 'italic': toggleWrap(view, '*'); break;
    case 'strikethrough': toggleWrap(view, '~~'); break;
    case 'highlight': highlight(view, 'yellow'); break;
    case 'highlight-color': highlight(view, (HIGHLIGHT_COLORS as readonly string[]).includes(arg as string) ? (arg as HighlightColor) : 'yellow'); break;
    case 'code': toggleWrap(view, '`'); break;
    case 'link': insertLink(view, false); break;
    case 'wikilink': insertLink(view, true); break;
    case 'tag': insertText(view, '#'); break;
    case 'heading': setHeading(view, typeof arg === 'number' ? arg : undefined); break;
    case 'bullet': toggleLinePrefix(view, 'bullet'); break;
    case 'numbered': toggleLinePrefix(view, 'numbered'); break;
    case 'task': toggleLinePrefix(view, 'task'); break;
    case 'quote': toggleLinePrefix(view, 'quote'); break;
    case 'codeblock': insertCodeBlock(view); break;
    case 'hr': insertLineBlock(view, '---'); break;
    case 'table': insertTable(view); break;
    case 'callout': insertCallout(view, typeof arg === 'string' ? arg : 'note'); break;
    case 'indent': indentMore(view); break;
    case 'outdent': indentLess(view); break;
    case 'toggle-task-done': toggleTaskDone(view); break;
    case 'insert-image': pickAndInsertFiles(view, 'image/*'); break;
    case 'insert-pdf': {
      const notePath = view.state.facet(editorCtx).path;
      const head = view.state.selection.main.head;
      openInsertPdfModal({
        notePath,
        onInsert: syntax => {
          const line = view.state.doc.lineAt(Math.min(head, view.state.doc.length));
          const needBreak = line.text.trim() !== '' && head !== line.from;
          const ins = (needBreak ? '\n' : '') + syntax + '\n';
          const at = Math.min(head, view.state.doc.length);
          view.dispatch({ changes: { from: at, insert: ins }, selection: { anchor: at + ins.length }, userEvent: 'input.pdf', scrollIntoView: true });
          view.focus();
        },
      });
      break;
    }
    case 'insert-template-text': if (typeof arg === 'string') insertText(view, arg); break;
    case 'fold-all': foldAll(view); break;
    case 'unfold-all': unfoldAll(view); break;
    case 'toggle-comment': toggleWrap(view, '%%'); break;
  }
}

export type { SelectionRange };
void PREFIX_RE;
