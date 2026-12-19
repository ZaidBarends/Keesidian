import { isMac } from '../lib/util';

/** Obsidian hotkey format: modifiers ∈ Mod|Ctrl|Meta|Alt|Shift ("Mod" = Ctrl, or Cmd on macOS) and an uppercase key / key name. */
export interface Hotkey { modifiers: string[]; key: string; }

const CODE_KEYS: Record<string, string> = {
  Comma: ',', Period: '.', Slash: '/', Backslash: '\\', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Minus: '-', Equal: '=', Backquote: '`', Space: 'Space',
};
export function eventKey(e: KeyboardEvent): string {
  const c = e.code || '';
  if (c.startsWith('Key')) return c.slice(3);
  if (c.startsWith('Digit')) return c.slice(5);
  if (CODE_KEYS[c]) return CODE_KEYS[c];
  if (e.key === ' ') return 'Space';
  return e.key.length === 1 ? e.key.toUpperCase() : e.key;
}
const normMods = (mods: string[]) => [...new Set(mods.map((m) => (m === 'Mod' ? (isMac ? 'Meta' : 'Ctrl') : m)))].sort();
function eventMods(e: KeyboardEvent): string[] {
  const m: string[] = [];
  if (e.ctrlKey) m.push('Ctrl'); if (e.metaKey) m.push('Meta'); if (e.altKey) m.push('Alt'); if (e.shiftKey) m.push('Shift');
  return m.sort();
}
export function hotkeyMatches(h: Hotkey, e: KeyboardEvent): boolean {
  if (h.key.toLowerCase() !== eventKey(e).toLowerCase()) return false;
  const a = normMods(h.modifiers); const b = eventMods(e);
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
export function eventToHotkey(e: KeyboardEvent): Hotkey | null {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock'].includes(e.key)) return null;
  const mods: string[] = [];
  if (isMac ? e.metaKey : e.ctrlKey) mods.push('Mod');
  if (isMac && e.ctrlKey) mods.push('Ctrl');
  if (!isMac && e.metaKey) mods.push('Meta');
  if (e.altKey) mods.push('Alt'); if (e.shiftKey) mods.push('Shift');
  return { modifiers: mods, key: eventKey(e) };
}
export function sameHotkey(a: Hotkey, b: Hotkey): boolean {
  const x = normMods(a.modifiers); const y = normMods(b.modifiers);
  return a.key.toLowerCase() === b.key.toLowerCase() && x.length === y.length && x.every((v, i) => v === y[i]);
}
const PRETTY: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc', ' ': 'Space' };
export function hotkeyLabel(h: Hotkey): string {
  const order = ['Mod', 'Ctrl', 'Meta', 'Alt', 'Shift'];
  const mods = order.filter((m) => h.modifiers.includes(m)).map((m) => {
    if (m === 'Mod') return isMac ? '⌘' : 'Ctrl';
    if (m === 'Meta') return isMac ? '⌘' : 'Win';
    if (m === 'Alt') return isMac ? '⌥' : 'Alt';
    if (m === 'Shift') return isMac ? '⇧' : 'Shift';
    return isMac ? '⌃' : 'Ctrl';
  });
  const key = PRETTY[h.key] ?? h.key;
  return isMac ? mods.join('') + key : [...mods, key].join('+');
}
