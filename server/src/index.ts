import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { Core } from './core.js';
import { createApp } from './app.js';
import { attachWs } from './ws.js';

export async function start(env: NodeJS.ProcessEnv = process.env, opts: { watch?: boolean } = {}) {
  const cfg = loadConfig(env);
  const core = new Core(cfg);
  await core.init(opts);
  const app = createApp(core);
  const server = http.createServer(app);
  server.requestTimeout = 0; // long uploads
  server.headersTimeout = 60_000;
  const ws = attachWs(server, core);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(cfg.port, '0.0.0.0', () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : cfg.port;
  console.log(`Keesidian server ${cfg.version} listening on :${port}`);
  console.log(`  vault: ${cfg.vaultDir}\n  data:  ${cfg.dataDir}${cfg.staticDir ? `\n  web:   ${cfg.staticDir}` : ''}`);

  let closing: Promise<void> | null = null;
  const close = () => closing ??= (async () => {
    await ws.close();
    await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections?.(); });
    await core.close();
  })();
  return { core, server, port, close };
}

const isMain = !!process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
if (isMain) {
  start().then((s) => {
    const shutdown = (sig: string) => {
      console.log(`${sig} received, shutting down...`);
      const t = setTimeout(() => process.exit(1), 10_000);
      t.unref();
      s.close().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  }).catch((e) => { console.error('fatal:', e); process.exit(1); });
}
