"""act-assets.py: the pictures and clips of the acts below the first screen, made from the film project (~/Movies/ComfyPortal-Promo).
`page`    the run page of the app, once without its three cards, and the cards that float in the dark before they settle on it
`clip`    the recording that plays there, up to the noise in the preview
`gallery` the gallery on an iPad, once without its works, and the works in a higher resolution
`story`   the picture that the agent brings back
page.json and gallery.json say where everything lies."""
import json, os, subprocess, sys, tempfile
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

FILM = os.path.expanduser('~/Movies/ComfyPortal-Promo')
HERE = os.path.dirname(os.path.abspath(__file__)); OUT, CODE = f'{HERE}/../public/stage', f'{HERE}/../src/stage'
kb = lambda f: f'{f} {os.path.getsize(f"{OUT}/{f}") // 1024} KB'
F = f'{FILM}/footage'; W, H = 886, 1926
FIRST = 74  # the page is scrolled to its three cards
CARDS = {'prompt': (36, 517, 850, 806), 'sampler': (36, 829, 850, 1196), 'lora': (36, 1220, 850, 1608)}


def frame(d, i):
    """A picture of the recording, without the bar at the side that shows how far the page is scrolled."""
    a = np.asarray(Image.open(f'{F}/{d}/{i:04d}.jpg').convert('RGB')).astype(np.float32)
    if d == 'store-run' and i < 134:
        l, r = a[:, 864:867].mean(1), a[:, 883:886].mean(1); k = np.linspace(0, 1, 17)[None, :, None]; a[:, 867:884] = l[:, None] * (1 - k) + r[:, None] * k
    return a


def page():
    a = frame('store-run', FIRST); bare = a.copy()
    for x0, y0, x1, y1 in CARDS.values():
        even = lambda v: np.stack([np.convolve(np.pad(v[:, c], 60, 'edge'), np.hanning(121) / np.hanning(121).sum(), 'valid') for c in range(3)], 1)
        l, r = even(a[y0 - 2:y1 + 2, 6:30].mean(1)), even(a[y0 - 2:y1 + 2, 856:866].mean(1)); k = np.linspace(0, 1, x1 - x0 + 4)[None, :, None]; fill = l[:, None] * (1 - k) + r[:, None] * k
        bare[y0 - 2:y1 + 2, x0 - 2:x1 + 2] = fill
    soft = np.asarray(Image.fromarray(np.clip(bare, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(26))).astype(np.float32); m = np.zeros((H, W, 1), np.float32); m[505:1620, 26:860] = 1
    m = np.asarray(Image.fromarray((m[..., 0] * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(4))).astype(np.float32)[..., None] / 255; bare = bare * (1 - m) + soft * m
    save = lambda v, f: Image.fromarray(np.clip(v, 0, 255).astype(np.uint8)).resize((804, 1748), Image.LANCZOS).save(f'{OUT}/{f}', quality=64, speed=4)
    save(a, 'run.avif'); save(bare, 'run-bare.avif'); print(kb('run.avif'), kb('run-bare.avif'))
    # The three cards of the page as they are, and three more in the same hand that stay in the dark.
    im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)); faces = {n: im.crop(r) for n, r in CARDS.items()} | drawn(); wide = 814 * 2 + 4
    at, x, y, row = {}, 0, 0, 0
    for n, c in faces.items():
        if x + c.width > wide: x, y, row = 0, y + row + 4, 0
        at[n] = (x, y); x += c.width + 4; row = max(row, c.height)
    high = y + row; sheet = Image.new('RGB', (wide, high), (29, 29, 32))
    for n, c in faces.items(): sheet.paste(c, at[n])
    sheet.save(f'{OUT}/nodes.avif', quality=66, speed=4); print(kb('nodes.avif'), sheet.size)
    pt = 402 / W
    json.dump({n: {'ratio': round(c.height / c.width, 4), 'uv': [round(v, 6) for v in (at[n][0] / wide, at[n][1] / high, c.width / wide, c.height / high)],
                   **({'at': [round((CARDS[n][0] + CARDS[n][2]) / 2 * pt, 2), round((CARDS[n][1] + CARDS[n][3]) / 2 * pt, 2)]} if n in CARDS else {})} for n, c in faces.items()}, open(f'{CODE}/page.json', 'w'), separators=(',', ':'))


