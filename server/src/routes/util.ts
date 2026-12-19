import type { Request } from 'express';
import { badRequest } from '../errors.js';

/** required single string query parameter */
export function qstr(req: Request, name: string, required = true): string {
  const v = req.query[name];
  if (typeof v === 'string') return v;
  if (v === undefined && !required) return '';
  throw badRequest(`query parameter "${name}" is required`);
}

export function origin(req: Request): string | undefined {
  const h = req.header('x-client-id');
  return h && h.length <= 100 ? h : undefined;
}

export function bodyObj(req: Request): Record<string, unknown> {
  const b = req.body;
  if (b && typeof b === 'object' && !Array.isArray(b)) return b as Record<string, unknown>;
  throw badRequest('JSON object body required');
}
