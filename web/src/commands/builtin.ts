import type { EditorCommand } from '../contract';
import { vault } from '../store/vault';
import { workspace } from '../layout/workspace';
import { layoutActions, getLayout, findLeaf } from '../layout/layoutStore';
import { allLeaves } from '../layout/model';
import { toggleReading, toggleSource } from '../layout/LeafContent';
import { openQuickSwitcher } from '../modals/QuickSwitcher';
import { openCommandPalette } from '../modals/CommandPalette';
import { openSettings } from '../settings/SettingsModal';
import { themeManager } from '../themes/themeManager';
import { explorer } from '../explorer/explorerStore';
import { searchUi } from '../panels/searchStore';
import { openInsertPdfModal } from '../editor/pdf/insertPdfModal';
import {
  bookmarkFile, copyPath, createFolderIn, createKanban, createMindmap, createNote, deleteEntry, downloadAttachments, duplicateFile, insertTemplate,
  moveEntryTo, openDailyNote, openRandomNote, renameFile,
} from './actions';
import { commands, type Command } from './registry';
import { canvasRegistry, type CanvasController } from '../canvas/controller';
import type { Hotkey } from './hotkeys';

const mod = (key: string, ...extra: string[]): Hotkey => ({ modifiers: ['Mod', ...extra], key });
const alt = (key: string): Hotkey => ({ modifiers: ['Alt'], key });

function mdLeaf() { const l = layoutActions.targetLeaf(); return l && l.view.type === 'markdown' ? l : null; }
function ed(cmd: EditorCommand, arg?: unknown) { workspace.getActiveEditor()?.exec(cmd, arg); }
function canvasCommands(): Command[] {
  const c = (id: string, name: string, icon: string, fn: (k: CanvasController) => void): Command =>
    ({ id: 'canvas:' + id, name: 'Canvas: ' + name, icon, check: () => !!canvasRegistry.active(), run: () => { const k = canvasRegistry.active(); if (k) { fn(k); k.focus(); } } });
  return [
    c('add-child', 'add child', 'corner-down-right', (k) => k.addChild()),
    c('add-sibling', 'add sibling', 'list-plus', (k) => k.addSibling()),
    c('auto-layout', 'auto-layout', 'sparkles', (k) => k.autoLayout()),
    c('zoom-fit', 'zoom to fit', 'maximize-2', (k) => k.zoomToFit()),
    c('zoom-selection', 'zoom to selection', 'zoom-in', (k) => k.zoomToSelection()),
    c('toggle-snap', 'toggle snap to grid', 'grid-3x3', (k) => k.toggleSnap()),
    c('toggle-collapse', 'collapse / expand branch', 'chevrons-down-up', (k) => k.toggleCollapse()),
    c('toggle-minimap', 'toggle minimap', 'map', (k) => k.toggleMinimap()),
    c('add-text', 'add text card', 'file-text', (k) => k.addText()),
    c('add-note', 'add note from vault', 'file-plus', (k) => k.addNote()),
    c('add-link', 'add web link', 'globe', (k) => k.addLink()),
    c('add-group', 'add group', 'square-dashed', (k) => k.addGroup()),
    c('select-all', 'select all', 'check', (k) => k.selectAll()),
  ];
}
function currentFile(): string | null { return workspace.activeFilePath(); }
function cycleTab(dir: 1 | -1) {
  const l = layoutActions.targetLeaf(); if (!l) return;
  const f = findLeaf(getLayout(), l.id); if (!f) return;
  const n = f.tabs.children.length; const next = f.tabs.children[(f.index + dir + n) % n];
  if (next) layoutActions.activate(next.id);
}
function gotoTab(i: number) {
  const l = layoutActions.targetLeaf(); if (!l) return;
  const f = findLeaf(getLayout(), l.id); if (!f) return;
  const t = i < 0 ? f.tabs.children[f.tabs.children.length - 1] : f.tabs.children[i];
  if (t) layoutActions.activate(t.id);
}
function focusSearch() { setTimeout(() => document.querySelector<HTMLInputElement>('.workspace-leaf-content[data-type="search"] input')?.focus(), 120); }
function dayOffset(n: number) { const d = new Date(); d.setDate(d.getDate() + n); void openDailyNote(d); }

