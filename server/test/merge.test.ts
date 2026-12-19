import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { merge3, VersionStore } from '../src/merge.js';
import { sha1 } from '../src/vault.js';
import { boot } from './helpers.js';

test('merge3 combines non-overlapping edits', () => {
  const base = 'line one\nline two\nline three\nline four\n';
  const mine = 'line one\nline two EDITED BY ME\nline three\nline four\n';
  const theirs = 'line one\nline two\nline three\nline four\nline five by them\n';
  const r = merge3(base, mine, theirs);
  assert.ok(r.ok);
  assert.equal(r.text, 'line one\nline two EDITED BY ME\nline three\nline four\nline five by them\n');
});

test('merge3 trivial cases', () => {
  assert.deepEqual(merge3('a', 'b', 'a'), { text: 'b', ok: true });
  assert.deepEqual(merge3('a', 'a', 'c'), { text: 'c', ok: true });
  assert.deepEqual(merge3('a', 'b', 'b'), { text: 'b', ok: true });
});

test('VersionStore: record, throttle, list, get, prune, rename', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kees-vs-'));
  try {
    const vs = new VersionStore(dir);
    const t0 = 1_000_000;
    const h1 = await vs.record('a.md', 'one', { now: t0 });
    const h2 = await vs.record('a.md', 'two', { now: t0 + 1000 }); // throttled -> base only
    const h3 = await vs.record('a.md', 'three', { now: t0 + 61_000 });
    assert.equal(h1, sha1('one'));
    assert.equal(await vs.get('a.md', h2), 'two');
    const hist = await vs.list('a.md');
    assert.deepEqual(hist.map((v) => v.hash), [h3, h1]);
    assert.equal(await vs.get('a.md', 'f'.repeat(40)), null);
    assert.equal(await vs.get('a.md', '../../etc'), null);
    for (let i = 0; i < 70; i++) await vs.record('b.md', 'v' + i, { now: t0 + i * 70_000 });
    assert.ok((await vs.list('b.md')).length <= 50);
    await vs.rename('a.md', 'c.md');
    assert.equal((await vs.list('c.md')).length, 2);
    assert.equal((await vs.list('a.md')).length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('PUT with stale baseHash merges concurrent edits', async () => {
  const t = await boot();
  try {
    const base = 'alpha\nbeta\ngamma\ndelta\n';
    const a = await t.api('/file', { method: 'PUT', json: { path: 'n.md', content: base } });
    assert.equal(a.status, 200);
    const baseHash = a.data.hash;
    // client B edits the end
    const b = await t.api('/file', { method: 'PUT', json: { path: 'n.md', content: base + 'epsilon\n', baseHash }, headers: { 'X-Client-Id': 'B' } });
    assert.equal(b.data.merged, false);
    // client A (still on baseHash) edits the start
    const m = await t.api('/file', { method: 'PUT', json: { path: 'n.md', content: 'ALPHA\nbeta\ngamma\ndelta\n', baseHash } });
    assert.equal(m.status, 200);
    assert.equal(m.data.merged, true);
    assert.equal(m.data.content, 'ALPHA\nbeta\ngamma\ndelta\nepsilon\n');
    const f = await t.api('/file?path=n.md');
    assert.equal(f.data.content, m.data.content);
    assert.equal(f.data.hash, m.data.hash);
    // unknown base -> LWW but previous text snapshotted into history
    const lww = await t.api('/file', { method: 'PUT', json: { path: 'n.md', content: 'fresh', baseHash: 'deadbeef' } });
    assert.equal(lww.data.merged, false);
    const hist = await t.api('/history?path=n.md');
    assert.ok(hist.data.some((v: any) => v.hash === m.data.hash));
    const old = await t.api(`/history/version?path=n.md&hash=${m.data.hash}`);
    assert.equal(old.data.content, m.data.content);
    const rest = await t.api('/history/restore', { method: 'POST', json: { path: 'n.md', hash: m.data.hash } });
    assert.equal(rest.status, 200);
    assert.equal((await t.api('/file?path=n.md')).data.content, m.data.content);
    // identical content -> no rev bump
    const rev = (await t.api('/health')).data.rev;
    await t.api('/file', { method: 'PUT', json: { path: 'n.md', content: m.data.content } });
    assert.equal((await t.api('/health')).data.rev, rev);
  } finally { await t.cleanup(); }
});
