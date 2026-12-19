// Run (from web/): ../server/node_modules/.bin/tsx src/canvas/format.test.ts   (or npx tsx)
import { parseCanvas, serializeCanvas, newMindmapTemplate, mergeDocs, hiddenNodes, edgeGeometry, nearestSide, type Doc, type CNode } from './format';
import { autoLayout, childrenOf, parentIdOf } from './layout';

declare const process: { exit(code: number): never };
let failed = 0;
function eq(a: unknown, b: unknown, name: string) {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) { failed++; console.error('FAIL', name, '\n  got     ', JSON.stringify(a), '\n  expected', JSON.stringify(b)); } else console.log('ok  ', name);
}

// Obsidian-style sample with unknown fields
const sample = `{
\t"nodes":[
\t\t{"id":"a1","type":"text","x":0,"y":0,"width":250,"height":60,"text":"Hello","color":"4","custom":{"k":1}},
\t\t{"id":"b2","type":"file","x":300,"y":-50,"width":400,"height":400,"file":"Notes/x.md","subpath":"#H"},
\t\t{"id":"c3","type":"link","x":0,"y":200,"width":300,"height":100,"url":"https://example.com"},
\t\t{"id":"g4","type":"group","x":-50,"y":-50,"width":900,"height":600,"label":"Grp"}
\t],
\t"edges":[
\t\t{"id":"e1","fromNode":"a1","fromSide":"right","fromEnd":"none","toNode":"b2","toSide":"left","toEnd":"arrow","color":"1","label":"x","weird":true}
\t],
\t"metadata":{"version":"1.0-1.0","frontmatter":{}}
}`;
const d = parseCanvas(sample)!;
eq(d.nodes.length, 4, 'parse nodes');
eq(d.edges.length, 1, 'parse edges');
eq(d.extra, { metadata: { version: '1.0-1.0', frontmatter: {} } }, 'extra kept');
eq(d.nodes[0].custom, { k: 1 }, 'unknown node field kept');
eq(d.edges[0].weird, true, 'unknown edge field kept');
const s1 = serializeCanvas(d);
eq(s1, sample, 'byte identical roundtrip of obsidian-shaped file');
eq(serializeCanvas(parseCanvas(s1)!), s1, 'idempotent');
eq(parseCanvas('not json'), null, 'invalid json => null');
eq(parseCanvas(''), { nodes: [], edges: [], extra: {} }, 'empty file ok');
eq(parseCanvas('[]'), null, 'array => null');
const sl = parseCanvas('{"nodes":[{"id":"a","type":"text"},{"id":"a","type":"text","x":5}],"edges":[{"fromNode":"a"}]}')!;
eq([sl.nodes.length, sl.nodes[0].width, sl.nodes[1].id !== 'a', sl.edges.length], [2, 250, true, 0], 'sloppy input repaired');
eq(serializeCanvas({ nodes: [], edges: [], extra: {} }), '{\n\t"nodes":[],\n\t"edges":[]\n}', 'empty doc');
const tpl = parseCanvas(newMindmapTemplate())!;
eq([tpl.nodes.length, tpl.nodes[0].text, tpl.nodes[0].type], [1, 'Central idea', 'text'], 'template');

// collapse
const mk = (id: string, x: number, y: number, extra: Partial<CNode> = {}): CNode => ({ id, type: 'text', x, y, width: 100, height: 40, ...extra });
const tree: Doc = {
  nodes: [mk('r', 0, 0, { collapsed: true }), mk('a', 0, 0), mk('b', 0, 0), mk('c', 0, 0), mk('z', 0, 0)],
  edges: [{ id: '1', fromNode: 'r', toNode: 'a' }, { id: '2', fromNode: 'a', toNode: 'b' }, { id: '3', fromNode: 'r', toNode: 'c' }], extra: {},
};
eq([...hiddenNodes(tree)].sort(), ['a', 'b', 'c'], 'hidden under collapsed');

// auto layout
const t2: Doc = {
  nodes: [mk('r', 0, 0), mk('a', 500, 500), mk('b', 10, 10), mk('c', 7, 300), mk('d', 0, 0)],
  edges: [{ id: '1', fromNode: 'r', toNode: 'a' }, { id: '2', fromNode: 'r', toNode: 'b' }, { id: '3', fromNode: 'b', toNode: 'c' }], extra: {},
};
const lay = autoLayout(t2, ['r']);
const P = (id: string) => lay.get(id) ?? { x: t2.nodes.find((n) => n.id === id)!.x, y: t2.nodes.find((n) => n.id === id)!.y };
eq(P('a').x === 190 && P('b').x === 190 && P('c').x === 380, true, 'columns by depth');
eq(P('b').y < P('a').y, true, 'siblings keep y order (b above a)');
eq(P('c').y + 20, P('b').y + 20, 'single child centered with parent');
eq(P('r').y + 20, (P('a').y + 20 + P('b').y + 20) / 2, 'parent centered on children');
eq(lay.has('d'), false, 'unrelated node untouched');
eq(childrenOf(t2, 'r'), ['b', 'a'], 'children ordered by y');
eq(parentIdOf(t2, 'c'), 'b', 'parentOf');

// merge
const base: Doc = { nodes: [mk('a', 0, 0), mk('b', 10, 10), mk('c', 20, 20)], edges: [], extra: {} };
const local: Doc = { nodes: [mk('a', 5, 0), mk('b', 10, 10), mk('c', 20, 20), mk('n', 1, 1)], edges: [], extra: {} };
const remote: Doc = { nodes: [mk('a', 0, 0), mk('b', 99, 10), mk('d', 2, 2)], edges: [], extra: {} };
const m = mergeDocs(base, local, remote);
eq(m.nodes.map((n) => n.id + ':' + n.x), ['a:5', 'b:99', 'n:1', 'd:2'], 'merge by id (local a, remote b, local add, remote add, remote delete c)');

const g = edgeGeometry({ x: 0, y: 0 }, 'right', { x: 200, y: 100 }, 'left');
eq(g.mid, { x: 100, y: 50 }, 'bezier midpoint');
eq(nearestSide({ x: 0, y: 0, width: 100, height: 50 }, 150, 25), 'right', 'nearest side');
if (failed) { console.error(failed + ' failed'); process.exit(1); } else console.log('all ok');
