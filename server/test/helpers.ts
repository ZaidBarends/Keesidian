import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start } from '../src/index.js';

export async function boot(opts: { watch?: boolean; files?: Record<string, string | Buffer>; env?: Record<string, string> } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kees-test-'));
  const vault = path.join(base, 'vault');
  fs.mkdirSync(vault, { recursive: true });
  for (const [p, c] of Object.entries(opts.files ?? {})) {
    const abs = path.join(vault, p);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, c);
  }
  if (!opts.files) fs.writeFileSync(path.join(vault, 'seed.md'), '# seed\n'); // prevents the Welcome note
  const s = await start({ VAULT_DIR: vault, DATA_DIR: path.join(base, 'data'), PORT: '0', ...opts.env } as any, { watch: opts.watch ?? false });
  const url = `http://127.0.0.1:${s.port}`;
  const api = async (p: string, init: RequestInit & { json?: unknown } = {}) => {
    const headers: Record<string, string> = { ...(init.headers as any) };
    let body = init.body;
    if (init.json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(init.json); }
    const res = await fetch(url + '/api' + p, { ...init, headers, body });
    const text = await res.text();
    let data: any = text;
    try { data = JSON.parse(text); } catch { /* text */ }
    return { status: res.status, data, res };
  };
  const cleanup = async () => { await s.close(); fs.rmSync(base, { recursive: true, force: true }); };
  return { ...s, base, vault, url, api, cleanup };
}
