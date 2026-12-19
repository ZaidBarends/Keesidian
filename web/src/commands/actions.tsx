import type { MenuItem } from '../contract';
import { vault } from '../store/vault';
import { workspace, newNoteDir } from '../layout/workspace';
import { layoutActions } from '../layout/layoutStore';
import { explorer } from '../explorer/explorerStore';
import { promptText, confirmDialog } from '../modals/Prompt';
import { openSuggest, Highlighted } from '../modals/SuggestPrompt';
import { basename, dirname, extname, ILLEGAL_NAME, join, normalize, stem } from '../lib/path';
import { copyText, fuzzyScore } from '../lib/util';
import { formatDate } from '../lib/dateFormat';
import { isKanban, newBoardTemplate } from '../kanban/format';
import { newMindmapTemplate } from '../canvas/format';
import { openInsertPdfModal } from '../editor/pdf/insertPdfModal';
import { api } from '../api/client';

export function validateName(name: string): string | null {
  const n = name.trim();
  if (!n) return 'Name cannot be empty.';
  if (n === '.' || n === '..') return 'Invalid name.';
  if (ILLEGAL_NAME.test(n)) return 'A name cannot contain any of the following characters: \\ / : * ? " < > |';
  if (n.length > 200) return 'Name is too long.';
  return null;
}

export async function createNote(o: { dir?: string; name?: string; content?: string; where?: 'current' | 'tab' | 'split'; renameInExplorer?: boolean } = {}): Promise<string> {
  const dir = o.dir ?? newNoteDir();
  const path = vault.uniquePath(dir, o.name ?? 'Untitled', 'md');
  await vault.create(path, o.content ?? '');
  workspace.openFile(path, { newTab: o.where === 'tab', split: o.where === 'split' ? 'right' : undefined });
  if (o.renameInExplorer) { explorer.reveal(path); explorer.startRename(path); }
  return path;
}
export async function createKanban(dir?: string, where: 'current' | 'tab' = 'current'): Promise<string> {
  const path = vault.uniquePath(dir ?? newNoteDir(), 'Kanban', 'md');
  await vault.create(path, newBoardTemplate());
  workspace.openFile(path, { newTab: where === 'tab' });
  return path;
}
export async function createMindmap(dir?: string, where: 'current' | 'tab' = 'current'): Promise<string> {
  const path = vault.uniquePath(dir ?? newNoteDir(), 'Untitled', 'canvas');
  await vault.create(path, newMindmapTemplate());
  workspace.openFile(path, { newTab: where === 'tab' });
  return path;
}
export async function createFolderIn(dir: string): Promise<void> {
  const name = await promptText({ title: 'New folder', placeholder: 'Folder name', cta: 'Create' });
  if (name === null) return;
  const err = validateName(name); if (err) { workspace.notice(err); return; }
  const path = join(dir, name.trim());
  if (vault.exists(path)) { workspace.notice('A folder with that name already exists.'); return; }
  await vault.createFolder(path);
  explorer.expandAncestors(join(path, 'x')); explorer.reveal(path);
}

