"""fonts.py: the Chinese type of the site. Takes the characters of everything written in Chinese (src/copy, the guides, the legal pages)
and cuts IBM Plex Sans SC down to them. Run it again when the words change. Needs fonttools and brotli, and the fonts in FONTS."""
import glob, os, re, sys
from fontTools import subset
HERE = os.path.dirname(os.path.abspath(__file__)); FONTS = os.environ.get('FONTS', os.path.expanduser('~/Movies/ComfyPortal-Promo/fonts'))
text = ''
for f in glob.glob(f'{HERE}/../src/**/*.ts', recursive=True) + glob.glob(f'{HERE}/../src/**/*.astro', recursive=True): text += open(f, encoding='utf-8').read()
legal = ''.join(open(f, encoding='utf-8').read() for f in glob.glob(f'{HERE}/../../docs/zh/*.md') + glob.glob(f'{HERE}/../../docs/zh/guide/*.md'))
pick = lambda s: {c for c in s if '\u2000' <= c <= '\u206f' or '\u3000' <= c <= '\u303f' or '\u4e00' <= c <= '\u9fff' or '\uff00' <= c <= '\uffef'}
for w, chars in (('Regular', pick(text) | pick(legal)), ('Medium', pick(text) | pick(''.join(re.findall(r'^#+ .*$|\*\*.*?\*\*|^\|.*$', legal, re.M))))):
    o = subset.Options(); o.flavor = 'woff2'; o.layout_features = ['kern', 'palt', 'halt', 'locl']; o.hinting = False; o.desubroutinize = True
    font = subset.load_font(f'{FONTS}/IBMPlexSansSC-{w}.ttf', o); s = subset.Subsetter(o); s.populate(unicodes=[ord(c) for c in chars]); s.subset(font)
    out = f'{HERE}/../public/fonts/plex-sc-{w}.woff2'; subset.save_font(font, out, o); print(w, len(chars), os.path.getsize(out) // 1024, 'KB')
