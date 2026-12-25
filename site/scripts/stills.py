"""stills.py [http://localhost:4321/comfy-portal]: every act of the home page as a picture, taken from the running page itself (astro dev).
They stand in for the stage with reduced motion, without scripts, in a browser without 3D, and while the stage is on its way.
Run it again whenever the look of an act changes."""
import io, os, subprocess, sys
from playwright.sync_api import sync_playwright
from PIL import Image

HOST = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4321/comfy-portal'
OUT = f'{os.path.dirname(os.path.abspath(__file__))}/../public/stage'
# The point of the score at which an act has settled, and how long its recording needs to come to its end.
ACTS = {'open': (0, 400), 'page': (2.4195, 700), 'shape': (4.99, 1200), 'gallery': (7, 1200), 'agent': (8.9, 7600), 'connect': (10.98, 2600), 'end': (13, 1500)}
SIZES = {'wide': dict(viewport={'width': 1920, 'height': 1200}), 'tall': dict(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)}


def take(size):
    with sync_playwright() as p:
        b = p.chromium.launch(channel='chrome', headless=True, args=['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required'])
        g = b.new_context(**SIZES[size]).new_page(); g.goto(f'{HOST}/'); g.wait_for_function('window.stage && window.stage.furnished', timeout=30000); g.wait_for_timeout(3200)
        g.evaluate('look.words = []')  # as drawn, whatever the words of this language take
        g.add_style_tag(content='.words, .top, .solid, .foot, astro-dev-toolbar { visibility: hidden !important }')
        for name, (t, wait) in ACTS.items():
            g.evaluate(f'seek({t})'); g.wait_for_timeout(wait)
            im = Image.open(io.BytesIO(g.screenshot())).convert('RGB'); f = f'{OUT}/still-{name}-{size}.avif'; im.save(f, quality=66, speed=4, subsampling='4:4:4'); print(os.path.basename(f), im.size, os.path.getsize(f) // 1024, 'KB', flush=True)
        b.close()


if __name__ == '__main__':
    if len(sys.argv) > 2: take(sys.argv[2])
    else: [p.wait() for p in [subprocess.Popen([sys.executable, __file__, HOST, size]) for size in SIZES]]
