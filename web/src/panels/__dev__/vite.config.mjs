// Standalone dev harness for the PANELS/KANBAN agent (not part of the product build).
// Run from web/:  npx vite --config src/panels/__dev__/vite.config.mjs   then open http://localhost:5199/
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../..');
export default defineConfig({
  root: here,
  plugins: [react()],
  server: { port: 5199, fs: { allow: [path.resolve(src, '..')] } },
  resolve: {
    alias: [
      { find: /^(\.\.\/)+store\/vault$/, replacement: path.join(here, 'mockVault.ts') },
      { find: /^(\.\.\/)+layout\/workspace$/, replacement: path.join(here, 'mockWorkspace.ts') },
    ],
  },
});
