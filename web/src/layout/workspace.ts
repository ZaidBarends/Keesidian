import type { EditorController, MenuItem, WorkspaceService } from '../contract';
import { vault } from '../store/vault';
import { ui } from '../store/ui';
import { layoutActions, layoutStore, viewForPath } from './layoutStore';
import { parseLinkText } from '../lib/links';
import { isMobile } from '../lib/device';
import { basename, dirname, ILLEGAL_NAME, join, normalize } from '../lib/path';
import { searchUi } from '../panels/searchStore';

const editors = new Map<string, EditorController>();
const RECENT_KEY = 'keesidian.recent';

function loadRecents(): string[] { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; } }
let recents: string[] = loadRecents();
function pushRecent(path: string) {
  recents = [path, ...recents.filter((p) => p !== path)].slice(0, 40);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(recents)); } catch { /* ignore */ }
}
layoutStore.subscribe((s, p) => { if (s.activeFile && s.activeFile !== p.activeFile) pushRecent(s.activeFile); });

let previewTimer: ReturnType<typeof setTimeout> | null = null;
let previewHideTimer: ReturnType<typeof setTimeout> | null = null;
let previewSeq = 0;

export interface OpenOpts { newTab?: boolean; split?: 'right' | 'down'; subpath?: string; line?: number; focus?: boolean }

const impl = {
  openFile(path: string, opts: OpenOpts = {}) {
    path = normalize(path);
    if (isMobile()) { ui.setDrawer('left', false); ui.setDrawer('right', false); }
    if (!opts.newTab && !opts.split) {
      const ex = layoutActions.findOpenFile(path);
      if (ex) {
        layoutActions.activate(ex.id);
        if (opts.subpath !== undefined || opts.line !== undefined) {
          layoutActions.setView(ex.id, { subpath: opts.subpath, line: opts.line });
          setTimeout(() => {
            const ed = editors.get(path);
            if (opts.subpath) ed?.scrollToSubpath(opts.subpath); else if (opts.line !== undefined) ed?.scrollToLine(opts.line);
          }, 30);
        }
        return;
      }
    }
    layoutActions.openView(viewForPath(path, { subpath: opts.subpath, line: opts.line }), { newTab: opts.newTab, split: opts.split });
  },
  openLink(link: string, from: string, opts: { newTab?: boolean; split?: 'right' | 'down'; createIfMissing?: boolean } = {}) {
    let raw = link.trim();
    const wiki = /^!?\[\[(.*)\]\]$/.exec(raw); if (wiki) raw = wiki[1];
    if (/^(https?:|mailto:|tel:|obsidian:)/i.test(raw)) { window.open(raw, '_blank', 'noopener'); return; }
    const { target, subpath } = parseLinkText(raw);
    const resolved = vault.resolveLink(target, from);
    if (resolved) { this.openFile(resolved, { ...opts, subpath: subpath || undefined }); return; }
    if (opts.createIfMissing === false || !target) { this.notice(`"${target || raw}" does not exist.`); return; }
    void (async () => {
      const clean = normalize(target.replace(/^\/+/, '')).replace(/\.md$/i, '');
      if (!clean || ILLEGAL_NAME.test(basename(clean))) { this.notice('Invalid note name.'); return; }
      const dir = clean.includes('/') ? dirname(clean) : newNoteDir(from);
      const path = join(dir, basename(clean) + '.md');
      try { await vault.create(path, ''); } catch (e) { if (!vault.exists(path)) { this.notice((e as Error).message); return; } }
      this.openFile(path, { ...opts, subpath: undefined });
    })();
  },
  activeFilePath(): string | null { return layoutStore.getState().activeFile; },
  registerEditor(path: string, ctl: EditorController | null) {
    if (ctl) editors.set(path, ctl); else editors.delete(path);
  },
  getActiveEditor(): EditorController | null {
    const p = layoutStore.getState().activeFile;
    return p ? editors.get(p) ?? null : null;
  },
  notice(msg: string, ms = 4000) { ui.notice(msg, ms); },
  openModal(render: (close: () => void) => JSX.Element, opts?: { className?: string; title?: string }) {
    const id = ui.openModal(() => render(() => ui.closeModal(id)), opts);
  },
  showMenu(items: MenuItem[], at: { x: number; y: number }) { ui.showMenu(items, at); },
  showPreview(path: string, anchor: HTMLElement, subpath?: string) {
    if (isMobile() || !vault.isPluginEnabled('page-preview') || /\.canvas$/i.test(path)) return;
    if (previewTimer) clearTimeout(previewTimer);
    this.cancelHidePreview();
    previewTimer = setTimeout(() => {
      previewTimer = null;
      const r = anchor.getBoundingClientRect();
      ui.setPreview({ id: ++previewSeq, path, subpath, x: r.left, y: r.bottom, w: r.width, h: r.height, pinned: false });
    }, 350);
    const leave = () => { if (previewTimer) { clearTimeout(previewTimer); previewTimer = null; } this.hidePreview(300); };
    anchor.addEventListener('mouseleave', leave, { once: true });
  },
  hidePreview(delay = 0) {
    if (previewHideTimer) clearTimeout(previewHideTimer);
    previewHideTimer = setTimeout(() => { previewHideTimer = null; ui.setPreview(null); }, delay);
  },
  cancelHidePreview() { if (previewHideTimer) { clearTimeout(previewHideTimer); previewHideTimer = null; } },
  recentFiles(): string[] { return recents.filter((p) => vault.getEntry(p)); },
  /** keep open tabs pointing at the right files when the vault changes */
  start() {
    vault.onChange((c) => {
      if (c.op === 'rename' && c.from) layoutActions.remapFile(c.from, c.path);
      else if (c.op === 'delete' || c.op === 'rmdir') layoutActions.closeFile(c.path);
    });
    searchUi.setHandler(() => { layoutActions.revealPanel('search', 'left'); });
  },
};

/** folder for newly created notes honoring app.json newFileLocation */
export function newNoteDir(fromPath?: string | null): string {
  const c = vault.config;
  if (c.newFileLocation === 'current') { const p = fromPath ?? impl.activeFilePath(); return p ? dirname(p) : ''; }
  if (c.newFileLocation === 'folder') return normalize(String(c.newFileFolderPath ?? ''));
  return '';
}

for (const k of Object.keys(impl) as (keyof typeof impl)[]) { const f = impl[k]; if (typeof f === 'function') (impl as Record<string, unknown>)[k] = (f as (...a: unknown[]) => unknown).bind(impl); }

export const workspace: WorkspaceService & typeof impl = impl as unknown as WorkspaceService & typeof impl;
export type WorkspaceImpl = typeof impl;
