// Shared contract between SERVER, CORE, EDITOR and PANELS agents. READ-ONLY (integration agent may amend).
// Server mirrors these shapes in server/src/types.ts.
import type { ComponentType } from 'react';

/* ------------------------------ wire types ------------------------------ */
export interface Entry { path: string; type: 'file' | 'folder'; size: number; mtime: number; }
export interface Pos { line: number; col: number; }               // 0-based line
export interface LinkRef {
  raw: string;            // text between [[ ]] or the md link target, e.g. "Note#Heading|alias"
  target: string;         // link path part, e.g. "Note" ("" for [[#Heading]])
  subpath?: string;       // "#Heading" | "#^block"  (with leading #)
  display?: string;       // alias / md text
  resolved: string | null;// resolved vault path or null when unresolved
  embed: boolean;         // ![[ ]] / ![]()
  line: number;           // 0-based
  col: number;
  kind: 'wiki' | 'md';
}
export interface HeadingRef { level: number; heading: string; line: number; }
export interface NoteMeta {
  path: string; mtime: number; size: number;
  links: LinkRef[];                     // non-embed + embed, in document order
  tags: { tag: string; line: number }[];// "#a/b" (with #), includes frontmatter tags
  headings: HeadingRef[];
  blocks: { id: string; line: number }[]; // ^block-ids
  frontmatter: Record<string, unknown> | null;
  aliases: string[];
  tasks: { line: number; done: boolean; text: string }[];
  words: number;
}
export interface IndexResponse { rev: number; notes: Record<string, NoteMeta>; }
export interface SearchMatch { line: number; text: string; start: number; end: number; }
export interface SearchResult { path: string; score: number; matches: SearchMatch[]; }
export type ChangeOp = 'create' | 'modify' | 'delete' | 'rename' | 'mkdir' | 'rmdir';
export interface Change { rev: number; op: ChangeOp; path: string; from?: string; hash?: string; mtime?: number; origin?: string; }
export interface FileData { path: string; content: string; hash: string; mtime: number; size: number; }
export interface PutResult { path: string; hash: string; mtime: number; size: number; merged: boolean; content?: string; }
export interface ThemeInfo { name: string; dir: string; manifest: { name: string; version?: string; minAppVersion?: string; author?: string; authorUrl?: string }; hasCss: boolean; }
export interface CommunityTheme { name: string; author: string; repo: string; screenshot: string; modes: ('dark' | 'light')[]; }

/** app.json / appearance.json (Obsidian key names) */
export interface AppConfig {
  attachmentFolderPath: string; newFileLocation: 'root' | 'current' | 'folder'; newFileFolderPath?: string;
  useMarkdownLinks: boolean; alwaysUpdateLinks: boolean; defaultViewMode: 'source' | 'preview'; livePreview: boolean;
  readableLineLength: boolean; showLineNumber: boolean; spellcheck: boolean; showFrontmatter: boolean;
  foldHeading: boolean; foldIndent: boolean; tabSize: number; useTab: boolean; strictLineBreaks: boolean;
  [k: string]: unknown;
}
export interface AppearanceConfig {
  theme?: 'obsidian' | 'moonstone' | 'system';   // base color scheme: obsidian=dark, moonstone=light, system
  cssTheme?: string;                              // installed community theme dir name, '' = default
  enabledCssSnippets?: string[];
  accentColor?: string;                           // '#rrggbb' or ''
  baseFontSize?: number; baseFontSizeAction?: boolean;
  interfaceFontFamily?: string; textFontFamily?: string; monospaceFontFamily?: string;
  translucency?: boolean; showViewHeader?: boolean; showRibbon?: boolean;
  [k: string]: unknown;
}

