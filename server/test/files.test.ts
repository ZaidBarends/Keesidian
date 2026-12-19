import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boot } from './helpers.js';

const form = (name: string, data: Buffer | string, field = 'file') => { const f = new FormData(); f.append(field, new Blob([data]), name); return f; };

test('upload de-duplicates names (case-insensitively) and creates the dir', async () => {
  const t = await boot();
  try {
    const up = (name: string, extra = '') => t.api(`/upload?dir=attachments${extra}`, { method: 'POST', body: form(name, 'data-' + name) });
    const a = await up('image.png');
    assert.equal(a.status, 200);
    assert.deepEqual([a.data[0].path, a.data[0].mime], ['attachments/image.png', 'image/png']);
    assert.equal((await up('image.png')).data[0].path, 'attachments/image 1.png');
    assert.equal((await up('image.png')).data[0].path, 'attachments/image 2.png');
    assert.equal((await up('IMAGE.PNG')).data[0].path, 'attachments/IMAGE 3.PNG');
    assert.equal((await up('noext')).data[0].path, 'attachments/noext');
    assert.equal((await up('noext')).data[0].path, 'attachments/noext 1');
    assert.equal((await up('x.png', '&name=renamed.png')).data[0].path, 'attachments/renamed.png');
    assert.equal((await up('../../evil.png')).data[0].path, 'attachments/evil.png');
    assert.equal((await up('Ünï 日本.png')).data[0].path, 'attachments/Ünï 日本.png');
    assert.equal(fs.readFileSync(path.join(t.vault, 'attachments/image 1.png'), 'utf8'), 'data-image.png');
    // multi file + root dir
    const f = new FormData(); f.append('file', new Blob(['1']), 'm1.txt'); f.append('file', new Blob(['2']), 'm2.txt');
    const m = await t.api('/upload', { method: 'POST', body: f });
    assert.deepEqual(m.data.map((x: any) => x.path), ['m1.txt', 'm2.txt']);
    assert.equal((await t.api('/upload', { method: 'POST', body: new FormData() })).status, 400);
    // leftover temp files are cleaned
    assert.deepEqual(fs.readdirSync(path.join(t.base, 'data', 'tmp')), []);
    // raw round trip
    const raw = await fetch(`${t.url}/api/raw?path=${encodeURIComponent('attachments/Ünï 日本.png')}`);
    assert.equal(await raw.text(), 'data-Ünï 日本.png');
    assert.equal(raw.headers.get('content-type'), 'image/png');
  } finally { await t.cleanup(); }
});

test('upload size limit', async () => {
  const t = await boot({ env: { MAX_UPLOAD_MB: '1' } });
  try {
    const r = await t.api('/upload', { method: 'POST', body: form('big.bin', Buffer.alloc(1.5 * 1024 * 1024, 1)) });
    assert.equal(r.status, 413);
    assert.ok(!fs.existsSync(path.join(t.vault, 'big.bin')));
    assert.deepEqual(fs.readdirSync(path.join(t.base, 'data', 'tmp')), []);
  } finally { await t.cleanup(); }
});

test('raw supports Range, ETag, Content-Type for PDFs', async () => {
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(5000, 0x41), Buffer.from('\n%%EOF')]);
  const t = await boot({ files: { 'doc.pdf': pdf, 'a.md': 'x' } });
  try {
    const full = await fetch(`${t.url}/api/raw?path=doc.pdf`);
    assert.equal(full.headers.get('content-type'), 'application/pdf');
    assert.equal(full.headers.get('accept-ranges'), 'bytes');
    assert.equal(full.headers.get('cache-control'), 'no-cache');
    assert.ok(full.headers.get('etag'));
    assert.equal(Buffer.from(await full.arrayBuffer()).length, pdf.length);
    const part = await fetch(`${t.url}/api/raw?path=doc.pdf`, { headers: { Range: 'bytes=0-8' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), `bytes 0-8/${pdf.length}`);
    assert.equal(await part.text(), '%PDF-1.4\n');
    const tail = await fetch(`${t.url}/api/raw?path=doc.pdf`, { headers: { Range: 'bytes=-6' } });
    assert.equal(tail.status, 206);
    assert.equal(await tail.text(), '%%EOF'.padStart(6, '\n'));
    const bad = await fetch(`${t.url}/api/raw?path=doc.pdf`, { headers: { Range: `bytes=${pdf.length + 10}-` } });
    assert.equal(bad.status, 416);
    const inm = await fetch(`${t.url}/api/raw?path=doc.pdf`, { headers: { 'If-None-Match': full.headers.get('etag')!, 'Cache-Control': 'max-age=60' } });
    assert.equal(inm.status, 304);
    assert.equal((await fetch(`${t.url}/api/raw?path=nope.pdf`)).status, 404);
    assert.equal((await fetch(`${t.url}/api/raw?path=`)).status, 400);
    // CORS
    const pre = await fetch(`${t.url}/api/file`, { method: 'OPTIONS', headers: { Origin: 'http://x.test', 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'x-client-id,content-type' } });
    assert.equal(pre.headers.get('access-control-allow-origin'), '*');
    assert.match(pre.headers.get('access-control-allow-headers') ?? '', /x-client-id/i);
  } finally { await t.cleanup(); }
});

