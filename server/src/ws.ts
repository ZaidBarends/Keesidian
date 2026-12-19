import type { Server } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Core } from './core.js';
import type { WsServerMessage } from './types.js';

export function attachWs(server: Server, core: Core) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const alive = new WeakMap<WebSocket, boolean>();

  server.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try { pathname = new URL(req.url ?? '/', 'http://x').pathname; } catch { /* ignore */ }
    if (pathname !== '/ws') { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  const send = (ws: WebSocket, m: WsServerMessage) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };
  const broadcast = (m: WsServerMessage) => { const s = JSON.stringify(m); for (const c of wss.clients) if (c.readyState === c.OPEN) c.send(s); };

  wss.on('connection', (ws) => {
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));
    ws.on('error', () => undefined);
    ws.on('message', (data) => {
      alive.set(ws, true);
      try {
        const msg = JSON.parse(data.toString());
        if (msg?.type === 'ping') send(ws, { type: 'pong' });
      } catch { /* ignore malformed */ }
    });
    send(ws, { type: 'hello', serverId: core.serverId, rev: core.rev });
  });

  const onChange = (c: import('./types.js').Change) => broadcast({ type: 'change', ...c });
  const onConfig = (e: { name: string; rev: number }) => broadcast({ type: 'config', name: e.name, rev: e.rev });
  const onThemes = () => broadcast({ type: 'themes' });
  core.on('change', onChange);
  core.on('config', onConfig);
  core.on('themes', onThemes);

  const heartbeat = setInterval(() => {
    for (const c of wss.clients) {
      if (alive.get(c) === false) { c.terminate(); continue; }
      alive.set(c, false);
      try { c.ping(); } catch { /* ignore */ }
    }
  }, 30_000);
  heartbeat.unref?.();

  return {
    wss,
    async close() {
      clearInterval(heartbeat);
      core.off('change', onChange); core.off('config', onConfig); core.off('themes', onThemes);
      for (const c of wss.clients) c.close(1001, 'server shutting down');
      await new Promise<void>((r) => wss.close(() => r()));
    },
  };
}
