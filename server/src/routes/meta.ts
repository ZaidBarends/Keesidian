import { Router } from 'express';
import type { Core } from '../core.js';
import { badRequest } from '../errors.js';
import { bodyObj, origin, qstr } from './util.js';

export function metaRouter(core: Core): Router {
  const r = Router();

  r.get('/health', (_req, res) => { res.json({ ok: true, name: 'keesidian', version: core.cfg.version, rev: core.rev }); });

  r.get('/index', (req, res) => {
    const { rev, json } = core.indexJson();
    const etag = `"${core.serverId}-${rev}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-cache');
    if (req.headers['if-none-match']?.split(/\s*,\s*/).includes(etag)) { res.status(304).end(); return; }
    res.type('application/json').send(json);
  });

  r.get('/search', (req, res) => {
    const q = qstr(req, 'q', false);
    const lim = req.query.limit === undefined ? 100 : Number(req.query.limit);
    if (!Number.isFinite(lim) || lim < 1) throw badRequest('invalid limit');
    res.json({ results: core.search(q, Math.min(Math.floor(lim), 2000)) });
  });

  r.get('/changes', (req, res) => {
    const since = req.query.since === undefined ? 0 : Number(req.query.since);
    if (!Number.isInteger(since) || since < 0) throw badRequest('since must be a non-negative integer');
    res.json(core.journal.since(since));
  });

  r.get('/history', async (req, res) => { res.json(await core.history(qstr(req, 'path'))); });
  r.get('/history/version', async (req, res) => { res.json(await core.historyVersion(qstr(req, 'path'), qstr(req, 'hash'))); });
  r.post('/history/restore', async (req, res) => {
    const b = bodyObj(req);
    res.json(await core.restore(b.path, b.hash, origin(req)));
  });

  return r;
}
