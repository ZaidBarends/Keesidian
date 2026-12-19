// Content created on the very first start with an empty vault.
export const WELCOME_MD = `---
aliases: [Start here, Home]
tags: [welcome, keesidian]
---
# Welcome to Keesidian

Keesidian is a self-hosted, Obsidian-style knowledge base. Your notes are plain Markdown files stored on the server in your vault, and every device that opens this app stays in sync - no accounts needed.

![[keesidian-logo.svg|96]]

## Linking notes

Create links with double brackets: [[Kanban Example]], an alias like [[Kanban Example|my board]], a heading link like [[Welcome#Highlighting]] or a block link like [[Welcome#^demo-block]].
Links to notes that do not exist yet, for example [[My first note]], are shown dimmed - click one to create it. Add \`aliases:\` to the properties of a note to give it more names.

This paragraph carries a block id so you can link straight to it. ^demo-block

## Highlighting

Use ==double equals signs== to highlight text, or press **Ctrl/Cmd+Shift+H** on a selection. Other colours: <mark class="kh-green">green</mark>, <mark class="kh-blue">blue</mark>, <mark class="kh-red">red</mark>.

## Formatting and tasks

**Bold**, *italic*, ~~strikethrough~~, \`inline code\` and #tags (also nested like #project/ideas) all work.

- [x] Install Keesidian
- [ ] Create your first note
- [ ] Try the [[Kanban Example|Kanban board]]
- [ ] Explore the [[Mindmap Example.canvas|mindmap]] (select a card, press Tab to add a child)

> [!tip] Callouts
> Callouts use the same syntax as Obsidian: \`> [!note]\`, \`> [!warning]\`, \`> [!tip]-\` for folded ones...

> [!info]- A folded callout
> Click the title to expand it.

| Feature | Status |
| --- | --- |
| Wikilinks and embeds | done |
| Kanban boards | done |
| Mindmaps and canvases | done |
| PDF previews | done |

Math works too: $e^{i\\pi} + 1 = 0$

\`\`\`mermaid
graph LR
  A[Write] --> B[Link] --> C[Sync]
\`\`\`

## Mindmaps and canvases

Use the ribbon button or the command **New mindmap** (Ctrl/Cmd+Alt+M) to create a freeform \`.canvas\` file (Obsidian JSON Canvas format). Open [[Mindmap Example.canvas]] to try it: **Tab** adds a child card, **Enter** a sibling, drag from a card's side dots to connect cards, and **Canvas: auto-layout** tidies a branch. Cards can hold Markdown, notes from your vault, images, PDFs, web links and groups.

## Images and PDFs

Paste or drop an image into a note and it is copied into the vault's attachments folder, then embedded as \`![[image.png]]\`. Resize with \`![[image.png|300]]\`.

Embed just a few pages of a PDF in a scrollable window inside the note:

\`\`\`
![[document.pdf#page=5-7]]
![[document.pdf#page=3]]
![[document.pdf#page=5-7&height=480]]
\`\`\`

See [[PDF and image demo]] for a working example.

Use the command **Insert PDF preview...** to pick a PDF (or upload one) and choose the page range.

## Themes

Open **Settings > Appearance** to install community themes from the Obsidian catalogue or upload your own \`theme.css\`. CSS snippets are supported as well.
`;

export const KANBAN_MD = `---

kanban-plugin: board

---

## Todo

- [ ] Write the project spec #planning @{2026-12-31}
- [ ] Collect ideas in [[Welcome]]
- [ ] Try dragging this card to another lane

## Doing

- [ ] Explore Keesidian

## Done

- [x] Install Keesidian

%% kanban:settings
\`\`\`
{"kanban-plugin":"board"}
\`\`\`
%%
`;

export const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#a78bfa"/><stop offset="1" stop-color="#6d28d9"/>
    </linearGradient>
  </defs>
  <path d="M64 8 108 40 92 112H36L20 40Z" fill="url(#g)"/>
  <path d="M64 8 76 52 108 40ZM64 8 52 52 20 40Z" fill="#c4b5fd" opacity=".55"/>
  <path d="M52 52h24l16 60H36Z" fill="#4c1d95" opacity=".35"/>
