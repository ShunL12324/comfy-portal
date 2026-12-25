"""stage-assets.py: the pictures of the 3D stage, made from the film project (~/Movies/ComfyPortal-Promo).
Writes one atlas with the works that hang behind the phone, works.json with the place of each of them, the phone's screen and the portrait."""
import json, math, os
from PIL import Image

ART = os.path.expanduser('~/Movies/ComfyPortal-Promo/art')
SHOTS = os.path.expanduser('~/Movies/ComfyPortal-Promo/screenshots/source')
HERE = os.path.dirname(os.path.abspath(__file__))
OUT, CODE = f'{HERE}/../public/stage', f'{HERE}/../src/stage'

# One row of works in a circle around the phone. Quiet pictures that go together; the first one hangs right behind the phone.
ROW = ('stair dunes kintsugi house koi ridges motel jelly crane hero2 rally tulip library beam vase metro cat horse glass forest cubes').split()
HEIGHT, GAP = 1.3, .34
HIGH, WIDE = 288, 2048

size = {n: Image.open(f'{ART}/{n}.jpg').size for n in ROW}
wide = {n: HEIGHT * size[n][0] / size[n][1] for n in ROW}
radius = (sum(wide.values()) + GAP * len(ROW)) / (2 * math.pi)
angle, a = {}, 180 - math.degrees(wide[ROW[0]] / 2 / radius)
for n in ROW:
    w = math.degrees(wide[n] / radius); angle[n] = (a + w / 2) % 360; a += w + math.degrees(GAP / radius)

# Rows of one height, filled like a shelf.
place, x, y = {}, 0, 0
px = {n: round(HIGH * size[n][0] / size[n][1] / 4) * 4 for n in ROW}
left = sorted(ROW, key=lambda n: -px[n])
while left:
    n = next((m for m in left if x + px[m] <= WIDE), None)
    if n is None: x, y = 0, y + HIGH; continue
    place[n] = (x, y); x += px[n]; left.remove(n)
high = y + HIGH
atlas = Image.new('RGB', (WIDE, high))
for n, (x, y) in place.items(): atlas.paste(Image.open(f'{ART}/{n}.jpg').convert('RGB').resize((px[n], HIGH), Image.LANCZOS), (x, y))
atlas.save(f'{OUT}/works.avif', quality=60, speed=4)
print('atlas', atlas.size, os.path.getsize(f'{OUT}/works.avif') // 1024, 'KB, radius', round(radius, 3))

Image.open(f'{SHOTS}/phone3.png').convert('RGB').resize((804, 1748), Image.LANCZOS).save(f'{OUT}/gallery.avif', quality=62, speed=4)
hero = Image.open(f'{ART}/hero.jpg').convert('RGB')
hero.save(f'{OUT}/portrait.avif', quality=80, speed=4)
hero.resize((1024, 1282), Image.LANCZOS).save(f'{OUT}/portrait-small.avif', quality=74, speed=4)
for f in ('gallery', 'portrait', 'portrait-small'): print(f, os.path.getsize(f'{OUT}/{f}.avif') // 1024, 'KB')

works = [{'angle': round(angle[n], 3), 'ratio': round(size[n][0] / size[n][1], 4),
          'uv': [round(v, 6) for v in (place[n][0] / WIDE, place[n][1] / high, px[n] / WIDE, HIGH / high)]} for n in ROW]
json.dump({'radius': round(radius, 4), 'height': HEIGHT, 'list': works}, open(f'{CODE}/works.json', 'w'), separators=(',', ':'))
print(len(works), 'works')
