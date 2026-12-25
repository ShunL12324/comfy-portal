"""stage-assets.py: the pictures of the 3D stage, made from the film project (~/Movies/ComfyPortal-Promo).
Writes one atlas with all works in two sizes, the phone's screen, and works.json with the place of each work."""
import json, math, os
from PIL import Image

ART = os.path.expanduser('~/Movies/ComfyPortal-Promo/art')
SHOTS = os.path.expanduser('~/Movies/ComfyPortal-Promo/screenshots/source')
HERE = os.path.dirname(os.path.abspath(__file__))
OUT, CODE = f'{HERE}/../public/stage', f'{HERE}/../src/stage'

# The order in which the works stand on the rails (as in the film; no work stands beside itself on the phone).
WALL = ('kintsugi stair crane koi rally hero2 poppies metro eye house ridges alley horse kingfisher ramen forest beam vase '
        'tulip glass pool cat library jelly dunes motel fisher aurora gold citrus salt cubes spring cloth hero3').split()
ARCS = [(3.15, 3.46), (2.58, 2.89), (2.01, 2.32), (1.44, 1.75)]
HEIGHT, GAP = .92, .13
ROW, WIDE = 400, 4096

size = {n: Image.open(f'{ART}/{n}.jpg').size for n in WALL}
rings, k = [], 0
for r in (1, 2, 3):
    R, row, a = sum(ARCS[3 - r]) / 2, [], 60.0
    while True:
        n = WALL[k % len(WALL)]; w, h = size[n]; da = math.degrees((HEIGHT * w / h + GAP) / R)
        if a + da > 300: break
        row.append([n, a + da / 2]); a += da; k += 1
    for p in row: p[1] += (300 - a) / 2
    rings.append(row)
used = [n for row in rings for n, _ in row]
names = sorted(set(used), key=lambda n: -size[n][0] / size[n][1])

# Rows of one height, filled like a shelf.
place, x, y = {}, 0, 0
for n in names:
    w = round(ROW * size[n][0] / size[n][1] / 4) * 4
    if x + w > WIDE:
        fit = next((m for m in names if m not in place and m != n and x + round(ROW * size[m][0] / size[m][1] / 4) * 4 <= WIDE), None)
        while fit:
            fw = round(ROW * size[fit][0] / size[fit][1] / 4) * 4; place[fit] = (x, y, fw); x += fw
            fit = next((m for m in names if m not in place and m != n and x + round(ROW * size[m][0] / size[m][1] / 4) * 4 <= WIDE), None)
        x, y = 0, y + ROW
    if n not in place: place[n] = (x, y, w); x += w
high = y + ROW
atlas = Image.new('RGB', (WIDE, high))
for n, (x, y, w) in place.items(): atlas.paste(Image.open(f'{ART}/{n}.jpg').convert('RGB').resize((w, ROW), Image.LANCZOS), (x, y))
for s, q in ((1, 62), (2, 60)):
    im = atlas if s == 1 else atlas.resize((WIDE // 2, high // 2), Image.LANCZOS)
    im.save(f'{OUT}/works-{im.width}.avif', quality=q, speed=4)
    print('atlas', im.size, os.path.getsize(f'{OUT}/works-{im.width}.avif') // 1024, 'KB')

Image.open(f'{SHOTS}/phone3.png').convert('RGB').resize((804, 1748), Image.LANCZOS).save(f'{OUT}/gallery.avif', quality=62, speed=4)
hero = Image.open(f'{ART}/hero.jpg').convert('RGB')
hero.resize((1280, 1603), Image.LANCZOS).save(f'{OUT}/portrait.avif', quality=66, speed=4)
for f in ('gallery', 'portrait'): print(f, os.path.getsize(f'{OUT}/{f}.avif') // 1024, 'KB')

works = [{'ring': r, 'angle': round(a, 3), 'ratio': round(size[n][0] / size[n][1], 4),
          'uv': [round(v, 6) for v in (place[n][0] / WIDE, place[n][1] / high, place[n][2] / WIDE, ROW / high)]}
         for r, row in enumerate(rings) for n, a in row]
json.dump(works, open(f'{CODE}/works.json', 'w'), separators=(',', ':'))
print(len(works), 'works on the rails:', [len(r) for r in rings])
