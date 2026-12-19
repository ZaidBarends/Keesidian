// obsidian-kanban compatible board format: lossless parse / serialize.
// A board file looks like:
//   ---\n\nkanban-plugin: board\n\n---\n\n## Lane\n\n- [ ] card\n\n\n***\n\n## Archive\n\n- [x] old\n\n%% kanban:settings ... %%
// Everything we do not understand (preamble text, extra lane paragraphs, the settings footer, CRLF, tab indents,
// blank-line spacing) is preserved so that serializeBoard(parseBoard(x)) === x for well formed boards.

export interface Card {
  id: string;
  /** card text without bullet / checkbox; multi-line bodies are joined with "\n" (continuation indent removed) */
  text: string;
  /** checkbox mark: ' ' open, 'x' complete, other chars preserved, null = plain list item without checkbox */
  mark: string | null;
  bullet?: string;
  indent?: string;
}
export interface Lane {
  id: string;
  title: string;
  cards: Card[];
  /** lane carries the `**Complete**` marker: cards moved into it are marked done */
  complete: boolean;
  /** unknown raw lines between the heading and the first card */
  extra: string[];
  /** unknown raw lines after the last card */
  tail: string[];
  /** number of blank lines after the lane content (preserved for byte-stable round trips) */
  gap: number;
}
export interface Board {
  /** raw frontmatter block, `---` … `---` (no trailing newline) or '' */
  frontmatter: string;
  /** raw text between frontmatter and body (usually "\n\n") */
  lead: string;
  /** raw lines before the first lane */
  preamble: string[];
  lanes: Lane[];
  archive: Lane | null;
  /** raw `%% kanban:settings … %%` footer, '' when absent */
  footer: string;
  crlf: boolean;
  /** body (before footer) ended with a newline */
  bodyNl: boolean;
}

let uid = 0;
export function newId(prefix = 'k'): string { return `${prefix}${(++uid).toString(36)}${Math.random().toString(36).slice(2, 6)}`; }

export function isKanban(content: string): boolean {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  return !!m && /^kanban-plugin:\s*\S+/m.test(m[1]);
}

const LANE_RE = /^##\s+(.*?)\s*$/;
const CARD_RE = /^([-*+])\s+(?:\[([ xX\-/>])\]\s?)?(.*)$/;
const COMPLETE_RE = /^\*\*Complete\*\*\s*$/;
const FOOTER = '%% kanban:settings';

export function isChecked(c: Card): boolean { return c.mark !== null && c.mark.toLowerCase() === 'x'; }

function parseLane(title: string, raw: string[]): Lane {
  const lines = raw.slice();
  if (lines[0] === '') lines.shift();            // the single blank after the heading
  let gap = 0;
  while (lines.length && lines[lines.length - 1].trim() === '') { lines.pop(); gap++; }
  const lane: Lane = { id: newId('l'), title, cards: [], complete: false, extra: [], tail: [], gap };
  let cur: Card | null = null;
  let pendingBlank: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!lane.cards.length && !cur && COMPLETE_RE.test(line) && !lane.complete) {
      lane.complete = true;
      if (lines[i + 1] === '') i++;
      continue;
    }
    const m = CARD_RE.exec(line);
    if (m) {
      cur = { id: newId('c'), text: m[3], mark: m[2] === undefined ? null : m[2], bullet: m[1] === '-' ? undefined : m[1] };
      lane.cards.push(cur);
      pendingBlank = [];
      continue;
    }
    if (line.trim() === '') { pendingBlank.push(line); continue; }
    const indented = /^(\t| {2,})/.test(line);
    if (cur && indented) {
      if (line.startsWith('\t')) cur.indent = '\t';
      const stripped = line.startsWith('\t') ? line.slice(1) : line.replace(/^ {1,2}/, '');
      cur.text += '\n' + pendingBlank.map(() => '').join('\n') + (pendingBlank.length ? '\n' : '') + stripped;
      pendingBlank = [];
      continue;
    }
    // unknown content
    if (!lane.cards.length) { lane.extra.push(...pendingBlank, line); }
    else { lane.tail.push(...pendingBlank, line); }
    pendingBlank = [];
    cur = null;
  }
  // serializer emits one blank after the Complete marker / extra block even when no cards follow
  if (!lane.cards.length && !lane.tail.length && (lane.complete || lane.extra.length) && lane.gap > 0) lane.gap--;
  return lane;
}