test('file CRUD, folders, trash with collision suffix, case-insensitive clash', async () => {
  const t = await boot();
  try {
    assert.equal((await t.api('/file?path=missing.md')).status, 404);
    const p = await t.api('/file', { method: 'PUT', json: { path: 'deep/er/Note.md', content: '# hi\n' } });
    assert.equal(p.status, 200);
    assert.equal((await t.api('/file?path=deep/er/Note.md')).data.content, '# hi\n');
    assert.equal((await t.api('/file', { method: 'PUT', json: { path: 'deep/er/note.md', content: 'x' } })).status, 409);
    assert.equal((await t.api('/file', { method: 'PUT', json: { path: 'DEEP/er/new.md', content: 'x' } })).data.path, 'deep/er/new.md');
    assert.equal((await t.api('/file', { method: 'PUT', json: { path: 'deep', content: 'x' } })).status, 409);
    assert.equal((await t.api('/file', { method: 'PUT', json: { path: 'deep/er/Note.md/child.md', content: 'x' } })).status, 409);
    assert.equal((await t.api('/file', { method: 'PUT', json: { path: 'n.md', content: 5 } })).status, 400);
    assert.equal((await t.api('/file?path=deep')).status, 400);
    assert.equal((await t.api('/folder', { method: 'POST', json: { path: 'empty/dir' } })).status, 200);
    assert.equal((await t.api('/folder', { method: 'POST', json: { path: 'deep/er/Note.md' } })).status, 409);
    // binary rejected by text endpoint
    fs.writeFileSync(path.join(t.vault, 'bin.dat'), Buffer.from([0, 1, 2, 0, 0]));
    await t.core.refresh('bin.dat');
    assert.equal((await t.api('/file?path=bin.dat')).status, 415);
    // delete -> trash, collision suffix
    assert.equal((await t.api('/file?path=deep/er/Note.md', { method: 'DELETE' })).status, 200);
    await t.api('/file', { method: 'PUT', json: { path: 'Note.md', content: 'second' } });
    assert.equal((await t.api('/file?path=Note.md', { method: 'DELETE' })).status, 200);
    const trash = fs.readdirSync(path.join(t.vault, '.trash'));
    assert.equal(trash.length, 2);
    assert.ok(trash.includes('Note.md') && trash.some((n) => /^Note \d{8}-\d{6}\.md$/.test(n)), trash.join());
    assert.equal((await t.api('/file?path=Note.md', { method: 'DELETE' })).status, 404);
    // trash not listed
    assert.ok(!(await t.api('/tree')).data.entries.some((e: any) => e.path.startsWith('.')));
    // folder delete journals children
    await t.api('/file', { method: 'PUT', json: { path: 'f/a.md', content: '1' } });
    await t.api('/file', { method: 'PUT', json: { path: 'f/s/b.md', content: '2' } });
    const rev = (await t.api('/health')).data.rev;
    assert.equal((await t.api('/folder?path=f', { method: 'DELETE' })).status, 200);
    const ch = (await t.api(`/changes?since=${rev}`)).data.changes;
    assert.deepEqual(ch.map((c: any) => `${c.op}:${c.path}`), ['delete:f/a.md', 'delete:f/s/b.md', 'rmdir:f/s', 'rmdir:f']);
    assert.ok(!fs.existsSync(path.join(t.vault, 'f')));
  } finally { await t.cleanup(); }
});