/** rename keeping the extension; returns an error message or null */
export async function renameTo(path: string, newName: string): Promise<string | null> {
  const isFolder = vault.isFolder(path);
  let name = newName.trim();
  const err = validateName(name); if (err) return err;
  if (!isFolder) {
    const ext = extname(path);
    if (ext && !name.toLowerCase().endsWith('.' + ext)) name += '.' + basename(path).split('.').pop();
  }
  const to = join(dirname(path), name);
  if (to === path) return null;
  if (vault.exists(to) && to.toLowerCase() !== path.toLowerCase()) return 'A file with that name already exists.';
  try { await vault.rename(path, to); return null; } catch (e) { return (e as Error).message; }
}
export async function renameFile(path: string): Promise<void> {
  const isFolder = vault.isFolder(path);
  const cur = isFolder ? basename(path) : stem(path);
  const name = await promptText({ title: isFolder ? 'Rename folder' : 'Rename file', value: cur, cta: 'Rename' });
  if (name === null || name === cur) return;
  const err = await renameTo(path, name); if (err) workspace.notice(err);
}
export async function deleteEntry(path: string, opts: { confirm?: boolean } = {}): Promise<void> {
  const isFolder = vault.isFolder(path);
  const count = isFolder ? vault.entries.filter((e) => e.path.startsWith(path + '/') && e.type === 'file').length : 0;
  const need = opts.confirm ?? (isFolder || vault.config.promptDelete === true);
  if (need) {
    const ok = await confirmDialog({
      title: isFolder ? 'Delete folder' : 'Delete file',
      message: isFolder ? `Delete the folder "${basename(path)}" and its ${count} file${count === 1 ? '' : 's'}? It will be moved to the vault trash (.trash).` : `Delete "${basename(path)}"? It will be moved to the vault trash (.trash).`,
      cta: 'Delete', danger: true,
    });
    if (!ok) return;
  }
  await vault.remove(path);
  workspace.notice(`Moved "${basename(path)}" to trash.`, 2500);
}
export async function moveEntryTo(path: string): Promise<void> {
  const isFolder = vault.isFolder(path);
  const folders = ['', ...vault.entries.filter((e) => e.type === 'folder' && !(isFolder && (e.path === path || e.path.startsWith(path + '/')))).map((e) => e.path)];
  openSuggest<string>({
    placeholder: 'Type a folder to move to…',
    getItems: (q) => folders.map((f) => ({ f, s: fuzzyScore(q, f || '/') })).filter((x) => x.s).sort((a, b) => b.s!.score - a.s!.score).map((x) => x.f),
    render: (f, q) => { const t = f || '/'; return <div className="suggestion-content"><div className="suggestion-title"><Highlighted text={t} ranges={fuzzyScore(q, t)?.ranges ?? []} /></div></div>; },
    onChoose: (f) => { void (async () => {
      const to = join(f, basename(path));
      if (to === path) return;
      try { await vault.rename(path, to); } catch (e) { workspace.notice((e as Error).message); }
    })(); },
    instructions: [{ command: '↑↓', purpose: 'to navigate' }, { command: '↵', purpose: 'to move' }, { command: 'esc', purpose: 'to dismiss' }],
  });
}
export async function duplicateFile(path: string): Promise<void> {
  const to = vault.uniquePath(dirname(path), stem(path) + ' copy', extname(path) ? basename(path).split('.').pop()! : '');
  try { await vault.copy(path, to); workspace.openFile(to, { newTab: true }); } catch (e) { workspace.notice((e as Error).message); }
}
export async function copyPath(path: string) { await copyText(path); workspace.notice('Path copied to clipboard.', 2000); }

export async function bookmarkFile(path: string) {
  try {
    const r = await vault.apiFetch('/api/config/bookmarks'); const cfg = (r.ok ? await r.json() : {}) as { items?: { type: string; path?: string }[] };
    const items = cfg.items ?? [];
    if (items.some((i) => i.type === 'file' && i.path === path)) { workspace.notice('Already bookmarked.', 2000); return; }
    items.push({ type: path.endsWith('/') ? 'folder' : 'file', path });
    await api.putConfig('bookmarks', { ...cfg, items });
    workspace.notice('Bookmark added.', 2000);
  } catch (e) { workspace.notice('Could not save bookmark: ' + (e as Error).message); }
}

