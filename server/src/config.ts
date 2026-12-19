import path from 'node:path';
import fs from 'node:fs';

export interface Config {
  port: number;
  vaultDir: string;
  dataDir: string;
  staticDir: string | null;
  maxUploadMb: number;
  watchPolling: boolean;
  version: string;
}

function readVersion(): string {
  try {
    const url = new URL('../package.json', import.meta.url);
    return JSON.parse(fs.readFileSync(url, 'utf8')).version ?? '1.0.0';
  } catch { return '1.0.0'; }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const vaultDir = path.resolve(env.VAULT_DIR || './vault');
  const dataDir = path.resolve(env.DATA_DIR || path.join(path.dirname(vaultDir), 'data'));
  const port = Number(env.PORT || 8787);
  const maxUploadMb = Number(env.MAX_UPLOAD_MB || 512);
  return {
    port: Number.isFinite(port) ? port : 8787,
    vaultDir,
    dataDir,
    staticDir: env.STATIC_DIR ? path.resolve(env.STATIC_DIR) : null,
    maxUploadMb: Math.min(Number.isFinite(maxUploadMb) && maxUploadMb > 0 ? maxUploadMb : 512, 4096),
    watchPolling: /^(1|true|yes)$/i.test(env.WATCH_POLLING || ''),
    version: readVersion(),
  };
}
