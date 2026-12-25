import './copy';
import { clamp, seg } from '../stage/motion';
import { Screen, type Row, type Scene } from '../stage/screen';
import { ground } from './bar';
import { qr } from './qr';
import { reached } from './reach';

const root = document.documentElement;
const main = document.querySelector<HTMLElement>('main')!;
const $ = <T extends Element = HTMLElement>(q: string) => main.querySelector<T>(q);
const all = <T extends Element = HTMLElement>(q: string, from: Element = main) => [...from.querySelectorAll<T>(q)];
const files = main.dataset.stage!;
const calm = !root.classList.contains('play');
const inside = root.classList.contains('embed');
const roomy = matchMedia(inside ? 'not all' : '(min-width: 62rem) and (min-aspect-ratio: 4 / 5)');
const parts = all('[data-part]');
const there = (e: Element) => !e.closest('[hidden]');
const screen = new Screen();
const glide = { duration: 420, easing: 'cubic-bezier(.22,.9,.24,1)' };

/* The choices: the mark slides to the chosen name, and what belongs to it takes the place of the one before. */
const choices = new Map<string, (value: string, move?: boolean) => void>();
for (const c of all<HTMLFieldSetElement>('[data-choice]')) {
  const name = c.dataset.choice!;
  const panels = all(`[data-for="${name}"]`);
  const box = panels[0].parentElement!;
  // Whole parts of the page only fade; what is small enough to be seen at once also changes its height.
  const small = box.classList.contains('panels');
  const mark = () => {
    const on = c.querySelector<HTMLElement>(':checked')!.parentElement!;
    c.style.setProperty('--at', `${on.offsetLeft}px`);
    c.style.setProperty('--wide', `${on.offsetWidth}px`);
  };
  const show = (value: string, move = false) => {
    c.querySelector<HTMLInputElement>(`[value="${value}"]`)!.checked = true;
    const before = box.offsetHeight;
    for (const p of panels) p.hidden = p.dataset.value !== value;
    mark();
    if (!move || calm) return;
    panels.find((p) => !p.hidden)!.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], glide);
    if (small) box.animate([{ height: `${before}px` }, { height: `${box.offsetHeight}px` }], glide);
  };
  choices.set(name, show);
  c.addEventListener('change', (e) => {
    show((e.target as HTMLInputElement).value, true);
    if (small) return;
    // Each way has an address of its own.
    history.replaceState(null, '', `#${panels.find((p) => !p.hidden)!.id}`);
    again();
  });
  let first = c.querySelector<HTMLInputElement>(':checked')!.value;
  if (name === 'system') first = /mac/i.test(navigator.platform) && navigator.maxTouchPoints < 2 ? 'mac' : /linux/i.test(navigator.platform) && !/android/i.test(navigator.userAgent) ? 'linux' : 'windows';
  show(first);
  document.fonts.ready.then(mark);
  new ResizeObserver(mark).observe(c);
}
$('[data-preview]')?.addEventListener('change', (e) => {
  for (const x of all('.extra')) x.hidden = !(e.target as HTMLInputElement).checked;
});

/** A link into a part that is not shown, or folded, brings it out. */
function reach(jump: boolean) {
  const { goal, moved } = reached();
  if (!goal) return;
  const way = goal.closest<HTMLElement>('[data-for][hidden]');
  if (way) choices.get(way.dataset.for!)?.(way.dataset.value!);
  if (way || moved || jump) goal.scrollIntoView({ behavior: 'instant' });
}
reach(false);
addEventListener('hashchange', () => (reach(true), again()));
function again() {
  now = null;
  follow();
  enter();
}

