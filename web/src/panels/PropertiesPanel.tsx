import { useEffect, useRef, useState } from 'react';
import { AlignLeft, Calendar, CheckSquare, Hash, List, Plus, Tag, X, Clock } from 'lucide-react';
import { vault, useVault } from '../store/vault';
import { workspace } from '../layout/workspace';
import { convertValue, editFrontmatter, inferType, type PropType } from './frontmatterEdit';
import { Empty, cls } from './ui';

const TYPE_LABEL: Record<PropType, string> = { text: 'Text', list: 'List', number: 'Number', checkbox: 'Checkbox', date: 'Date', datetime: 'Date & time', tags: 'Tags' };
const TYPE_ICON: Record<PropType, JSX.Element> = {
  text: <AlignLeft size={16} />, list: <List size={16} />, number: <Hash size={16} />, checkbox: <CheckSquare size={16} />, date: <Calendar size={16} />, datetime: <Clock size={16} />, tags: <Tag size={16} />,
};

function ListEditor({ value, onChange, tags }: { value: unknown[]; onChange(v: string[]): void; tags: boolean }) {
  const [draft, setDraft] = useState('');
  const items = value.map(v => String(v ?? ''));
  const add = () => { const parts = draft.split(',').map(s => s.trim().replace(tags ? /^#/ : /^$/, '')).filter(Boolean); setDraft(''); if (parts.length) onChange([...items, ...parts.filter(p => !items.includes(p))]); };
  return (
    <div className="multi-select-container" onClick={e => (e.currentTarget.querySelector('input') as HTMLInputElement | null)?.focus()}>
      {items.map((it, i) => (
        <div key={i + it} className="multi-select-pill">
          <div className="multi-select-pill-content"><span>{it}</span></div>
          <div className="multi-select-pill-remove-button" role="button" aria-label={`Remove ${it}`} onClick={e => { e.stopPropagation(); onChange(items.filter((_, j) => j !== i)); }}><X size={12} /></div>
        </div>
      ))}
      <input className="multi-select-input" value={draft} placeholder={items.length ? '' : tags ? 'Add tag…' : 'Add value…'} spellCheck={false}
             onChange={e => { if (e.target.value.endsWith(',')) { setDraft(e.target.value); setTimeout(add, 0); } else setDraft(e.target.value); }}
             onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } else if (e.key === 'Backspace' && !draft && items.length) onChange(items.slice(0, -1)); }}
             onBlur={add} />
    </div>
  );
}

function TextValue({ value, type, onCommit }: { value: string; type: 'text' | 'number' | 'date' | 'datetime'; onCommit(v: string): void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input className="metadata-input metadata-input-text" type={type === 'datetime' ? 'datetime-local' : type} value={v} spellCheck={type === 'text'}
           onChange={e => { setV(e.target.value); if (type === 'date' || type === 'datetime') onCommit(e.target.value); }}
           onBlur={() => { if (v !== value && type !== 'date' && type !== 'datetime') onCommit(v); }}
           onKeyDown={e => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); else if (e.key === 'Escape') { setV(value); (e.currentTarget as HTMLInputElement).blur(); } }} />
  );
}

