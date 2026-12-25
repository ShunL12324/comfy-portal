"""share.py [http://localhost:4321/comfy-portal]: the picture that stands beside a link to the site in a message (one for each language),
taken from the first act of the running page (astro dev), and the icon for a home screen. Run it again when the first act or its title changes."""
import io, os, sys
from playwright.sync_api import sync_playwright
from PIL import Image

HOST = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4321/comfy-portal'
OUT = f'{os.path.dirname(os.path.abspath(__file__))}/../public'
# Seen small, so there is only the title, and it is large.
LOOK = """.top, .open .do, .open .words p, astro-dev-toolbar { display: none !important }
.open .words { padding-top: 106px !important } .open .words h1 { font-size: 100px !important; line-height: 1 !important } .open .words h1 span { white-space: pre }"""
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', headless=True, args=['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--hide-scrollbars'])
    for lang, path in (('en', '/'), ('zh', '/zh/')):
        g = b.new_context(viewport={'width': 1200, 'height': 630}, device_scale_factor=2).new_page(); g.goto(HOST + path); g.add_style_tag(content=LOOK); g.wait_for_function('window.stage && window.stage.furnished', timeout=30000); g.wait_for_timeout(3200)
        f = f'{OUT}/share-{lang}.jpg'; Image.open(io.BytesIO(g.screenshot())).convert('RGB').resize((1200, 630), Image.LANCZOS).save(f, quality=88, optimize=True, progressive=True, subsampling=0); print(os.path.basename(f), os.path.getsize(f) // 1024, 'KB')
    # iOS cuts the corners itself.
    g = b.new_context(viewport={'width': 180, 'height': 180}).new_page(); g.set_content('<style>body { margin: 0 } svg { display: block; width: 180px }</style>' + open(f'{OUT}/icon.svg').read())
    g.evaluate("document.querySelector('rect').removeAttribute('rx')"); g.screenshot(path=f'{OUT}/icon-180.png')
    g.evaluate("(document.querySelector('rect').setAttribute('rx', '2.3'), document.querySelector('svg').style.width = '48px', document.body.style.background = 'transparent')"); g.set_viewport_size({'width': 48, 'height': 48}); g.screenshot(path=f'{OUT}/icon-48.png', omit_background=True)
    b.close()
