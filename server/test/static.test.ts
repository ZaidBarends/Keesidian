import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boot } from './helpers.js';

test('welcome notes are created in an empty vault; health; static + SPA fallback', async () => {
  const web = fs.mkdtempSync(path.join(os.tmpdir(), 'kees-web-'));
  fs.mkdirSync(path.join(web, 'assets'));
  fs.writeFileSync(path.join(web, 'index.html'), '<!doctype html><title>app</title>');
  fs.writeFileSync(path.join(web, 'assets/a.js'), 'console.log(1)');
  const t = await boot({ files: {}, env: { STATIC_DIR: web } });
  try {
    // files: {} => empty vault => seeded
    const tree = (await t.api('/tree')).data.entries.map((e: any) => e.path);
    assert.ok(tree.includes('Welcome.md') && tree.includes('Kanban Example.md') && tree.includes('attachments/keesidian-logo.svg'), tree.join());
    const idx = (await t.api('/index')).data.notes;
    assert.equal(idx['Welcome.md'].links.find((l: any) => l.target === 'Kanban Example').resolved, 'Kanban Example.md');
    assert.equal(idx['Welcome.md'].links.find((l: any) => l.target === 'keesidian-logo.svg').resolved, 'attachments/keesidian-logo.svg');
    assert.equal(idx['Welcome.md'].links.find((l: any) => l.target === 'My first note').resolved, null);
    assert.ok(idx['Welcome.md'].blocks.some((b: any) => b.id === 'demo-block'));
    assert.deepEqual(idx['Kanban Example.md'].frontmatter, { 'kanban-plugin': 'board' });
    assert.equal((await t.api('/config/app')).data.attachmentFolderPath, 'attachments');
    const h = (await t.api('/health')).data;
    assert.deepEqual([h.ok, h.name, typeof h.version, typeof h.rev], [true, 'keesidian', 'string', 'number']);
    // static
    const root = await fetch(t.url + '/');
    assert.match(await root.text(), /<title>app<\/title>/);
    assert.match(await (await fetch(t.url + '/some/spa/route')).text(), /<title>app<\/title>/);
    assert.equal(await (await fetch(t.url + '/assets/a.js')).text(), 'console.log(1)');
    assert.equal((await fetch(t.url + '/assets/missing.js')).status, 404);
    const api404 = await fetch(t.url + '/api/nope');
    assert.equal(api404.status, 404);
    assert.ok((await api404.json()).error);
    const bad = await fetch(t.url + '/api/file', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(bad.status, 400);
    assert.ok((await bad.json()).error);
  } finally { await t.cleanup(); fs.rmSync(web, { recursive: true, force: true }); }
});

test('10k-note vault indexes quickly and serves search', async () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 10000; i++) files[`bulk/f${i % 100}/Note ${i}.md`] = `# Note ${i}\nlink to [[Note ${(i + 1) % 10000}]] and #tag${i % 50}\nlorem ipsum dolor ${i % 7 === 0 ? 'needle' : ''}\n`;
  const t = await boot({ files });
  try {
    const t0 = Date.now();
    const s = await t.api('/search?q=needle&limit=5000');
    assert.equal(s.data.results.length, Math.ceil(10000 / 7));
    const idx = await t.api('/index');
    assert.equal(Object.keys(idx.data.notes).length, 10001);
    assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0}ms`);
    assert.equal(idx.data.notes['bulk/f5/Note 5.md'].links[0].resolved, 'bulk/f6/Note 6.md');
  } finally { await t.cleanup(); }
});
