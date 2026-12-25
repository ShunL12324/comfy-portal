"""guide-assets.py: the screens of the app that the phone of the guides shows, from screenshots of the app in the simulator
(~/Movies/ComfyPortal-Promo/screenshots/guide). Each picture keeps only what the page draws from it; the place of the address is left
empty, because the page writes the reader's own address there. src/stage/screen.ts knows where everything stands."""
import os
import numpy as np
from PIL import Image, ImageDraw
SHOTS = os.path.expanduser('~/Movies/ComfyPortal-Promo/screenshots/guide'); OUT = f'{os.path.dirname(os.path.abspath(__file__))}/../public/stage'
SHEET = (22, 22, 24)
shot = lambda name: Image.open(f'{SHOTS}/{name}.png').convert('RGB')
def only(im, *boxes, ground=SHEET):
    """The picture with nothing but these parts of it."""
    o = Image.new('RGB', im.size, ground)
    for b in boxes: o.paste(im.crop(b), b[:2])
    return o
def sheet(name, top, end=2622):
    im = shot(name); ImageDraw.Draw(im).rectangle((84, top + 276, 1130, top + 374), fill=SHEET)
    return only(im, (0, top, 1206, end))
token = only(sheet('refused', 1025), (0, 1025 + 740, 1206, 2622))
# The line under a token that has not been sent yet stands at the top of the picture.
token.paste(shot('token').crop((0, 420 + 910, 1206, 420 + 980)), (0, 0))
# The menu grows out of the button with the plus sign, so the page is needed without that button, too: its place is filled from the rim.
X, Y, R = 1092, 240, 74; box = (X - 90, Y - 90, X + 90, Y + 90)
hole = np.asarray(shot('home').crop(box)).astype(float); yy, xx = np.mgrid[:180, :180]; inside = (xx - 90) ** 2 + (yy - 90) ** 2 < R * R
fill = hole.copy(); fill[inside] = hole[~inside & ((xx - 90) ** 2 + (yy - 90) ** 2 < (R + 8) ** 2)].mean(0)
for _ in range(6000): fill[inside] = ((np.roll(fill, 1, 0) + np.roll(fill, -1, 0) + np.roll(fill, 1, 1) + np.roll(fill, -1, 1)) / 4)[inside]
menu = only(shot('menu'), (380, 150, 1206, 1020), ground=(0, 0, 0)); menu.paste(Image.fromarray((fill + np.random.default_rng(1).normal(0, 1.1, (180, 180, 1))).clip(0, 255).round().astype('uint8')), (0, 1200))
for name, im in {'start': shot('start'), 'form': sheet('form', 386), 'failed': sheet('failed', 1017), 'token': token, 'home': shot('home'),
                 'menu': menu, 'templates': only(shot('templates'), (0, 1270, 1206, 2622))}.items():
    f = f'{OUT}/guide-{name}.avif'; im.resize((804, 1748), Image.LANCZOS).save(f, quality=68, speed=4, subsampling='4:4:4'); print(os.path.basename(f), os.path.getsize(f) // 1024, 'KB')
