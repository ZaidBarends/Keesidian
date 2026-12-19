import { vault } from '../store/vault';
import { workspace } from '../layout/workspace';
import { layoutActions } from '../layout/layoutStore';
import { uiStore } from '../store/ui';
import { eventKey, hotkeyMatches, type Hotkey } from './hotkeys';

export interface Command {
  id: string;
  name: string;
  icon?: string;
  /** default hotkeys (Obsidian defaults) */
  hotkeys?: Hotkey[];
  /** needs an active markdown editor */
  editor?: boolean;
  /** may fire while typing in a plain <input> */
  global?: boolean;
  /** core plugin id that must be enabled */
  plugin?: string;
  check?: () => boolean;
  run: () => void | Promise<void>;
}

const cmds = new Map<string, Command>();
const RECENT_KEY = 'keesidian.recentCommands';
let recent: string[] = (() => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; } })();

export function hasEditor(): boolean {
  const l = layoutActions.activeLeaf();
  if (!l || l.id !== layoutActions.targetLeaf()?.id) return false;   // active leaf must live in the main area
  return (l.view.type === 'markdown' || l.view.type === 'text') && !!workspace.getActiveEditor();
}

export const commands = {
  register(c: Command) { cmds.set(c.id, c); },
  get(id: string) { return cmds.get(id); },
  all(): Command[] { return [...cmds.values()]; },
  available(c: Command): boolean {
    if (c.plugin && !vault.isPluginEnabled(c.plugin)) return false;
    if (c.editor && !hasEditor()) return false;
    if (c.check && !c.check()) return false;
    return true;
  },
  list(): Command[] { return this.all().filter((c) => this.available(c)); },
  recent(): string[] { return recent; },
  async run(id: string) {
    const c = cmds.get(id);
    if (!c) return;
    if (!this.available(c)) { workspace.notice(`"${c.name}" is not available right now.`, 2500); return; }
    recent = [id, ...recent.filter((x) => x !== id)].slice(0, 12);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(recent)); } catch { /* ignore */ }
    try { await c.run(); } catch (e) { console.error(e); workspace.notice((e as Error).message || 'Command failed'); }
  },
};

/** user overrides (.obsidian/hotkeys.json) win over defaults; an empty array unbinds */
export function effectiveHotkeys(c: Command): Hotkey[] {
  const custom = vault.getConfig('hotkeys')[c.id] as Hotkey[] | undefined;
  return Array.isArray(custom) ? custom : c.hotkeys ?? [];
}
export function isCustomized(id: string): boolean { return Array.isArray(vault.getConfig('hotkeys')[id]); }

/** document-level hotkey dispatcher */
export function installHotkeys() {
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    if (uiStore.getState().modals.length) return;
    if (!(e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key)) ) return;
    const t = e.target as HTMLElement | null;
    const inPlain = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') ;
    if (inPlain && (t as HTMLInputElement).dataset?.hotkeyCapture !== undefined) return;
    const key = eventKey(e);
    for (const c of cmds.values()) {
      for (const h of effectiveHotkeys(c)) {
        if (h.key.toLowerCase() !== key.toLowerCase() || !hotkeyMatches(h, e)) continue;
        if (inPlain && !c.global) continue;
        if (!commands.available(c)) continue;
        e.preventDefault(); e.stopPropagation();
        void commands.run(c.id);
        return;
      }
    }
  }, true);
}
