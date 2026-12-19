import { Router } from 'express';
import multer from 'multer';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Core } from '../core.js';
import { badRequest, HttpError } from '../errors.js';
import { bodyObj, origin, qstr } from './util.js';

/** busboy hands us latin1-decoded names; recover UTF-8 when that is what was sent */
export function fixName(name: string): string {
  if (/[^\u0000-\u00ff]/.test(name)) return name;
  const fixed = Buffer.from(name, 'latin1').toString('utf8');
  return fixed.includes('\ufffd') ? name : fixed;
}

const SANDBOX_EXT = /\.(html?|svg|xhtml)$/i;

export function filesRouter(core: Core): Router {
  const r = Router();
  const tmpDir = path.join(core.cfg.dataDir, 'tmp');
  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => { fsp.mkdir(tmpDir, { recursive: true }).then(() => cb(null, tmpDir), (e) => cb(e, tmpDir)); },
      filename: (_req, _file, cb) => cb(null, `up-${crypto.randomBytes(8).toString('hex')}`),
    }),
    limits: { fileSize: core.cfg.maxUploadMb * 1024 * 1024, files: 200 },
  });

  r.get('/tree', (_req, res) => { res.json(core.tree()); });

  r.get('/file', async (req, res) => { res.json(await core.readFile(qstr(req, 'path'))); });

  r.put('/file', async (req, res) => {
    const b = bodyObj(req);
    const baseHash = b.baseHash === undefined || b.baseHash === null ? undefined : b.baseHash;
    res.json(await core.putFile(b.path, b.content, baseHash as string | undefined, origin(req)));
  });

  r.delete('/file', async (req, res) => { await core.deleteFile(qstr(req, 'path'), origin(req)); res.json({ ok: true }); });

  r.post('/folder', async (req, res) => { await core.mkdir(bodyObj(req).path, origin(req)); res.json({ ok: true }); });
  r.delete('/folder', async (req, res) => { await core.deleteFolder(qstr(req, 'path'), origin(req)); res.json({ ok: true }); });

  r.post('/move', async (req, res) => {
    const b = bodyObj(req);
    const update = b.updateLinks === undefined ? true : b.updateLinks === true;
    res.json(await core.move(b.from, b.to, update, origin(req)));
  });

  r.post('/upload', (req, res, next) => {
    upload.array('file')(req, res, (err: unknown) => {
      if (err) {
        if (err instanceof multer.MulterError) return next(new HttpError(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400, err.message));
        return next(err);
      }
      next();
    });
  }, async (req, res) => {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    try {
      if (!files.length) throw badRequest('no file uploaded (multipart field "file")');
      const dir = typeof req.query.dir === 'string' ? req.query.dir : '';
      const nameOverride = typeof req.query.name === 'string' && req.query.name ? req.query.name : undefined;
      const out = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        out.push(await core.saveUpload(f.path, fixName(f.originalname || 'file'), dir, i === 0 ? nameOverride : undefined, origin(req)));
      }
      res.json(out);
    } finally {
      await Promise.all(files.map((f) => fsp.rm(f.path, { force: true }).catch(() => undefined)));
    }
  });

  r.get('/raw', async (req, res, next) => {
    const { abs, rel, mime } = await core.rawFile(qstr(req, 'path'));
    res.setHeader('Content-Type', /^(text\/|application\/(json|javascript|xml))/.test(mime) ? `${mime}; charset=utf-8` : mime);
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (SANDBOX_EXT.test(rel)) res.setHeader('Content-Security-Policy', 'sandbox');
    res.sendFile(abs, { dotfiles: 'allow', cacheControl: false, acceptRanges: true, etag: true, lastModified: true }, (err) => {
      if (err && !res.headersSent) next(err);
    });
  });

  return r;
}
