import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';

// The site is served by GitHub Pages. Its former address, https://shunl12324.github.io/comfy-portal/…, is in version 1.1.0 of the app
// and in App Store Connect; GitHub sends it on to the same path here. So /privacy, /terms and /guide/… stay as they are, and files keep
// their names: privacy.html, guide/index.html.
const site = 'https://comfyportal.com';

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

// For search engines: the pages by the address each of them names as its own.
const map = {
  name: 'map',
  hooks: {
    'astro:build:done': ({ dir }) => {
      const root = fileURLToPath(dir);
      const pages = readdirSync(root, { recursive: true }).filter((file) => file.endsWith('.html') && file !== '404.html');
      const own = pages.map((file) => /<link rel="canonical" href="([^"]+)"/.exec(readFileSync(join(root, file), 'utf8'))[1]);
      const list = [...new Set(own)].sort().map((address) => `  <url><loc>${address}</loc></url>`);
      writeFileSync(join(root, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${list.join('\n')}\n</urlset>\n`);
      writeFileSync(join(root, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${site}/sitemap.xml\n`);
    },
  },
};

export default defineConfig({
  site,
  build: { format: 'preserve', assets: 'assets', inlineStylesheets: 'never' },
  devToolbar: { enabled: false },
  integrations: [slashes, map],
  vite: { build: { chunkSizeWarningLimit: 900 }, plugins: [older] },
});