/* The address: once it is entered, it stands wherever it is needed. */
interface Address {
  /** the reader's part of it */
  host: string;
  /** as it is entered in the app */
  full: string;
  /** all of it is there */
  whole: boolean;
}
const read: Record<string, (text: string, tail: string) => Address | null> = {
  ip(text, tail) {
    const m = text.match(/^(?:https?:\/\/)?([a-z0-9.-]+)(?::(\d{0,5}))?(?:\/.*)?$/i);
    if (!m) return null;
    const whole = /^[\d.]+$/.test(m[1]) ? /^(\d{1,3})(\.\d{1,3}){3}$/.test(m[1]) && m[1].split('.').every((n) => +n < 256) : /[a-z]/i.test(m[1]) && !/[.-]$/.test(m[1]);
    return { host: m[1], full: m[1] + (m[2] ? `:${m[2]}` : tail), whole };
  },
  domain(text) {
    const m = text.match(/^(?:https?:\/\/)?([a-z0-9.-]+(?::\d{0,5})?)\/?$/i);
    return m && { host: m[1], full: m[1], whole: /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*[a-z0-9](:\d{2,5})?$/i.test(m[1]) };
  },
  pod(text, tail) {
    const m = text.match(/^(?:https?:\/\/)?([a-z0-9]+)(-\d{1,5}\.proxy\.runpod\.net)?(?:\/.*)?$/i);
    if (!m) return /^https?:?\/?\/?$|^(https?:\/\/)?[a-z0-9]+-[a-z0-9.]*$/i.test(text) ? { host: '', full: text, whole: false } : null;
    return { host: m[1], full: `https://${m[1]}${m[2] ?? tail}`, whole: m[1].length > 6 };
  },
};
const fields = all('.field').map((box) => {
  const input = box.querySelector('input')!;
  const tail = box.querySelector<HTMLElement>('.tail')!;
  const hint = box.querySelector<HTMLElement>('p')!;
  const rule = [...hint.childNodes];
  const kind = box.dataset.field!;
  const example = read[kind](box.dataset.example!, box.dataset.tail!)!;
  const scope = box.closest<HTMLElement>('.way') ?? main;
  const f = { box, input, scope, known: false, shown: example.full };
  const take = () => {
    const text = input.value.trim();
    const a = text ? read[kind](text, box.dataset.tail!) : null;
    f.known = !!a?.whole;
    const use = f.known ? a! : example;
    f.shown = !text ? example.full : f.known ? a!.full : (a?.host || a?.full || text);
    tail.hidden = text !== '' && (kind === 'ip' ? /:/.test(text.replace(/^https?:/, '')) : /[^a-z0-9]/i.test(text));
    for (const e of all('[data-host]', scope)) e.textContent = use.host;
    for (const e of all('[data-address]', scope)) e.textContent = use.full;
    // Version 1.1.0 asks for the machine and the port one by one.
    const [, machine, port] = use.full.match(/^(?:https?:\/\/)?([^:/]+)(?::(\d+))?/)!;
    for (const e of all('[data-machine]', scope)) e.textContent = machine;
    for (const e of all('[data-port]', scope)) e.textContent = port ?? e.dataset.port!;
    test(use.full, f.known);
    // Something is only wrong once the reader has gone on.
    const wrong = !!text && !f.known && document.activeElement !== input;
    if (wrong !== hint.classList.contains('wrong')) hint.replaceChildren(...(wrong ? [hint.dataset.wrong!] : rule));
    hint.classList.toggle('wrong', wrong);
    input.ariaInvalid = `${wrong}`;
  };
  input.addEventListener('input', () => (take(), enter()));
  input.addEventListener('focus', () => (take(), enter()));
  input.addEventListener('blur', () => {
    // Of a pasted address the page keeps the part that is the reader's.
    const a = read[kind](input.value.trim(), box.dataset.tail!);
    if (kind === 'pod' && a?.whole && a.full.endsWith(box.dataset.tail!)) input.value = a.host;
    take();
    enter();
  });
  input.addEventListener('keydown', (e) => e.key === 'Enter' && input.blur());
  tail.addEventListener('pointerdown', (e) => (e.preventDefault(), input.focus()));
  return { ...f, take, get known() { return f.known; }, get shown() { return f.shown; } };
});
/** The address as a link and as a code for the camera. */
function test(full: string, known: boolean) {
  const box = $('.test');
  if (!box) return;
  box.classList.toggle('unknown', !known);
  const url = `http://${full}`;
  const link = box.querySelector<HTMLAnchorElement>('[data-url]')!;
  link.href = link.textContent = url;
  const code = box.querySelector<SVGElement>('.qr')!;
  const rows = qr(url);
  code.setAttribute('viewBox', `0 0 ${rows.length} ${rows.length}`);
  code.setAttribute('aria-label', code.getAttribute('aria-label')!.replace(/\S+$/, full));
  code.firstElementChild!.setAttribute('d', rows.map((row, y) => row.map((v, x) => (v ? `M${x} ${y}h1v1h-1z` : '')).join('')).join(''));
}
/** The phone shows what is being typed, letter by letter. */
function enter() {
  const f = fields.find((f) => there(f.box));
  if (f) screen.write(f.shown);
  play();
}