def drawn():
    """Cards that are not on the page, drawn like those that are: 814 pixels are 369 points."""
    from playwright.sync_api import sync_playwright
    k = 814 / 369.35
    text = {'checkpoint': ('Load Checkpoint', 'flux1-dev-fp8'), 'negative': ('Negative Prompt', 'blurry, watermark, text'), 'latent': ('Size', '896 × 1120')}
    with tempfile.TemporaryDirectory() as t, sync_playwright() as p:
        b = p.chromium.launch(channel='chrome', headless=True); g = b.new_page(viewport={'width': 420, 'height': 600}, device_scale_factor=k); out = {}
        for n, (a, v) in text.items():
            g.set_content(f'''<style>*{{margin:0;box-sizing:border-box}}body{{background:#1d1d20;font-family:-apple-system,system-ui;-webkit-font-smoothing:antialiased}}
              #c{{width:369.35px;background:linear-gradient(#232226,#1d1d20);padding:17.6px 17.6px 21px;position:relative}}
              h3{{font-size:13px;line-height:16px;font-weight:600;color:#949498;letter-spacing:-.01em}} p{{margin-top:12.5px;font-size:17px;line-height:24px;font-weight:400;color:#f4f4f6;letter-spacing:-.024em}}
              i{{position:absolute;right:21px;top:24px;display:flex;gap:3.2px}} i b{{width:3.6px;height:3.6px;border-radius:9px;background:#77777b}}</style><div id=c><h3>{a}</h3><i><b></b><b></b><b></b></i><p>{v}</p></div>''')
            f = f'{t}/{n}.png'; g.locator('#c').screenshot(path=f); out[n] = Image.open(f).convert('RGB').copy()
        b.close()
    return out


# Where a finger touches the recording (as in the App Store preview): seconds of the recording, points of the screen.
HAND = [
    [(2.53, 52, 440), (2.60, 60, 440), (2.70, 71, 440), (2.80, 82, 440), (2.90, 92, 440), (2.97, 100, 440), (3.17, 111, 440), (3.40, 122, 440), (3.46, 124, 440)],
    'way',
    [(4.50, 240, 824), (4.60, 240, 824)],
]


def hand():
    """The ways of the finger; where it moves the page, it goes with the page (list 1 of the recording's ways) and lifts after 300 points."""
    r = json.load(open(f'{F}/store-run.way.json'))[1]; go = [v - r['way'][0] for v in r['way']]
    a = max(j for j in range(len(go)) if all(abs(v) < 1 for v in go[:j + 1])); b = next(j for j in range(len(go)) if abs(go[j]) >= 300 or j == len(go) - 1)
    return [[((r['first'] + j) / 30, 200, 330 - go[j]) for j in range(a, b + 1)] if w == 'way' else w for w in HAND]


YY, XX = np.mgrid[0:H, 0:W].astype(np.float32); PT = W / 402
soft = lambda x: (lambda u: u * u * (3 - 2 * u))(min(1, max(0, x)))


