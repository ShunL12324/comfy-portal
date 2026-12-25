"""guide-assets.py: the screens of the app that the phone of the guide shows, from screenshots of the app in the simulator
(~/Movies/ComfyPortal-Promo/screenshots/guide: start, form, failed) and from the film's recording (done).
The place of the address is left empty: the page writes the reader's own address there."""
import os
from PIL import Image, ImageDraw
FILM = os.path.expanduser('~/Movies/ComfyPortal-Promo'); OUT = f'{os.path.dirname(os.path.abspath(__file__))}/../public/stage'
SHEET = (22, 22, 24)
for name, top in {'start': None, 'form': 386, 'failed': 1017, 'done': None}.items():
    im = Image.open(f'{FILM}/footage/connect/0001.jpg' if name == 'done' else f'{FILM}/screenshots/guide/{name}.png').convert('RGB')
    if top: ImageDraw.Draw(im).rectangle((84, top + 276, 1130, top + 374), fill=SHEET)
    f = f'{OUT}/guide-{name}.avif'; im.resize((804, 1748), Image.LANCZOS).save(f, quality=68, speed=4, subsampling='4:4:4'); print(os.path.basename(f), os.path.getsize(f) // 1024, 'KB')
