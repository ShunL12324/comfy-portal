import { defineConfig } from 'astro/config';

// The site is served by GitHub Pages at https://shunl12324.github.io/comfy-portal. The addresses /privacy, /terms and
// /guide/… are used by the app and by App Store Connect, so files keep their names: privacy.html, guide/index.html.
export default defineConfig({
  site: 'https://shunl12324.github.io',
  base: '/comfy-portal',
  build: { format: 'preserve', assets: 'assets', inlineStylesheets: 'never' },
  devToolbar: { enabled: false },
  vite: { build: { chunkSizeWarningLimit: 900 } },
});