</svg>
`;

export const DEFAULT_APP_JSON = {
  attachmentFolderPath: 'attachments', newFileLocation: 'root', useMarkdownLinks: false, alwaysUpdateLinks: true,
  defaultViewMode: 'source', livePreview: true, readableLineLength: true, showLineNumber: false, spellcheck: true,
  showFrontmatter: true, foldHeading: true, foldIndent: true, tabSize: 4, useTab: true, strictLineBreaks: false,
};

export const MINDMAP_CANVAS = `{
\t"nodes":[
\t\t{"id":"a0b1c2d3e4f50001","type":"text","x":-130,"y":-35,"width":260,"height":70,"text":"# Keesidian mindmap\\nSelect me and press **Tab**","color":"6"},
\t\t{"id":"a0b1c2d3e4f50002","type":"text","x":220,"y":-210,"width":240,"height":60,"text":"Cards hold **Markdown**","color":"6"},
\t\t{"id":"a0b1c2d3e4f50003","type":"text","x":220,"y":-90,"width":240,"height":60,"text":"Drag the side dots to connect","color":"6"},
\t\t{"id":"a0b1c2d3e4f50004","type":"text","x":220,"y":30,"width":240,"height":60,"text":"Shortcuts","color":"4"},
\t\t{"id":"a0b1c2d3e4f50005","type":"file","x":220,"y":150,"width":300,"height":200,"file":"Welcome.md","color":"5"},
\t\t{"id":"a0b1c2d3e4f50006","type":"text","x":590,"y":-10,"width":260,"height":60,"text":"Tab: add child","color":"4"},
\t\t{"id":"a0b1c2d3e4f50007","type":"text","x":590,"y":70,"width":260,"height":60,"text":"Enter: add sibling","color":"4"},
\t\t{"id":"a0b1c2d3e4f50008","type":"text","x":590,"y":150,"width":260,"height":60,"text":"Arrow keys: move between cards","color":"4"}
\t],
\t"edges":[
\t\t{"id":"b0b1c2d3e4f50001","fromNode":"a0b1c2d3e4f50001","fromSide":"right","fromEnd":"none","toNode":"a0b1c2d3e4f50002","toSide":"left","toEnd":"none","color":"6"},
\t\t{"id":"b0b1c2d3e4f50002","fromNode":"a0b1c2d3e4f50001","fromSide":"right","fromEnd":"none","toNode":"a0b1c2d3e4f50003","toSide":"left","toEnd":"none","color":"6"},
\t\t{"id":"b0b1c2d3e4f50003","fromNode":"a0b1c2d3e4f50001","fromSide":"right","fromEnd":"none","toNode":"a0b1c2d3e4f50004","toSide":"left","toEnd":"none","color":"6"},
\t\t{"id":"b0b1c2d3e4f50004","fromNode":"a0b1c2d3e4f50001","fromSide":"right","fromEnd":"none","toNode":"a0b1c2d3e4f50005","toSide":"left","toEnd":"none","color":"6","label":"embeds notes"},
\t\t{"id":"b0b1c2d3e4f50005","fromNode":"a0b1c2d3e4f50004","fromSide":"right","fromEnd":"none","toNode":"a0b1c2d3e4f50006","toSide":"left","toEnd":"none","color":"4"},
\t\t{"id":"b0b1c2d3e4f50006","fromNode":"a0b1c2d3e4f50004","fromSide":"right","fromEnd":"none","toNode":"a0b1c2d3e4f50007","toSide":"left","toEnd":"none","color":"4"},
\t\t{"id":"b0b1c2d3e4f50007","fromNode":"a0b1c2d3e4f50004","fromSide":"right","fromEnd":"none","toNode":"a0b1c2d3e4f50008","toSide":"left","toEnd":"none","color":"4"}
\t]
}`;
