import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// Sonner adds its styles through an inline <style>, which our Content-Security-Policy refuses.
// The same styles come from sonner/dist/styles.css (see web/src/index.css), so the call is removed.
const sonnerWithoutInlineStyle: Plugin = {
  name: 'sonner-without-inline-style',
  transform(code, id) {
    if (!/sonner\/dist\/index\.mjs/.test(id)) return null;
    return { code: code.replace(/^__insertCSS\(/m, 'void ('), map: null };
  },
};

// The React app in web/ is built into dist/web and served by the Node server. In development,
// run the server on port 3000 and `npm run dev:web` next to it.
export default defineConfig({
  root: 'web',
  plugins: [react(), tailwindcss(), sonnerWithoutInlineStyle],
  resolve: { alias: { '@': resolve(import.meta.dirname, 'web/src') } },
  build: { outDir: '../dist/web', emptyOutDir: true, license: { fileName: 'assets/third-party-licenses.md' }, chunkSizeWarningLimit: 900 },
  server: { proxy: { '/api': process.env.API_TARGET ?? 'http://127.0.0.1:3000' } },
});