/* Which part is being read decides what the phone and the stage show. */
let now: HTMLElement | null = null;
let hinted: Row | null = null;
const side = $('.side')!;
const adding = parts.filter((p) => p.dataset.part === 'add');
/** In a small window the phone has one scene: the server that is added, as it looks on the chosen way. */
const resting = () => (adding.find(there)?.dataset.phone ?? main.dataset.small ?? 'start') as Scene;
function play() {
  if (!now) return;
  const f = fields.find((f) => now!.contains(f.box));
  const typing = f && (f.known || document.activeElement === f.input);
  // On the page with two ways the same part can stand for another scene.
  const way = $<HTMLInputElement>('[data-choice=server] :checked')?.value;
  const scene = !roomy.matches ? resting() : typing ? 'form' : ((now.dataset[way ?? ''] ?? now.dataset.phone) as Scene);
  const mine = now.dataset.row ?? all(`[data-with=${now.dataset.part}]`).find(there)?.dataset.row;
  const row = !roomy.matches ? (scene === 'menu' ? 'sync' : null) : typing ? null : (hinted ?? (mine as Row | undefined) ?? null);
  // In the scene with the token the sheet stands on the lower edge of the screen.
  side.classList.toggle('low', scene === 'token');
  screen.show(scene);
  screen.point(row);
  if (calm) screen.settle();
}
function follow() {
  ground(seg(scrollY, 8, 48));
  const line = innerHeight * 0.56;
  const list = parts.filter(there);
  let next = list[0];
  for (const p of list) if (p.getBoundingClientRect().top + parseFloat(getComputedStyle(p).paddingTop) < line) next = p;
  if (scrollY + innerHeight > root.scrollHeight - 80) next = list[list.length - 1];
  if (next === now) return;
  now = next;
  for (const p of parts) p.classList.toggle('now', p === now);
  for (const e of all('[data-with]')) e.classList.toggle('now', e.dataset.with === now.dataset.part);
  play();
}
addEventListener('scroll', follow, { passive: true });
// A row on the page that is touched is lit on the phone, too.
for (const a of all<HTMLAnchorElement>('.rows a')) {
  const on = () => ((hinted = a.dataset.row as Row), play());
  const off = () => ((hinted = null), play());
  a.addEventListener('pointerenter', on);
  a.addEventListener('pointerleave', off);
  a.addEventListener('focus', on);
  a.addEventListener('blur', off);
}

/* Without the stage the phone is flat. In a small window it starts when it comes into view. */
const device = $('.side .device')!;
let seen = false;
function flat() {
  device.append(screen.canvas);
  root.classList.add('flat');
  // Its first picture stands before it comes into view.
  screen.step(0);
  let last = performance.now();
  const tick = (now: number) => {
    if (!root.classList.contains('flat')) return;
    requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (seen || roomy.matches) screen.step(dt);
  };
  requestAnimationFrame(tick);
}
new IntersectionObserver(([e]) => (seen ||= e.isIntersecting), { threshold: 0.45 }).observe(device);