test('journal: monotonic rev, origin, reset, persistence across restart', async () => {
  const t = await boot({ files: { 'seed.md': 's' } });
  try {
    const r0 = (await t.api('/changes?since=0')).data;
    assert.equal(r0.reset, false);
    const base = r0.rev;
    await t.api('/file', { method: 'PUT', json: { path: 'j.md', content: '1' }, headers: { 'X-Client-Id': 'client-A' } });
    await t.api('/file', { method: 'PUT', json: { path: 'j.md', content: '2' } });
    const c = (await t.api(`/changes?since=${base}`)).data;
    assert.deepEqual(c.changes.map((x: any) => [x.op, x.origin]), [['create', 'client-A'], ['modify', undefined]]);
    assert.deepEqual(c.changes.map((x: any) => x.rev), [base + 1, base + 2]);
    assert.equal(c.reset, false);
    assert.equal((await t.api(`/changes?since=${c.rev}`)).data.changes.length, 0);
    assert.equal((await t.api(`/changes?since=${c.rev + 100}`)).data.reset, true);
    assert.equal((await t.api('/changes?since=-1')).status, 400);
    assert.equal((await t.api('/changes?since=abc')).status, 400);
    // restart: rev & serverId survive
    const rev = (await t.api('/health')).data.rev;
    const dirs = { VAULT_DIR: t.vault, DATA_DIR: path.join(t.base, 'data'), PORT: '0' };
    await t.close();
    const { start } = await import('../src/index.js');
    const s2 = await start(dirs as any, { watch: false });
    try {
      assert.equal(s2.core.rev, rev);
      const again = s2.core.journal.since(base);
      assert.equal(again.changes.length, 2);
      // offline edit detected on next start
      await s2.close();
      fs.writeFileSync(path.join(t.vault, 'offline.md'), 'made while down');
      fs.unlinkSync(path.join(t.vault, 'seed.md'));
      const s3 = await start(dirs as any, { watch: false });
      try {
        const ch = s3.core.journal.since(rev).changes.map((x) => `${x.op}:${x.path}`).sort();
        assert.deepEqual(ch, ['create:offline.md', 'delete:seed.md']);
      } finally { await s3.close(); }
    } finally { await s2.close().catch(() => undefined); }
  } finally { fs.rmSync(t.base, { recursive: true, force: true }); }
});

test('index endpoint: ETag/304, tags, backlinks data, aliases', async () => {
  const t = await boot({ files: { 'A.md': '---\naliases: [Alpha]\n---\n# A\n[[B]] #tag\n', 'B.md': '[[A]]\n' } });
  try {
    const r = await t.api('/index');
    const etag = r.res.headers.get('etag')!;
    assert.ok(etag);
    assert.equal(r.data.notes['A.md'].links[0].resolved, 'B.md');
    assert.deepEqual(r.data.notes['A.md'].aliases, ['Alpha']);
    assert.deepEqual(r.data.notes['A.md'].tags.map((x: any) => x.tag), ['#tag']);
    const again = await fetch(`${t.url}/api/index`, { headers: { 'If-None-Match': etag } });
    assert.equal(again.status, 304);
    await t.api('/file', { method: 'PUT', json: { path: 'C.md', content: '[[A]]' } });
    const after = await fetch(`${t.url}/api/index`, { headers: { 'If-None-Match': etag } });
    assert.equal(after.status, 200);
    // creating a note makes previously unresolved links resolve
    await t.api('/file', { method: 'PUT', json: { path: 'D.md', content: '[[Later]]' } });
    assert.equal((await t.api('/index')).data.notes['D.md'].links[0].resolved, null);
    await t.api('/file', { method: 'PUT', json: { path: 'sub/Later.md', content: '' } });
    assert.equal((await t.api('/index')).data.notes['D.md'].links[0].resolved, 'sub/Later.md');
  } finally { await t.cleanup(); }
});

test('search endpoint', async () => {
  const t = await boot({ files: { 'x/One.md': 'hello world #t1\n', 'Two.md': 'hello there\n' } });
  try {
    const r = await t.api('/search?q=' + encodeURIComponent('hello -there'));
    assert.deepEqual(r.data.results.map((x: any) => x.path), ['x/One.md']);
    assert.equal(r.data.results[0].matches[0].line, 0);
    assert.equal((await t.api('/search?q=' + encodeURIComponent('/(/'))).status, 400);
    assert.equal((await t.api('/search?q=one')).data.results[0].path, 'x/One.md');
    assert.deepEqual((await t.api('/search?q=tag:%23t1')).data.results.map((x: any) => x.path), ['x/One.md']);
  } finally { await t.cleanup(); }
});

test('journal compaction raises the floor and forces reset for old clients', async () => {
  const fsx = await import('node:fs');
  const os = await import('node:os');
  const { Journal } = await import('../src/journal.js');
  const dir = fsx.mkdtempSync(path.join(os.tmpdir(), 'kees-j-'));
  try {
    const j = new Journal(dir, { retain: 5, compactAt: 10 });
    await j.load();
    for (let i = 0; i < 12; i++) j.append({ op: 'modify', path: `f${i}.md` });
    await j.flush();
    assert.equal(j.rev, 12);
    assert.equal(j.since(0).reset, true);
    assert.equal(j.since(5).reset, true);
    const ok = j.since(6);
    assert.equal(ok.reset, false);
    assert.deepEqual(ok.changes.map((c) => c.rev), [7, 8, 9, 10, 11, 12]);
    assert.deepEqual(j.since(12), { rev: 12, reset: false, changes: [] });
    const j2 = new Journal(dir, { retain: 5, compactAt: 10 });
    await j2.load();
    assert.equal(j2.rev, 12);
    assert.equal(j2.serverId, j.serverId);
    assert.equal(j2.since(5).reset, true);
    assert.equal(j2.since(9).changes.length, 3);
  } finally { fsx.rmSync(dir, { recursive: true, force: true }); }
});
