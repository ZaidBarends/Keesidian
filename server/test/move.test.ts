import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { rewriteLinks, LinkResolver } from '../src/links.js';
import { boot } from './helpers.js';

test('rewriteLinks: rename keeps alias/heading/block suffixes and style', () => {
  const oldR = new LinkResolver(['Old.md', 'img/p.png', 'n/Src.md']);
  const newR = new LinkResolver(['New Name.md', 'img/p.png', 'n/Src.md']);
  const map = new Map([['Old.md', 'New Name.md']]);
  const src = 'a [[Old]] b [[Old|alias]] c [[Old#Head]] d [[old#^blk|x]] e ![[Old]] f [md](Old.md) g [h](<Old.md#Head>) h [[Other]] i `[[Old]]`\n| [[Old\\|tbl]] |\n';
  const out = rewriteLinks(src, 'n/Src.md', 'n/Src.md', map, oldR, newR)!;
  assert.equal(out, 'a [[New Name]] b [[New Name|alias]] c [[New Name#Head]] d [[New Name#^blk|x]] e ![[New Name]] f [md](<New Name.md>) g [h](<New Name.md#Head>) h [[Other]] i `[[Old]]`\n| [[New Name\\|tbl]] |\n');
  assert.equal(rewriteLinks('nothing [[Else]]', 'n/Src.md', 'n/Src.md', map, oldR, newR), null);
});

test('rewriteLinks: folder move keeps unique basenames untouched, disambiguates when needed', () => {
  const oldR = new LinkResolver(['a/Note.md', 'Src.md']);
  const newR = new LinkResolver(['b/Note.md', 'Src.md', 'c/Note.md']);
  const map = new Map([['a/Note.md', 'b/Note.md']]);
  assert.equal(rewriteLinks('[[Note]]', 'Src.md', 'Src.md', map, oldR, newR), '[[b/Note]]');
  const newR2 = new LinkResolver(['b/Note.md', 'Src.md']);
  assert.equal(rewriteLinks('[[Note]]', 'Src.md', 'Src.md', map, oldR, newR2), null);
  assert.equal(rewriteLinks('[[a/Note|x]]', 'Src.md', 'Src.md', map, oldR, newR2), '[[b/Note|x]]');
});

test('POST /api/move renames a note and updates links across the vault', async () => {
  const t = await boot({ files: {
    'Old.md': '# Old\n^b1\n',
    'ref1.md': 'see [[Old]] and [[Old#Old|al]] and ![[Old]]\n',
    'sub/ref2.md': '[md](../Old.md) and [[Unrelated]]\n',
    'Unrelated.md': 'x',
  } });
  try {
    const r = await t.api('/move', { method: 'POST', json: { from: 'Old.md', to: 'Renamed Note.md' } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.moved, [{ from: 'Old.md', to: 'Renamed Note.md' }]);
    assert.deepEqual(r.data.updated.sort(), ['ref1.md', 'sub/ref2.md']);
    assert.equal(fs.readFileSync(path.join(t.vault, 'ref1.md'), 'utf8'), 'see [[Renamed Note]] and [[Renamed Note#Old|al]] and ![[Renamed Note]]\n');
    assert.equal(fs.readFileSync(path.join(t.vault, 'sub/ref2.md'), 'utf8'), '[md](<../Renamed Note.md>) and [[Unrelated]]\n');
    assert.ok(!fs.existsSync(path.join(t.vault, 'Old.md')));
    // index reflects new resolution
    const idx = (await t.api('/index')).data;
    assert.equal(idx.notes['ref1.md'].links[0].resolved, 'Renamed Note.md');
    assert.ok(idx.notes['Renamed Note.md']);
    assert.ok(!idx.notes['Old.md']);
    // journal
    const ch = (await t.api('/changes?since=0')).data.changes;
    assert.ok(ch.some((c: any) => c.op === 'rename' && c.from === 'Old.md' && c.path === 'Renamed Note.md'));
    assert.ok(ch.some((c: any) => c.op === 'modify' && c.path === 'ref1.md'));
    // conflict + updateLinks:false
    assert.equal((await t.api('/move', { method: 'POST', json: { from: 'Unrelated.md', to: 'renamed note.md' } })).status, 409);
    assert.equal((await t.api('/move', { method: 'POST', json: { from: 'nope.md', to: 'x.md' } })).status, 404);
    const r2 = await t.api('/move', { method: 'POST', json: { from: 'Unrelated.md', to: 'Gone.md', updateLinks: false } });
    assert.deepEqual(r2.data.updated, []);
    assert.equal(fs.readFileSync(path.join(t.vault, 'sub/ref2.md'), 'utf8'), '[md](<../Renamed Note.md>) and [[Unrelated]]\n');
  } finally { await t.cleanup(); }
});

test('folder move: contents move, links to files inside are updated, ambiguous names get paths', async () => {
  const t = await boot({ files: {
    'proj/Spec.md': 'spec [[Helper]] and [rel](./Helper.md)\n',
    'proj/Helper.md': 'h\n',
    'proj/img/pic.png': Buffer.from([1, 2, 3]),
    'Index.md': '[[Spec]] [[proj/Helper|h]] ![[pic.png]]\n',
    'other/Helper.md': 'another helper\n',
  } });
  try {
    const r = await t.api('/move', { method: 'POST', json: { from: 'proj', to: 'archive/proj2' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const paths = r.data.moved.map((m: any) => m.to).sort();
    assert.deepEqual(paths, ['archive/proj2', 'archive/proj2/Helper.md', 'archive/proj2/Spec.md', 'archive/proj2/img', 'archive/proj2/img/pic.png']);
    assert.ok(fs.existsSync(path.join(t.vault, 'archive/proj2/img/pic.png')));
    assert.ok(!fs.existsSync(path.join(t.vault, 'proj')));
    // 'Spec' stays unique -> unchanged; explicit path link rewritten; Helper (also exists in other/) unchanged since it was a path
    assert.equal(fs.readFileSync(path.join(t.vault, 'Index.md'), 'utf8'), '[[Spec]] [[archive/proj2/Helper|h]] ![[pic.png]]\n');
    // relative md link inside moved note stays valid (both moved together)
    assert.equal(fs.readFileSync(path.join(t.vault, 'archive/proj2/Spec.md'), 'utf8'), 'spec [[proj2/Helper]] and [rel](./Helper.md)\n'); // ambiguous basename -> disambiguated path
    assert.equal((await t.api('/move', { method: 'POST', json: { from: 'archive', to: 'archive/inner' } })).status, 400);
    const tree = (await t.api('/tree')).data.entries.map((e: any) => e.path);
    assert.ok(tree.includes('archive/proj2/img') && !tree.includes('proj'));
  } finally { await t.cleanup(); }
});

test('moving a note with a relative md link keeps the link valid', async () => {
  const t = await boot({ files: { 'a/N.md': '[x](../T.md) [y](./S.md)\n', 'a/S.md': 's', 'T.md': 't' } });
  try {
    const r = await t.api('/move', { method: 'POST', json: { from: 'a/N.md', to: 'b/c/N.md' } });
    assert.equal(r.status, 200);
    assert.equal(fs.readFileSync(path.join(t.vault, 'b/c/N.md'), 'utf8'), '[x](../../T.md) [y](../../a/S.md)\n');
  } finally { await t.cleanup(); }
});
