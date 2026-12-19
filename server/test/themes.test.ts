import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { installFromRepo, ThemeStore, communityThemes, resetCommunityCache, validateName, type FetchLike } from '../src/themes.js';
import { boot } from './helpers.js';

const res = (body: string | Buffer, ok = true, url = 'https://raw.githubusercontent.com/x') => ({ ok, status: ok ? 200 : 404, url, text: async () => body.toString(), arrayBuffer: async () => new Uint8Array(Buffer.from(body)).buffer });

test('validateName rejects unsafe names', () => {
  for (const n of ['', '..', '.hidden', 'a/b', 'a\\b', 'x'.repeat(101), 'a\u0000b', 'a:b']) assert.throws(() => validateName(n), n);
  assert.equal(validateName('Minimal'), 'Minimal');
  assert.equal(validateName('Things 2 (dark)'), 'Things 2 (dark)');
});

test('installFromRepo validates repo, falls back HEAD->master->main, validates host', async () => {
  const fs0 = fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'kees-th-'));
  try {
    const store = new ThemeStore(fs0);
    for (const bad of ['', 'nope', '../x/y', 'a/b/c', 'a/..', 'https://github.com/a/b', 'a b/c', 'a/b?x=1', 42, null]) {
      await assert.rejects(installFromRepo(store, bad, (async () => res('x')) as any), /repo must look|owner/, String(bad));
    }
    const calls: string[] = [];
    const fetchOk: FetchLike = async (url) => {
      calls.push(url);
      if (url.includes('/HEAD/')) return res('', false);
      if (url.includes('/master/')) return res('', false);
      if (url.endsWith('/main/theme.css')) return res('body{--x:1}');
      if (url.endsWith('/main/manifest.json')) return res(JSON.stringify({ name: 'Cool Theme', version: '1.2.3', author: 'me', minAppVersion: '1.0.0' }));
      return res('', false);
    };
    const info = await installFromRepo(store, 'someone/obsidian-cool', fetchOk);
    assert.deepEqual([info.name, info.dir, info.hasCss, info.manifest.version], ['Cool Theme', 'Cool Theme', true, '1.2.3']);
    assert.ok(calls[0].startsWith('https://raw.githubusercontent.com/someone/obsidian-cool/HEAD/'));
    assert.equal(fs.readFileSync(path.join(fs0, '.obsidian/themes/Cool Theme/theme.css'), 'utf8'), 'body{--x:1}');
    assert.equal((await store.list())[0].name, 'Cool Theme');
    // redirect to foreign host rejected
    await assert.rejects(installFromRepo(store, 'a/b', async () => res('body{}', true, 'https://evil.example/theme.css')), /could not download/);
    // theme.css missing everywhere -> 502
    await assert.rejects(installFromRepo(store, 'a/b', async () => res('', false)), /could not download/);
    // missing manifest -> synthesized from repo name
    const info2 = await installFromRepo(store, 'o/Plain', async (u) => (u.endsWith('theme.css') ? res('a{}') : res('', false)));
    assert.equal(info2.dir, 'Plain');
  } finally { fs.rmSync(fs0, { recursive: true, force: true }); }
});

