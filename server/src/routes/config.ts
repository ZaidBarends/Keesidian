import { Router } from 'express';
import multer from 'multer';
import type { Core } from '../core.js';
import { badRequest } from '../errors.js';
import { communityThemes, installFromRepo } from '../themes.js';
import { bodyObj } from './util.js';

export function configRouter(core: Core): Router {
  const r = Router();
  const mem = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 4 } });

  r.get('/config/:name', async (req, res) => { res.json(await core.getConfig(req.params.name)); });
  r.put('/config/:name', async (req, res) => {
    const b = req.body;
    await core.putConfig(req.params.name, b);
    res.json({ ok: true });
  });

  /* ---------------- themes ---------------- */
  r.get('/themes', async (_req, res) => { res.json(await core.themes.list()); });
  r.get('/themes/community', async (_req, res) => { res.json(await communityThemes()); });
  r.post('/themes/install', async (req, res) => {
    const info = await installFromRepo(core.themes, bodyObj(req).repo);
    core.notifyThemes();
    res.json(info);
  });
  r.post('/themes/upload', mem.fields([{ name: 'theme.css', maxCount: 1 }, { name: 'manifest.json', maxCount: 1 }]), async (req, res) => {
    const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
    const css = files['theme.css']?.[0];
    if (!css) throw badRequest('theme.css file is required');
    const name = typeof req.body?.name === 'string' ? req.body.name : undefined;
    const info = await core.themes.install({ name, css: css.buffer, manifest: files['manifest.json']?.[0]?.buffer });
    core.notifyThemes();
    res.json(info);
  });
  r.get('/themes/:name/css', async (req, res) => {
    const css = await core.themes.css(String(req.params.name));
    res.type('text/css; charset=utf-8').set('Cache-Control', 'no-cache').send(css);
  });
  r.delete('/themes/:name', async (req, res) => {
    await core.themes.remove(String(req.params.name));
    core.notifyThemes();
    res.json({ ok: true });
  });

  /* ---------------- snippets ---------------- */
  r.get('/snippets', async (_req, res) => { res.json(await core.themes.listSnippets()); });
  r.get('/snippets/:name/css', async (req, res) => {
    res.type('text/css; charset=utf-8').set('Cache-Control', 'no-cache').send(await core.themes.snippetCss(String(req.params.name)));
  });
  r.put('/snippets/:name', async (req, res) => {
    await core.themes.putSnippet(String(req.params.name), bodyObj(req).css);
    core.notifyThemes();
    res.json({ ok: true });
  });
  r.delete('/snippets/:name', async (req, res) => {
    await core.themes.removeSnippet(String(req.params.name));
    core.notifyThemes();
    res.json({ ok: true });
  });

  return r;
}
