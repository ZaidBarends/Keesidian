import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeRel } from '../src/vault.js';
import { boot } from './helpers.js';

test('normalizeRel accepts normal paths and normalises', () => {
  assert.equal(normalizeRel('a/b/c.md'), 'a/b/c.md');
  assert.equal(normalizeRel('a//b/./c.md'), 'a/b/c.md');
  assert.equal(normalizeRel('', { allowEmpty: true }), '');
  assert.equal(normalizeRel('Ünï côdé/日本語.md'), 'Ünï côdé/日本語.md');
});

test('normalizeRel rejects traversal / absolute / NUL / backslash / hidden', () => {
  const bad = [
    '../x', 'a/../../x', 'a/..', '..', '/etc/passwd', '//server/share', 'C:/Windows/x', 'C:x',
    'a\u0000b', 'a\\b', '..\\x', '%2e%2e/x', 'a/%2e%2e/b', 'a/%2E%2E', '.obsidian/app.json', 'a/.git/config', '.trash/x.md',
    'a/b?.md', 'a/b:c', 'x/y ', 'x/y.',
  ];
  for (const p of bad) assert.throws(() => normalizeRel(p), `should reject ${JSON.stringify(p)}`);
  assert.throws(() => normalizeRel(''), /empty/);
  assert.throws(() => normalizeRel(42 as any));
  assert.throws(() => normalizeRel('a'.repeat(300)));
});

test('HTTP: traversal attempts never leave the vault', async () => {
  const outside = path.join(path.dirname(path.resolve('.')), 'zz-secret');
  const t = await boot();
  const secret = path.join(t.base, 'secret.txt');
  fs.writeFileSync(secret, 'TOP SECRET');
  try {
    const attempts = ['../secret.txt', '..%2Fsecret.txt', '%2e%2e/secret.txt', '..\\secret.txt', '/etc/passwd', secret, 'a/../../secret.txt', 'vault/../secret.txt', '%252e%252e/secret.txt', 'seed.md%00.png', '.obsidian/app.json', '.trash/x'];
    for (const a of attempts) {
      for (const ep of ['/file', '/raw']) {
        const r = await t.api(`${ep}?path=${a.includes('%') ? a : encodeURIComponent(a)}`);
        assert.ok([400, 403, 404].includes(r.status), `${ep} ${a} -> ${r.status}`);
        assert.ok(!String(r.res.headers.get('content-type')).startsWith('text/plain') || !JSON.stringify(r.data).includes('TOP SECRET'));
        assert.ok(!JSON.stringify(r.data).includes('TOP SECRET'));
      }
    }
    const w = await t.api('/file', { method: 'PUT', json: { path: '../escape.md', content: 'x' } });
    assert.equal(w.status, 403);
    const w2 = await t.api('/file', { method: 'PUT', json: { path: '/abs.md', content: 'x' } });
    assert.equal(w2.status, 400);
    const m = await t.api('/move', { method: 'POST', json: { from: 'seed.md', to: '../out.md' } });
    assert.equal(m.status, 403);
    const d = await t.api('/folder?path=..', { method: 'DELETE' });
    assert.ok(d.status === 403);
    const u = await t.api('/upload?dir=../..', { method: 'POST', body: (() => { const f = new FormData(); f.append('file', new Blob(['x']), 'x.txt'); return f; })() });
    assert.equal(u.status, 403);
    assert.ok(!fs.existsSync(path.join(t.base, 'escape.md')));
    assert.ok(!fs.existsSync(path.join(t.base, 'out.md')));
    assert.ok(!fs.existsSync(outside));
    // config / theme names
    assert.equal((await t.api('/config/..%2Fapp')).status, 400);
    assert.equal((await t.api('/config/a.b')).status, 400);
    assert.equal((await t.api('/themes/..%2F..%2Fx/css')).status, 400);
    assert.ok([400, 404].includes((await t.api('/themes/%2e%2e/css')).status));
    assert.equal((await t.api('/snippets/..%2Fx/css')).status, 400);
  } finally { await t.cleanup(); }
});

test('symlinks pointing outside the vault are not followed', async (ctx) => {
  const t = await boot();
  try {
    const outsideDir = path.join(t.base, 'outside');
    fs.mkdirSync(outsideDir);
    fs.writeFileSync(path.join(outsideDir, 'p.txt'), 'OUTSIDE');
    try { fs.symlinkSync(outsideDir, path.join(t.vault, 'link'), 'junction'); } catch { ctx.skip('symlinks unavailable'); return; }
    const r = await t.api('/file?path=link/p.txt');
    assert.ok([403, 404].includes(r.status), String(r.status));
    const raw = await t.api('/raw?path=link/p.txt');
    assert.ok([403, 404].includes(raw.status));
    const w = await t.api('/file', { method: 'PUT', json: { path: 'link/new.md', content: 'x' } });
    assert.ok([403, 404, 409].includes(w.status), String(w.status));
    assert.ok(!fs.existsSync(path.join(outsideDir, 'new.md')));
  } finally { await t.cleanup(); }
});