test('ThemeStore.install validation', async () => {
  const dir = fs.mkdtempSync(path.join(process.env.TEMP ?? '/tmp', 'kees-th-'));
  try {
    const s = new ThemeStore(dir);
    await assert.rejects(s.install({ name: 'x', css: Buffer.alloc(0) }), /empty/);
    await assert.rejects(s.install({ name: 'x', css: Buffer.from([0, 1, 2]) }), /text/);
    await assert.rejects(s.install({ name: 'x', css: Buffer.from('a{}'), manifest: '{bad' }), /valid JSON/);
    await assert.rejects(s.install({ name: 'x', css: Buffer.from('a{}'), manifest: '[]' }), /object/);
    await assert.rejects(s.install({ css: Buffer.from('a{}') }), /name is required/);
    const dots = await s.install({ name: '..', css: Buffer.from('a{}') });
    assert.ok(!dots.dir.startsWith('.') && dots.dir.length > 0);
    const ok = await s.install({ name: '../../evil', css: Buffer.from('a{}') });
    assert.ok(!ok.dir.includes('/') && !ok.dir.startsWith('.'));
    assert.ok(!fs.existsSync(path.join(dir, 'evil')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('community catalogue: cached 1h, [] on failure', async () => {
  resetCommunityCache();
  assert.deepEqual(await communityThemes((async () => { throw new Error('offline'); }) as any), []);
  let n = 0;
  const f: FetchLike = async () => { n++; return res(JSON.stringify([{ name: 'Minimal', author: 'kepano', repo: 'kepano/obsidian-minimal', screenshot: 's.png', modes: ['dark', 'light'] }, { bad: 1 }])); };
  const t0 = Date.now();
  const a = await communityThemes(f, t0);
  assert.equal(a.length, 1);
  await communityThemes(f, t0 + 1000);
  assert.equal(n, 1);
  await communityThemes(f, t0 + 3_700_000);
  assert.equal(n, 2);
  // stale data is served when the network fails later
  assert.equal((await communityThemes((async () => { throw new Error('x'); }) as any, t0 + 8_000_000)).length, 1);
  resetCommunityCache();
});

test('HTTP: theme upload/list/css/delete, snippets, config', async () => {
  const t = await boot();
  try {
    const f = new FormData();
    f.append('name', 'My Theme');
    f.append('theme.css', new Blob(['.theme-dark{--background-primary:#000}']), 'theme.css');
    const up = await t.api('/themes/upload', { method: 'POST', body: f });
    assert.equal(up.status, 200, JSON.stringify(up.data));
    assert.equal(up.data.dir, 'My Theme');
    const list = (await t.api('/themes')).data;
    assert.deepEqual(list.map((x: any) => [x.name, x.dir, x.hasCss]), [['My Theme', 'My Theme', true]]);
    const css = await fetch(`${t.url}/api/themes/${encodeURIComponent('My Theme')}/css`);
    assert.match(css.headers.get('content-type')!, /text\/css/);
    assert.equal(await css.text(), '.theme-dark{--background-primary:#000}');
    assert.equal((await t.api('/themes/nope/css')).status, 404);
    // with manifest
    const f2 = new FormData();
    f2.append('theme.css', new Blob(['a{}']), 'theme.css');
    f2.append('manifest.json', new Blob([JSON.stringify({ name: 'Manifested', version: '2.0.0', author: 'A', authorUrl: 'https://a.example' })]), 'manifest.json');
    const up2 = await t.api('/themes/upload', { method: 'POST', body: f2 });
    assert.deepEqual([up2.data.dir, up2.data.manifest.author, up2.data.manifest.authorUrl], ['Manifested', 'A', 'https://a.example']);
    assert.equal((await t.api('/themes/upload', { method: 'POST', body: (() => { const x = new FormData(); x.append('name', 'q'); return x; })() })).status, 400);
    assert.equal((await t.api('/themes/install', { method: 'POST', json: { repo: '../../etc/passwd' } })).status, 400);
    assert.equal((await t.api('/themes/install', { method: 'POST', json: {} })).status, 400);
    assert.equal((await t.api('/themes/My%20Theme', { method: 'DELETE' })).status, 200);
    assert.equal((await t.api('/themes/My%20Theme', { method: 'DELETE' })).status, 404);
    assert.equal((await t.api('/themes')).data.length, 1);
    // snippets
    assert.deepEqual((await t.api('/snippets')).data, []);
    assert.equal((await t.api('/snippets/tweaks', { method: 'PUT', json: { css: 'body{color:red}' } })).status, 200);
    assert.equal((await t.api('/snippets/other.css', { method: 'PUT', json: { css: '/*x*/' } })).status, 200);
    assert.deepEqual((await t.api('/snippets')).data, [{ name: 'other' }, { name: 'tweaks' }]);
    assert.equal(await (await fetch(`${t.url}/api/snippets/tweaks/css`)).text(), 'body{color:red}');
    assert.equal((await t.api('/snippets/x', { method: 'PUT', json: { css: 5 } })).status, 400);
    assert.equal((await t.api('/snippets/tweaks', { method: 'DELETE' })).status, 200);
    assert.equal((await t.api('/snippets/tweaks/css')).status, 404);
    // config
    assert.deepEqual((await t.api('/config/appearance')).data, {});
    assert.equal((await t.api('/config/appearance', { method: 'PUT', json: { cssTheme: 'Minimal', enabledCssSnippets: ['a'] } })).status, 200);
    assert.deepEqual((await t.api('/config/appearance')).data, { cssTheme: 'Minimal', enabledCssSnippets: ['a'] });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(t.vault, '.obsidian/appearance.json'), 'utf8')), { cssTheme: 'Minimal', enabledCssSnippets: ['a'] });
    assert.equal((await t.api('/config/app', { method: 'PUT', json: [1] })).status, 400);
    assert.equal((await t.api('/config/Bad_Name', { method: 'PUT', json: {} })).status, 400);
    fs.writeFileSync(path.join(t.vault, '.obsidian/broken.json'), '{nope');
    assert.deepEqual((await t.api('/config/broken')).data, {});
  } finally { await t.cleanup(); }
});
