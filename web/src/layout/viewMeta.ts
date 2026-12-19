import { basename, stem } from '../lib/path';
import type { ViewState, ViewType } from './model';

const TITLES: Partial<Record<ViewType, string>> = {
  empty: 'New tab', graph: 'Graph view', 'file-explorer': 'Files', search: 'Search', bookmarks: 'Bookmarks', tag: 'Tags', backlink: 'Backlinks',
  'outgoing-link': 'Outgoing links', outline: 'Outline', 'file-properties': 'File properties',
};
const ICONS: Record<ViewType, string> = {
  empty: 'file', markdown: 'file-text', text: 'file-code', kanban: 'square-kanban', canvas: 'network', pdf: 'file-type', image: 'image', audio: 'file-audio', video: 'file-video', binary: 'file',
  graph: 'git-fork', 'file-explorer': 'folder-closed', search: 'search', bookmarks: 'bookmark', tag: 'tag', backlink: 'links-coming-in', 'outgoing-link': 'links-going-out',
  outline: 'list', 'file-properties': 'info',
};
export function viewTitle(v: ViewState): string {
  if (v.file) return v.type === 'markdown' || v.type === 'kanban' || v.type === 'canvas' ? stem(v.file) : basename(v.file);
  return TITLES[v.type] ?? v.type;
}
export function viewIcon(v: ViewState, kanban = false): string { return kanban ? 'square-kanban' : ICONS[v.type] ?? 'file'; }
export const SIDEBAR_TYPES: ViewType[] = ['file-explorer', 'search', 'bookmarks', 'tag', 'backlink', 'outgoing-link', 'outline', 'file-properties'];
export function isFileView(t: ViewType): boolean { return ['markdown', 'text', 'kanban', 'canvas', 'pdf', 'image', 'audio', 'video', 'binary'].includes(t); }
