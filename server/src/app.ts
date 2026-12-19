import express, { type ErrorRequestHandler } from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import type { Core } from './core.js';
import { HttpError } from './errors.js';
import { filesRouter } from './routes/files.js';
import { metaRouter } from './routes/meta.js';
import { configRouter } from './routes/config.js';

export function createApp(core: Core) {
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', 'weak');
  app.use(cors({ origin: '*', exposedHeaders: ['Content-Range', 'Accept-Ranges', 'Content-Length', 'ETag'], maxAge: 86400 }));

  const api = express.Router();
  api.use(express.json({ limit: '48mb' }));
  api.use(filesRouter(core));
  api.use(metaRouter(core));
  api.use(configRouter(core));
  api.use((_req, _res, next) => next(new HttpError(404, 'Unknown API endpoint')));
  app.use('/api', api);

  const dir = core.cfg.staticDir;
  if (dir && fs.existsSync(dir)) {
    const indexHtml = path.join(dir, 'index.html');
    app.use(express.static(dir, {
      index: false,
      setHeaders: (res, file) => {
        if (/\.html$/.test(file) || /(^|[\\/])(sw\.js|service-worker\.js|manifest\.webmanifest)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
        else if (/[\\/]assets[\\/]/.test(file)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }));
    app.use((req, res, next) => {
      if ((req.method !== 'GET' && req.method !== 'HEAD') || req.path === '/ws' || req.path.startsWith('/api/') || req.path === '/api') return next();
      if (path.extname(req.path) && req.path !== '/') return next(); // missing asset => 404
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml, (err) => { if (err) next(err); });
    });
  }

  app.use((req, _res, next) => next(new HttpError(404, `Not found: ${req.path}`)));

  const onError: ErrorRequestHandler = (err, req, res, _next) => {
    let status = 500;
    let message = 'Internal server error';
    if (err instanceof HttpError) { status = err.status; message = err.message; }
    else if (err && typeof err === 'object' && typeof (err as any).status === 'number' && (err as any).status >= 400 && (err as any).status < 600) {
      status = (err as any).status;
      message = (err as any).type === 'entity.parse.failed' ? 'Invalid JSON body' : (err as any).type === 'entity.too.large' ? 'Request body too large' : String((err as any).message ?? message);
    } else if (err?.code === 'ENOENT') { status = 404; message = 'Not found'; }
    else if (err?.code === 'ENAMETOOLONG') { status = 400; message = 'Name too long'; }
    else if (err?.code === 'EISDIR' || err?.code === 'ENOTDIR') { status = 409; message = 'Path type conflict'; }
    else console.error(`[error] ${req.method} ${req.originalUrl}`, err);
    if (res.headersSent) { res.destroy(); return; }
    res.status(status).json({ error: message });
  };
  app.use(onError);
  return app;
}
