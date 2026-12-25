import './copy';
import { clamp, lerp } from '../stage/motion';
import { Screen, type Scene } from '../stage/screen';
import { qr } from './qr';

const root = document.documentElement;
const main = document.querySelector<HTMLElement>('main')!;
const $ = <T extends Element = HTMLElement>(q: string) => main.querySelector<T>(q)!;
const all = <T extends Element = HTMLElement>(q: string) => [...main.querySelectorAll<T>(q)];
const { stage: files, example, port } = main.dataset as { stage: string; example: string; port: string };
const calm = !root.classList.contains('play');
const roomy = matchMedia('(min-width: 62rem) and (min-aspect-ratio: 4 / 5)');
const parts = all('[data-scene]');
const field = $<HTMLInputElement>('#address');

/* The choices: the mark slides to the chosen name, and what belongs to it takes the place of the one before. */
for (const c of all<HTMLFieldSetElement>('[data-choice]')) {
  const name = c.dataset.choice!;
  const box = c.parentElement!.querySelector<HTMLElement>('.panels')!;
  const panels = [...box.children] as HTMLElement[];
  const mark = () => {
    const on = c.querySelector<HTMLElement>(':checked')!.parentElement!;
    c.style.setProperty('--at', `${on.offsetLeft}px`);
    c.style.setProperty('--wide', `${on.offsetWidth}px`);
  };
  const show = (value: string, move: boolean) => {
    const before = box.offsetHeight;
    for (const p of panels) p.hidden = p.dataset.value !== value;
    mark();
    if (!move || calm) return;
    const next = panels.find((p) => !p.hidden)!;
    next.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.22,.9,.24,1)' });
    box.animate([{ height: `${before}px` }, { height: `${box.offsetHeight}px` }], { duration: 420, easing: 'cubic-bezier(.22,.9,.24,1)' });
  };
  c.addEventListener('change', (e) => show((e.target as HTMLInputElement).value, true));
  if (name === 'system') {
    const guess = /mac/i.test(navigator.platform) && navigator.maxTouchPoints < 2 ? 'mac' : /linux/i.test(navigator.platform) && !/android/i.test(navigator.userAgent) ? 'linux' : 'windows';
    c.querySelector<HTMLInputElement>(`[value=${guess}]`)!.checked = true;
  }
  show(c.querySelector<HTMLInputElement>(':checked')!.value, false);
  document.fonts.ready.then(mark);
  new ResizeObserver(mark).observe(c);
}
$('[data-preview]').addEventListener('change', (e) => {
  for (const x of all('.extra')) x.hidden = !(e.target as HTMLInputElement).checked;
});

/* The address: once it is entered, it stands wherever it is needed. */
const hint = $('#address-hint');
const rule = [...hint.childNodes];
const screen = new Screen();
function read(text: string) {
  const m = text.trim().match(/^(?:https?:\/\/)?([a-z0-9.-]+)(?::(\d{0,5}))?(?:\/.*)?$/i);
  if (!m) return { host: '', port, whole: false, wrong: text.trim().length > 0 };
  const digits = /^[\d.]+$/.test(m[1]);
  const whole = digits ? /^(\d{1,3})(\.\d{1,3}){3}$/.test(m[1]) && m[1].split('.').every((n) => +n < 256) : /[a-z]/i.test(m[1]) && !/[.-]$/.test(m[1]);
  return { host: m[1], port: m[2] || port, whole, wrong: false };
}
function draw(host: string, at: string) {
  const full = `${host}:${at}`;
  for (const e of all('[data-host]')) e.textContent = host;
  for (const e of all('[data-address]')) e.textContent = full;
  for (const e of all<HTMLAnchorElement>('[data-url]')) (e.href = e.textContent = `http://${full}`), e.removeAttribute('aria-disabled');
  const code = $<SVGElement>('.qr');
  const rows = qr(`http://${full}`);
  code.setAttribute('viewBox', `0 0 ${rows.length} ${rows.length}`);
  code.setAttribute('aria-label', code.getAttribute('aria-label')!.replace(/\S+$/, full));
  code.firstElementChild!.setAttribute('d', rows.map((row, y) => row.map((v, x) => (v ? `M${x} ${y}h1v1h-1z` : '')).join('')).join(''));
}
let known = false;
function enter() {
  const now = read(field.value);
  $('.test').classList.toggle('unknown', !now.whole);
  $('.port').hidden = /:/.test(field.value.replace(/^https?:/, ''));
  known = now.whole;
  draw(now.whole ? now.host : example, now.whole ? now.port : port);
  // The phone shows what is being typed, letter by letter.
  screen.write(!field.value.trim() ? `${example}:${port}` : now.whole ? `${now.host}:${now.port}` : now.host);
  hint.replaceChildren(...(now.wrong ? [hint.dataset.wrong!] : rule));
  hint.classList.toggle('wrong', now.wrong);
  play();
}
field.addEventListener('input', enter);
field.addEventListener('focus', () => play());
field.addEventListener('blur', () => play());
field.addEventListener('keydown', (e) => e.key === 'Enter' && field.blur());
$('.port').addEventListener('pointerdown', (e) => (e.preventDefault(), field.focus()));

