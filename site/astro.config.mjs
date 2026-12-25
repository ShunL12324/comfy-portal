import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';

// The site is served by GitHub Pages at https://shunl12324.github.io/comfy-portal. The addresses /privacy, /terms and
// /guide/… are used by the app and by App Store Connect, so files keep their names: privacy.html, guide/index.html.

// The App Store page writes /privacy/ and /terms/, with a slash at the end. GitHub Pages looks for a folder then, so there is one.
const slashes = {
  name: 'slashes',
  hooks: {
    'astro:build:done': ({ dir }) => {
      const root = fileURLToPath(dir);
      for (const file of readdirSync(root, { recursive: true })) {
        if (!file.endsWith('.html') || /(^|\/)(index|404)\.html$/.test(file)) continue;
        const folder = join(root, file.slice(0, -'.html'.length));
        mkdirSync(folder, { recursive: true });
        copyFileSync(join(root, file), join(folder, 'index.html'));
      }
    },
  },
};

// Version 1.1.0 opens the guides in its own window, on iOS 15, too. Astro itself builds for the newest browsers only.
const older = { name: 'older-browsers', configEnvironment: (name) => (name === 'client' ? { build: { target: 'safari15' } } : undefined) };

export default defineConfig({
  site: 'https://shunl12324.github.io',
  base: '/comfy-portal',
  build: { format: 'preserve', assets: 'assets', inlineStylesheets: 'never' },
  devToolbar: { enabled: false },
  integrations: [slashes],
  vite: { build: { chunkSizeWarningLimit: 900 }, plugins: [older] },
});