/* ------------------------------ context menus ------------------------------ */
export function entryMenu(path: string, o: { isFolder?: boolean; fromExplorer?: boolean } = {}): MenuItem[] {
  const isFolder = o.isFolder ?? vault.isFolder(path);
  if (isFolder) {
    const items: MenuItem[] = [
      { title: 'New note', icon: 'file-plus', onClick: () => void createNote({ dir: path, renameInExplorer: true }) },
      { title: 'New folder', icon: 'folder-plus', onClick: () => void createFolderIn(path) },
      { title: 'New kanban board', icon: 'square-kanban', onClick: () => void createKanban(path) },
      { title: 'New mindmap', icon: 'network', onClick: () => void createMindmap(path) },
    ];
    if (path) items.push({ separator: true, title: '' },
      { title: 'Move folder to...', icon: 'folder-input', onClick: () => void moveEntryTo(path) },
      { title: 'Rename...', icon: 'pencil', onClick: () => (o.fromExplorer ? explorer.startRename(path) : void renameFile(path)) },
      { title: 'Copy path', icon: 'copy', onClick: () => void copyPath(path) },
      { separator: true, title: '' },
      { title: 'Delete', icon: 'trash-2', danger: true, onClick: () => void deleteEntry(path) });
    return items;
  }
  const items: MenuItem[] = [
    { title: 'Open in new tab', icon: 'file-plus', onClick: () => workspace.openFile(path, { newTab: true }) },
    { title: 'Open to the right', icon: 'separator-vertical', onClick: () => workspace.openFile(path, { split: 'right' }) },
    { title: 'Open below', icon: 'separator-horizontal', onClick: () => workspace.openFile(path, { split: 'down' }) },
    { separator: true, title: '' },
    { title: 'Make a copy', icon: 'copy', onClick: () => void duplicateFile(path) },
    { title: 'Move file to...', icon: 'folder-input', onClick: () => void moveEntryTo(path) },
    { title: 'Bookmark...', icon: 'bookmark', onClick: () => void bookmarkFile(path) },
  ];
  if (extname(path) === 'pdf' && workspace.getActiveEditor()) {
    items.push({ title: 'Insert PDF preview in current note…', icon: 'file-type', onClick: () => {
      const note = workspace.activeFilePath(); if (!note) return;
      openInsertPdfModal({ notePath: note, initial: { path, start: 1, end: 1 }, onInsert: (s) => workspace.getActiveEditor()?.insertAtCursor(s) });
    } });
  }
  items.push({ separator: true, title: '' },
    { title: 'Reveal file in navigation', icon: 'crosshair', onClick: () => { layoutActions.revealPanel('file-explorer', 'left'); explorer.reveal(path); } },
    { title: 'Copy path', icon: 'copy', onClick: () => void copyPath(path) },
    { title: 'Rename...', icon: 'pencil', onClick: () => (o.fromExplorer ? explorer.startRename(path) : void renameFile(path)) },
    { separator: true, title: '' },
    { title: 'Delete', icon: 'trash-2', danger: true, onClick: () => void deleteEntry(path) });
  return items;
}