def touched(a, t, ways):
    """The mark of a finger: a pale disc with a fine edge."""
    a = a.copy()
    for w in ways:
        t0, t1 = w[0][0], w[-1][0]; go = min(soft((t - t0 + .22) / .14), 1 - soft((t - t1 - .04) / .22))
        if go <= 0: continue
        down = soft((t - t0 + .07) / .07) * (1 - soft((t - t1) / .1)); u = min(t1, max(t0, t)); x, y = (float(np.interp(u, [q[0] for q in w], [q[k] for q in w])) * PT for k in (1, 2)); r = (27 - 4 * down) * PT
        d = np.hypot(XX - x, YY - y); a *= 1 - (np.exp(-np.maximum(0, d - r + 2) / 6) * .34 * go)[..., None]
        m = ((np.clip((r - d) / 1.6 + .5, 0, 1) * (.26 + .16 * down) + np.clip(1 - np.abs(d - r + 2) / 2.2, 0, 1) * .30) * go)[..., None]; a = a * (1 - m) + 255 * m
    return a


def clip():
    ways = hand()
    with tempfile.TemporaryDirectory() as t:
        # The page rests for a moment until the finger is there.
        frames = [('store-run', FIRST, i) for i in range(FIRST - 9, FIRST)] + [('store-run', i, i) for i in range(FIRST, 159)] + [('store-gen', i, 0) for i in range(1, 31)]
        for n, (d, i, at) in enumerate(frames): Image.fromarray(np.clip(touched(frame(d, i), (at - 1) / 30, ways) if at else frame(d, i), 0, 255).astype(np.uint8)).save(f'{t}/{n:04d}.png')
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-framerate', '30', '-i', f'{t}/%04d.png', '-vf', 'scale=804:1748:flags=lanczos,setparams=color_trc=bt709:color_primaries=bt709:colorspace=bt709,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '26', '-g', '30',
                        '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-movflags', '+faststart', '-an', f'{OUT}/run.mp4'], check=True)
    # Where the recording ends: for the phone when the page goes on before that.
    Image.fromarray(np.clip(frame(*frames[-1][:2]), 0, 255).astype(np.uint8)).resize((804, 1748), Image.LANCZOS).save(f'{OUT}/run-open.avif', quality=60, speed=4)
    print(kb('run.mp4'), len(frames), 'frames', kb('run-open.avif'))


