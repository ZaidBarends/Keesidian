// Run from web/: ../server/node_modules/.bin/tsx src/panels/graphModel.test.ts
import { buildGraph, compileQuery, DEFAULT_GRAPH_SETTINGS, mergeSettings, type GNode } from './graphModel';
import type { NoteMeta, LinkRef, Entry } from '../contract';
declare const process: { exit(code: number): never };
let failed = 0;
const eq = (a: unknown, b: unknown, n: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) { failed++; console.error('FAIL', n, JSON.stringify(a), '!=', JSON.stringify(b)); } else console.log('ok  ', n); };

const link = (target: string, resolved: string | null): LinkRef => ({ raw: target, target, resolved, embed: false, line: 0, col: 0, kind: 'wiki' });
const note = (path: string, links: LinkRef[], tags: string[] = []): NoteMeta => ({ path, mtime: 1, size: 1, links, tags: tags.map(t => ({ tag: t, line: 0 })), headings: [], blocks: [], frontmatter: null, aliases: [], tasks: [], words: 1 });
const index: Record<string, NoteMeta> = {
  'A.md': note('A.md', [link('B', 'B.md'), link('Nope', null), link('pic.png', 'pic.png')], ['#x']),
  'B.md': note('B.md', [link('C', 'folder/C.md')], ['#x/y']),
  'folder/C.md': note('folder/C.md', []),
  'D.md': note('D.md', []),
};
const entries: Entry[] = [{ path: 'pic.png', type: 'file', size: 1, mtime: 1 }];
const ids = (g: { nodes: GNode[] }) => g.nodes.map(n => n.id).sort();

let g = buildGraph(index, entries, DEFAULT_GRAPH_SETTINGS);
eq(ids(g), ['A.md', 'B.md', 'D.md', 'folder/C.md', 'unresolved:nope'], 'default nodes');
eq(g.links.length, 3, 'default links');
g = buildGraph(index, entries, { ...DEFAULT_GRAPH_SETTINGS, hideUnresolved: true, showOrphans: false });
eq(ids(g), ['A.md', 'B.md', 'folder/C.md'], 'existing only + no orphans');
g = buildGraph(index, entries, { ...DEFAULT_GRAPH_SETTINGS, showTags: true, showAttachments: true });
eq(ids(g).filter(i => i.startsWith('tag:') || i === 'pic.png'), ['pic.png', 'tag:#x', 'tag:#x/y'], 'tags + attachments');
g = buildGraph(index, entries, { ...DEFAULT_GRAPH_SETTINGS, search: 'path:folder OR file:a' });
eq(ids(g), ['A.md', 'folder/C.md'], 'search filter');
g = buildGraph(index, entries, { ...DEFAULT_GRAPH_SETTINGS, search: 'tag:#x -file:b' });
eq(ids(g), ['A.md'], 'tag search + negation');
g = buildGraph(index, entries, DEFAULT_GRAPH_SETTINGS, { center: 'A.md', depth: 1 });
eq(ids(g), ['A.md', 'B.md', 'unresolved:nope'], 'local depth 1');
g = buildGraph(index, entries, DEFAULT_GRAPH_SETTINGS, { center: 'A.md', depth: 2 });
eq(ids(g), ['A.md', 'B.md', 'folder/C.md', 'unresolved:nope'], 'local depth 2');
g = buildGraph(index, entries, { ...DEFAULT_GRAPH_SETTINGS, colorGroups: [{ query: 'path:folder', color: { a: 1, rgb: 0xff0000 } }] });
eq(g.nodes.find(n => n.id === 'folder/C.md')?.color, 'rgb(255,0,0)', 'color group');
eq(g.nodes.find(n => n.id === 'B.md')?.degree, 2, 'degree');
eq(compileQuery('')?.name, undefined, 'empty query');
eq(mergeSettings({ centerStrength: 0.2, bogus: 1 }).centerStrength, 0.2, 'merge settings');
if (failed) { console.error(failed + ' failed'); process.exit(1); } else console.log('all graph model tests passed');
