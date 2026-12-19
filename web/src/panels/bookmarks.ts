// Bookmarks config helpers (.obsidian/bookmarks.json, Obsidian format). Other modules (file menu, commands) may use addBookmark().
import { vault } from '../store/vault';

export type BookmarkItem =
  | { type: 'file'; path: string; title?: string; subpath?: string; ctime: number }
  | { type: 'folder'; path: string; title?: string; ctime: number }
  | { type: 'search'; query: string; title?: string; ctime: number }
  | { type: 'group'; title: string; items: BookmarkItem[]; ctime: number };
export interface BookmarksConfig { items: BookmarkItem[]; [k: string]: unknown }

export const BOOKMARKS_EVENT = 'keesidian:bookmarks-changed';

export async function loadBookmarks(): Promise<BookmarksConfig> {
  const r = await vault.apiFetch('/api/config/bookmarks');
  if (!r.ok) throw new Error(`bookmarks: HTTP ${r.status}`);
  const j = (await r.json()) as Partial<BookmarksConfig>;
  return { ...j, items: Array.isArray(j.items) ? j.items : [] };
}
export async function saveBookmarks(cfg: BookmarksConfig): Promise<void> {
  const r = await vault.apiFetch('/api/config/bookmarks', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg) });
  if (!r.ok) throw new Error(`bookmarks: HTTP ${r.status}`);
  window.dispatchEvent(new CustomEvent(BOOKMARKS_EVENT));
}

export function sameTarget(a: BookmarkItem, b: BookmarkItem): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'group' || b.type === 'group') return false;
  if (a.type === 'search') return a.query === (b as typeof a).query;
  return a.path === (b as typeof a).path && (a.type !== 'file' || a.subpath === (b as typeof a).subpath);
}
export function containsTarget(items: BookmarkItem[], t: BookmarkItem): boolean {
  return items.some(i => (i.type === 'group' ? containsTarget(i.items, t) : sameTarget(i, t)));
}
/** add a bookmark (no-op if already bookmarked). Returns true if added. */
export async function addBookmark(item: Omit<Exclude<BookmarkItem, { type: 'group' }>, 'ctime'>): Promise<boolean> {
  const cfg = await loadBookmarks();
  const full = { ...item, ctime: Date.now() } as BookmarkItem;
  if (containsTarget(cfg.items, full)) return false;
  cfg.items.push(full);
  await saveBookmarks(cfg);
  return true;
}
