"""act-assets.py: the pictures and clips of the acts below the first screen, made from the film project (~/Movies/ComfyPortal-Promo).
Writes the faces of the nodes, the galleries on iPad and iPhone (full, and still empty) with the works that fly into them, and the
recordings of the app that play on the phone. plates.json and gallery.json say where everything lies."""
import json, os, subprocess
import numpy as np
from PIL import Image

FILM = os.path.expanduser('~/Movies/ComfyPortal-Promo')
HERE = os.path.dirname(os.path.abspath(__file__)); OUT, CODE = f'{HERE}/../public/stage', f'{HERE}/../src/stage'
kb = lambda f: f'{f} {os.path.getsize(f"{OUT}/{f}") // 1024} KB'


def shelf(sizes, wide):
    """Rows of pictures: {name: (x, y)} and the height."""
    x = y = row = 0; at = {}
    for n, (w, h) in sizes.items():
        if x + w > wide: x, y, row = 0, y + row + 4, 0
        at[n] = (x, y); x += w + 4; row = max(row, h)
    return at, y + row


def nodes():
    names = 'checkpoint image lora adapter mask prompt negative latent control sampler decode upscale video'.split()
    faces = {n: Image.open(f'{FILM}/art/plates/{n}.png').convert('RGB') for n in names}
    faces = {n: im.resize((640, round(im.height * 640 / im.width)), Image.LANCZOS) for n, im in faces.items()}
    order = dict(sorted(faces.items(), key=lambda p: -p[1].height)); wide = 644 * 4 - 4
    at, high = shelf({n: im.size for n, im in order.items()}, wide); sheet = Image.new('RGB', (wide, high), (27, 27, 30))
    for n, im in order.items(): sheet.paste(im, at[n])
    sheet.save(f'{OUT}/nodes.avif', quality=60, speed=4)
    json.dump({n: {'ratio': round(faces[n].height / 640, 4), 'uv': [round(v, 6) for v in (at[n][0] / wide, at[n][1] / high, 640 / wide, faces[n].height / high)]} for n in names}, open(f'{CODE}/nodes.json', 'w'), separators=(',', ':'))
    print(kb('nodes.avif'), sheet.size)


ART = {}
for f in sorted(os.listdir(f'{FILM}/art')):
    if f.endswith('.jpg') and not f.startswith('halo'):
        im = Image.open(f'{FILM}/art/{f}').convert('RGB'); ART[f[:-4]] = (im, np.asarray(im.resize((24, 24), Image.BOX)).astype(float))