export function parseBoard(md: string): Board {
  const crlf = md.includes('\r\n');
  let text = crlf ? md.replace(/\r\n/g, '\n') : md;
  let frontmatter = '';
  let lead = '';
  if (text.startsWith('---\n')) {
    const m = /\n---[ \t]*(?=\n|$)/.exec(text.slice(3));
    if (m) {
      const end = 3 + m.index + m[0].length;
      frontmatter = text.slice(0, end);
      text = text.slice(end);
      lead = /^\n*/.exec(text)![0];
      text = text.slice(lead.length);
    }
  }
  let footer = '';
  const fi = text.startsWith(FOOTER) ? 0 : text.lastIndexOf('\n' + FOOTER) + 1;
  if (fi > 0 || text.startsWith(FOOTER)) { footer = text.slice(fi); text = text.slice(0, fi); }
  const bodyNl = text.endsWith('\n');
  if (bodyNl) text = text.slice(0, -1);
  const lines = text === '' && !bodyNl ? [] : text.split('\n');

  // find section starts
  type Start = { at: number; kind: 'lane' | 'archive'; title: string; head: number };
  const starts: Start[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\*\*\*\s*$/.test(l)) {
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === '') j++;
      if (j < lines.length && /^##\s+Archive\s*$/.test(lines[j])) { starts.push({ at: i, kind: 'archive', title: 'Archive', head: j }); i = j; continue; }
    }
    const m = LANE_RE.exec(l);
    if (m && !l.startsWith('###')) starts.push({ at: i, kind: 'lane', title: m[1], head: i });
  }
  const board: Board = { frontmatter, lead, preamble: [], lanes: [], archive: null, footer, crlf, bodyNl };
  board.preamble = lines.slice(0, starts.length ? starts[0].at : lines.length);
  starts.forEach((s, n) => {
    const end = n + 1 < starts.length ? starts[n + 1].at : lines.length;
    const lane = parseLane(s.title, lines.slice(s.head + 1, end));
    if (s.kind === 'archive') board.archive = lane; else board.lanes.push(lane);
  });
  return board;
}

function cardLines(c: Card): string[] {
  const [first, ...rest] = c.text.split('\n');
  const indent = c.indent ?? '  ';
  const head = `${c.bullet ?? '-'} ${c.mark !== null ? `[${c.mark}]${first || rest.length ? ' ' : ''}` : ''}${first}`;
  return [head, ...rest.map(r => (r === '' ? '' : indent + r))];
}
function laneLines(l: Lane, complete = l.complete): string[] {
  const out = [`## ${l.title}`, ''];
  if (complete) out.push('**Complete**', '');
  out.push(...l.extra);
  if (l.extra.length) out.push('');
  for (const c of l.cards) out.push(...cardLines(c));
  out.push(...l.tail);
  for (let i = 0; i < l.gap; i++) out.push('');
  return out;
}

export function serializeBoard(b: Board): string {
  const lines: string[] = [...b.preamble];
  for (const l of b.lanes) lines.push(...laneLines(l));
  if (b.archive) { lines.push('***', ''); lines.push(...laneLines(b.archive, false)); }
  let body = lines.join('\n');
  if (b.bodyNl || (b.footer && lines.length)) body += '\n';
  let out = b.frontmatter + b.lead + body + b.footer;
  if (b.crlf) out = out.replace(/\n/g, '\r\n');
  return out;
}

export function newLane(title: string, gap = 2): Lane { return { id: newId('l'), title, cards: [], complete: false, extra: [], tail: [], gap }; }
export function newCard(text: string, mark: string | null = ' '): Card { return { id: newId('c'), text, mark }; }

export function newBoardTemplate(lanes: string[] = ['Todo', 'Doing', 'Done']): string {
  const b: Board = {
    frontmatter: '---\n\nkanban-plugin: board\n\n---', lead: '\n\n', preamble: [],
    lanes: lanes.map((t, i) => { const l = newLane(t); if (i === lanes.length - 1 && /^done|complete/i.test(t)) l.complete = true; return l; }),
    archive: null,
    footer: '%% kanban:settings\n```\n{"kanban-plugin":"board"}\n```\n%%\n',
    crlf: false, bodyNl: true,
  };
  return serializeBoard(b);
}

