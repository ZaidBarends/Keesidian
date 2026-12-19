import { commands, effectiveHotkeys, type Command } from '../commands/registry';
import { hotkeyLabel } from '../commands/hotkeys';
import { openSuggest, Highlighted } from './SuggestPrompt';
import { fuzzyScore } from '../lib/util';

export function openCommandPalette() {
  const list = commands.list();
  const recent = commands.recent();
  openSuggest<Command>({
    placeholder: 'Select a command…',
    getItems: (q) => {
      if (!q.trim()) {
        const r = recent.map((id) => list.find((c) => c.id === id)).filter((c): c is Command => !!c);
        return [...r, ...list.filter((c) => !r.includes(c)).sort((a, b) => a.name.localeCompare(b.name))];
      }
      return list.map((c) => ({ c, m: fuzzyScore(q.trim(), c.name) })).filter((x) => x.m).sort((a, b) => b.m!.score - a.m!.score).map((x) => x.c);
    },
    render: (c, q) => {
      const hk = effectiveHotkeys(c)[0];
      return (
        <>
          <div className="suggestion-content"><div className="suggestion-title"><Highlighted text={c.name} ranges={fuzzyScore(q.trim(), c.name)?.ranges ?? []} /></div></div>
          {hk && <div className="suggestion-aux"><span className="suggestion-hotkey">{hotkeyLabel(hk)}</span></div>}
        </>
      );
    },
    onChoose: (c) => { setTimeout(() => void commands.run(c.id), 0); },
    instructions: [{ command: '↑↓', purpose: 'to navigate' }, { command: '↵', purpose: 'to use' }, { command: 'esc', purpose: 'to dismiss' }],
    limit: 80,
  });
}