/* --------------------- services the CORE agent provides ------------------ */
/** Implemented in web/src/store/vault.ts and exported as `vault` (a singleton) + `useVault` zustand-style hook. */
export interface VaultService {
  /** flat sorted list of all files+folders, live-updated */
  readonly entries: Entry[];
  /** metadata index, live-updated (debounced after changes) */
  readonly index: Record<string, NoteMeta>;
  readonly config: AppConfig;
  /** Obsidian-style link resolution. `from` = path of the note containing the link. Returns vault path or null. */
  resolveLink(linkTarget: string, from: string): string | null;
  /** all notes (md) sorted by name; used for autocomplete */
  listNotes(): { path: string; basename: string; aliases: string[] }[];
  /** backlinks: notes that link to `path` */
  backlinksOf(path: string): { from: string; links: LinkRef[] }[];
  /** read text file (local mirror first, then network) */
  read(path: string): Promise<string>;
  /** write text file (offline-safe; goes through outbox). Resolves when queued locally. */
  write(path: string, content: string): Promise<void>;
  create(path: string, content?: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** upload binary into vault dir; returns final vault path (de-duplicated). Used for images/pdfs. Works offline via outbox (returns provisional path). */
  upload(file: File | Blob, opts?: { dir?: string; name?: string }): Promise<string>;
  /** attachment destination dir for a note, honoring app.json attachmentFolderPath */
  attachmentDirFor(notePath: string): string;
  /** URL usable in <img>, <video>, <audio>, <iframe>, pdf.js for a vault file (absolute, honors configured server base) */
  rawUrl(path: string): string;
  /** fetch metadata or blob with correct base URL (use instead of bare fetch('/api/…')) */
  apiFetch(path: string, init?: RequestInit): Promise<Response>;
  search(q: string, limit?: number): Promise<SearchResult[]>;
  /** subscribe to remote+local change notifications; returns unsubscribe */
  onChange(cb: (c: Pick<Change, 'op' | 'path' | 'from'> & { local: boolean }) => void): () => void;
}

/** Workspace actions (implemented by CORE in web/src/layout/workspace.ts, exported `workspace`). */
export interface WorkspaceService {
  /** open a file in the active tab (or new tab / split). `subpath` e.g. "#Heading" or "#^block" scrolls there */
  openFile(path: string, opts?: { newTab?: boolean; split?: 'right' | 'down'; subpath?: string; line?: number; focus?: boolean }): void;
  /** open a link as written in a note (resolves, creates if unresolved & createIfMissing) */
  openLink(link: string, from: string, opts?: { newTab?: boolean; split?: 'right' | 'down'; createIfMissing?: boolean }): void;
  activeFilePath(): string | null;
  /** the editor registers itself so commands (bold, highlight, insert pdf…) act on it */
  registerEditor(path: string, ctl: EditorController | null): void;
  getActiveEditor(): EditorController | null;
  /** show a modal/prompt/menu/notice */
  notice(msg: string, ms?: number): void;
  openModal(render: (close: () => void) => JSX.Element, opts?: { className?: string; title?: string }): void;
  showMenu(items: MenuItem[], at: { x: number; y: number }): void;
  /** hover page-preview popover for a link/path */
  showPreview(path: string, anchor: HTMLElement, subpath?: string): void;
}
export interface MenuItem { title: string; icon?: string; onClick?: () => void; disabled?: boolean; separator?: boolean; danger?: boolean; checked?: boolean; submenu?: MenuItem[]; }

/* ------------------------ components the EDITOR agent provides ----------- */
export type EditorMode = 'live' | 'source' | 'reading';
export interface EditorController {
  getValue(): string;
  setValue(v: string): void;               // replace whole doc keeping cursor/scroll best-effort (used for remote updates)
  focus(): void;
  scrollToSubpath(subpath: string): void;   // "#Heading" | "#^block"
  scrollToLine(line: number): void;
  /** formatting + commands (also bound to palette) */
  exec(cmd: EditorCommand, arg?: unknown): void;
  insertAtCursor(text: string): void;
  getSelection(): string;
  undo(): void; redo(): void;
  setMode(m: EditorMode): void; getMode(): EditorMode;
  openFind(replace?: boolean): void;
}
export type EditorCommand =
  | 'bold' | 'italic' | 'strikethrough' | 'highlight' | 'highlight-color' | 'code' | 'link' | 'wikilink' | 'tag'
  | 'heading' | 'bullet' | 'numbered' | 'task' | 'quote' | 'codeblock' | 'hr' | 'table' | 'callout'
  | 'indent' | 'outdent' | 'toggle-task-done' | 'insert-image' | 'insert-pdf' | 'insert-template-text'
  | 'fold-all' | 'unfold-all' | 'toggle-comment';

/** Main markdown file view: the EDITOR agent default-exports this from web/src/editor/MarkdownView.tsx.
 *  CORE mounts it inside .workspace-leaf-content[data-type=markdown]'s .view-content. It owns CodeMirror + reading view +
 *  properties panel + inline title. It reads/writes through `vault` and registers via `workspace.registerEditor`. */
export interface MarkdownViewProps {
  path: string;
  mode: EditorMode;
  onModeChange(m: EditorMode): void;
  /** scroll target on open ('#Heading', '#^id') */
  initialSubpath?: string;
  initialLine?: number;
  /** true when this leaf is the active one (focus handling) */
  active: boolean;
  /** called when document dirty/clean or word count changes (status bar) */
  onStats?(s: { words: number; chars: number; selectionChars?: number }): void;
}
export type MarkdownViewComponent = ComponentType<MarkdownViewProps>;

/** Embeddable renderer used by hover preview + any panel to render markdown read-only. EDITOR exports from web/src/editor/ReadingView.tsx */
export interface ReadingViewProps { path: string; content?: string; subpath?: string; embedDepth?: number; className?: string; }
export type ReadingViewComponent = ComponentType<ReadingViewProps>;

/** PDF components the EDITOR agent exports from web/src/editor/pdf/ : PdfEmbed ({path,pages?:[start,end],height?}) and PdfViewerView ({path}) full-tab viewer,
 *  and `openInsertPdfModal(opts:{notePath:string; initial?:{path:string;start:number;end:number}; onInsert:(syntax:string)=>void})` in web/src/editor/pdf/insertPdfModal.tsx */

/* ------------------------ components the PANELS agent provides ----------- */
/** Each default-exported from its file; CORE places them in `.workspace-leaf-content[data-type=…]`. All take `{}` and read stores directly. */
export type PanelComponent = ComponentType<{ activePath: string | null }>;
// web/src/panels/BacklinksPanel.tsx  (data-type "backlink")     — linked + unlinked mentions, collapse, "show more context"
// web/src/panels/OutgoingLinksPanel.tsx (data-type "outgoing-link")
// web/src/panels/OutlinePanel.tsx    (data-type "outline")      — headings tree for activePath, click scrolls via workspace.getActiveEditor().scrollToSubpath
// web/src/panels/TagsPanel.tsx       (data-type "tag")          — tag tree with counts; click → opens search `tag:#x`
// web/src/panels/SearchPanel.tsx     (data-type "search")       — Obsidian search UI (query input, options, collapsible results with context lines, replace not required)
// web/src/panels/BookmarksPanel.tsx  (data-type "bookmarks")    — reads/writes config 'bookmarks'
// web/src/panels/PropertiesPanel.tsx (data-type "file-properties") — frontmatter of active note
// web/src/panels/GraphView.tsx       (data-type "graph")        — props {local?:boolean; activePath}. Canvas-based, d3-force, pan/zoom/drag, filters, groups, search, local depth slider, click opens note
// web/src/kanban/KanbanView.tsx      (data-type "kanban")       — props {path:string}. Default export. Reads/writes via vault, live-updates on remote change.
// web/src/kanban/format.ts           — export isKanban(content:string):boolean; parseBoard(md):Board; serializeBoard(board):string; newBoardTemplate(lanes?:string[]):string
// web/src/panels/searchStore.ts      — export `searchUi` { open(query:string): void } used by Tags panel + commands to open Search panel with a query (CORE wires `searchUi.open` handler via `searchUi.setHandler(fn)`; PANELS defines both)

export {};