async function live() {
  if (!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true })) throw new Error('This browser draws no 3D pictures.');
  const [{ Stage, CanvasTexture, SRGBColorSpace, LinearMipmapLinearFilter }, { set }] = await Promise.all([import('../stage/stage'), import('../stage/guide')]);
  screen.step(0);
  const map = new CanvasTexture(screen.canvas);
  Object.assign(map, { flipY: false, colorSpace: SRGBColorSpace, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, anisotropy: 8 });
  const canvas = $<HTMLCanvasElement>('.scene')!;
  const stage = new Stage(canvas, { works: null, screen: map });
  let ratio = Math.min(devicePixelRatio, 2);
  const fit = () => stage.resize(canvas.clientWidth || innerWidth, canvas.clientHeight || innerHeight, ratio);
  fit();
  addEventListener('resize', fit);
  const pointer = { x: 0, y: 0 };
  addEventListener('pointermove', (e) => e.pointerType === 'mouse' && Object.assign(pointer, { x: (e.clientX / innerWidth) * 2 - 1, y: 1 - (e.clientY / innerHeight) * 2 }));
  document.addEventListener('pointerleave', () => Object.assign(pointer, { x: 0, y: 0 }));
  const s = { screen: map, way: 0, opening: 0, time: 0, px: 0, py: 0, aspect: 1 };
  let before = performance.now();
  let slow = 0;
  let count = 0;
  const near = (from: number, to: number, dt: number, time: number) => from + (to - from) * (1 - Math.exp(-dt / time));
  const tick = (now: number) => {
    requestAnimationFrame(tick);
    const gone = now - before;
    const dt = Math.min(0.05, gone / 1000);
    before = now;
    if (document.hidden || !roomy.matches) return;
    if (screen.step(dt)) map.needsUpdate = true;
    s.way = near(s.way, clamp(scrollY / Math.max(1, root.scrollHeight - innerHeight)), dt, 0.4);
    s.opening = Math.min(1, s.opening + dt / 1.8);
    s.time += dt;
    s.px = near(s.px, pointer.x, dt, 0.45);
    s.py = near(s.py, pointer.y, dt, 0.45);
    s.aspect = innerWidth / innerHeight;
    stage.draw(set(s));
    if (++count > 20) slow += (gone > 24 ? 1 : 0) - slow * 0.03;
    if (slow > 9 && ratio > 1) {
      ratio = Math.max(1, ratio * 0.8);
      slow = count = 0;
      fit();
    }
  };
  requestAnimationFrame(tick);
  root.classList.add('live');
  if (import.meta.env.MODE !== 'production') Object.assign(window, { stage, setting: s, phone: screen });
}

for (const f of fields) f.take();
follow();
enter();
main.classList.add('led');
const scenes = roomy.matches ? parts.flatMap((p) => [p.dataset.phone, p.dataset.https].filter(Boolean) as Scene[]) : [];
if (fields.length && roomy.matches) scenes.push('form');
if (main.dataset.small && !roomy.matches && !inside) scenes.push(main.dataset.small as Scene, ...adding.map((p) => p.dataset.phone as Scene));
const phone = scenes.length ? screen.load(files, scenes) : Promise.reject('no phone');
// A browser that can't read its pictures shows no empty phone.
if (scenes.length && !roomy.matches) phone.catch(() => $('.side')?.remove());
phone.then(
  async () => {
    // The page begins with its first scene in place.
    screen.settle();
    if (calm || !roomy.matches) flat();
    else await live().catch((e) => (console.warn(e), flat()));
  },
  () => {},
);
// Turning the device can make the window a roomy or a small one: then the page starts again, with everything as it was left.
const inputs = all<HTMLInputElement>('input');
try {
  const left: (string | boolean)[] = JSON.parse(sessionStorage.getItem('cp-left') ?? '[]');
  sessionStorage.removeItem('cp-left');
  if (left.length === inputs.length)
    inputs.forEach((i, n) => {
      if (i.type === 'text') i.value = left[n] as string;
      else if (left[n] !== i.checked && (left[n] || i.type === 'checkbox')) i.click();
    });
  for (const f of fields) f.take();
  enter();
  roomy.addEventListener('change', () => {
    sessionStorage.setItem('cp-left', JSON.stringify(inputs.map((i) => (i.type === 'text' ? i.value : i.checked))));
    location.reload();
  });
} catch {
  roomy.addEventListener('change', () => location.reload());
}
