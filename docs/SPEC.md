# Keesidian — Specification (source of truth for all builders)

Keesidian = a self-hosted, Obsidian-style knowledge base. Notes are plain Markdown files stored **server-side** in a vault directory. Clients: a web app (served by Docker) and an Android app (sideloaded APK, wraps the same web app and connects to the server). **No accounts, no auth.** Must feel like Obsidian: same look (default Obsidian dark theme), same CSS variables / DOM class names (so real Obsidian themes work), same link syntax, same shortcuts.

## Repo layout & ownership (do not edit files you don't own)

```
server/            Node 22 + TypeScript + Express + ws          (owner: SERVER agent)
web/               Vite + React 18 + TypeScript + CodeMirror 6   (see below)
  src/contract.ts  Shared types/interfaces — READ-ONLY for everyone except the integration agent
  src/main.tsx, App.tsx, store/**, api/**, sync/**, layout/**, explorer/**, modals/**, settings/**,
  src/themes/**, src/styles/**, src/lib/**, src/commands/**       (owner: CORE agent)
  src/editor/**    CodeMirror editor, reading view, markdown renderer, embeds, pdf     (owner: EDITOR agent)
  src/kanban/**, src/panels/**  kanban, backlinks, outline, tags, search, graph       (owner: PANELS agent)
android/           Kotlin Android app (WebView shell + bundled web)  (owner: ANDROID agent)
deploy/            Dockerfiles, nginx.conf                          (owner: integration step)
docker-compose.yml, README.md                                       (owner: integration step)
```

Dependencies are pre-installed (server/node_modules, web/node_modules). **Do not run `npm install` concurrently** — if you need a new package, run a single `npm i <pkg>` in your own package dir only (server agent in `server/`; web agents: prefer not to add any; if you must, run npm i in `web/` and keep it to one command).