/** Give freshly parsed board the ids of the previous one where lanes/cards are the same (keeps React state + edit drafts stable). */
export function reconcileIds(prev: Board, next: Board): Board {
  const usedL = new Set<string>();
  next.lanes.forEach((l, i) => {
    let p = prev.lanes.find(x => !usedL.has(x.id) && x.title === l.title) ?? (prev.lanes[i] && !usedL.has(prev.lanes[i].id) && prev.lanes.length === next.lanes.length ? prev.lanes[i] : undefined);
    if (p) { usedL.add(p.id); l.id = p.id; remapCards(p, l); }
  });
  if (prev.archive && next.archive) remapCards(prev.archive, next.archive);
  return next;
}
function remapCards(p: Lane, l: Lane) {
  const used = new Set<string>();
  for (const c of l.cards) {
    const m = p.cards.find(x => !used.has(x.id) && x.text === c.text);
    if (m) { used.add(m.id); c.id = m.id; }
  }
  // edited cards (same count, same position) keep their id so an open editor survives a remote update
  if (p.cards.length === l.cards.length) l.cards.forEach((c, i) => { const q = p.cards[i]; if (!used.has(q.id) && q.text !== c.text && !l.cards.some(x => x.id === q.id)) c.id = q.id; });
}

/* ------------------------------ card metadata ------------------------------ */
export interface CardMeta {
  tags: string[];
  /** first due date found */
  date?: { raw: string; iso: string; time?: string };
  time?: string;
  /** text with @{date} / @@{time} tokens removed */
  display: string;
}
const DATE_RE = /@\{([^}]+)\}/g;
const TIME_RE = /@@\{([^}]+)\}/g;
const TAG_RE = /(^|[\s(])#([^\s#.,;:!?'"()[\]{}<>\\]*[^\s#.,;:!?'"()[\]{}<>\\\d][^\s#.,;:!?'"()[\]{}<>\\]*)/g;

export function normalizeDate(raw: string): { iso: string; time?: string } | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(raw.trim());
  if (!m) return null;
  const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return { iso, time: m[4] ? `${m[4].padStart(2, '0')}:${m[5]}` : undefined };
}

export function extractMeta(text: string): CardMeta {
  const tags: string[] = [];
  let date: CardMeta['date'];
  let time: string | undefined;
  const stripCode = text.replace(/`[^`]*`/g, m => ' '.repeat(m.length));
  for (const m of stripCode.matchAll(TAG_RE)) if (!tags.includes('#' + m[2])) tags.push('#' + m[2]);
  for (const m of text.matchAll(DATE_RE)) {
    if (m.index! > 0 && text[m.index! - 1] === '@') continue;
    if (!date) { const n = normalizeDate(m[1]); date = { raw: m[1], iso: n?.iso ?? m[1], time: n?.time }; }
  }
  for (const m of text.matchAll(TIME_RE)) { time = m[1]; break; }
  const display = text.replace(TIME_RE, '').replace(DATE_RE, '').replace(/[ \t]+$/gm, '').replace(/ {2,}/g, ' ').trim();
  return { tags, date, time, display };
}

/** Replace (or remove with iso=null) the due date token of a card text. */
export function setCardDate(text: string, iso: string | null, time?: string): string {
  const token = iso ? `@{${iso}${time ? ' ' + time : ''}}` : '';
  const stripped = text.replace(/(^|\s)@\{[^}]*\}/, '$1').replace(/ +$/gm, '');
  if (!token) return stripped.trim();
  const lines = stripped.split('\n');
  lines[0] = (lines[0] + ' ' + token).trim();
  return lines.join('\n');
}

export function dateStatus(iso: string | undefined, done: boolean, now = new Date()): 'none' | 'past' | 'today' | 'soon' | 'future' {
  if (!iso || done) return 'none';
  const n = normalizeDate(iso);
  if (!n) return 'none';
  const [y, m, d] = n.iso.split('-').map(Number);
  const target = new Date(y, m - 1, d).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const days = Math.round((target - today) / 86400000);
  return days < 0 ? 'past' : days === 0 ? 'today' : days <= 7 ? 'soon' : 'future';
}

export function formatDate(iso: string): string {
  const n = normalizeDate(iso);
  if (!n) return iso;
  const [y, m, d] = n.iso.split('-').map(Number);
  try { return new Date(y, m - 1, d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch { return n.iso; }
}
