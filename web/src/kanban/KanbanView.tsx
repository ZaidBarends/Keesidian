import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from 'react';
import { Archive, Calendar, Check, ChevronDown, ChevronRight, EllipsisVertical, GripVertical, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { vault } from '../store/vault';
import { workspace } from '../layout/workspace';
import type { MenuItem } from '../contract';
import {
  parseBoard, serializeBoard, reconcileIds, extractMeta, isChecked, dateStatus, formatDate, setCardDate,
  type Board, type Card, type Lane,
} from './format';
import * as ops from './ops';
import { MiniMarkdown } from './inline';
import { confirmModal, promptModal } from './dialogs';
import './kanban.css';

const cls = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ');
const baseName = (p: string) => p.replace(/^.*\//, '').replace(/\.md$/i, '');

/* ------------------------------ persistence of view-only state ------------------------------ */
function loadLS<T>(key: string, def: T): T { try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : def; } catch { return def; } }
function saveLS(key: string, v: unknown) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* ignore */ } }

/* ------------------------------ filter ------------------------------ */
function matchesFilter(card: Card, q: string): boolean {
  if (!q) return true;
  const meta = extractMeta(card.text);
  const hay = card.text.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every(term => {
    const neg = term.startsWith('-') && term.length > 1;
    const t = neg ? term.slice(1) : term;
    let ok: boolean;
    if (t === 'is:done') ok = isChecked(card);
    else if (t === 'is:open') ok = !isChecked(card);
    else if (t === 'is:overdue') ok = dateStatus(meta.date?.iso, isChecked(card)) === 'past';
    else if (t === 'has:date') ok = !!meta.date;
    else if (t.startsWith('tag:')) { const tg = t.slice(4).replace(/^#/, ''); ok = meta.tags.some(x => x.toLowerCase().slice(1) === tg || x.toLowerCase().slice(1).startsWith(tg + '/')); }
    else if (t.startsWith('#')) ok = meta.tags.some(x => x.toLowerCase() === t || x.toLowerCase().startsWith(t + '/'));
    else ok = hay.includes(t);
    return neg ? !ok : ok;
  });
}

/* ------------------------------ editors ------------------------------ */
function AutoTextarea({ value, onChange, onKeyDown, onBlur, placeholder, className, autoFocus }: {
  value: string; onChange(v: string): void; onKeyDown(e: RKeyboardEvent<HTMLTextAreaElement>): void; onBlur?(): void; placeholder?: string; className?: string; autoFocus?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { const el = ref.current; if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; } }, [value]);
  useEffect(() => { if (autoFocus && ref.current) { const el = ref.current; el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, [autoFocus]);
  return <textarea ref={ref} className={className} rows={1} value={value} placeholder={placeholder} spellCheck onChange={e => onChange(e.target.value)} onKeyDown={onKeyDown} onBlur={onBlur} />;
}

function CardEditor({ initial, onCommit, onCancel, onDraft }: { initial: string; onCommit(text: string): void; onCancel(): void; onDraft(text: string): void }) {
  const [v, setV] = useState(initial);
  const done = useRef(false);
  const finish = (save: boolean) => { if (done.current) return; done.current = true; if (save) onCommit(v); else onCancel(); };
  return (
    <div className="kanban-plugin__item-input-wrapper" onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
      <AutoTextarea autoFocus className="kanban-plugin__item-input" value={v} onChange={t => { setV(t); onDraft(t); }}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.preventDefault(); finish(false); }
          else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); finish(true); }
        }}
        onBlur={() => finish(true)} />
    </div>
  );
}

