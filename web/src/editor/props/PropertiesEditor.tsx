// Frontmatter "Properties" UI (text, list, number, checkbox, date, tags) with add/rename/delete and a source toggle.
import { useEffect, useRef, useState } from 'react';
import { AlignLeft, Braces, Calendar, CalendarClock, Code, Hash, List, ListChecks, Plus, Tags, X, ChevronDown, ChevronRight } from 'lucide-react';
import YAML from 'yaml';
import { deleteProperty, inferType, parseFrontmatter, renameProperty, setProperty, type PropType } from '../lib/frontmatter';

export interface PropertiesEditorProps {
  /** YAML text between the fences; null = note has no frontmatter */
  yaml: string | null;
  onChange(yaml: string): void;
  onToggleSource?(): void;
  /** hide the "add property" affordance when there are no properties */
  allowAdd?: boolean;
}

const COLLAPSE_KEY = 'keesidian:props-collapsed';

const TYPE_ICON: Record<PropType, typeof AlignLeft> = {
  text: AlignLeft, list: List, number: Hash, checkbox: ListChecks, date: Calendar, datetime: CalendarClock, tags: Tags, object: Braces,
};
const ADD_TYPES: { type: PropType; label: string }[] = [
  { type: 'text', label: 'Text' }, { type: 'list', label: 'List' }, { type: 'number', label: 'Number' },
  { type: 'checkbox', label: 'Checkbox' }, { type: 'date', label: 'Date' }, { type: 'datetime', label: 'Date & time' }, { type: 'tags', label: 'Tags' },
];

function today(): string { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function defaultFor(t: PropType): unknown {
  switch (t) {
    case 'list': case 'tags': return [];
    case 'number': return 0;
    case 'checkbox': return false;
    case 'date': return today();
    case 'datetime': return today() + 'T00:00';
    default: return '';
  }
}

function toList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(x => String(x ?? ''));
  if (v == null || v === '') return [];
  if (typeof v === 'string') return v.split(/[,\n]/).map(s => s.trim()).filter(Boolean);
  return [String(v)];
}

export default function PropertiesEditor({ yaml, onChange, onToggleSource, allowAdd = true }: PropertiesEditorProps) {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === '1');
  const [adding, setAdding] = useState(false);
  const has = yaml != null;
  const parsed = has ? parseFrontmatter(yaml!) : { data: {}, error: null as string | null };
  const entries = Object.entries(parsed.data);
  const cur = yaml ?? '';

  const toggle = () => { const n = !collapsed; setCollapsed(n); try { localStorage.setItem(COLLAPSE_KEY, n ? '1' : '0'); } catch { /* */ } };

  if (!has && !adding) {
    if (!allowAdd) return null;
    return (
      <div className="metadata-container is-empty">
        <div className="metadata-add-button text-icon-button" role="button" tabIndex={0} onClick={() => setAdding(true)} onKeyDown={e => { if (e.key === 'Enter') setAdding(true); }}>
          <Plus size={14} className="text-button-icon" /><span className="text-button-label">Add property</span>
        </div>
      </div>
    );
  }

  return (
    <div className={'metadata-container' + (collapsed ? ' is-collapsed' : '')}>
      <div className="metadata-properties-heading" onClick={toggle}>
        <span className="collapse-indicator">{collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}</span>
        <span className="metadata-properties-title">Properties</span>
        {onToggleSource && <button type="button" className="clickable-icon metadata-source-toggle" aria-label="Edit in source" onClick={e => { e.stopPropagation(); onToggleSource(); }}><Code size={14} /></button>}
      </div>
      {!collapsed && (
        <div className="metadata-content">
          {parsed.error ? (
            <div className="metadata-error">Invalid properties: {parsed.error.split('\n')[0]} <button type="button" onClick={onToggleSource}>Edit source</button></div>
          ) : (
            <div className="metadata-properties">
              {entries.map(([k, v]) => (
                <PropertyRow key={k} name={k} value={v}
                  onValue={nv => onChange(setProperty(cur, k, nv))}
                  onRename={nk => onChange(renameProperty(cur, k, nk))}
                  onDelete={() => onChange(deleteProperty(cur, k))} />
              ))}
            </div>
          )}
          {!parsed.error && (adding
            ? <AddRow existing={Object.keys(parsed.data)} onCancel={() => setAdding(false)} onAdd={(k, t) => { setAdding(false); onChange(setProperty(cur, k, defaultFor(t))); }} />
            : <div className="metadata-add-button text-icon-button" role="button" tabIndex={0} onClick={() => setAdding(true)} onKeyDown={e => { if (e.key === 'Enter') setAdding(true); }}><Plus size={14} className="text-button-icon" /><span className="text-button-label">Add property</span></div>)}
        </div>
      )}
    </div>
  );
}