def gallery(name, shot, size, cells, gone, tall):
    """cells: x0, x1, y0, y1 in the screenshot (y1 may lie below the picture). gone: from this row on the pictures fade out."""
    im = Image.open(f'{FILM}/screenshots/source/{shot}.png').convert('RGB'); a = np.asarray(im).astype(np.float32); W, H = im.size; bare = a.copy(); found = []
    for x0, x1, y0, y1 in cells:
        end = min(y1, gone); c = im.crop((x0 + 4, y0 + 4, x1 - 4, end - 4)); part = (end - y0) / (y1 - y0); best = None
        for n, (p, _) in ART.items():
            r = (x1 - x0) / (y1 - y0)
            if abs(p.width / p.height / r - 1) > .06: continue
            t = p.crop((0, 0, p.width, round(p.height * part))).resize((40, 40), Image.BOX); d = np.abs(np.asarray(t).astype(float) - np.asarray(c.resize((40, 40), Image.BOX)).astype(float)).mean()
            if best is None or d < best[0]: best = (d, n)
        found.append(best[1]); print('  ', name, (x0, y0), best)
        u, v = max(0, y0 - 5), min(H - 1, y1 + 5); l, r = max(0, x0 - 3), min(W, x1 + 4); top = a[u - 3:u, l:r].mean(0); low = a[v - 1:v + 2, l:r].mean(0) if y1 < gone else top * .72
        k = np.linspace(0, 1, v - u)[:, None, None]; fill = top[None] * (1 - k) + low[None] * k
        fill = np.asarray(Image.fromarray(np.clip(fill, 0, 255).astype(np.uint8)).resize((max(2, (r - l) // 40), max(2, (v - u) // 40)), Image.BOX).resize((r - l, v - u), Image.BICUBIC)).astype(np.float32)
        bare[u:v, l:r] = fill
    if gone < H: bare[gone - 60:] = np.where((a[gone - 60:] > 0) & True, a[gone - 60:], 0) if tall else bare[gone - 60:]
    out = Image.fromarray(np.clip(bare, 0, 255).astype(np.uint8))
    return im, out, found


def galleries():
    y = ((431, 888), (990, 1519), (1621, 2061))
    pad = [(40, 404, *y[0]), (417, 720, *y[0]), (733, 1547, *y[0]), (1559, 1925, *y[0]), (1938, 2394, *y[0]), (2406, 2711, *y[0]), (40, 567, *y[1]), (580, 932, *y[1]), (945, 1369, *y[1]), (1382, 1910, *y[1]), (1923, 2345, *y[1]), (2358, 2711, *y[1]),
           (40, 700, *y[2]), (712, 1063, *y[2]), (1077, 1368, *y[2]), (1381, 1733, *y[2]), (1746, 2039, *y[2]), (2051, 2711, *y[2])]
    im, bare, names = gallery('pad', 'pad3', None, pad, 1900, False)
    # the dock stays as it is
    dock = Image.new('L', im.size, 0); from_ = np.asarray(im).astype(np.float32); m = np.zeros((im.height, im.width), np.float32)
    from PIL import ImageDraw, ImageFilter
    ImageDraw.Draw(dock).rounded_rectangle((1006, 1898, 1597, 2022), 62, fill=255); ImageDraw.Draw(dock).ellipse((1622, 1898, 1746, 2022), fill=255); bare.paste(im, (0, 0), dock.filter(ImageFilter.GaussianBlur(1)))
    size = (2048, 1536); im.resize(size, Image.LANCZOS).save(f'{OUT}/pad.avif', quality=60, speed=4); bare.resize(size, Image.LANCZOS).save(f'{OUT}/pad-empty.avif', quality=62, speed=4); print(kb('pad.avif'), kb('pad-empty.avif'))
    faces = {n: ART[n][0] for n in names}; faces = {n: p.resize((round(360 * p.width / p.height), 360), Image.LANCZOS) for n, p in faces.items()}; wide = 2048
    at, high = shelf({n: p.size for n, p in sorted(faces.items(), key=lambda q: -q[1].width)}, wide); sheet = Image.new('RGB', (wide, high))
    for n, p in faces.items(): sheet.paste(p, at[n])
    sheet.save(f'{OUT}/cards.avif', quality=62, speed=4); print(kb('cards.avif'), sheet.size)
    W, H = im.size
    json.dump({'pad': [{'at': [round(v, 5) for v in (x0 / W, y0 / H, (x1 - x0) / W, (y1 - y0) / H)], 'end': round(min(y1, 1990) / H, 5), 'uv': [round(v, 6) for v in (at[n][0] / wide, at[n][1] / high, faces[n].width / wide, 360 / high)]} for (x0, x1, y0, y1), n in zip(pad, names)]},
              open(f'{CODE}/gallery.json', 'w'), separators=(',', ':'))


def clips():
    F = f'{FILM}/footage'
    def clip(name, parts, rate=30, crf=27):
        lst = f'{HERE}/.{name}.txt'
        with open(lst, 'w') as f:
            for d, a, b in parts:
                for i in range(a, b + 1): f.write(f"file '{F}/{d}/{i:04d}.jpg'\nduration {1 / rate:.6f}\n")
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', lst, '-vf', f'scale=804:1748:flags=lanczos,setparams=color_trc=bt709:color_primaries=bt709:colorspace=bt709,format=yuv420p', '-r', str(rate), '-c:v', 'libx264', '-preset', 'veryslow', '-crf', str(crf),
                        '-g', '30', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-movflags', '+faststart', '-an', f'{OUT}/{name}.mp4'], check=True); os.remove(lst); print(kb(f'{name}.mp4'))
    clip('run', [('store-run', 40, 158), ('store-gen', 1, 30)]); clip('agent', [('agent', 20, 188)]); clip('servers', [('connect', 1, 30)])
    for n, f in (('run', 'store-run/0040'), ('agent', 'agent/0020'), ('servers', 'connect/0001')):
        Image.open(f'{F}/{f}.jpg').convert('RGB').resize((804, 1748), Image.LANCZOS).save(f'{OUT}/{n}.avif', quality=62, speed=4); print(kb(f'{n}.avif'))


import sys
for w in sys.argv[1:] or ('nodes', 'galleries', 'clips'): globals()[w]()
