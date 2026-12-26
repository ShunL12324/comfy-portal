# The website

<https://comfyportal.com>, in English and Chinese. Built with [Astro](https://astro.build) and [three.js](https://threejs.org). A push to `main` publishes it (`.github/workflows/deploy-docs.yml`).

```bash
pnpm install
pnpm dev                                  # http://localhost:4321
pnpm build && python3 scripts/check.py    # links, anchors, addresses, the words of the legal pages
```

**The day version 2.0 is in the App Store:** set `OUT` to `true` in `src/copy/release.ts`.

- **Words** are in `src/copy/`, English and Chinese side by side. Privacy and terms are read from `docs/*.md`, which the app bundles, too: change them there.
- **Addresses** stay as they are. The app and App Store Connect use `/privacy`, `/terms` and `/guide/…`, also under `/zh`. `?embed=1&theme=dark` (or `light`) shows a page inside the app. Anchors of the former pages are in `src/copy/old.ts`.
- **The home page** is one 3D stage that is played by scrolling. `src/stage/score.ts` says where everything is at each moment, `src/scripts/home.ts` ties it to the page. With reduced motion, or without scripts, each act is a picture.
- **Fonts** hold only the Chinese characters the site uses. Run `scripts/fonts.py` when the Chinese words change.
- **Pictures** come from the other files in `scripts/`; each one says at its top what it makes and when to run it again.
- **`public/readme/`** holds the pictures of the repository's READMEs and issue forms. They are here because GitHub often fails to load pictures from a repository. The pages of the site don't use them.
