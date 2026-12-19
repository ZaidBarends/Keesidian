import type { Entry } from '../contract';
import { vault } from '../store/vault';
import { workspace, newNoteDir } from '../layout/workspace';
import { openSuggest, Highlighted } from './SuggestPrompt';
import { basename, dirname, extname, join, stem, normalize } from '../lib/path';
import { fuzzyScore } from '../lib/util';
import { createNote, validateName } from '../commands/actions';

type Item =
  | { kind: 'file'; path: string; alias?: string; score: number; ranges: [number, number][] }
  | { kind: 'create'; name: string };

function title(p: string): string { return extname(p) === 'md' ? stem(p) : basename(p); }

export function openQuickSwitcher(initial = '') {
  const active = workspace.activeFilePath();
  const getItems = (q: string): Item[] => {
    const files: Entry[] = vault.entries.filter((e) => e.type === 'file');
    if (!q.trim()) {
      const recent = workspace.recentFiles().filter((p) => p !== active);
      const rest = files.filter((e) => !recent.includes(e.path) && e.path !== active && ['md', 'canvas'].includes(extname(e.path))).sort((a, b) => b.mtime - a.mtime);
      return [...recent, ...rest.map((e) => e.path)].slice(0, 60).map((p) => ({ kind: 'file' as const, path: p, score: 0, ranges: [] }));
    }
    const out: Item[] = [];
    const lower = q.trim().toLowerCase();
    for (const e of files) {
      const t = title(e.path);
      const m = fuzzyScore(q.trim(), t);
      const pm = m ? null : fuzzyScore(q.trim(), e.path);
      if (m) out.push({ kind: 'file', path: e.path, score: m.score + (extname(e.path) === 'md' ? 5 : 0), ranges: m.ranges });
      else if (pm) out.push({ kind: 'file', path: e.path, score: pm.score - 25, ranges: [] });
      else {
        const al = (vault.index[e.path]?.aliases ?? []).find((a) => typeof a === 'string' && a.toLowerCase().includes(lower));
        if (al) out.push({ kind: 'file', path: e.path, alias: al, score: 30, ranges: [] });
      }
    }
    out.sort((a, b) => (b as { score: number }).score - (a as { score: number }).score);
    const exact = files.some((e) => title(e.path).toLowerCase() === lower);
    const list = out.slice(0, 49);
    if (!exact) list.push({ kind: 'create', name: q.trim() });
    return list;
  };
  const create = (name: string, mods: { ctrl: boolean; alt: boolean }) => {
    const clean = normalize(name.replace(/\.md$/i, ''));
    const err = validateName(basename(clean)); if (err) { workspace.notice(err); return; }
    const dir = clean.includes('/') ? dirname(clean) : newNoteDir();
    const path = vault.uniquePath(dir, basename(clean));
    void createNote({ dir, name: basename(path).replace(/\.md$/, ''), where: mods.alt ? 'split' : mods.ctrl ? 'tab' : 'current' }).catch((e: Error) => workspace.notice(e.message));
    void join;
  };
  openSuggest<Item>({
    placeholder: 'Find or create a note…',
    initialQuery: initial,
    getItems,
    render: (it, q) => {
      if (it.kind === 'create') return <div className="suggestion-content"><div className="suggestion-title">{it.name}</div><div className="suggestion-note">Enter to create</div></div>;
      const t = title(it.path); const dir = dirname(it.path);
      return (
        <>
          <div className="suggestion-content">
            <div className="suggestion-title"><Highlighted text={t} ranges={it.ranges.length ? it.ranges : fuzzyScore(q, t)?.ranges ?? []} /></div>
            {(dir || it.alias) && <div className="suggestion-note">{it.alias ? `${it.alias} → ${dir ? dir + '/' : ''}${t}` : dir}</div>}
          </div>
          {extname(it.path) !== 'md' && <div className="suggestion-aux"><span className="suggestion-flair">{extname(it.path).toUpperCase()}</span></div>}
        </>
      );
    },
    onChoose: (it, mods, q) => {
      if (it.kind === 'create') { create(it.name, mods); return; }
      if (mods.shift && q.trim()) { create(q, mods); return; }
      workspace.openFile(it.path, { newTab: mods.ctrl && !mods.alt, split: mods.alt ? 'right' : undefined });
    },
    onEmptyEnter: (q, mods) => { if (q.trim()) create(q, mods); },
    instructions: [
      { command: '↑↓', purpose: 'to navigate' }, { command: '↵', purpose: 'to open' }, { command: 'ctrl ↵', purpose: 'to open in new tab' },
      { command: 'alt ↵', purpose: 'to open to the right' }, { command: 'shift ↵', purpose: 'to create' }, { command: 'esc', purpose: 'to dismiss' },
    ],
  });
}