function Composer({ onAdd, onClose, placeholder }: { onAdd(text: string): void; onClose(): void; placeholder: string }) {
  const [v, setV] = useState('');
  const submit = () => { const t = v.trim(); if (!t) return false; onAdd(t); setV(''); return true; };
  return (
    <div className="kanban-plugin__item-form">
      <div className="kanban-plugin__item-input-wrapper">
        <AutoTextarea autoFocus className="kanban-plugin__item-input" placeholder={placeholder} value={v} onChange={setV}
          onKeyDown={e => {
            if (e.key === 'Escape') { e.preventDefault(); onClose(); }
            else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
          }}
          onBlur={() => { if (v.trim()) submit(); onClose(); }} />
      </div>
      <div className="kanban-plugin__item-form-buttons">
        <button className="mod-cta" onMouseDown={e => e.preventDefault()} onClick={() => { submit(); }}>Add card</button>
        <button onMouseDown={e => e.preventDefault()} onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

/* ------------------------------ card ------------------------------ */
interface CardProps {
  card: Card; lane: Lane; path: string; editing: boolean; filtered: boolean; dragEnabled: boolean;
  onPointerDown(e: RPointerEvent, card: Card, lane: Lane): void;
  onStartEdit(id: string): void;
  onCommitEdit(id: string, text: string): void;
  onCancelEdit(): void;
  onDraft(t: string): void;
  onToggle(id: string): void;
  onToggleLine(id: string, line: number): void;
  onMenu(e: { x: number; y: number }, card: Card, lane: Lane): void;
  onKey(e: RKeyboardEvent, card: Card, lane: Lane): void;
  onDateClick(card: Card): void;
}
const CardView = memo(function CardView(p: CardProps) {
  const { card, lane } = p;
  const done = isChecked(card);
  const meta = useMemo(() => extractMeta(card.text), [card.text]);
  const status = dateStatus(meta.date?.iso, done);
  const ctx = useMemo(() => ({ from: p.path, onToggleLine: (line: number) => p.onToggleLine(card.id, line) }), [p.path, card.id, p.onToggleLine]);
  return (
    <div className="kanban-plugin__item-wrapper" data-card-id={card.id}>
      <div
        className={cls('kanban-plugin__item', done && 'is-complete', p.editing && 'is-editing', status === 'past' && 'is-past-date', status === 'today' && 'is-today', status === 'soon' && 'is-soon')}
        tabIndex={0} role="listitem" aria-label={meta.display.split('\n')[0] || 'Empty card'} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
        onPointerDown={e => p.onPointerDown(e, card, lane)}
        onKeyDown={e => p.onKey(e, card, lane)}
        onClick={e => { if (p.editing || (e.target as HTMLElement).closest('a,button,input,textarea')) return; p.onStartEdit(card.id); }}
        onContextMenu={e => { e.preventDefault(); p.onMenu({ x: e.clientX, y: e.clientY }, card, lane); }}>
        <div className="kanban-plugin__item-content-wrapper">
          <div className="kanban-plugin__item-title-wrapper">
            {card.mark !== null && (
              <div className="kanban-plugin__item-prefix-button-wrapper">
                <input type="checkbox" className="task-list-item-checkbox" checked={done} aria-label={done ? 'Mark incomplete' : 'Mark complete'} onChange={() => p.onToggle(card.id)} />
              </div>
            )}
            <div className="kanban-plugin__item-title">
              {p.editing
                ? <CardEditor initial={card.text} onCommit={t => p.onCommitEdit(card.id, t)} onCancel={p.onCancelEdit} onDraft={p.onDraft} />
                : <MiniMarkdown text={meta.display || ' '} ctx={ctx} className="kanban-plugin__markdown-preview-view markdown-preview-view markdown-rendered" />}
            </div>
            {!p.editing && (
              <div className="kanban-plugin__item-postfix-button-wrapper">
                <button className="kanban-plugin__item-postfix-button clickable-icon" aria-label="Card options" onClick={e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); p.onMenu({ x: r.left, y: r.bottom }, card, lane); }}>
                  <EllipsisVertical size={16} />
                </button>
              </div>
            )}
          </div>
          {!p.editing && meta.date && (
            <div className="kanban-plugin__item-metadata-wrapper">
              <div className="kanban-plugin__item-metadata">
                <span className={cls('kanban-plugin__item-metadata-date-wrapper', status === 'past' && 'is-past-date', status === 'today' && 'is-today', status === 'soon' && 'is-soon')}>
                  <button className="kanban-plugin__item-metadata-date" onClick={e => { e.stopPropagation(); p.onDateClick(card); }} aria-label="Change due date">
                    <Calendar size={12} /> {formatDate(meta.date.iso)}{meta.date.time || meta.time ? ' ' + (meta.date.time ?? meta.time) : ''}
                  </button>
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

/* ------------------------------ view ------------------------------ */
interface DragState { type: 'card' | 'lane'; id: string; w: number; h: number; drop: { laneId: string; index: number } | null; laneIndex: number }
interface Press { pointerId: number; x: number; y: number; type: 'card' | 'lane'; id: string; el: HTMLElement; touch: boolean; timer: number | null; offX: number; offY: number }

export default function KanbanView({ path }: { path: string }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState<string | null>(null);         // card id
  const [renaming, setRenaming] = useState<string | null>(null);       // lane id
  const [composer, setComposer] = useState<string | null>(null);       // lane id
  const [addingLane, setAddingLane] = useState(false);
  const [showArchive, setShowArchive] = useState(false);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [collapsed, setCollapsed] = useState<string[]>(() => loadLS(`keesidian:kanban:collapse:${path}`, []));
  const [wip, setWip] = useState<Record<string, number>>(() => loadLS(`keesidian:kanban:wip:${path}`, {}));
  const [live, setLive] = useState('');

  const boardRef = useRef<Board | null>(null);
  const boardEl = useRef<HTMLDivElement>(null);
  const dirty = useRef(false);
  const saveTimer = useRef<number | null>(null);
  const lastSaved = useRef('');
  const needsReload = useRef(false);
  const remoteTimer = useRef<number | null>(null);
  const draft = useRef('');
  const editingRef = useRef<string | null>(null);
  const focusId = useRef<string | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const press = useRef<Press | null>(null);
  const ghost = useRef<HTMLElement | null>(null);
  const ptr = useRef({ x: 0, y: 0 });
  const raf = useRef(0);
  const lastDragEnd = useRef(0);
  editingRef.current = editing;

  useEffect(() => { saveLS(`keesidian:kanban:collapse:${path}`, collapsed); }, [collapsed, path]);
  useEffect(() => { saveLS(`keesidian:kanban:wip:${path}`, wip); }, [wip, path]);

  /* ---------- load / save / remote sync ---------- */
  const applyContent = useCallback((content: string) => {
    let next = parseBoard(content);
    const prev = boardRef.current;
    if (prev) {
      next = reconcileIds(prev, next);
      // keep an in-progress card edit alive even if the card vanished (or moved) remotely
      const eid = editingRef.current;
      if (eid && !next.lanes.some(l => l.cards.some(c => c.id === eid))) {
        const from = prev.lanes.find(l => l.cards.some(c => c.id === eid));
        const lane = next.lanes.find(l => l.id === from?.id) ?? next.lanes[0];
        const orig = from?.cards.find(c => c.id === eid);
        if (lane && orig) lane.cards.push({ ...orig, text: draft.current || orig.text });
      }
    }
    boardRef.current = next;
    setBoard(next);
  }, []);

  const reload = useCallback(async () => {
    try {
      const content = await vault.read(path);
      if (dirty.current) { needsReload.current = true; return; }
      if (content === lastSaved.current) return;
      lastSaved.current = content;
      applyContent(content);
    } catch (e) { setError(String((e as Error)?.message ?? e)); }
  }, [path, applyContent]);

  useEffect(() => {
    let alive = true;
    boardRef.current = null; setBoard(null); setError(null);
    vault.read(path).then(c => { if (!alive) return; lastSaved.current = c; applyContent(c); }).catch(e => alive && setError(String(e?.message ?? e)));
    return () => { alive = false; };
  }, [path, applyContent]);

  const flush = useCallback(() => {
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    if (!dirty.current || !boardRef.current) return;
    dirty.current = false;
    const md = serializeBoard(boardRef.current);
    if (md === lastSaved.current) return;
    lastSaved.current = md;
    vault.write(path, md).then(() => {
      if (needsReload.current && !dirty.current) { needsReload.current = false; window.setTimeout(() => void reload(), 400); }
    }).catch(e => workspace.notice(`Could not save ${baseName(path)}: ${e?.message ?? e}`, 6000));
  }, [path, reload]);

  const commit = useCallback((fn: (b: Board) => void) => {
    const cur = boardRef.current;
    if (!cur) return;
    const next = structuredClone(cur);
    fn(next);
    boardRef.current = next;
    setBoard(next);
    dirty.current = true;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(flush, 500);
  }, [flush]);

  useEffect(() => {
    const off = vault.onChange(c => {
      if (c.local || (c.path !== path && c.from !== path)) return;
      if (remoteTimer.current) clearTimeout(remoteTimer.current);
      remoteTimer.current = window.setTimeout(() => void reload(), 150);
    });
    const hide = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', flush);
    return () => { off(); document.removeEventListener('visibilitychange', hide); window.removeEventListener('pagehide', flush); if (remoteTimer.current) clearTimeout(remoteTimer.current); flush(); };
  }, [path, reload, flush]);

  // restore keyboard focus after keyboard moves
  useEffect(() => {
    if (!focusId.current) return;
    const el = boardEl.current?.querySelector<HTMLElement>(`[data-card-id="${focusId.current}"] .kanban-plugin__item`);
    if (el) el.focus();
    focusId.current = null;
  });

  /* ---------- derived ---------- */
  const q = filter.trim();
  const dragEnabled = !q;
  const toggleCollapse = (l: Lane) => setCollapsed(c => c.includes(l.title) ? c.filter(x => x !== l.title) : [...c, l.title]);

  /* ---------- card / lane actions ---------- */
  const setDate = useCallback((card: Card) => {
    const meta = extractMeta(card.text);
    promptModal({
      title: 'Due date', type: 'date', value: meta.date?.iso ?? new Date().toISOString().slice(0, 10), cta: 'Set date', allowEmpty: true,
      onSubmit: v => commit(b => { const f = ops.findCard(b, card.id); if (f) f.card.text = setCardDate(f.card.text, v || null); }),
      extra: meta.date ? { label: 'Remove date', onClick: close => { close(); commit(b => { const f = ops.findCard(b, card.id); if (f) f.card.text = setCardDate(f.card.text, null); }); } } : undefined,
    });
  }, [commit]);

  const cardMenu = useCallback((at: { x: number; y: number }, card: Card, lane: Lane) => {
    const b = boardRef.current!;
    const idx = lane.cards.findIndex(c => c.id === card.id);
    const hasDate = !!extractMeta(card.text).date;
    const items: MenuItem[] = [
      { title: 'Edit card', icon: 'pencil', onClick: () => setEditing(card.id) },
      ...(card.mark !== null ? [{ title: isChecked(card) ? 'Mark as incomplete' : 'Mark as complete', icon: 'check-square', onClick: () => commit(x => ops.toggleComplete(x, card.id)) }] : []),
      { title: hasDate ? 'Edit due date' : 'Add due date', icon: 'calendar', onClick: () => setDate(card) },
      ...(hasDate ? [{ title: 'Remove due date', icon: 'calendar-x', onClick: () => commit(x => { const f = ops.findCard(x, card.id); if (f) f.card.text = setCardDate(f.card.text, null); }) }] : []),
      { separator: true, title: '' },
      {
        title: 'New note from card', icon: 'file-plus', onClick: async () => {
          const title = extractMeta(card.text).display.split('\n')[0].replace(/\[\[|\]\]/g, '').replace(/[\\/:*?"<>|#^[\]]/g, '').trim().slice(0, 100);
          if (!title) { workspace.notice('Card has no text to use as a note title'); return; }
          const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
          const np = `${dir}${title}.md`;
          try {
            if (!vault.entries.some(e => e.path === np)) await vault.create(np, '');
            commit(x => { const f = ops.findCard(x, card.id); if (f) { const rest = f.card.text.split('\n').slice(1); f.card.text = [`[[${title}]]`, ...rest].join('\n'); } });
            workspace.openFile(np, { newTab: true });
          } catch (e) { workspace.notice(`Could not create note: ${(e as Error).message}`); }
        },
      },
      { title: 'Duplicate card', icon: 'copy', onClick: () => commit(x => { ops.duplicateCard(x, card.id); }) },
      { title: 'Insert card before', icon: 'arrow-up', onClick: () => { const id = newCardAt(lane.id, idx); id && setEditing(id); } },
      { title: 'Insert card after', icon: 'arrow-down', onClick: () => { const id = newCardAt(lane.id, idx + 1); id && setEditing(id); } },
      { separator: true, title: '' },
      { title: 'Move to top', icon: 'chevrons-up', disabled: idx === 0, onClick: () => commit(x => ops.moveCard(x, card.id, lane.id, 0)) },
      { title: 'Move to bottom', icon: 'chevrons-down', disabled: idx === lane.cards.length - 1, onClick: () => commit(x => ops.moveCard(x, card.id, lane.id, 1e9)) },
      { title: 'Move to list', icon: 'move', submenu: b.lanes.filter(l => l.id !== lane.id).map(l => ({ title: l.title, onClick: () => commit(x => ops.moveCard(x, card.id, l.id, 1e9)) })), disabled: b.lanes.length < 2 },
      { separator: true, title: '' },
      { title: 'Archive card', icon: 'archive', onClick: () => commit(x => ops.archiveCard(x, card.id)) },
      { title: 'Delete card', icon: 'trash-2', danger: true, onClick: () => commit(x => ops.deleteCard(x, card.id)) },
    ];
    workspace.showMenu(items, at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit, setDate, path]);

  function newCardAt(laneId: string, index: number): string | null {
    let id: string | null = null;
    commit(b => { const c = ops.addCard(b, laneId, '', index); id = c?.id ?? null; });
    return id;
  }

  const laneMenu = useCallback((at: { x: number; y: number }, lane: Lane) => {
    const b = boardRef.current!;
    const li = b.lanes.findIndex(l => l.id === lane.id);
    const items: MenuItem[] = [
      { title: 'Add card', icon: 'plus', onClick: () => setComposer(lane.id) },
      { title: 'Rename list', icon: 'pencil', onClick: () => setRenaming(lane.id) },
      { title: collapsed.includes(lane.title) ? 'Expand list' : 'Collapse list', icon: 'chevrons-down-up', onClick: () => toggleCollapse(lane) },
      { separator: true, title: '' },
      { title: 'Insert list before', icon: 'arrow-left-to-line', onClick: () => promptModal({ title: 'New list before', placeholder: 'List title', cta: 'Add', onSubmit: v => commit(x => { ops.addLane(x, v, li); }) }) },
      { title: 'Insert list after', icon: 'arrow-right-to-line', onClick: () => promptModal({ title: 'New list after', placeholder: 'List title', cta: 'Add', onSubmit: v => commit(x => { ops.addLane(x, v, li + 1); }) }) },
      { title: 'Move list left', icon: 'arrow-left', disabled: li === 0, onClick: () => commit(x => ops.moveLane(x, lane.id, li - 1)) },
      { title: 'Move list right', icon: 'arrow-right', disabled: li === b.lanes.length - 1, onClick: () => commit(x => ops.moveLane(x, lane.id, li + 1)) },
      { separator: true, title: '' },
      { title: 'Mark cards as complete', icon: 'check-circle', checked: lane.complete, onClick: () => commit(x => ops.setLaneComplete(x, lane.id, !lane.complete)) },
      { title: wip[lane.title] ? `WIP limit: ${wip[lane.title]}…` : 'Set WIP limit…', icon: 'gauge', onClick: () => promptModal({ title: `WIP limit for “${lane.title}”`, type: 'number', value: String(wip[lane.title] ?? ''), allowEmpty: true, placeholder: 'No limit', onSubmit: v => setWip(w => { const n = { ...w }; const num = parseInt(v, 10); if (num > 0) n[lane.title] = num; else delete n[lane.title]; return n; }) }) },
      { title: 'Sort by', icon: 'arrow-up-down', submenu: [{ title: 'Card text', onClick: () => commit(x => ops.sortLane(x, lane.id, 'text')) }, { title: 'Due date', onClick: () => commit(x => ops.sortLane(x, lane.id, 'date')) }] },
      { separator: true, title: '' },
      { title: 'Archive completed cards', icon: 'archive', disabled: !lane.cards.some(isChecked), onClick: () => commit(x => { ops.archiveLaneCards(x, lane.id, true); }) },
      { title: 'Archive all cards', icon: 'archive', disabled: !lane.cards.length, onClick: () => commit(x => { ops.archiveLaneCards(x, lane.id); }) },
      { title: 'Delete list', icon: 'trash-2', danger: true, onClick: () => confirmModal({ title: 'Delete list', message: `Delete “${lane.title}” and its ${lane.cards.length} card(s)?`, cta: 'Delete', danger: true, onConfirm: () => commit(x => ops.deleteLane(x, lane.id)) }) },
    ];
    workspace.showMenu(items, at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit, collapsed, wip]);

  const onCommitEdit = useCallback((id: string, text: string) => {
    setEditing(null);
    const t = text.replace(/\s+$/, '');
    if (!t.trim()) return;
    commit(b => { const f = ops.findCard(b, id); if (f) f.card.text = t; });
  }, [commit]);
  const onToggle = useCallback((id: string) => commit(b => ops.toggleComplete(b, id)), [commit]);
  const onToggleLine = useCallback((id: string, line: number) => commit(b => { const f = ops.findCard(b, id); if (f) f.card.text = ops.toggleTaskLine(f.card.text, line); }), [commit]);
  const onDraft = useCallback((t: string) => { draft.current = t; }, []);
  const onCancelEdit = useCallback(() => {
    // a brand-new empty card that the user abandons is removed again
    const id = editingRef.current;
    setEditing(null);
    if (id) commit(b => { const f = ops.findCard(b, id); if (f && f.card.text === '') ops.deleteCard(b, id); });
  }, [commit]);
  const onStartEdit = useCallback((id: string) => { const f = boardRef.current && ops.findCard(boardRef.current, id); draft.current = f?.card.text ?? ''; setEditing(id); }, []);

  /* ---------- keyboard ---------- */
  const onCardKey = useCallback((e: RKeyboardEvent, card: Card, lane: Lane) => {
    if ((e.target as HTMLElement).closest('textarea,input,a,button')) return;
    const b = boardRef.current!;
    const li = b.lanes.findIndex(l => l.id === lane.id);
    const ci = lane.cards.findIndex(c => c.id === card.id);
    const focusCard = (el: Element | undefined | null) => { (el?.querySelector('.kanban-plugin__item') as HTMLElement | null)?.focus(); };
    const laneEl = (i: number) => boardEl.current?.querySelectorAll('.kanban-plugin__lane')[i];
    if (e.altKey && e.key.startsWith('Arrow')) {
      e.preventDefault();
      if (!dragEnabled) return;
      focusId.current = card.id;
      if (e.key === 'ArrowUp' && ci > 0) { commit(x => ops.moveCard(x, card.id, lane.id, ci - 1)); setLive(`Moved up to position ${ci}`); }
      else if (e.key === 'ArrowDown' && ci < lane.cards.length - 1) { commit(x => ops.moveCard(x, card.id, lane.id, ci + 1)); setLive(`Moved down to position ${ci + 2}`); }
      else if (e.key === 'ArrowLeft' && li > 0) { const t = b.lanes[li - 1]; commit(x => ops.moveCard(x, card.id, t.id, Math.min(ci, t.cards.length))); setLive(`Moved to ${t.title}`); }
      else if (e.key === 'ArrowRight' && li < b.lanes.length - 1) { const t = b.lanes[li + 1]; commit(x => ops.moveCard(x, card.id, t.id, Math.min(ci, t.cards.length))); setLive(`Moved to ${t.title}`); }
      return;
    }
    switch (e.key) {
      case 'Enter': case 'F2': e.preventDefault(); onStartEdit(card.id); break;
      case ' ': if (card.mark !== null) { e.preventDefault(); commit(x => ops.toggleComplete(x, card.id)); } break;
      case 'Delete': e.preventDefault(); { const nb = lane.cards[ci + 1] ?? lane.cards[ci - 1]; if (nb) focusId.current = nb.id; commit(x => ops.archiveCard(x, card.id)); setLive('Card archived'); } break;
      case 'ArrowDown': e.preventDefault(); focusCard(laneEl(li)?.querySelectorAll('.kanban-plugin__item-wrapper')[ci + 1]); break;
      case 'ArrowUp': e.preventDefault(); focusCard(laneEl(li)?.querySelectorAll('.kanban-plugin__item-wrapper')[ci - 1]); break;
      case 'ArrowRight': case 'ArrowLeft': {
        e.preventDefault();
        const t = laneEl(li + (e.key === 'ArrowRight' ? 1 : -1));
        const items = t?.querySelectorAll('.kanban-plugin__item-wrapper');
        if (items?.length) focusCard(items[Math.min(ci, items.length - 1)]);
        break;
      }
      case 'ContextMenu': { e.preventDefault(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); cardMenu({ x: r.left + 20, y: r.top + 20 }, card, lane); break; }
      case 'F10': if (e.shiftKey) { e.preventDefault(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); cardMenu({ x: r.left + 20, y: r.top + 20 }, card, lane); } break;
    }
  }, [commit, cardMenu, dragEnabled, onStartEdit]);

  const onGripKey = useCallback((e: RKeyboardEvent, lane: Lane) => {
    if (!e.altKey) return;
    const b = boardRef.current!;
    const li = b.lanes.findIndex(l => l.id === lane.id);
    if (e.key === 'ArrowLeft' && li > 0) { e.preventDefault(); commit(x => ops.moveLane(x, lane.id, li - 1)); setLive(`List moved to position ${li}`); window.setTimeout(() => (boardEl.current?.querySelectorAll('.kanban-plugin__lane-grip')[li - 1] as HTMLElement | undefined)?.focus(), 30); }
    if (e.key === 'ArrowRight' && li < b.lanes.length - 1) { e.preventDefault(); commit(x => ops.moveLane(x, lane.id, li + 1)); setLive(`List moved to position ${li + 2}`); window.setTimeout(() => (boardEl.current?.querySelectorAll('.kanban-plugin__lane-grip')[li + 1] as HTMLElement | undefined)?.focus(), 30); }
  }, [commit]);

  /* ---------- pointer drag & drop ---------- */
  const computeDrop = useCallback(() => {
    const d = dragRef.current, root = boardEl.current;
    if (!d || !root) return;
    const { x, y } = ptr.current;
    if (d.type === 'card') {
      const lanes = [...root.querySelectorAll<HTMLElement>('.kanban-plugin__lane[data-lane-id]')];
      let best: HTMLElement | null = null, bestD = Infinity;
      for (const el of lanes) {
        const r = el.getBoundingClientRect();
        const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
        if (dx < bestD) { bestD = dx; best = el; }
      }
      if (!best) return;
      const items = [...best.querySelectorAll<HTMLElement>('.kanban-plugin__item-wrapper[data-card-id]')];
      let index = 0;
      for (const it of items) { const r = it.getBoundingClientRect(); if (y > r.top + r.height / 2) index++; }
      const laneId = best.dataset.laneId!;
      if (!d.drop || d.drop.laneId !== laneId || d.drop.index !== index) { d.drop = { laneId, index }; setDrag({ ...d }); }
    } else {
      const ws = [...root.querySelectorAll<HTMLElement>('.kanban-plugin__lane-wrapper[data-lane-id]')];
      let index = 0;
      for (const w of ws) { const r = w.getBoundingClientRect(); if (x > r.left + r.width / 2) index++; }
      if (index !== d.laneIndex) { d.laneIndex = index; setDrag({ ...d }); }
    }
  }, []);

  const endDrag = useCallback((commitDrop: boolean) => {
    const d = dragRef.current;
    cancelAnimationFrame(raf.current);
    ghost.current?.remove(); ghost.current = null;
    document.body.classList.remove('kanban-is-dragging');
    dragRef.current = null;
    setDrag(null);
    if (d) {
      lastDragEnd.current = Date.now();
      if (commitDrop) {
        if (d.type === 'card' && d.drop) { const { laneId, index } = d.drop; focusId.current = d.id; commit(b => ops.moveCard(b, d.id, laneId, index)); }
        else if (d.type === 'lane') commit(b => ops.moveLane(b, d.id, d.laneIndex));
      }
    }
  }, [commit]);

  const startDrag = useCallback((pr: Press) => {
    const el = pr.el;
    const r = el.getBoundingClientRect();
    const g = el.cloneNode(true) as HTMLElement;
    g.classList.add('kanban-plugin__drag-ghost', 'kanban-plugin');
    g.style.cssText = `position:fixed;left:0;top:0;width:${r.width}px;pointer-events:none;z-index:var(--layer-popover, 1000);transform:translate(${r.left}px,${r.top}px) rotate(2deg)`;
    document.body.appendChild(g);
    ghost.current = g;
    document.body.classList.add('kanban-is-dragging');
    const b = boardRef.current!;
    const d: DragState = { type: pr.type, id: pr.id, w: r.width, h: r.height, drop: null, laneIndex: Math.max(0, b.lanes.findIndex(l => l.id === pr.id)) };
    if (pr.type === 'card') { const f = ops.findCard(b, pr.id); if (f) d.drop = { laneId: f.lane.id, index: f.index }; }
    dragRef.current = d;
    setDrag({ ...d });
    if (navigator.vibrate) try { navigator.vibrate(15); } catch { /* ignore */ }
    const tick = () => {
      const root = boardEl.current;
      if (!dragRef.current || !root) return;
      const rr = root.getBoundingClientRect();
      const { x, y } = ptr.current;
      let moved = false;
      if (x < rr.left + 48) { root.scrollLeft -= 14; moved = true; } else if (x > rr.right - 48) { root.scrollLeft += 14; moved = true; }
      if (dragRef.current.type === 'card') {
        const lane = [...root.querySelectorAll<HTMLElement>('.kanban-plugin__lane-items')].find(l => { const q = l.getBoundingClientRect(); return x >= q.left && x <= q.right; });
        if (lane) { const q = lane.getBoundingClientRect(); if (y < q.top + 40) { lane.scrollTop -= 10; moved = true; } else if (y > q.bottom - 40) { lane.scrollTop += 10; moved = true; } }
      }
      if (moved) computeDrop();
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }, [computeDrop]);

  const beginPress = useCallback((e: RPointerEvent, type: 'card' | 'lane', id: string, el: HTMLElement) => {
    if (!dragEnabled || (e.pointerType === 'mouse' && e.button !== 0) || dragRef.current) return;
    const target = e.target as HTMLElement;
    if (type === 'card' && target.closest('a,button,input,textarea,select,.kanban-plugin__item-prefix-button-wrapper')) return;
    const pr: Press = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, type, id, el, touch: e.pointerType !== 'mouse', timer: null, offX: e.clientX - el.getBoundingClientRect().left, offY: e.clientY - el.getBoundingClientRect().top };
    press.current = pr;
    ptr.current = { x: e.clientX, y: e.clientY };
    const cleanup = () => {
      if (pr.timer) clearTimeout(pr.timer);
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', cancel, true);
      if (press.current === pr) press.current = null;
    };
    const begin = () => { pr.timer = null; if (press.current === pr) startDrag(pr); };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pr.pointerId) return;
      ptr.current = { x: ev.clientX, y: ev.clientY };
      if (!dragRef.current) {
        const dist = Math.hypot(ev.clientX - pr.x, ev.clientY - pr.y);
        if (pr.touch) { if (dist > 10) cleanup(); }        // finger moved before the long press: this is a scroll
        else if (dist > 4) begin();
      }
      if (dragRef.current && ghost.current) {
        ghost.current.style.transform = `translate(${ev.clientX - pr.offX}px,${ev.clientY - pr.offY}px) rotate(2deg)`;
        computeDrop();
      }
    };
    const up = (ev: PointerEvent) => { if (ev.pointerId !== pr.pointerId) return; const was = !!dragRef.current; cleanup(); if (was) { ev.preventDefault(); endDrag(true); } };
    const cancel = (ev: PointerEvent) => { if (ev.pointerId !== pr.pointerId) return; const was = !!dragRef.current; cleanup(); if (was) endDrag(false); };
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', cancel, true);
    if (pr.touch) pr.timer = window.setTimeout(begin, 350);
  }, [dragEnabled, startDrag, computeDrop, endDrag]);

  // block native scrolling while a (touch) drag is active or a long-press is pending near start
  useEffect(() => {
    const block = (e: TouchEvent) => { if (dragRef.current && e.cancelable) e.preventDefault(); };
    const noCtx = (e: Event) => { if (dragRef.current || press.current?.touch) e.preventDefault(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && dragRef.current) endDrag(false); };
    window.addEventListener('touchmove', block, { passive: false });
    window.addEventListener('contextmenu', noCtx, true);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('touchmove', block); window.removeEventListener('contextmenu', noCtx, true); window.removeEventListener('keydown', esc); ghost.current?.remove(); document.body.classList.remove('kanban-is-dragging'); cancelAnimationFrame(raf.current); };
  }, [endDrag]);

  const onCardPointerDown = useCallback((e: RPointerEvent, card: Card) => {
    beginPress(e, 'card', card.id, (e.currentTarget as HTMLElement).closest('.kanban-plugin__item-wrapper') as HTMLElement);
  }, [beginPress]);

  const onCardClickGuard = (e: React.MouseEvent) => { if (Date.now() - lastDragEnd.current < 250) { e.stopPropagation(); e.preventDefault(); } };

  /* ---------- render ---------- */
  if (error) return <div className="kanban-plugin"><div className="kanban-plugin__error">Could not open board: {error}</div></div>;
  if (!board) return <div className="kanban-plugin"><div className="kanban-plugin__loading">Loading…</div></div>;

  const archiveCount = board.archive?.cards.length ?? 0;
  const totalCards = board.lanes.reduce((n, l) => n + l.cards.length, 0);
  const shown = q ? board.lanes.reduce((n, l) => n + l.cards.filter(c => matchesFilter(c, q)).length, 0) : totalCards;

  const lanesToRender: (Lane | 'placeholder')[] = board.lanes.filter(l => !(drag?.type === 'lane' && drag.id === l.id));
  if (drag?.type === 'lane') lanesToRender.splice(Math.min(drag.laneIndex, lanesToRender.length), 0, 'placeholder');

  const renderCards = (lane: Lane) => {
    const out: JSX.Element[] = [];
    const cards = lane.cards.filter(c => !(drag?.type === 'card' && drag.id === c.id));
    const visible = cards.filter(c => matchesFilter(c, q) || c.id === editing);
    visible.forEach((c, i) => {
      if (drag?.type === 'card' && drag.drop?.laneId === lane.id && drag.drop.index === i) out.push(<div key="ph" className="kanban-plugin__placeholder" style={{ height: drag.h }} />);
      out.push(<CardView key={c.id} card={c} lane={lane} path={path} editing={editing === c.id} filtered={!!q} dragEnabled={dragEnabled}
        onPointerDown={onCardPointerDown} onStartEdit={onStartEdit} onCommitEdit={onCommitEdit} onCancelEdit={onCancelEdit} onDraft={onDraft}
        onToggle={onToggle} onToggleLine={onToggleLine} onMenu={cardMenu} onKey={onCardKey} onDateClick={setDate} />);
    });
    if (drag?.type === 'card' && drag.drop?.laneId === lane.id && drag.drop.index >= visible.length) out.push(<div key="ph" className="kanban-plugin__placeholder" style={{ height: drag.h }} />);
    return out;
  };

  return (
    <div className="kanban-plugin" data-path={path} onClickCapture={onCardClickGuard}>
      <div className="kanban-plugin__toolbar">
        <div className="search-input-container kanban-plugin__search">
          <input type="search" enterKeyHint="search" spellCheck={false} placeholder="Filter cards…  (#tag, is:done, is:overdue, -word)" aria-label="Filter cards" value={filter} onChange={e => setFilter(e.target.value)}
                 onKeyDown={e => { if (e.key === 'Escape') setFilter(''); }} />
          <div className="search-input-clear-button" aria-label="Clear filter" style={{ display: filter ? undefined : 'none' }} onClick={() => setFilter('')} />
        </div>
        {q && <span className="kanban-plugin__filter-count">{shown} / {totalCards} cards</span>}
        <div className="kanban-plugin__toolbar-spacer" />
        <button className={cls('clickable-icon', showArchive && 'is-active')} aria-label={`Archive (${archiveCount})`} title={`Archive (${archiveCount})`} onClick={() => setShowArchive(s => !s)}>
          <Archive size={18} />{archiveCount > 0 && <span className="kanban-plugin__badge">{archiveCount}</span>}
        </button>
      </div>
      <div className="kanban-plugin__main">
        <div className={cls('kanban-plugin__board', drag && 'is-dragging')} ref={boardEl} role="list" aria-label={`Kanban board ${baseName(path)}`}>
          {lanesToRender.map(l => l === 'placeholder'
            ? <div key="lane-ph" className="kanban-plugin__lane-wrapper kanban-plugin__lane-placeholder"><div className="kanban-plugin__lane-placeholder-inner" style={{ width: drag!.w, height: drag!.h }} /></div>
            : (
              <LaneView key={l.id} lane={l} collapsed={collapsed.includes(l.title)} wip={wip[l.title]} renaming={renaming === l.id}
                composing={composer === l.id} count={l.cards.length} q={q}
                onToggleCollapse={() => toggleCollapse(l)} onMenu={laneMenu}
                onRename={t => { setRenaming(null); const nt = t.trim(); if (nt && nt !== l.title) { const old = l.title; commit(b => { const x = ops.findLane(b, l.id); if (x) x.title = nt; }); setCollapsed(c => c.map(x => x === old ? nt : x)); setWip(w => { if (!(old in w)) return w; const n = { ...w, [nt]: w[old] }; delete n[old]; return n; }); } }}
                onCancelRename={() => setRenaming(null)} onStartRename={() => setRenaming(l.id)}
                onCompose={() => setComposer(l.id)} onCloseComposer={() => setComposer(null)}
                onAdd={text => commit(b => { ops.addCard(b, l.id, text); })}
                onGripDown={e => beginPress(e, 'lane', l.id, (e.currentTarget as HTMLElement).closest('.kanban-plugin__lane-wrapper') as HTMLElement)}
                onGripKey={e => onGripKey(e, l)}>
                {renderCards(l)}
              </LaneView>
            ))}
          <div className="kanban-plugin__lane-form-wrapper">
            {addingLane
              ? <LaneForm onAdd={t => { commit(b => { ops.addLane(b, t); }); }} onClose={() => setAddingLane(false)} />
              : <button className="kanban-plugin__new-lane-button" onClick={() => setAddingLane(true)}><Plus size={16} /> Add a list</button>}
          </div>
        </div>
        {showArchive && (
          <ArchivePanel board={board} path={path} onClose={() => setShowArchive(false)}
            onRestore={(id, laneId) => commit(b => { ops.restoreCard(b, id, laneId); })}
            onDelete={id => commit(b => { if (b.archive) b.archive.cards = b.archive.cards.filter(c => c.id !== id); })}
            onClear={() => confirmModal({ title: 'Delete archive', message: `Permanently delete ${archiveCount} archived card(s)?`, cta: 'Delete', danger: true, onConfirm: () => commit(b => { if (b.archive) b.archive.cards = []; }) })} />
        )}
      </div>
      <div className="kanban-plugin__sr-only" aria-live="polite" role="status">{live}</div>
    </div>
  );
}

/* ------------------------------ lane ------------------------------ */
function LaneView(p: {
  lane: Lane; collapsed: boolean; wip?: number; renaming: boolean; composing: boolean; count: number; q: string; children: React.ReactNode;
  onToggleCollapse(): void; onMenu(at: { x: number; y: number }, l: Lane): void; onRename(t: string): void; onCancelRename(): void; onStartRename(): void;
  onCompose(): void; onCloseComposer(): void; onAdd(text: string): void; onGripDown(e: RPointerEvent): void; onGripKey(e: RKeyboardEvent): void;
}) {
  const { lane } = p;
  const over = p.wip !== undefined && p.count > p.wip;
  return (
    <div className="kanban-plugin__lane-wrapper" data-lane-id={lane.id}>
      <div className={cls('kanban-plugin__lane', p.collapsed && 'is-collapsed', lane.complete && 'is-complete-lane', over && 'is-over-limit')} data-lane-id={lane.id} role="group" aria-label={lane.title}>
        <div className="kanban-plugin__lane-header-wrapper">
          <div className="kanban-plugin__lane-grip" role="button" tabIndex={0} aria-label="Drag list (Alt+Left/Right to move)" onPointerDown={p.onGripDown} onKeyDown={p.onGripKey}><GripVertical size={16} /></div>
          <button className="kanban-plugin__lane-collapse clickable-icon" aria-label={p.collapsed ? 'Expand list' : 'Collapse list'} aria-expanded={!p.collapsed} onClick={p.onToggleCollapse}>
            {p.collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
          </button>
          {lane.complete && <span className="kanban-plugin__lane-title-complete" title="Cards in this list are complete"><Check size={14} /></span>}
          <div className="kanban-plugin__lane-title">
            {p.renaming
              ? <input className="kanban-plugin__lane-input" autoFocus defaultValue={lane.title} onFocus={e => e.currentTarget.select()}
                       onKeyDown={e => { if (e.key === 'Enter') p.onRename(e.currentTarget.value); else if (e.key === 'Escape') p.onCancelRename(); }}
                       onBlur={e => p.onRename(e.currentTarget.value)} />
              : <div className="kanban-plugin__lane-title-text" onDoubleClick={p.onStartRename} title="Double-click to rename">{lane.title}</div>}
            <span className={cls('kanban-plugin__lane-title-count', over && 'is-over-limit')} title={p.wip !== undefined ? `WIP limit ${p.wip}` : undefined}>{p.count}{p.wip !== undefined ? ` / ${p.wip}` : ''}</span>
          </div>
          <div className="kanban-plugin__lane-settings-button-wrapper">
            <button className="kanban-plugin__lane-settings-button clickable-icon" aria-label="List options" onClick={e => { const r = e.currentTarget.getBoundingClientRect(); p.onMenu({ x: r.left, y: r.bottom }, lane); }}><EllipsisVertical size={16} /></button>
          </div>
        </div>
        {!p.collapsed && (
          <>
            <div className="kanban-plugin__lane-items" role="list">{p.children}</div>
            <div className="kanban-plugin__lane-footer">
              {p.composing
                ? <Composer placeholder="Card title…" onAdd={p.onAdd} onClose={p.onCloseComposer} />
                : <button className="kanban-plugin__new-item-button" onClick={p.onCompose}><Plus size={16} /> Add a card</button>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function LaneForm({ onAdd, onClose }: { onAdd(t: string): void; onClose(): void }) {
  const [v, setV] = useState('');
  return (
    <div className="kanban-plugin__lane-form">
      <input className="kanban-plugin__lane-input" autoFocus placeholder="List title…" value={v} onChange={e => setV(e.target.value)}
             onKeyDown={e => { if (e.key === 'Enter' && v.trim()) { onAdd(v.trim()); setV(''); } else if (e.key === 'Escape') onClose(); }}
             onBlur={() => { if (v.trim()) onAdd(v.trim()); onClose(); }} />
      <div className="kanban-plugin__item-form-buttons">
        <button className="mod-cta" onMouseDown={e => e.preventDefault()} onClick={() => { if (v.trim()) onAdd(v.trim()); setV(''); }}>Add list</button>
        <button onMouseDown={e => e.preventDefault()} onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

/* ------------------------------ archive ------------------------------ */
function ArchivePanel({ board, path, onClose, onRestore, onDelete, onClear }: { board: Board; path: string; onClose(): void; onRestore(id: string, laneId?: string): void; onDelete(id: string): void; onClear(): void }) {
  const cards = board.archive?.cards ?? [];
  return (
    <div className="kanban-plugin__archive" role="complementary" aria-label="Archive">
      <div className="kanban-plugin__archive-header">
        <span className="kanban-plugin__archive-title">Archive ({cards.length})</span>
        {cards.length > 0 && <button className="clickable-icon" aria-label="Delete all archived cards" onClick={onClear}><Trash2 size={16} /></button>}
        <button className="clickable-icon" aria-label="Close archive" onClick={onClose}><X size={16} /></button>
      </div>
      <div className="kanban-plugin__archive-items">
        {cards.length === 0 && <div className="kanban-plugin__empty">No archived cards.</div>}
        {cards.map(c => (
          <div key={c.id} className="kanban-plugin__item kanban-plugin__archive-item">
            <div className="kanban-plugin__item-content-wrapper">
              <MiniMarkdown text={extractMeta(c.text).display || ' '} ctx={{ from: path }} className="kanban-plugin__markdown-preview-view markdown-preview-view markdown-rendered" />
              <div className="kanban-plugin__archive-actions">
                <button className="clickable-icon" aria-label="Restore card" title="Restore to first list" onClick={() => onRestore(c.id, board.lanes[0]?.id)}><RotateCcw size={14} /></button>
                <button className="clickable-icon" aria-label="Delete card" onClick={() => onDelete(c.id)}><Trash2 size={14} /></button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

