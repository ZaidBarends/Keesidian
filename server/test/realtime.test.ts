import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { boot } from './helpers.js';

function connect(url: string) {
  const ws = new WebSocket(url.replace('http', 'ws') + '/ws');
  const msgs: any[] = [];
  const waiters: { pred: (m: any) => boolean; res: (m: any) => void }[] = [];
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    msgs.push(m);
    for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].pred(m)) { waiters[i].res(m); waiters.splice(i, 1); }
  });
  const wait = (pred: (m: any) => boolean, ms = 5000) => new Promise<any>((res, rej) => {
    const hit = msgs.find(pred);
    if (hit) return res(hit);
    const t = setTimeout(() => rej(new Error('timeout waiting for ws message; got ' + JSON.stringify(msgs))), ms);
    waiters.push({ pred, res: (m) => { clearTimeout(t); res(m); } });
  });
  return new Promise<{ ws: WebSocket; msgs: any[]; wait: typeof wait }>((res, rej) => { ws.on('open', () => res({ ws, msgs, wait })); ws.on('error', rej); });
}

test('WebSocket: hello, ping/pong, change events with origin, config + themes events', async () => {
  const t = await boot();
  try {
    const c = await connect(t.url);
    const hello = await c.wait((m) => m.type === 'hello');
    assert.equal(hello.rev, t.core.rev);
    assert.ok(hello.serverId);
    c.ws.send(JSON.stringify({ type: 'hello', clientId: 'abc' }));
    c.ws.send(JSON.stringify({ type: 'ping' }));
    await c.wait((m) => m.type === 'pong');
    c.ws.send('not json');
    await t.api('/file', { method: 'PUT', json: { path: 'ws/n.md', content: 'x' }, headers: { 'X-Client-Id': 'writer-1' } });
    const mk = await c.wait((m) => m.type === 'change' && m.op === 'mkdir');
    assert.equal(mk.path, 'ws');
    const ch = await c.wait((m) => m.type === 'change' && m.op === 'create' && m.path === 'ws/n.md');
    assert.equal(ch.origin, 'writer-1');
    assert.ok(ch.hash && ch.mtime && ch.rev > 0);
    await t.api('/move', { method: 'POST', json: { from: 'ws/n.md', to: 'ws/m.md' } });
    const rn = await c.wait((m) => m.type === 'change' && m.op === 'rename');
    assert.deepEqual([rn.from, rn.path], ['ws/n.md', 'ws/m.md']);
    await t.api('/file?path=ws/m.md', { method: 'DELETE' });
    await c.wait((m) => m.type === 'change' && m.op === 'delete' && m.path === 'ws/m.md');
    await t.api('/config/appearance', { method: 'PUT', json: { a: 1 } });
    const cf = await c.wait((m) => m.type === 'config');
    assert.equal(cf.name, 'appearance');
    await t.api('/snippets/s', { method: 'PUT', json: { css: 'a{}' } });
    await c.wait((m) => m.type === 'themes');
    // non /ws upgrade is refused
    const bad = new WebSocket(t.url.replace('http', 'ws') + '/other');
    await new Promise<void>((res) => { bad.on('error', () => res()); bad.on('close', () => res()); });
    c.ws.close();
  } finally { await t.cleanup(); }
});

test('watcher: external create/modify/delete/folder events are indexed, journaled and broadcast; own writes are not duplicated', async () => {
  const t = await boot({ watch: true });
  try {
    const c = await connect(t.url);
    await c.wait((m) => m.type === 'hello');
    // own write must produce exactly one journal entry
    const before = t.core.rev;
    await t.api('/file', { method: 'PUT', json: { path: 'own.md', content: 'own [[ext]]' } });
    await new Promise((r) => setTimeout(r, 900));
    assert.equal(t.core.rev, before + 1);
    // external create
    fs.mkdirSync(path.join(t.vault, 'dropped/inner'), { recursive: true });
    fs.writeFileSync(path.join(t.vault, 'dropped/inner/ext.md'), '# External\n[[own]] #outside\n');
    const created = await c.wait((m) => m.type === 'change' && m.op === 'create' && m.path === 'dropped/inner/ext.md');
    assert.ok(created.hash);
    let idx = (await t.api('/index')).data;
    assert.equal(idx.notes['dropped/inner/ext.md'].links[0].resolved, 'own.md');
    assert.equal(idx.notes['own.md'].links[0].resolved, 'dropped/inner/ext.md');
    assert.deepEqual(idx.notes['dropped/inner/ext.md'].tags.map((x: any) => x.tag), ['#outside']);
    assert.ok((await t.api('/tree')).data.entries.some((e: any) => e.path === 'dropped/inner' && e.type === 'folder'));
    // external edit
    fs.writeFileSync(path.join(t.vault, 'dropped/inner/ext.md'), '# Edited externally\n');
    const mod = await c.wait((m) => m.type === 'change' && m.op === 'modify' && m.path === 'dropped/inner/ext.md');
    assert.ok(mod.rev > created.rev);
    assert.equal((await t.api('/file?path=dropped/inner/ext.md')).data.content, '# Edited externally\n');
    // external delete
    fs.unlinkSync(path.join(t.vault, 'dropped/inner/ext.md'));
    await c.wait((m) => m.type === 'change' && m.op === 'delete' && m.path === 'dropped/inner/ext.md');
    idx = (await t.api('/index')).data;
    assert.equal(idx.notes['dropped/inner/ext.md'], undefined);
    assert.equal(idx.notes['own.md'].links[0].resolved, null);
    fs.rmSync(path.join(t.vault, 'dropped'), { recursive: true });
    await c.wait((m) => m.type === 'change' && m.op === 'rmdir' && m.path === 'dropped');
    // external config edit -> config event; hidden/tmp files ignored
    fs.mkdirSync(path.join(t.vault, '.obsidian'), { recursive: true });
    fs.writeFileSync(path.join(t.vault, '.obsidian/hotkeys.json'), '{}');
    await c.wait((m) => m.type === 'config' && m.name === 'hotkeys');
    fs.writeFileSync(path.join(t.vault, '.hidden.md'), 'x');
    await new Promise((r) => setTimeout(r, 600));
    assert.ok(!(await t.api('/tree')).data.entries.some((e: any) => e.path.startsWith('.')));
    c.ws.close();
  } finally { await t.cleanup(); }
});
