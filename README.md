# Keesidian
Self-hosted, Obsidian-style notes: Markdown vault stored on the server, web app + Android app, no accounts.

## Run
    docker compose up -d --build     # then open http://localhost:8080
Notes live in `./vault` (plain Markdown, Obsidian-compatible incl. `.obsidian/themes`). **No authentication** - run on a trusted network/VPN.

## Android
Sideload `dist/Keesidian.apk`, enter `http://<server-ip>:8080` on first launch. Rebuild: `android/build-apk.sh`
(if Gradle fails with "Unable to delete R.jar" on Windows, an IDE language server is locking `android/app/build`; build from a copy).

## Special syntax
- PDF preview: `![[file.pdf#page=5-7]]` (optional `&height=480`), insert via command "Insert PDF preview…"
- Highlight: `==text==` (Ctrl+Shift+H); Kanban: obsidian-kanban format, command "New kanban board"
- Themes: Settings → Appearance → install community themes or upload theme.css