Vault on disk: `$VAULT_DIR` (default `./vault`; Docker `/data/vault`). Server private state in `$DATA_DIR` (default sibling `./data`; Docker `/data/state`): journal, version snapshots. Obsidian config lives in the vault under `.obsidian/` (app.json, appearance.json, hotkeys.json, core-plugins.json, themes/<name>/{theme.css,manifest.json}, snippets/*.css) exactly like Obsidian so a vault can be copied to/from desktop Obsidian.

## HTTP API (server, prefix `/api`, CORS `*`, JSON unless noted)
All `path` values are vault-relative POSIX paths, no leading slash, passed URL-encoded in the query (`?path=`) — never trust them: reject `..`, absolute paths, and anything resolving outside the vault (403/400). Hidden dirs (`.trash`, `.git`, `.obsidian`) are excluded from the tree/search/index but `.obsidian` is reachable through the config/theme endpoints.

| Method & path | Body / query | Response |
|---|---|---|
| `GET /api/health` | | `{ok:true,name:"keesidian",version,rev}` |
| `GET /api/tree` | | `{rev, entries: Entry[]}` flat list of every file+folder (see contract.ts) |
| `GET /api/file?path=` | text files only (md, txt, css, json, canvas…; ≤ 20 MB) | `{path,content,hash,mtime,size}` 404 if missing |
| `PUT /api/file` | `{path,content,baseHash?}` + header `X-Client-Id` | creates parent dirs. If `baseHash` is given and differs from the current hash, server 3-way merges using a stored snapshot of `baseHash` (diff-match-patch: patch(base→mine) applied onto current). Returns `{path,hash,mtime,size,merged:boolean,content?}` (`content` only when merged, = final text). If base snapshot is unknown: last-writer-wins, but the overwritten text is snapshotted so nothing is lost. |
| `DELETE /api/file?path=` | | moves to `$VAULT/.trash/` (timestamp-suffixed on collision). `{ok:true}` |
| `POST /api/folder` | `{path}` | mkdir -p |
| `DELETE /api/folder?path=` | | move folder to `.trash` |
| `POST /api/move` | `{from,to,updateLinks?:boolean(default true)}` | file or folder rename/move; fails 409 if target exists. When `updateLinks`, rewrites `[[wikilinks]]`, `![[embeds]]` and `[md](links)` in other notes that pointed at moved/renamed files (preserving alias/heading/block suffix and respecting shortest-path link style). `{moved:[{from,to}],updated:string[]}` |
| `POST /api/upload` | multipart: field `file` (+ optional repeats), query `dir=` target folder, optional `name=` override | Saves binary into vault, de-duplicating names (`image.png` → `image 1.png`). `[{path,size,mime}]`. No size limit below 512 MB. |
| `GET /api/raw?path=` | | raw bytes, correct Content-Type, `Accept-Ranges`/Range support (PDF viewer needs it), ETag, `Cache-Control: no-cache` |
| `GET /api/index` | | Metadata index (Obsidian "metadataCache"): `{rev, notes:{[path]:NoteMeta}}`, see contract.ts. Built at startup, updated incrementally on change. Honors `If-None-Match`/ETag by rev. |
| `GET /api/search?q=&limit=` | Obsidian search syntax: terms (AND), `"phrase"`, `-exclude`, `OR`, `path:`, `file:`, `tag:#x`, `line:(a b)`, `section:`, `content:`, `/regex/`, `match-case:`, `ignore-case:`, `[property:value]` | `{results:[{path,score,matches:[{line,text,start,end}]}]}` file-name hits included |
| `GET /api/changes?since=REV` | | `{rev, reset:boolean, changes:Change[]}` — journal of changes after REV; `reset:true` if REV is older than the retained journal (client must full re-sync). Journal persisted in DATA_DIR. |
| `GET /api/history?path=` , `GET /api/history/version?path=&hash=` , `POST /api/history/restore` | | File version snapshots (taken on every PUT, throttled to ≥ 1 per minute per file, last 50 per file) |
| `GET/PUT /api/config/:name` | name ∈ app, appearance, hotkeys, core-plugins, workspace, daily-notes, templates, bookmarks, graph, … (`[a-z0-9-]+`) | `.obsidian/<name>.json` — GET returns `{}` if absent; PUT body = JSON object |
| `GET /api/themes` | | `[{name,dir,manifest:{name,version,minAppVersion,author,authorUrl},hasCss}]` from `.obsidian/themes/*` |
| `GET /api/themes/:name/css` | | text/css of theme.css |
| `POST /api/themes/upload` | multipart: files `theme.css` and `manifest.json` (optional; synthesized from name field if missing), field `name` | install to `.obsidian/themes/<name>/` |
| `DELETE /api/themes/:name` | | remove theme |
| `GET /api/themes/community` | | proxy (cache 1h) of `https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-css-themes.json`; `[]` on network failure |
| `POST /api/themes/install` | `{repo:"owner/name"}` | download `manifest.json` + `theme.css` from `https://raw.githubusercontent.com/<repo>/HEAD/` (fall back to `master`/`main`), install; only github.com repos, validate `owner/name` regex |
| `GET /api/snippets` | | `[{name}]` from `.obsidian/snippets/*.css` ; `GET /api/snippets/:name/css`; `PUT /api/snippets/:name` (`{css}`); `DELETE /api/snippets/:name` |

Errors: JSON `{error:string}` with proper status. All writes are atomic (write tmp + rename). Case-insensitive link resolution is done by clients/index, but the file system is case-sensitive.

### Realtime: WebSocket `/ws`
Server → client JSON: `{type:"hello",serverId,rev}`; `{type:"change",rev,op:"create"|"modify"|"delete"|"rename"|"mkdir"|"rmdir",path,from?,hash?,mtime?,origin?}` (`origin` = the `X-Client-Id` of the writer, so the writer can ignore its echo); `{type:"config",name,rev}`; `{type:"themes"}`.
Client → server: `{type:"hello",clientId}` and `{type:"ping"}` (reply `{type:"pong"}`).
The server watches the vault directory with chokidar (so files dropped in / edited on disk externally by other tools are picked up, indexed and broadcast). Ignore events caused by the server's own writes (compare hash) but still journal them once.

### Sync model (clients)
* Every change increments a global monotonic `rev` (persisted). Server journals changes.
* Client keeps an IndexedDB mirror: tree, file contents (opened/seen), per-file `baseHash` (hash of the last server version the client's copy derives from), and an **outbox** of pending operations (put/delete/move/mkdir/upload). Edits are applied locally first, debounced ~400 ms to `PUT` (immediately on blur/tab-hide). Works offline: the outbox replays in order on reconnect (exponential backoff, auto-reconnect WS, `GET /api/changes?since=lastRev` to catch up, full `/api/tree` re-sync on `reset`).
* A remote change to a file open and **unmodified** locally → replace buffer silently, preserving cursor/scroll. If the buffer has unsynced local edits → client sends its PUT with `baseHash`; server merges; client applies returned merged content (rebasing any newer local typing via diff-match-patch).
* UI shows sync status in the status bar: ✓ synced / ↻ syncing (n pending) / ⚠ offline (n pending).

## Markdown & Obsidian feature set (must all work)
* **Links**: `[[Note]]`, `[[Note|alias]]`, `[[Note#Heading]]`, `[[Note#^blockid]]`, `[[#Heading]]`, `[[folder/Note]]`, `[md](Note.md)`, `[md](<path with spaces.md>)`; shortest-unambiguous-path resolution, case-insensitive, `aliases:` frontmatter; unresolved links render dimmed and clicking creates the note. `[[` autocomplete (notes, headings after `#`, blocks after `^`, aliases). Hover page preview (Ctrl/Cmd+hover). Rename/move updates links server-side. Backlinks (linked + unlinked mentions), outgoing links, graph view (global + local, filters, forces, groups colors by folder/tag).
* **Embeds**: `![[Note]]` (+ `#Heading`, `#^block`) transclusion; `![[image.png|300]]` / `![[image.png|300x200]]` / `![alt|300](x.png)` sizing; images (png jpg jpeg gif svg webp avif bmp), audio, video, **PDF**.
* **Images**: paste from clipboard / drag-drop / "Insert image" (file picker, camera on mobile) → file is **uploaded and copied into the vault** (folder from app.json `attachmentFolderPath`, default `attachments`; app.json `newFileLocation`) and `![[name.png]]` inserted (or `![](path)` when `useMarkdownLinks`). Images render inline in live preview and reading view. Command "Download attachments for current file" fetches `http(s)` images into the vault and rewrites them.
* **PDF preview embed** (Keesidian extension — headline feature): `![[doc.pdf#page=5-7]]` (also `#page=3`, `#page=5-7&height=480`, and `![](doc.pdf#page=5-7)`). Renders **inside the note**, in both live preview and reading view, a small bordered scrollable window (default height 420 px, resizable via drag handle at the bottom, `height=` param) showing **only** pages 5–7 (pdf.js, lazy rendered canvases + selectable text layer, page counter, zoom −/+/fit-width, "open full PDF" button). A command **"Insert PDF preview…"** (palette + toolbar button) opens a modal: choose an existing vault PDF (fuzzy list) **or upload a PDF from the device** (copied into the vault attachments folder), enter start/end page (shows total pages, live thumbnail preview), → inserts the embed syntax at the cursor. Clicking the embed's gear/pencil re-opens the modal to edit the range. Plain `![[doc.pdf]]` shows the whole document; opening a `.pdf` from the explorer shows a full PDF viewer tab.
* **Highlighting is standard**: `==highlight==` rendered as `<mark class="cm-highlight">` (live preview, reading view); toolbar/selection-popup button, command "Toggle highlight" (Ctrl/Cmd+Shift+H); also `<mark style="background:…">` allowed; color-picker variants (yellow default, red, green, blue, purple) stored as `==text==` for default and `<mark class="kh-green">…</mark>` for others.
* **Kanban boards are standard**: obsidian-kanban–compatible file format (below). "New kanban board" in the file menu / ribbon / palette / `+` menu; files with frontmatter `kanban-plugin: board` open in the Kanban view (toggle to Markdown source via view menu). Drag & drop cards between and within lanes, reorder lanes, add/edit/delete/archive cards and lanes, check cards complete, due dates (`@{2025-01-31}`), tags, `[[links]]` inside cards clickable, lane-complete marker, collapse lane, card context menu, touch-friendly drag (pointer events, long-press on mobile).
* Standard Markdown + GFM: headings, lists, task lists (clickable `- [ ]`), tables, footnotes, code fences with syntax highlight (highlight.js), blockquote, hr, `%%comments%%`, `$inline$`/`$$block$$` math (KaTeX), ```` ```mermaid ````, callouts `> [!note] Title` (+ foldable `-`/`+`, all Obsidian callout types & icons), frontmatter **Properties** UI (text, list, number, checkbox, date, tags) with source toggle, `#tags` and nested `#a/b`, block ids `^id`, inline HTML basics, `---` frontmatter, wiki footnotes `^[inline]`.
* **Editor**: CodeMirror 6. Three modes like Obsidian: **Live Preview** (default; markup hidden except on the active line/selection, widgets for embeds/images/pdf/callouts/tables/math), **Source mode**, **Reading view**; toggle with Ctrl/Cmd+E (Reading↔editing) and palette command; Vim/Emacs not required. Line numbers option, spellcheck, readable line width (`--file-line-width`), fold headings/lists, indent with Tab, smart list continuation, auto-pair brackets, `[[` autocomplete, `#tag` autocomplete, slash command menu (`/`) optional, find/replace in note (Ctrl+F / Ctrl+H).
* **Workspace** (CORE agent): left ribbon (new note, quick switcher, graph, command palette, new kanban, settings), left sidebar (File explorer with create/rename/delete/drag-move/context menu/sort/collapse-all/reveal active, Search, Bookmarks, Tags), right sidebar (Backlinks, Outgoing links, Outline, Tags, Properties), tabs, **split panes** (right/down), pop-out not needed, drag tabs, pinned tabs, tab context menu, back/forward navigation, status bar (word/char count, backlinks count, sync status), file title/inline title with rename, breadcrumb path in view-header, quick switcher (Ctrl+O, create if not exist), command palette (Ctrl+P), global search (Ctrl+Shift+F), daily notes (command + ribbon; app/daily-notes.json folder/format/template), templates (insert template, `{{date}}` `{{time}}` `{{title}}`), starred bookmarks, hotkeys (defaults = Obsidian's; editable in settings; persisted to `.obsidian/hotkeys.json`), settings modal with the same sections as Obsidian (Editor, Files & links, Appearance, Hotkeys, Core plugins subset, About), workspace layout persisted to `.obsidian/workspace.json` **and** per-device localStorage (layout is per device; open tabs persist across reload).
* **Mobile** (Android + phone browsers): responsive; `body.is-mobile` when narrow/touch (width < 768 or touch pointer + coarse). Sidebars become slide-over drawers, bottom mobile toolbar (undo, redo, bold, italic, highlight, link, image, checkbox, indent/outdent, heading), 44 px touch targets, no hover-only affordances, safe-area insets, back gesture handled, virtual-keyboard aware.

## Obsidian theme compatibility (critical; CORE agent owns the style system, all agents must comply)
Real community themes (Minimal, Things, AnuPpuccin, Primary, Blue Topaz, Catppuccin, Sanctum, Atom…) are plain CSS targeting Obsidian's DOM + CSS custom properties. Therefore **every UI element must use Obsidian's class names and CSS variables**, not bespoke ones. Bespoke styling is allowed only via extra classes prefixed `k-`, and must itself be expressed with Obsidian variables so themes recolor it.

Required document structure (names exactly as in Obsidian):
```
body.theme-dark|theme-light  (+ .is-mobile / .is-phone, .mod-windows? (omit), .is-translucent no)
  .app-container
    .titlebar? (omit) 
    .horizontal-main-container
      .workspace
        .workspace-ribbon.side-dock-ribbon.mod-left  > .side-dock-actions > .side-dock-ribbon-action.clickable-icon
        .workspace-split.mod-horizontal.mod-left-split  (.is-collapsed when hidden) > .workspace-tabs > .workspace-tab-header-container > .workspace-tab-header-container-inner > .workspace-tab-header(.is-active) > .workspace-tab-header-inner > .workspace-tab-header-inner-icon / -title ; then .workspace-tab-container > .workspace-leaf > .workspace-leaf-content[data-type="file-explorer"] > .nav-header + .nav-files-container > .tree-item.nav-folder/.nav-file > .tree-item-self.nav-folder-title/.nav-file-title (.is-active) > .tree-item-inner.nav-file-title-content; .tree-item-children.nav-folder-children
        .workspace-split.mod-vertical.mod-root > .workspace-tabs.mod-active > … > .workspace-leaf-content[data-type="markdown"] > .view-header > (.view-header-nav-buttons, .view-header-title-container > .view-header-title-parent/.view-header-title, .view-actions > .clickable-icon.view-action) + .view-content > .markdown-source-view.cm-s-obsidian.mod-cm6.is-live-preview > .cm-editor … | .markdown-reading-view > .markdown-preview-view.markdown-rendered > .markdown-preview-sizer > .inline-title + rendered content
        .workspace-split.mod-horizontal.mod-right-split
    .status-bar > .status-bar-item
  .modal-container > .modal-bg + .modal(.mod-settings / .mod-community-theme) > .modal-close-button + .modal-title + .modal-content ; prompts: .prompt > .prompt-input-container > input.prompt-input ; .prompt-results > .suggestion-item(.is-selected) ; .suggestion-container
  .menu > .menu-item(.is-label?) > .menu-item-icon + .menu-item-title ; .menu-separator
  .setting-item > .setting-item-info(.setting-item-name,.setting-item-description) + .setting-item-control ; .checkbox-container(.is-enabled) ; .vertical-tab-header / .vertical-tab-nav-item(.is-active) / .vertical-tab-content-container
  buttons: button, button.mod-cta, button.mod-warning ; inputs/selects/textarea native; .clickable-icon ; .tag ; a.internal-link(.is-unresolved) ; a.external-link ; .callout[data-callout=…] > .callout-title > .callout-icon + .callout-title-inner + .callout-fold ; .callout-content ; .task-list-item ; .HyperMD-header-1 .cm-header-1 .cm-formatting .cm-hmd-internal-link .cm-link .cm-strong .cm-em .cm-highlight .cm-inline-code .HyperMD-list-line .HyperMD-task-line .HyperMD-codeblock .HyperMD-quote
  .graph-view / .search-input-container / .search-result-container .tree-item.search-result > .search-result-file-title + .search-result-file-matches > .search-result-file-match ; .backlink-pane ; .outline … .tree-item ; .tag-container .tree-item (tag pane) ; .metadata-container .metadata-properties .metadata-property
```
`body` carries `theme-dark` or `theme-light`, `--font-text-size`, `--accent-h/-s/-l`, etc. like Obsidian.

CSS variables: the CORE agent ships `src/styles/obsidian-base.css` defining the **complete default Obsidian variable set for both `.theme-dark` and `.theme-light`** (colors `--color-base-00…100`, `--color-red/orange/yellow/green/cyan/blue/purple/pink` + `-rgb`, `--background-primary(-alt)`, `--background-secondary(-alt)`, `--background-modifier-border/-hover/-active-hover/-form-field/-cover/-error/-success/-message`, `--text-normal/muted/faint/on-accent/error/warning/success/accent/accent-hover/selection/highlight-bg`, `--interactive-normal/-hover/-accent/-accent-hover`, `--font-text-theme/--font-interface-theme/--font-monospace-theme`, `--font-text-size`, `--font-ui-smaller/small/medium/large`, `--line-height-normal/tight`, `--file-line-width`, `--file-margins`, `--h1-size…--h6-size`, `--h1-weight`, `--h1-color`…, `--bold-weight/color`, `--italic-color`, `--link-color/-hover/-unresolved/-external`, `--tag-*`, `--code-*`, `--blockquote-*`, `--hr-*`, `--list-indent`, `--checkbox-*`, `--icon-size/-xs/-s/-m/-l`, `--icon-stroke`, `--size-2-1…--size-4-18` spacing, `--radius-s/m/l/xl`, `--shadow-s/l`, `--ribbon-width`, `--header-height`, `--tab-*`, `--nav-item-*`, `--nav-collapse-icon-color`, `--status-bar-*`, `--input-*`, `--modal-*`, `--prompt-*`, `--callout-*` (+ per-type colors), `--graph-*`, `--canvas-*`…). Obsidian's actual default values are used (e.g. dark `--color-base-00:#1e1e1e;--color-base-10:#242424;--color-base-20:#262626;--color-base-25:#2a2a2a;--color-base-30:#363636;--color-base-35:#3f3f3f;--color-base-40:#555;--color-base-50:#666;--color-base-60:#999;--color-base-70:#bababa;--color-base-100:#dadada`, accent hsl(254,80%,68%)).

Theme loading (CORE): Appearance settings → pick theme (list from `/api/themes`, "Browse community themes" modal using `/api/themes/community` + `/api/themes/install`, "Upload theme.css" button), toggle CSS snippets, base color scheme (dark/light/system), accent color, base font size, interface/text/monospace font, readable line length. Active theme CSS is injected as `<style id="obsidian-theme">` **after** the base CSS and snippets after that; selection persisted in `.obsidian/appearance.json` (`{theme:"moonstone"|"system"...,cssTheme:"Minimal",enabledCssSnippets:[…],accentColor,baseFontSize,…}`) exactly as Obsidian names the keys, so appearance syncs between all devices/clients. Themes' `@import`/`@font-face` urls must work (CSS is served same-origin text). Theme-defined variants via `.theme-dark`/`.theme-light` and Style Settings-style `body.css-settings-manager` classes must not be fought by our CSS: our base CSS uses only variables with low specificity (single class or element selectors, no `!important`, no inline colors).

## Visual design
Pixel-faithful to Obsidian's default theme (dark default): ribbon 44px, tabs rounded, `Inter`-like system UI font stack (`-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, …`), Lucide icons (`lucide-react`) at 18px stroke 1.75. Include an app icon/logo (purple gem/crystal glyph) — vector, shared in `web/public/` (CORE agent creates `favicon.svg`, `icon-512.svg`).

## Config defaults (app.json)
`{ "attachmentFolderPath":"attachments","newFileLocation":"root","useMarkdownLinks":false,"alwaysUpdateLinks":true,"defaultViewMode":"source","livePreview":true,"readableLineLength":true,"showLineNumber":false,"spellcheck":true,"showFrontmatter":true,"foldHeading":true,"foldIndent":true,"tabSize":4,"useTab":true,"strictLineBreaks":false }`.

## Kanban file format (obsidian-kanban compatible; PANELS agent owns parse/serialize in `web/src/kanban/format.ts`)
```
---

kanban-plugin: board

---

## Todo

- [ ] Write spec #tag @{2026-01-31}
- [ ] Another card with [[Link]]

## Doing

- [ ] Card

## Done

- [x] Finished card

%% kanban:settings
```
{"kanban-plugin":"board"}
```
%%
```
Lanes = `## ` headings; cards = top-level list items (checkbox optional; `- [x]` = complete); multi-line card bodies are indented continuation lines; an `***` / `## Archive` lane section holds archived cards (as in the plugin: `***\n\n## Archive\n`). Round-trip must be lossless for unknown content (preserve the settings footer verbatim).

## Server NFRs
Node ≥ 22 ESM TS. Env: `PORT` (8787), `VAULT_DIR`, `DATA_DIR`, `STATIC_DIR` (optional, serve built web at `/`, SPA fallback), `MAX_UPLOAD_MB`. On first start with an empty vault create `Welcome.md` (rich demo of every feature: links, highlight, callout, kanban link, pdf embed syntax, image) and a `Kanban Example.md` board. Graceful shutdown. Case-insensitive name collision handling. Unit tests with `node:test` (+ `tsx`) for path-safety, merge, link-update, search, index parsing. Handles 10k-note vaults (index in memory, incremental updates).