/* ------------------------------ daily notes & templates ------------------------------ */
export function applyTemplateVars(content: string, title: string, date = new Date()): string {
  const tc = vault.getConfig('templates') as { dateFormat?: string; timeFormat?: string };
  const df = tc.dateFormat || 'YYYY-MM-DD'; const tf = tc.timeFormat || 'HH:mm';
  return content
    .replace(/\{\{\s*title\s*\}\}/gi, title)
    .replace(/\{\{\s*date(?::([^}]+))?\s*\}\}/gi, (_m, f) => formatDate(date, (f as string | undefined)?.trim() || df))
    .replace(/\{\{\s*time(?::([^}]+))?\s*\}\}/gi, (_m, f) => formatDate(date, (f as string | undefined)?.trim() || tf));
}
export function dailyNotePath(date = new Date()): string {
  const c = vault.getConfig('daily-notes') as { folder?: string; format?: string };
  return join(c.folder ?? '', formatDate(date, c.format || 'YYYY-MM-DD') + '.md');
}
export async function openDailyNote(date = new Date()): Promise<void> {
  const path = dailyNotePath(date);
  if (!vault.exists(path)) {
    const c = vault.getConfig('daily-notes') as { template?: string };
    let content = '';
    if (c.template) {
      const tp = vault.resolveLink(c.template, '') ?? vault.resolveLink(c.template.replace(/\.md$/i, ''), '');
      if (tp) { try { content = applyTemplateVars(await vault.read(tp), stem(path), date); } catch { /* template unreadable */ } }
    }
    await vault.create(path, content);
  }
  workspace.openFile(path);
}
export function insertTemplate(): void {
  const folder = normalize(String((vault.getConfig('templates') as { folder?: string }).folder ?? ''));
  const files = vault.entries.filter((e) => e.type === 'file' && e.path.endsWith('.md') && (!folder || e.path.startsWith(folder + '/')));
  if (!files.length) { workspace.notice(folder ? `No templates found in "${folder}". Set the template folder in Settings → Core plugins → Templates.` : 'No templates found. Set a template folder in Settings → Core plugins → Templates.', 6000); return; }
  const ed = workspace.getActiveEditor(); const note = workspace.activeFilePath();
  if (!ed || !note) { workspace.notice('Open a note first.'); return; }
  openSuggest({
    placeholder: 'Choose a template…',
    getItems: (q) => files.map((f) => ({ f, s: fuzzyScore(q, stem(f.path)) })).filter((x) => x.s).sort((a, b) => b.s!.score - a.s!.score).map((x) => x.f),
    render: (f, q) => <div className="suggestion-content"><div className="suggestion-title"><Highlighted text={stem(f.path)} ranges={fuzzyScore(q, stem(f.path))?.ranges ?? []} /></div></div>,
    onChoose: (f) => { void (async () => { const text = applyTemplateVars(await vault.read(f.path), stem(note)); workspace.getActiveEditor()?.insertAtCursor(text); })(); },
  });
}
export function openRandomNote() {
  const notes = vault.listNotes(); if (!notes.length) return;
  workspace.openFile(notes[Math.floor(Math.random() * notes.length)].path);
}

/* ------------------------------ download remote images ------------------------------ */
export async function downloadAttachments(path: string): Promise<void> {
  const content = await vault.read(path);
  const re = /!\[([^\]]*)\]\((<?)(https?:\/\/[^)\s>]+)>?(?:\s+"[^"]*")?\)/g;
  const found = [...content.matchAll(re)];
  if (!found.length) { workspace.notice('No remote images found in this note.'); return; }
  workspace.notice(`Downloading ${found.length} attachment${found.length === 1 ? '' : 's'}…`, 2500);
  let out = content; let ok = 0; let fail = 0;
  const md = vault.config.useMarkdownLinks === true;
  for (const m of found) {
    const url = m[3];
    try {
      const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status);
      const blob = await r.blob();
      let name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'image');
      if (!extname(name)) name += '.' + (blob.type.split('/')[1]?.split('+')[0] || 'png').replace('jpeg', 'jpg');
      const saved = await vault.upload(blob, { dir: vault.attachmentDirFor(path), name });
      const alt = m[1];
      const repl = md ? `![${alt}](<${saved}>)` : `![[${basename(saved)}${alt && !/^image\d*$/i.test(alt) ? '|' + alt : ''}]]`;
      out = out.replace(m[0], repl); ok++;
    } catch { fail++; }
  }
  if (out !== content) await vault.write(path, out);
  const ed = workspace.getActiveEditor(); if (ed && workspace.activeFilePath() === path && out !== content) ed.setValue(out);
  workspace.notice(`Downloaded ${ok} attachment${ok === 1 ? '' : 's'}${fail ? `, ${fail} failed (the remote host may block cross-origin downloads)` : ''}.`, 5000);
}

export async function isKanbanFile(path: string): Promise<boolean> {
  if (extname(path) !== 'md') return false;
  try { return isKanban(await vault.read(path)); } catch { return false; }
}
