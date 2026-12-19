# Keesidian server

Node >= 22, TypeScript (ESM), Express 5 + `ws` + chokidar. Notes are plain files in a vault directory; there are no accounts.

```
npm run build      # tsc -> dist/
npm start          # node dist/index.js
npm run dev        # tsx watch src/index.ts
npm test           # node:test via tsx (47 tests)
```

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | HTTP + WebSocket port (`0` = random, used by tests) |
| `VAULT_DIR` | `./vault` | The vault (Docker: `/data/vault`). Plain Markdown + attachments + `.obsidian/` |
| `DATA_DIR` | sibling `./data` of the vault | Private state: `journal.jsonl`, `state.json`, `tree.json`, `versions/`, `tmp/` (Docker: `/data/state`) |
| `STATIC_DIR` | unset | Built web app; served at `/` with SPA fallback (never for `/api/*`, `/ws`) |
| `MAX_UPLOAD_MB` | `512` | Per-file upload limit (max 4096) |
| `WATCH_POLLING` | off | `1` = poll instead of native fs events (network drives, some Docker-on-Windows mounts) |

On first start with an empty vault the server creates `Welcome.md`, `Kanban Example.md`, `attachments/keesidian-logo.svg` and `.obsidian/app.json`.
Shutdown (`SIGINT`/`SIGTERM`) closes sockets, the watcher and flushes journal state.

## API

Implements the contract in `docs/SPEC.md` (all paths are vault-relative, passed as `?path=`). Notes beyond the spec:

* **Path safety**: `..`, absolute paths, backslashes, NUL, drive letters, characters `<>:"|?*`, segments ending in space/dot, and hidden segments (`.obsidian`, `.trash`, `.git`...) are rejected (403/400) on every file endpoint; symlinks are never listed and a symlink resolving outside the vault is refused. `.obsidian` is only reachable through `/api/config`, `/api/themes`, `/api/snippets`.
* **Case-insensitive names**: creating `note.md` while `Note.md` exists -> `409`. Parent folders are mapped onto their existing case. Link resolution is case-insensitive.
* **`PUT /api/file`**: `{path, content, baseHash?}` + `X-Client-Id`. Hash = SHA-1 (hex) of the UTF-8 text. With a stale `baseHash` the server runs a diff-match-patch 3-way merge (`base -> mine` applied onto current). If the base snapshot is unknown, or hunks do not apply, last-writer-wins and the overwritten text is kept in history. Identical content is a no-op (no rev bump, no event). `GET /api/file` makes sure a snapshot of the version it returns exists, so any hash a client holds can serve as a merge base (the last ~20 versions per file are kept).
* **History**: `GET /api/history?path=` -> `[{hash,time,size}]` newest first (throttled to 1/min/file, max 50). `GET /api/history/version?path=&hash=` -> `{path,hash,time,size,content}`. `POST /api/history/restore {path,hash}` -> `PutResult`.
* **Move**: `POST /api/move {from,to,updateLinks=true}` -> `{moved:[{from,to}], updated:[paths]}`. For folders `moved` lists the folder and every descendant. Links are only rewritten when the written text no longer resolves unambiguously to the moved target; wiki links get the shortest unambiguous path (or the full path if they were written with one), markdown links keep relative (`./`, `../`) or vault-absolute style, and alias/`#heading`/`#^block` suffixes are preserved. Links inside code, math and `%%comments%%` are left alone.
* **Journal / rename semantics**: a file move journals one `rename` (`path`=new, `from`=old). A folder move journals a `rename` for the folder **and one for every descendant** (folders first, then files); clients should apply renames idempotently (ignore when `from` is already gone locally). Deleting a folder journals `delete` for each file, then `rmdir` for sub-folders deepest first and finally the folder. Creating a file in new folders journals `mkdir` for each created folder first. `GET /api/changes?since=N` returns `reset:true` when `N` is older than the retained journal (last 20k changes) or newer than the server's rev (data wiped / different server) -> client must re-sync with `/api/tree`. Changes made while the server was down are detected at startup via `tree.json` and journaled.
* **Index**: `GET /api/index` is cached per rev and honours `If-None-Match` (ETag = `"<serverId>-<rev>"`). Link `resolved` values use `LinkResolver` (`src/links.ts`), which clients mirror: an exact vault-path match wins; otherwise files whose path ends with the written name (extension `.md` implied), preferring same folder as the source, then fewest path segments, then alphabetical (case-insensitive). `./` and `../` are relative to the source folder. Aliases are not used for resolution (only for autocomplete / unlinked mentions). `[[#Heading]]` resolves to the note itself.
* **Search** (`GET /api/search?q=&limit=`): terms (AND), `"phrase"`, `-exclude`, `OR`, `( )` groups, `path:` `file:` `tag:#x` (nested tags match) `content:` `line:( )` `section:( )`, `/regex/flags` (`m` is implied so `^`/`$` match per line), `match-case:` `ignore-case:`, `[property:value]`, `[property]`, `[prop:a OR b]`. File-name hits are returned with empty `matches`. Invalid regex -> `400`.
* **Upload**: multipart field `file` (repeatable), `?dir=` target folder (created, journaled), `?name=` overrides the first file's name. Names are sanitised and de-duplicated case-insensitively (`image.png` -> `image 1.png`).
* **Raw**: `Range`/`206`/`416`, weak ETag + `If-None-Match` -> `304`, `Cache-Control: no-cache`, `X-Content-Type-Options: nosniff`; HTML/SVG are served with `Content-Security-Policy: sandbox`.
* **Config** `GET/PUT /api/config/:name` -> `.obsidian/<name>.json` (name `[a-z0-9-]+`). **Themes**: `GET /api/themes`, `GET /api/themes/:name/css` (`:name` = dir), `POST /api/themes/upload` (multipart `theme.css`, optional `manifest.json`, field `name`), `DELETE /api/themes/:name`, `GET /api/themes/community` (1 h cache, `[]` offline), `POST /api/themes/install {repo:"owner/name"}` (only `raw.githubusercontent.com`; tries `HEAD`, `master`, `main`; no manifest -> synthesised from the repo name). **Snippets**: `GET /api/snippets`, `GET /api/snippets/:name/css`, `PUT /api/snippets/:name {css}`, `DELETE`.
* Errors are `{"error": "..."}` with a proper status (400/403/404/409/413/415/416/502).

## WebSocket `/ws`

Server -> client: `hello {serverId,rev}`, `pong`, `change {rev,op,path,from?,hash?,mtime?,origin?}`, `config {name,rev}`, `themes`. Client -> server: `hello {clientId}`, `ping`. Server pings every 30 s and drops dead sockets. `origin` is the writer's `X-Client-Id` so it can ignore its own echo. Changes made directly on disk (chokidar, debounced with `awaitWriteFinish`) are indexed, journaled and broadcast without `origin`; the server's own writes are recognised by size+mtime and journaled exactly once. External edits of `.obsidian/*.json` emit `config`, of `.obsidian/themes|snippets/**` emit `themes`.

## Layout

`src/index.ts` bootstrap + shutdown - `config.ts` env - `core.ts` vault service (tree, mutations, watcher, search glue) - `vault.ts` path safety + atomic fs - `parser.ts` / `index-builder.ts` metadata index - `links.ts` resolver + link rewriting - `search.ts` - `journal.ts` - `merge.ts` (3-way merge + version store) - `themes.ts` - `routes/*.ts`, `app.ts`, `ws.ts` - `welcome.ts`.
All mutations run through one async mutex, writes are atomic (tmp file in the same folder + rename), deleted files go to `<vault>/.trash` (timestamp suffix on collision).