export default function PropertiesPanel({ activePath }: { activePath: string | null }) {
  const index = useVault(v => v.index);
  const meta = activePath ? index[activePath] : undefined;
  const sig = JSON.stringify(meta?.frontmatter ?? null);
  const [fm, setFm] = useState<Record<string, unknown> | null>(meta?.frontmatter ?? null);
  const [types, setTypes] = useState<Record<string, PropType>>({});
  const [adding, setAdding] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => { setFm(meta?.frontmatter ?? null); }, [sig, activePath]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setTypes({}); setAdding(false); setError(null); }, [activePath]);

  if (!activePath) return <div className="metadata-container"><Empty>No file selected.</Empty></div>;
  if (!/\.md$/i.test(activePath)) return <div className="metadata-container"><Empty>Properties are available for notes only.</Empty></div>;

  /** modify the YAML document on disk (via the live editor buffer when this note is open) */
  const apply = (fn: Parameters<typeof editFrontmatter>[1], optimistic: (cur: Record<string, unknown>) => Record<string, unknown>) => {
    setFm(cur => optimistic({ ...(cur ?? {}) }));
    queue.current = queue.current.then(async () => {
      try {
        const ed = workspace.activeFilePath() === activePath ? workspace.getActiveEditor() : null;
        const current = ed ? ed.getValue() : await vault.read(activePath);
        const next = editFrontmatter(current, fn);
        if (next === current) return;
        await vault.write(activePath, next);
        if (ed && ed.getValue() === current) ed.setValue(next);
        setError(null);
      } catch (e) { setError(String((e as Error)?.message ?? e)); }
    });
  };

  const set = (key: string, value: unknown) => apply(d => { d.set(key, value); }, c => { c[key] = value; return c; });
  const remove = (key: string) => apply(d => { d.delete(key); }, c => { delete c[key]; return Object.keys(c).length ? c : {}; });
  const rename = (key: string, to: string) => {
    to = to.trim();
    if (!to || to === key || (fm && to in fm)) return;
    apply(d => {
      const map = d.contents as import('yaml').YAMLMap;
      const pair = map.items.find(p => String((p.key as { value?: unknown })?.value ?? p.key) === key);
      if (pair) (pair.key as { value: unknown }).value = to;
    }, c => Object.fromEntries(Object.entries(c).map(([k, v]) => [k === key ? to : k, v])));
  };

  const entries = fm ? Object.entries(fm) : [];

  const typeMenu = (key: string, cur: PropType, at: { x: number; y: number }) => {
    workspace.showMenu([
      ...(['text', 'list', 'number', 'checkbox', 'date', 'datetime', 'tags'] as PropType[]).map(t => ({
        title: TYPE_LABEL[t], checked: t === cur,
        onClick: () => { setTypes(s => ({ ...s, [key]: t })); const nv = convertValue(fm?.[key], t); if (JSON.stringify(nv) !== JSON.stringify(fm?.[key])) set(key, nv); },
      })),
      { separator: true, title: '' },
      { title: 'Remove property', icon: 'trash-2', danger: true, onClick: () => remove(key) },
    ], at);
  };

  const addProperty = () => {
    const k = newKey.trim();
    setAdding(false); setNewKey('');
    if (!k) return;
    if (fm && k in fm) { workspace.notice(`Property “${k}” already exists`); return; }
    const t: PropType = k === 'tags' || k === 'aliases' || k === 'cssclasses' ? (k === 'tags' ? 'tags' : 'list') : 'text';
    setTypes(s => ({ ...s, [k]: t }));
    set(k, t === 'tags' || t === 'list' ? [] : '');
  };

  return (
    <div className="metadata-container">
      <div className="metadata-properties-heading"><div className="metadata-properties-title">Properties</div></div>
      {error && <div className="mod-error metadata-error" style={{ color: 'var(--text-error)', padding: 'var(--size-4-2)' }}>{error}</div>}
      <div className="metadata-content">
        <div className="metadata-properties">
          {entries.map(([key, v]) => {
            const type = types[key] ?? inferType(key, v);
            return (
              <div key={key} className="metadata-property" data-property-key={key} data-property-type={type}>
                <div className="metadata-property-key">
                  <span className="metadata-property-icon clickable-icon" role="button" aria-label={`Property type: ${TYPE_LABEL[type]}`} title={TYPE_LABEL[type]}
                        onClick={e => { const r = e.currentTarget.getBoundingClientRect(); typeMenu(key, type, { x: r.left, y: r.bottom }); }}>{TYPE_ICON[type]}</span>
                  <input className="metadata-property-key-input" defaultValue={key} spellCheck={false} aria-label="Property name"
                         onBlur={e => rename(key, e.target.value)} onKeyDown={e => { if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur(); }} />
                </div>
                <div className={cls('metadata-property-value')}>
                  {type === 'checkbox'
                    ? <input type="checkbox" className="metadata-input metadata-input-checkbox" checked={v === true} onChange={e => set(key, e.target.checked)} />
                    : type === 'list' || type === 'tags'
                      ? <ListEditor value={Array.isArray(v) ? v : v === null || v === '' ? [] : String(v).split(/\s*,\s*/)} tags={type === 'tags'} onChange={nv => set(key, nv)} />
                      : <TextValue type={type} value={type === 'datetime' ? String(v ?? '').slice(0, 16) : v === null || v === undefined ? '' : String(v)}
                                   onCommit={s => set(key, type === 'number' ? (s === '' ? null : Number(s)) : s)} />}
                </div>
                <div className="metadata-property-remove clickable-icon" role="button" aria-label="Remove property" onClick={() => remove(key)}><X size={14} /></div>
              </div>
            );
          })}
          {entries.length === 0 && !adding && <div className="metadata-empty pane-empty">No properties.</div>}
        </div>
        {adding
          ? <div className="metadata-add-property"><input className="metadata-add-input" autoFocus placeholder="Property name" value={newKey} spellCheck={false} onChange={e => setNewKey(e.target.value)}
                   onKeyDown={e => { if (e.key === 'Enter') addProperty(); else if (e.key === 'Escape') { setAdding(false); setNewKey(''); } }} onBlur={addProperty} /></div>
          : <div className="metadata-add-button text-icon-button" role="button" tabIndex={0} onClick={() => setAdding(true)} onKeyDown={e => { if (e.key === 'Enter') setAdding(true); }}><Plus size={14} /> <span className="text-button-label">Add property</span></div>}
      </div>
    </div>
  );
}
