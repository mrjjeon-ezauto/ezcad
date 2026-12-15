import { defineConfig } from 'vite';
import { readFileSync, mkdirSync, copyFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// Copy the LibreDWG WASM binary next to the bundle (served at /wasm/).
mkdirSync('public/wasm', { recursive: true });
copyFileSync('node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm', 'public/wasm/libredwg-web.wasm');

export default defineConfig({
  base: './',
  clearScreen: false,
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { port: 1420, strictPort: true },
  build: { target: 'es2022', outDir: 'dist', chunkSizeWarningLimit: 4000 },
  optimizeDeps: { exclude: ['@mlightcad/libredwg-web'] },
});