function AddRow({ existing, onAdd, onCancel }: { existing: string[]; onAdd(key: string, t: PropType): void; onCancel(): void }) {
  const [key, setKey] = useState('');
  const [type, setType] = useState<PropType>('text');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const k = key.trim();
  const dup = existing.some(e => e.toLowerCase() === k.toLowerCase());
  const submit = () => { if (k && !dup) onAdd(k, type); };
  return (
    <div className="metadata-property k-add-property">
      <div className="metadata-property-key">
        <input ref={input} className="metadata-property-key-input" placeholder="Property name" value={key} onChange={e => setKey(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') submit(); else if (e.key === 'Escape') onCancel(); }} />
      </div>
      <div className="metadata-property-value">
        <select className="dropdown" value={type} onChange={e => setType(e.target.value as PropType)}>
          {ADD_TYPES.map(t => <option key={t.type} value={t.type}>{t.label}</option>)}
        </select>
        <button type="button" className="mod-cta" disabled={!k || dup} onClick={submit}>Add</button>
        <button type="button" onClick={onCancel}>Cancel</button>
        {dup && <span className="metadata-error">Property already exists</span>}
      </div>
    </div>
  );
}

function PropertyRow({ name, value, onValue, onRename, onDelete }: { name: string; value: unknown; onValue(v: unknown): void; onRename(n: string): void; onDelete(): void }) {
  const type = inferType(name, value);
  const Icon = TYPE_ICON[type];
  const [key, setKey] = useState(name);
  useEffect(() => setKey(name), [name]);
  return (
    <div className="metadata-property" data-property-key={name} data-property-type={type}>
      <div className="metadata-property-key">
        <span className="metadata-property-icon"><Icon size={14} /></span>
        <input className="metadata-property-key-input" value={key} spellCheck={false} aria-label="Property name"
          onChange={e => setKey(e.target.value)}
          onBlur={() => { const k = key.trim(); if (k && k !== name) onRename(k); else setKey(name); }}
          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); else if (e.key === 'Escape') { setKey(name); (e.target as HTMLInputElement).blur(); } }} />
      </div>
      <div className="metadata-property-value">
        <ValueEditor type={type} value={value} onValue={onValue} />
      </div>
      <button type="button" className="clickable-icon metadata-property-delete" aria-label="Remove property" onClick={onDelete}><X size={14} /></button>
    </div>
  );
}

function ValueEditor({ type, value, onValue }: { type: PropType; value: unknown; onValue(v: unknown): void }) {
  switch (type) {
    case 'checkbox':
      return <input type="checkbox" className="metadata-input-checkbox" checked={!!value} onChange={e => onValue(e.target.checked)} />;
    case 'list': case 'tags':
      return <Pills items={toList(value)} tags={type === 'tags'} onChange={items => onValue(items)} />;
    case 'number':
      return <Draft value={value == null ? '' : String(value)} type="number" cls="metadata-input metadata-input-number" onCommit={s => { const n = Number(s); onValue(s.trim() === '' ? null : Number.isFinite(n) ? n : s); }} />;
    case 'date':
      return <Draft value={String(value ?? '')} type="date" cls="metadata-input metadata-input-text mod-date" onCommit={s => onValue(s)} />;
    case 'datetime': {
      const s = value instanceof Date ? value.toISOString().slice(0, 16) : String(value ?? '').replace(' ', 'T').slice(0, 16);
      return <Draft value={s} type="datetime-local" cls="metadata-input metadata-input-text mod-datetime" onCommit={v => onValue(v)} />;
    }
    case 'object':
      return <Draft value={JSON.stringify(value)} type="text" cls="metadata-input metadata-input-text" onCommit={s => { try { onValue(YAML.parse(s)); } catch { /* keep */ } }} />;
    default:
      return <Draft value={value == null ? '' : String(value)} type="text" cls="metadata-input metadata-input-text" onCommit={s => onValue(s)} />;
  }
}

/** input with local draft, committed on blur / Enter (so typing is never reformatted mid-keystroke) */
function Draft({ value, type, cls, onCommit }: { value: string; type: string; cls: string; onCommit(v: string): void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input className={cls} type={type} value={v} spellCheck={type === 'text'}
      onChange={e => setV(e.target.value)}
      onBlur={() => { if (v !== value) onCommit(v); }}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); else if (e.key === 'Escape') { setV(value); (e.target as HTMLInputElement).blur(); } }} />
  );
}

function Pills({ items, tags, onChange }: { items: string[]; tags: boolean; onChange(items: string[]): void }) {
  const [draft, setDraft] = useState('');
  const add = (raw: string) => {
    let parts = raw.split(',').map(s => s.trim()).filter(Boolean);
    if (tags) parts = parts.map(p => p.replace(/^#/, '').replace(/\s+/g, '-'));
    parts = parts.filter(p => !items.includes(p));
    if (parts.length) onChange([...items, ...parts]);
    setDraft('');
  };
  return (
    <div className="multi-select-container">
      {items.map((it, i) => (
        <div key={it + i} className="multi-select-pill">
          <div className="multi-select-pill-content">{tags ? '#' : ''}{it}</div>
          <div className="multi-select-pill-remove-button" role="button" aria-label="Remove" onClick={() => onChange(items.filter((_, j) => j !== i))}><X size={12} /></div>
        </div>
      ))}
      <input className="multi-select-input" value={draft} size={Math.max(4, draft.length + 1)} placeholder={items.length ? '' : tags ? 'Add tag' : 'Add value'}
        onChange={e => { const v = e.target.value; if (v.includes(',')) add(v); else setDraft(v); }}
        onBlur={() => { if (draft.trim()) add(draft); }}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); if (draft.trim()) add(draft); }
          else if (e.key === 'Backspace' && !draft && items.length) onChange(items.slice(0, -1));
        }} />
    </div>
  );
}
