"""check.py: looks through the built site (dist). Every link inside it must lead somewhere, also to the place on the page it names; the words
of the privacy policy and the terms must be those of docs/*.md, one by one; and the addresses that the apps, App Store Connect, the READMEs
and the issue forms use must be there."""
import glob, os, re, sys
from html import unescape
from html.parser import HTMLParser
from urllib.parse import unquote, urljoin, urlparse
HERE = os.path.dirname(os.path.abspath(__file__)); DIST = os.path.join(HERE, '../dist'); DOCS = os.path.join(HERE, '../../docs'); SITE = 'https://comfyportal.com'
NEEDED = [f'{l}{p}' for l in ('', 'zh/') for p in ('', 'privacy', 'terms', 'guide/', 'guide/local-server', 'guide/remote-server', 'guide/remote-server-runpod', 'guide/workflow-json', 'guide/faq', 'privacy/', 'terms/')]
class Page(HTMLParser):
    def __init__(s): super().__init__(); s.links, s.ids, s.old, s.words, s.deep, s.skip = [], [], '', [], 0, 0
    def handle_starttag(s, tag, attrs):
        a = dict(attrs)
        if a.get('id'): s.ids.append(a['id'])
        if a.get('data-old'): s.old = a['data-old']
        for k in ('href', 'src', 'poster', 'srcset', 'data-stage'):
            if a.get(k): s.links.append((tag, k, a[k]))
        if tag == 'main': s.deep = 1
        if s.deep and tag in ('nav', 'script'): s.skip += 1
        if s.deep: s.words.append(' ' if tag in ('p', 'li', 'h1', 'h2', 'h3', 'div', 'section') else '')
    def handle_endtag(s, tag):
        if s.deep and tag in ('nav', 'script'): s.skip -= 1
        if tag == 'main': s.deep = 0
    def handle_data(s, d):
        if s.deep and not s.skip: s.words.append(d)
pages, wrong = {}, []
for d, _, fs in os.walk(DIST):
    for f in fs:
        if f.endswith('.html') and not (f == 'index.html' and os.path.isfile(d + '.html')):  # privacy/index.html is privacy.html once more
            p = Page(); p.feed(open(os.path.join(d, f), encoding='utf-8').read()); pages[os.path.relpath(os.path.join(d, f), DIST)] = p
def there(path):
    """The file GitHub Pages answers with."""
    path = path.lstrip('/')
    for f in ([path + 'index.html'] if path.endswith('/') or not path else [path, path + '.html']):
        if os.path.isfile(os.path.join(DIST, f)): return f
links = 0
for name, p in sorted(pages.items()):
    twice = {i for i in p.ids if p.ids.count(i) > 1}
    if twice: wrong.append(f'{name}: the same id twice: {twice}')
    here = f'/{name}'.replace('index.html', '').replace('.html', '')
    for tag, kind, href in p.links:
        links += 1; u = urlparse(urljoin(SITE + here, unescape(href)))
        if u.scheme in ('mailto', 'data') or f'{u.scheme}://{u.netloc}' != SITE: continue
        if kind == 'data-stage': continue
        f = there(unquote(u.path))
        if not f: wrong.append(f'{name}: {href} leads nowhere'); continue
        if u.fragment and f in pages and unquote(u.fragment) not in pages[f].ids: wrong.append(f'{name}: {href} names a place that is not there')
    for new in re.findall(r'": ?"([^"]+)"', p.old):
        if new not in p.ids: wrong.append(f'{name}: an old name leads to {new}, which is not there')
for n in NEEDED:
    if not there(n): wrong.append(f'{n} is missing')
# The READMEs and the issue forms show pictures of this site and lead to its pages.
for f in glob.glob(f'{HERE}/../../README*.md') + glob.glob(f'{HERE}/../../.github/ISSUE_TEMPLATE/*.yml'):
    for a in re.findall(SITE + r'''([^\s"'<>)\]]*)''', open(f, encoding='utf-8').read()):
        links += 1; path, _, place = a.partition('#'); to = there(unquote(path))
        if not to or place and to in pages and unquote(place) not in pages[to].ids: wrong.append(f'{os.path.basename(f)}: {SITE}{a} leads nowhere')
# The former address may stand nowhere, and the map for search engines names every page once.
for d, _, fs in os.walk(DIST):
    for f in fs:
        if f.endswith(('.html', '.css', '.js', '.xml', '.txt', '.svg')) and re.search(r'shunl12324\.github\.io|["\'(=]/comfy-portal/', open(os.path.join(d, f), encoding='utf-8').read()): wrong.append(f'{f} holds the former address of the site')
named = re.findall(r'<loc>([^<]+)</loc>', open(f'{DIST}/sitemap.xml', encoding='utf-8').read())
if sorted(there(unquote(a[len(SITE):])) or a for a in named) != sorted(p for p in pages if p != '404.html'): wrong.append(f'sitemap.xml names other pages than there are: {named}')
def plain(md):
    md = re.sub(r'^---\n[\s\S]*?\n---\n', '', md); md = re.sub(r'\[([^\]]+)\]\([^)]+\)', r'\1', md); md = re.sub(r'^\s*- |^#+ ', '', md, flags=re.M); return re.sub(r'\*+', '', md)
for n in ('privacy', 'terms', 'zh/privacy', 'zh/terms'):
    a = plain(open(f'{DOCS}/{n}.md', encoding='utf-8').read()).split(); b = ''.join(pages[n + '.html'].words).replace('\u00a0', ' ').split()
    if a != b: i = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b))); wrong.append(f'{n}: the words differ at {a[max(0, i - 3):i + 3]} / {b[max(0, i - 3):i + 3]}')
    else: print(f'{n}: {len(a)} words, the same as in docs/{n}.md')
print(f'{len(pages)} pages, {links} links, {len(wrong)} wrong'); print('\n'.join(wrong)); sys.exit(bool(wrong))
