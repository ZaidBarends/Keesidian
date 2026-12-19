import { useEffect, useRef, useState, type ReactNode } from 'react';
import { vault, useVault } from '../store/vault';

export function Setting({ name, desc, children, heading, className = '' }: { name?: ReactNode; desc?: ReactNode; children?: ReactNode; heading?: boolean; className?: string }) {
  return (
    <div className={'setting-item' + (heading ? ' setting-item-heading' : '') + (className ? ' ' + className : '')}>
      <div className="setting-item-info">
        {name !== undefined && <div className="setting-item-name">{name}</div>}
        {desc !== undefined && <div className="setting-item-description">{desc}</div>}
      </div>
      <div className="setting-item-control">{children}</div>
    </div>
  );
}
export function Toggle({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <div className={'checkbox-container' + (value ? ' is-enabled' : '')} role="switch" aria-checked={value} aria-label={label} tabIndex={0}
      onClick={() => onChange(!value)} onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onChange(!value); } }}>
      <input type="checkbox" tabIndex={-1} checked={value} readOnly />
    </div>
  );
}
export function Dropdown<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <select className="dropdown" value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
/** text input that commits on blur/Enter (avoids a server write per keystroke) */
export function TextField({ value, onCommit, placeholder, width, type = 'text', spellCheck = false }: { value: string; onCommit: (v: string) => void; placeholder?: string; width?: number | string; type?: string; spellCheck?: boolean }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input type={type} value={v} placeholder={placeholder} spellCheck={spellCheck} style={width ? { width } : undefined}
      onChange={(e) => setV(e.target.value)} onBlur={() => { if (v !== value) onCommit(v); }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
  );
}
export function Slider({ value, min, max, step = 1, onChange, showValue = true }: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void; showValue?: boolean }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  return (
    <>
      <input type="range" className="slider" min={min} max={max} step={step} value={v} onChange={(e) => { const n = Number(e.target.value); setV(n); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => onChange(n), 120); }} />
      {showValue && <span className="k-slider-value">{v}</span>}
    </>
  );
}
export function Button({ children, onClick, cta, warning, disabled }: { children: ReactNode; onClick?: () => void; cta?: boolean; warning?: boolean; disabled?: boolean }) {
  return <button className={(cta ? 'mod-cta ' : '') + (warning ? 'mod-warning' : '')} disabled={disabled} onClick={onClick}>{children}</button>;
}
export function Heading({ children }: { children: ReactNode }) { return <Setting heading name={children} />; }

/** read/write one key of app.json */
export function useAppSetting<T>(key: string, fallback: T): [T, (v: T) => void] {
  const val = useVault((v) => v.config[key]) as T | undefined;
  return [val === undefined ? fallback : val, (v: T) => vault.patchConfig('app', { [key]: v })];
}