/* Which part is being read decides what the phone and the stage show. */
let part = 'intro';
function play() {
  const typing = part === 'find' && (known || document.activeElement === field);
  const scene: Scene = !roomy.matches ? 'form' : part === 'add' || typing ? 'form' : part === 'trouble' ? 'failed' : part === 'next' ? 'done' : 'start';
  screen.show(scene);
  if (calm) screen.settle();
}
function follow() {
  root.classList.toggle('over', scrollY > 12);
  const line = innerHeight * 0.56;
  let now = parts[0];
  for (const p of parts) if (p.getBoundingClientRect().top + parseFloat(getComputedStyle(p).paddingTop) < line) now = p;
  if (scrollY + innerHeight > document.documentElement.scrollHeight - 80) now = parts[parts.length - 1];
  parts.forEach((p) => p.classList.toggle('on', parts.indexOf(p) <= parts.indexOf(now)));
  if (now.dataset.scene === part) return;
  part = now.dataset.scene!;
  play();
}
addEventListener('scroll', follow, { passive: true });

/* Without the stage the phone is flat. In a small window it starts when it comes into view. */
const device = $('.side .device');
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
  const canvas = $<HTMLCanvasElement>('.scene');
  const stage = new Stage(canvas, { works: null, screen: map });
  let ratio = Math.min(devicePixelRatio, 2);
  const fit = () => stage.resize(canvas.clientWidth || innerWidth, canvas.clientHeight || innerHeight, ratio);
  fit();
  addEventListener('resize', fit);
  const pointer = { x: 0, y: 0 };
  addEventListener('pointermove', (e) => e.pointerType === 'mouse' && Object.assign(pointer, { x: (e.clientX / innerWidth) * 2 - 1, y: 1 - (e.clientY / innerHeight) * 2 }));
  document.addEventListener('pointerleave', () => Object.assign(pointer, { x: 0, y: 0 }));
  const s = { screen: map, rails: [0, 0, 0, 0], broken: 0, beat: 9, way: 0, opening: 0, time: 0, px: 0, py: 0, aspect: 1 };
  const names = parts.map((p) => p.dataset.scene!);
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
    const at = names.indexOf(part);
    const goals = [at > 0, at > 1, at > 2, part === 'next'].map(Number);
    s.rails = s.rails.map((v, i) => (goals[i] > v ? Math.min(goals[i], v + dt / 1.15) : near(v, goals[i], dt, 0.3)));
    s.beat = part === 'next' && s.rails[3] >= 1 ? s.beat + dt : part === 'next' ? 0 : 9;
    s.broken = near(s.broken, part === 'trouble' ? 1 : 0, dt, 0.28);
    s.way = near(s.way, clamp(scrollY / Math.max(1, root.scrollHeight - innerHeight)), dt, 0.25);
    s.opening = Math.min(1, s.opening + dt / 1.6);
    s.time += dt;
    s.px = near(s.px, pointer.x, dt, 0.28);
    s.py = near(s.py, pointer.y, dt, 0.28);
    s.aspect = innerWidth / innerHeight;
    stage.draw(set({ ...s, rails: s.rails.map(ease), beat: part === 'next' ? s.beat + (s.rails[3] >= 1 ? 0 : 9) : 9 }));
    if (++count > 20) slow += (gone > 24 ? 1 : 0) - slow * 0.03;
    if (slow > 9 && ratio > 1) {
      ratio = Math.max(1, ratio * 0.8);
      slow = count = 0;
      fit();
    }
  };
  const ease = (v: number) => lerp(v, v * v * (3 - 2 * v), 0.7);
  requestAnimationFrame(tick);
  root.classList.add('live');
  if (import.meta.env.DEV) Object.assign(window, { stage, setting: s, phone: screen });
}

enter();
follow();
screen.load(files).then(async () => {
  if (calm) screen.settle();
  if (calm || !roomy.matches) flat();
  else await live().catch((e) => (console.warn(e), flat()));
  // The window can become a small or a roomy one later.
  roomy.addEventListener('change', () => location.reload());
});