export function registerBuiltinCommands() {
  const list: Command[] = [
    /* app */
    { id: 'app:open-settings', name: 'Open settings', icon: 'settings', hotkeys: [mod(',')], global: true, run: () => openSettings() },
    { id: 'app:go-back', name: 'Navigate back', icon: 'arrow-left', hotkeys: [mod('ArrowLeft', 'Alt')], run: () => { const l = layoutActions.targetLeaf(); if (l) layoutActions.back(l.id); }, check: () => { const l = layoutActions.targetLeaf(); return !!l && layoutActions.canBack(l.id); } },
    { id: 'app:go-forward', name: 'Navigate forward', icon: 'arrow-right', hotkeys: [mod('ArrowRight', 'Alt')], run: () => { const l = layoutActions.targetLeaf(); if (l) layoutActions.forward(l.id); }, check: () => { const l = layoutActions.targetLeaf(); return !!l && layoutActions.canForward(l.id); } },
    { id: 'app:toggle-left-sidebar', name: 'Toggle left sidebar', icon: 'panel-left', run: () => layoutActions.toggleSidebar('left') },
    { id: 'app:toggle-right-sidebar', name: 'Toggle right sidebar', icon: 'panel-right', run: () => layoutActions.toggleSidebar('right') },
    { id: 'app:delete-file', name: 'Delete current file', icon: 'trash-2', check: () => !!currentFile(), run: () => { const f = currentFile(); if (f) void deleteEntry(f); } },
    { id: 'keesidian:toggle-theme', name: 'Toggle light/dark mode', icon: 'sun', run: () => themeManager.toggleScheme() },
    { id: 'keesidian:force-resync', name: 'Force full resync with server', icon: 'refresh-cw', run: async () => { await vault.forceResync(); workspace.notice('Resynced with the server.', 2500); } },
    { id: 'keesidian:reload', name: 'Reload app', icon: 'rotate-ccw', run: () => location.reload() },

    /* workspace */
    { id: 'workspace:close', name: 'Close current tab', icon: 'x', hotkeys: [mod('W')], check: () => !!layoutActions.activeLeaf(), run: () => { const l = layoutActions.activeLeaf(); if (l) layoutActions.closeLeaf(l.id); } },
    { id: 'workspace:close-others', name: 'Close other tabs', check: () => !!layoutActions.targetLeaf(), run: () => { const l = layoutActions.targetLeaf(); if (l) layoutActions.closeOthers(l.id); } },
    { id: 'workspace:close-all', name: 'Close all tabs', run: () => allLeaves(getLayout().main).forEach((l) => layoutActions.closeLeaf(l.id, true)) },
    { id: 'workspace:reopen-closed', name: 'Reopen closed tab', hotkeys: [mod('T', 'Shift')], run: () => { layoutActions.reopenClosed(); } },
    { id: 'workspace:new-tab', name: 'New tab', icon: 'plus', hotkeys: [mod('T')], run: () => { layoutActions.newTab(); } },
    { id: 'workspace:next-tab', name: 'Go to next tab', hotkeys: [{ modifiers: ['Ctrl'], key: 'Tab' }, mod('PageDown')], run: () => cycleTab(1) },
    { id: 'workspace:previous-tab', name: 'Go to previous tab', hotkeys: [{ modifiers: ['Ctrl', 'Shift'], key: 'Tab' }, mod('PageUp')], run: () => cycleTab(-1) },
    { id: 'workspace:split-vertical', name: 'Split right', icon: 'separator-vertical', hotkeys: [mod('\\')], check: () => !!layoutActions.targetLeaf(), run: () => { const l = layoutActions.targetLeaf(); if (l) layoutActions.split(l.id, 'right'); } },
    { id: 'workspace:split-horizontal', name: 'Split down', icon: 'separator-horizontal', hotkeys: [mod('\\', 'Shift')], check: () => !!layoutActions.targetLeaf(), run: () => { const l = layoutActions.targetLeaf(); if (l) layoutActions.split(l.id, 'down'); } },
    { id: 'workspace:toggle-pin', name: 'Pin/unpin current tab', icon: 'pin', check: () => !!layoutActions.targetLeaf(), run: () => { const l = layoutActions.targetLeaf(); if (l) layoutActions.togglePin(l.id); } },
    { id: 'workspace:reset-layout', name: 'Reset workspace layout', icon: 'layers', run: () => layoutActions.resetLayout() },
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((i): Command => ({ id: `workspace:goto-tab-${i + 1}`, name: `Go to tab #${i + 1}`, hotkeys: [mod(String(i + 1))], run: () => gotoTab(i) })),
    { id: 'workspace:goto-last-tab', name: 'Go to last tab', hotkeys: [mod('9')], run: () => gotoTab(-1) },

    /* files */
    { id: 'file-explorer:new-file', name: 'Create new note', icon: 'file-plus', plugin: 'file-explorer', hotkeys: [mod('N')], run: () => void createNote({ where: 'current' }) },
    { id: 'file-explorer:new-file-in-new-tab', name: 'Create new note in new tab', icon: 'file-plus', plugin: 'file-explorer', hotkeys: [mod('N', 'Alt')], run: () => void createNote({ where: 'tab' }) },
    { id: 'file-explorer:new-folder', name: 'Create new folder', icon: 'folder-plus', plugin: 'file-explorer', run: () => void createFolderIn('') },
    { id: 'keesidian:new-kanban', name: 'Create new kanban board', icon: 'square-kanban', hotkeys: [mod('K', 'Alt')], run: () => void createKanban() },
    { id: 'keesidian:new-mindmap', name: 'New mindmap', icon: 'network', hotkeys: [mod('M', 'Alt')], run: () => void createMindmap() },
    ...canvasCommands(),
    { id: 'file-explorer:open', name: 'Show file explorer', icon: 'folder-closed', plugin: 'file-explorer', run: () => { layoutActions.revealPanel('file-explorer', 'left'); } },
    { id: 'file-explorer:reveal-active-file', name: 'Reveal current file in navigation', icon: 'crosshair', plugin: 'file-explorer', check: () => !!currentFile(), run: () => { const f = currentFile(); if (f) { layoutActions.revealPanel('file-explorer', 'left'); explorer.reveal(f); } } },
    { id: 'file-explorer:move-file', name: 'Move current file to another folder', icon: 'folder-input', check: () => !!currentFile(), run: () => { const f = currentFile(); if (f) void moveEntryTo(f); } },
    { id: 'file-explorer:duplicate-file', name: 'Make a copy of current file', icon: 'copy', check: () => !!currentFile(), run: () => { const f = currentFile(); if (f) void duplicateFile(f); } },
    { id: 'workspace:edit-file-title', name: 'Rename current file', icon: 'pencil', hotkeys: [{ modifiers: [], key: 'F2' }], check: () => !!currentFile(), run: () => { const f = currentFile(); if (f) void renameFile(f); } },
    { id: 'file:copy-path', name: 'Copy current file path', icon: 'copy', check: () => !!currentFile(), run: () => { const f = currentFile(); if (f) void copyPath(f); } },
    { id: 'bookmarks:bookmark-current-view', name: 'Bookmark current file', icon: 'bookmark', plugin: 'bookmarks', check: () => !!currentFile(), run: () => { const f = currentFile(); if (f) void bookmarkFile(f); } },
    { id: 'daily-notes:open', name: "Open today's daily note", icon: 'calendar-days', plugin: 'daily-notes', run: () => void openDailyNote() },
    { id: 'daily-notes:goto-prev', name: "Open yesterday's daily note", icon: 'calendar-days', plugin: 'daily-notes', run: () => dayOffset(-1) },
    { id: 'daily-notes:goto-next', name: "Open tomorrow's daily note", icon: 'calendar-days', plugin: 'daily-notes', run: () => dayOffset(1) },
    { id: 'templates:insert-template', name: 'Insert template', icon: 'files', plugin: 'templates', editor: true, run: () => insertTemplate() },
    { id: 'random-note:open', name: 'Open random note', icon: 'dices', plugin: 'random-note', run: () => openRandomNote() },

    /* navigation & panels */
    { id: 'switcher:open', name: 'Quick switcher: Open quick switcher', icon: 'navigation', plugin: 'switcher', hotkeys: [mod('O')], global: true, run: () => openQuickSwitcher() },
    { id: 'command-palette:open', name: 'Command palette: Open command palette', icon: 'terminal', plugin: 'command-palette', hotkeys: [mod('P'), { modifiers: ['Mod', 'Shift'], key: 'P' }], global: true, run: () => openCommandPalette() },
    { id: 'global-search:open', name: 'Search: Search in all files', icon: 'search', plugin: 'global-search', hotkeys: [mod('F', 'Shift')], global: true, run: () => { searchUi.open(''); layoutActions.revealPanel('search', 'left'); focusSearch(); } },
    { id: 'graph:open', name: 'Graph view: Open graph view', icon: 'git-fork', plugin: 'graph', hotkeys: [mod('G')], run: () => { layoutActions.openView({ type: 'graph' }, { reuse: (l) => l.view.type === 'graph' && !l.view.local }); } },
    { id: 'graph:open-local', name: 'Graph view: Open local graph', icon: 'git-fork', plugin: 'graph', hotkeys: [mod('G', 'Alt')], run: () => { layoutActions.openView({ type: 'graph', local: true }, { split: 'right' }); } },
    { id: 'tag-pane:open', name: 'Tags view: Show tags view', icon: 'tag', plugin: 'tag-pane', run: () => { layoutActions.revealPanel('tag', 'right'); } },
    { id: 'backlink:open', name: 'Backlinks: Show backlinks', icon: 'links-coming-in', plugin: 'backlink', run: () => { layoutActions.revealPanel('backlink', 'right'); } },
    { id: 'outgoing-link:open', name: 'Outgoing links: Show outgoing links', icon: 'links-going-out', plugin: 'outgoing-link', run: () => { layoutActions.revealPanel('outgoing-link', 'right'); } },
    { id: 'outline:open', name: 'Outline: Show outline', icon: 'list', plugin: 'outline', run: () => { layoutActions.revealPanel('outline', 'right'); } },
    { id: 'bookmarks:open', name: 'Bookmarks: Show bookmarks', icon: 'bookmark', plugin: 'bookmarks', run: () => { layoutActions.revealPanel('bookmarks', 'left'); } },
    { id: 'properties:open', name: 'Properties: Show file properties', icon: 'info', plugin: 'properties', run: () => { layoutActions.revealPanel('file-properties', 'right'); } },

    /* editor */
    { id: 'markdown:toggle-preview', name: 'Toggle reading view', icon: 'book-open', hotkeys: [mod('E')], check: () => !!mdLeaf(), run: () => { const l = mdLeaf(); if (l) toggleReading(l); } },
    { id: 'editor:toggle-source', name: 'Toggle Live Preview / Source mode', icon: 'code', check: () => { const l = mdLeaf(); return !!l && l.view.mode !== 'reading'; }, run: () => { const l = mdLeaf(); if (l) toggleSource(l); } },
    { id: 'editor:toggle-bold', name: 'Toggle bold', icon: 'bold', editor: true, hotkeys: [mod('B')], run: () => ed('bold') },
    { id: 'editor:toggle-italics', name: 'Toggle italics', icon: 'italic', editor: true, hotkeys: [mod('I')], run: () => ed('italic') },
    { id: 'editor:toggle-strikethrough', name: 'Toggle strikethrough', icon: 'strikethrough', editor: true, hotkeys: [mod('S', 'Shift')], run: () => ed('strikethrough') },
    { id: 'editor:toggle-highlight', name: 'Toggle highlight', icon: 'highlighter', editor: true, hotkeys: [mod('H', 'Shift')], run: () => ed('highlight') },
    ...(['red', 'green', 'blue', 'purple'] as const).map((c): Command => ({ id: `editor:highlight-${c}`, name: `Highlight selection (${c})`, icon: 'highlighter', editor: true, run: () => ed('highlight-color', c) })),
    { id: 'editor:toggle-code', name: 'Toggle inline code', icon: 'code', editor: true, hotkeys: [mod('E', 'Shift')], run: () => ed('code') },
    { id: 'editor:insert-link', name: 'Insert Markdown link', icon: 'link', editor: true, hotkeys: [mod('K')], run: () => ed('link') },
    { id: 'editor:insert-wikilink', name: 'Insert internal link', icon: 'link-2', editor: true, hotkeys: [mod('K', 'Shift')], run: () => ed('wikilink') },
    { id: 'editor:insert-tag', name: 'Add tag', icon: 'hash', editor: true, run: () => ed('tag') },
    ...[1, 2, 3, 4, 5, 6].map((n): Command => ({ id: `editor:set-heading-${n}`, name: `Format as heading ${n}`, icon: 'heading', editor: true, run: () => ed('heading', n) })),
    { id: 'editor:clear-heading', name: 'Remove heading', icon: 'heading', editor: true, run: () => ed('heading', 0) },
    { id: 'editor:toggle-bullet-list', name: 'Toggle bullet list', icon: 'list', editor: true, run: () => ed('bullet') },
    { id: 'editor:toggle-numbered-list', name: 'Toggle numbered list', icon: 'list-ordered', editor: true, run: () => ed('numbered') },
    { id: 'editor:toggle-checklist', name: 'Toggle task list item', icon: 'square-check', editor: true, run: () => ed('task') },
    { id: 'editor:toggle-checklist-status', name: 'Toggle checkbox status', icon: 'list-checks', editor: true, hotkeys: [mod('Enter')], run: () => ed('toggle-task-done') },
    { id: 'editor:toggle-blockquote', name: 'Toggle blockquote', icon: 'quote', editor: true, run: () => ed('quote') },
    { id: 'editor:insert-codeblock', name: 'Insert code block', icon: 'square-code', editor: true, run: () => ed('codeblock') },
    { id: 'editor:insert-horizontal-rule', name: 'Insert horizontal rule', icon: 'minus', editor: true, run: () => ed('hr') },
    { id: 'editor:insert-table', name: 'Insert table', icon: 'table', editor: true, run: () => ed('table') },
    { id: 'editor:insert-callout', name: 'Insert callout', icon: 'message-square', editor: true, run: () => ed('callout') },
    { id: 'editor:indent-list', name: 'Indent list item', icon: 'indent-increase', editor: true, hotkeys: [mod(']')], run: () => ed('indent') },
    { id: 'editor:unindent-list', name: 'Unindent list item', icon: 'indent-decrease', editor: true, hotkeys: [mod('[')], run: () => ed('outdent') },
    { id: 'editor:fold-all', name: 'Fold all headings and lists', editor: true, run: () => ed('fold-all') },
    { id: 'editor:unfold-all', name: 'Unfold all headings and lists', editor: true, run: () => ed('unfold-all') },
    { id: 'editor:toggle-comment', name: 'Toggle comment', icon: 'message-square', editor: true, hotkeys: [mod('/')], run: () => ed('toggle-comment') },
    { id: 'editor:open-search', name: 'Search current file', icon: 'search', editor: true, hotkeys: [mod('F')], run: () => workspace.getActiveEditor()?.openFind(false) },
    { id: 'editor:open-search-replace', name: 'Search and replace in current file', icon: 'search', editor: true, hotkeys: [mod('H')], run: () => workspace.getActiveEditor()?.openFind(true) },
    { id: 'editor:insert-image', name: 'Insert image / attach file', icon: 'image-plus', editor: true, run: () => ed('insert-image') },
    { id: 'keesidian:insert-pdf', name: 'Insert PDF preview…', icon: 'file-type', editor: true, hotkeys: [mod('P', 'Alt')], run: () => {
      const note = currentFile(); const e = workspace.getActiveEditor(); if (!note || !e) return;
      openInsertPdfModal({ notePath: note, onInsert: (s) => workspace.getActiveEditor()?.insertAtCursor(s) });
    } },
    { id: 'editor:download-attachments', name: 'Download attachments for current file', icon: 'download', editor: true, run: () => { const f = currentFile(); if (f) void downloadAttachments(f); } },
    { id: 'editor:focus', name: 'Focus on editor', editor: true, run: () => workspace.getActiveEditor()?.focus() },
    { id: 'editor:undo', name: 'Undo', icon: 'undo-2', editor: true, run: () => workspace.getActiveEditor()?.undo() },
    { id: 'editor:redo', name: 'Redo', icon: 'redo-2', editor: true, run: () => workspace.getActiveEditor()?.redo() },
  ];
  for (const c of list) commands.register(c);
  void alt;
}