def gallery():
    art = {}
    for f in sorted(os.listdir(f'{FILM}/art')):
        if f.endswith('.jpg') and not f.startswith('halo'): art[f[:-4]] = Image.open(f'{FILM}/art/{f}').convert('RGB')
    y = ((431, 888), (990, 1519), (1621, 2061)); gone = 1900
    cells = [(40, 404, *y[0]), (417, 720, *y[0]), (733, 1547, *y[0]), (1559, 1925, *y[0]), (1938, 2394, *y[0]), (2406, 2711, *y[0]), (40, 567, *y[1]), (580, 932, *y[1]), (945, 1369, *y[1]), (1382, 1910, *y[1]), (1923, 2345, *y[1]), (2358, 2711, *y[1]),
             (40, 700, *y[2]), (712, 1063, *y[2]), (1077, 1368, *y[2]), (1381, 1733, *y[2]), (1746, 2039, *y[2]), (2051, 2711, *y[2])]
    im = Image.open(f'{FILM}/screenshots/source/pad3.png').convert('RGB'); a = np.asarray(im).astype(np.float32); w, h = im.size; bare = a.copy(); names = []
    for x0, x1, y0, y1 in cells:
        end = min(y1, gone); c = np.asarray(im.crop((x0 + 4, y0 + 4, x1 - 4, end - 4)).resize((40, 40), Image.BOX)).astype(float); part = (end - y0) / (y1 - y0); best = None
        for n, p in art.items():
            if abs(p.width / p.height / ((x1 - x0) / (y1 - y0)) - 1) > .06: continue
            d = np.abs(np.asarray(p.crop((0, 0, p.width, round(p.height * part))).resize((40, 40), Image.BOX)).astype(float) - c).mean()
            if best is None or d < best[0]: best = (d, n)
        names.append(best[1]); print('  ', (x0, y0), best)
        u, v, l, r = max(0, y0 - 5), min(h - 1, y1 + 5), max(0, x0 - 3), min(w, x1 + 4); top = a[u - 3:u, l:r].mean(0); low = a[v - 1:v + 2, l:r].mean(0) if y1 < gone else top * .72
        k = np.linspace(0, 1, v - u)[:, None, None]; fill = Image.fromarray(np.clip(top[None] * (1 - k) + low[None] * k, 0, 255).astype(np.uint8))
        bare[u:v, l:r] = np.asarray(fill.resize((max(2, (r - l) // 40), max(2, (v - u) // 40)), Image.BOX).resize((r - l, v - u), Image.BICUBIC)).astype(np.float32)
    bare = Image.fromarray(np.clip(bare, 0, 255).astype(np.uint8)); dock = Image.new('L', im.size, 0)
    ImageDraw.Draw(dock).rounded_rectangle((1006, 1898, 1597, 2022), 62, fill=255); ImageDraw.Draw(dock).ellipse((1622, 1898, 1746, 2022), fill=255); bare.paste(im, (0, 0), dock.filter(ImageFilter.GaussianBlur(1)))
    size = (2048, 1536); im.resize(size, Image.LANCZOS).save(f'{OUT}/pad.avif', quality=60, speed=4); bare.resize(size, Image.LANCZOS).save(f'{OUT}/pad-empty.avif', quality=62, speed=4); print(kb('pad.avif'), kb('pad-empty.avif'))
    ROW, wide = 440, 2048; faces = {n: art[n].resize((round(ROW * art[n].width / art[n].height), ROW), Image.LANCZOS) for n in names}; at, x, y_ = {}, 0, 0; left = sorted(faces, key=lambda n: -faces[n].width)
    while left:
        n = next((m for m in left if x + faces[m].width <= wide), None)
        if n is None: x, y_ = 0, y_ + ROW + 4; continue
        at[n] = (x, y_); x += faces[n].width + 4; left.remove(n)
    high = y_ + ROW; sheet = Image.new('RGB', (wide, high))
    for n, p in faces.items(): sheet.paste(p, at[n])
    sheet.save(f'{OUT}/cards.avif', quality=60, speed=4); print(kb('cards.avif'), sheet.size)
    json.dump([{'at': [round(v, 5) for v in (x0 / w, y0 / h, (x1 - x0) / w, (y1 - y0) / h)], 'end': round(min(y1, 1990) / h, 5), 'uv': [round(v, 6) for v in (at[n][0] / wide, at[n][1] / high, faces[n].width / wide, ROW / high)]} for (x0, x1, y0, y1), n in zip(cells, names)],
              open(f'{CODE}/gallery.json', 'w'), separators=(',', ':'))


def story():
    im = Image.open(f'{FILM}/art/alley.jpg').convert('RGB'); im.resize((960, 1440), Image.LANCZOS).save(f'{OUT}/night-street.avif', quality=62, speed=4); print(kb('night-street.avif'))
    # The run that broke off: an early step of the same picture, all colour and grain.
    w, h, cell = 640, 960, 4; far = np.asarray(im.resize((w // 8, h // 8), Image.LANCZOS).filter(ImageFilter.GaussianBlur(5.5)).resize((w, h), Image.BICUBIC)).astype(np.float32) / 255; rng = np.random.default_rng(7)
    grain = np.kron(rng.normal(0, 1, (h // cell, w // cell)), np.ones((cell, cell))); tone = np.kron(rng.normal(0, 1, (h // cell, w // cell, 3)), np.ones((cell, cell, 1)))
    lum = far.mean(2, keepdims=True); a = (far * .8 + lum * .2) * .40 + .030; a = a * (1 + grain[..., None] * .34 + tone * .10) + grain[..., None] * .012
    Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).save(f'{OUT}/night-street-broken.avif', quality=48, speed=4); print(kb('night-street-broken.avif'))


for w in sys.argv[1:] or ('page', 'clip', 'gallery', 'story'): globals()[w]()
