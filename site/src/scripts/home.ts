import './copy';
import { clamp, seg, smooth } from '../stage/motion';
import type { Look, Screens } from '../stage/score';
import type { Stage } from '../stage/stage';

const main = document.querySelector<HTMLElement>('main')!;
const canvas = main.querySelector<HTMLCanvasElement>('.stage')!;
const acts = [...main.querySelectorAll<HTMLElement>('[data-act]')].map((el) => ({ el, words: el.querySelector<HTMLElement>('.words')! }));
const solid = main.querySelector<HTMLElement>('.solid')!;
const head = document.querySelector<HTMLElement>('.top')!;
const steps = [...main.querySelectorAll<HTMLElement>('.connect li')];
const upright = matchMedia('(max-aspect-ratio: 4 / 5)');
const files = main.dataset.stage!;
const root = document.documentElement;

/* The film opens over the page. */
const film = document.querySelector<HTMLDialogElement>('.film')!;
const video = film.querySelector('video')!;
function openFilm() {
  if (film.open) return;
  film.showModal();
  video.play().catch(() => {});
}
document.querySelector('[data-film]')!.addEventListener('click', (e) => {
  e.preventDefault();
  openFilm();
});
film.addEventListener('close', () => {
  video.pause();
  if (location.hash === '#film') history.replaceState(null, '', location.pathname);
});
film.addEventListener('click', (e) => e.target === film && film.close());
addEventListener('hashchange', () => location.hash === '#film' && openFilm());
if (location.hash === '#film') openFilm();

/** Where every act begins and how long it stays, in pixels of the page; how long its words are held before it and after it,
    and how far they can travel before they reach the bar, in windows. */
let places: { start: number; stay: number; before: number; after: number; free: number }[] = [];
let view = innerHeight;
let edge = { top: 0, bottom: 0 };
let spoken: { words: number[]; last: number } = { words: [], last: 0 };
/** Text that passes under the bar at the top needs a ground there; the stage does not. */
function bar() {
  const y = scrollY;
  const { start, stay } = places[places.length - 1];
  root.classList.toggle('over', (y > edge.top - 56 && y < edge.bottom - 24) || y > start + stay + 4 || (y > view * 0.2 && !root.classList.contains('play')));
}
/** Steps open one after the other: the words are counted with the longest of them open. */
function folded(words: HTMLElement) {
  if (!upright.matches || !root.classList.contains('live')) return 0;
  const parts = [...words.querySelectorAll<HTMLElement>('.more-of-it')];
  return parts.length ? Math.max(...parts.map((p) => p.firstElementChild!.scrollHeight)) - parts.reduce((sum, p) => sum + p.offsetHeight, 0) : 0;
}
function measure() {
  view = canvas.clientHeight || innerHeight;
  const y = scrollY;
  places = acts.map(({ el, words }) => {
    const pin = words.offsetParent as HTMLElement;
    const [before, after] = ['--before', '--after'].map((name) => (root.classList.contains('play') && +getComputedStyle(el).getPropertyValue(name)) || 0);
    const room = before * pin.offsetHeight;
    return {
      start: el.getBoundingClientRect().top + y + room,
      stay: Math.max(1, el.offsetHeight - view - room - after * pin.offsetHeight),
      before,
      after,
      free: (words.offsetTop + words.firstElementChild!.getBoundingClientRect().top - words.getBoundingClientRect().top - (getComputedStyle(words).transform === 'none' ? 0 : words.offsetHeight / 2) - head.offsetHeight) / view,
    };
  });
  const r = solid.getBoundingClientRect();
  edge = { top: r.top + y, bottom: r.bottom + y };
  spoken = { words: acts.slice(0, -1).map(({ words }) => words.offsetTop + words.offsetHeight + folded(words)), last: acts[acts.length - 1].words.offsetTop };
  bar();
}
/** The place on the score that belongs to a place on the page. */
function toScore(y: number) {
  const last = places.length - 1;
  const end = places[last];
  const e = (y - (end.start - view)) / (end.stay + view);
  if (e > 0) return 11.5 + 1.5 * clamp(e);
  for (let i = last - 1; i >= 0; i--) {
    const { start, stay } = places[i];
    if (y < start && i > 0) continue;
    if (y <= start + stay) return 2 * i + clamp((y - start) / stay);
    const next = i === last - 1 ? start + stay + view * 2 : places[i + 1].start;
    return 2 * i + 1 + Math.min(i === last - 1 ? 0.49 : 1, (y - start - stay) / (next - start - stay));
  }
  return 0;
}

/** The words come and go with the page; between two acts the stage has the window to itself. */
function speak(y: number) {
  acts.forEach(({ el, words }, i) => {
    const { start, stay, before, after, free } = places[i];
    const name = el.dataset.act;
    // Above the iPad and beside the icon the words do not travel: they appear in their place once it is free.
    // In an upright window that is true of all of them, because the phone stands below the words there.
    const waits = name === 'end' ? [0.1, 0.32] : upright.matches && name === 'page' ? [0.02, 0.18] : before ? [-before, 0.06] : null;
    // The nodes of the workflow leave the place first where its words come up.
    const [a, b] = waits ?? (name === 'page' ? [-0.44, -0.1] : [-0.62, -0.18]);
    const come = i === 0 ? 1 : smooth(seg((y - start) / view, a, b));
    // They are gone before they reach the bar at the top: those with little room above them fade where they stand.
    const held = i === 0 || after > 0;
    const gone = name === 'end' ? 0 : i === 0 ? smooth(seg(y / view, 0.03, 0.25)) : smooth(seg((y - start - stay) / view, 0, held ? after - 0.02 : Math.min(0.32, free)));
    words.style.setProperty('--seen', (come * (1 - gone)).toFixed(3));
    words.style.translate = `0 ${((waits ? (1 - come) * 28 : 0) - (held ? gone * Math.min(28, free * view * 0.8) : 0)).toFixed(1)}px`;
    // Words that are not there yet can be read aloud and reached with the keyboard, but not clicked.
    words.style.pointerEvents = come * (1 - gone) < 0.05 ? 'none' : '';
  });
}
/** The keyboard brings an act into its place. */
function reach(e: FocusEvent) {
  const i = acts.findIndex(({ words }) => words.contains(e.target as Node));
  if (i < 0 || !root.classList.contains('play') || +acts[i].words.style.getPropertyValue('--seen') > 0.95) return;
  scrollTo({ top: i === 0 ? 0 : places[i].start + places[i].stay * (i === acts.length - 1 ? 1 : 0.6), behavior: 'instant' });
}
main.addEventListener('focusin', reach);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function live() {
  if (!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true })) throw new Error('This browser draws no 3D pictures.');
  const [{ Stage, picture, VideoTexture, SRGBColorSpace, LinearMipmapLinearFilter }, { compose, camera }] = await Promise.all([import('../stage/stage'), import('../stage/score')]);
  const small = innerWidth * devicePixelRatio < 1400;
  const [works, gallery] = await Promise.all([picture(`${files}works-${small ? 2048 : 4096}.avif`), picture(`${files}gallery.avif`)]);

  /** A recording of the app that plays on the phone once its act has come. Until then its first picture stands there. */
  class Clip {
    readonly video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'none' });
    private readonly map = new VideoTexture(this.video);
    private began = 0;
    private refused = false;
    still: import('three').Texture | null = null;
    constructor(private readonly name: string) {
      Object.assign(this.map, { flipY: false, colorSpace: SRGBColorSpace, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, anisotropy: 8 });
    }
    load() {
      if (this.video.src) return;
      this.video.src = `${files}${this.name}.mp4`;
      this.video.preload = 'auto';
      this.video.load();
    }
    play(on: boolean) {
      if (on && !this.began) {
        this.load();
        this.began = performance.now();
        this.video.currentTime = 0;
        this.video.play().catch(() => (this.refused = true));
      } else if (!on && this.began) {
        this.began = 0;
        this.video.pause();
      }
    }
    get seconds() {
      return !this.began ? 0 : this.refused ? (performance.now() - this.began) / 1000 : this.video.currentTime;
    }
    get picture() {
      return this.began && !this.refused && this.video.readyState >= 2 && this.video.currentTime > 0 ? this.map : this.still;
    }
  }
  const clips = { run: new Clip('run'), agent: new Clip('agent'), servers: new Clip('servers') };

  const stage: Stage = new Stage(canvas, { works, screen: gallery });
  const look: Look = { upright: false, width: 1, height: 1, ...spoken, time: 0, px: 0, py: 0, opening: 0, agent: 0 };
  let ratio = Math.min(devicePixelRatio, 2);
  const arrange = () => stage.arrange(camera(1.6, look), look.upright);
  /** The score is told how much room the words leave. */
  function read() {
    measure();
    Object.assign(look, spoken, { width: canvas.clientWidth, height: view, upright: upright.matches });
    arrange();
  }
  function fit() {
    stage.resize(canvas.clientWidth, canvas.clientHeight, ratio);
    read();
  }
  stage.onLayout = arrange;
  fit();
  addEventListener('resize', fit);
  new ResizeObserver(read).observe(main);
  document.fonts.ready.then(read);

  let t = toScore(scrollY);
  let goal = t;
  let shade = 1;
  // If the first picture has already stood in for the stage, the stage takes over from it as it is.
  const cover = acts[0].el.querySelector<HTMLElement>('.view')!;
  const shown = +getComputedStyle(cover).opacity;
  if (t > 0.6 || shown > 0) look.opening = 1;
  const pointer = { x: 0, y: 0 };
  addEventListener('pointermove', (e) => {
    const x = (e.clientX / innerWidth) * 2 - 1;
    const y = 1 - (e.clientY / view) * 2;
    stage.pointer.set(x, y);
    if (e.pointerType === 'mouse') Object.assign(pointer, { x, y });
  });
  document.addEventListener('pointerleave', () => (stage.pointer.set(9, 9), Object.assign(pointer, { x: 0, y: 0 })));
  addEventListener('pointerup', (e) => e.pointerType !== 'mouse' && stage.pointer.set(9, 9));
  addEventListener('pointercancel', () => stage.pointer.set(9, 9));

  let before = performance.now();
  let slow = 0;
  let count = 0;
  const cell = (p: Parameters<Stage['firstCell']>[0]) => {
    const c = stage.firstCell(p);
    return { at: c.at.toArray() as [number, number, number], scale: c.scale };
  };
  function tick(now: number) {
    requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - before) / 1000);
    before = now;
    const y = scrollY;
    speak(y);
    goal = toScore(y);
    if (document.hidden || (y > edge.top && y + view < edge.bottom)) return void (t = goal);
    // A jump over several acts goes through the dark instead of rushing through all of them.
    const far = Math.abs(goal - t) > 2.4;
    shade += ((far ? 0 : 1) - shade) * (1 - Math.exp(-dt / 0.07));
    if (far && shade < 0.04) t = goal - Math.sign(goal - t) * 0.12;
    if (!far) t += (goal - t) * (1 - Math.exp(-dt / 0.085));
    if (Math.abs(goal - t) < 0.0004) t = goal;
    look.time += dt;
    look.opening = Math.min(1, look.opening + dt / 2.7);
    look.px += (pointer.x - look.px) * (1 - Math.exp(-dt / 0.28));
    look.py += (pointer.y - look.py) * (1 - Math.exp(-dt / 0.28));

    if (t > 0.9) clips.run.load();
    if (t > 5) clips.agent.load();
    if (t > 7) clips.servers.load();
    clips.run.play(t > 2.42 && t < 3.6);
    clips.agent.play(t > 7.95 && t < 9.7);
    clips.servers.play(t > 9.75 && t < 11.6);
    look.agent = clips.agent.seconds;
    const screens: Screens = { gallery, run: clips.run.picture, agent: clips.agent.picture, servers: clips.servers.picture };
    const m = compose(stage.furnished ? t : Math.min(t, 1.1), look, screens, stage.furnished ? cell : null);
    m.light *= smooth(shade);
    stage.draw(m);
    steps.forEach((el, i) => {
      el.style.setProperty('--on', smooth(seg(t, 9.95 + i * 0.25, 10.12 + i * 0.25)).toFixed(3));
      el.classList.toggle('now', i === clamp(Math.floor((t - 9.98) / 0.25), 0, 2));
    });

    // If the computer can't keep up, the picture gets a little coarser.
    if (++count > 20) slow += (now - last > 24 ? 1 : 0) - slow * 0.03;
    last = now;
    if (slow > 9 && ratio > 1) {
      ratio = Math.max(1, ratio * 0.8);
      slow = count = 0;
      stage.resize(canvas.clientWidth, view, ratio);
    }
  }
  let last = before;
  requestAnimationFrame(tick);
  root.classList.add('live');
  if (shown > 0) {
    canvas.style.transition = 'none';
    cover.animate({ opacity: [shown, 0], visibility: ['visible', 'visible'] }, 700);
  }
  read();

  // The rest of the scenery follows once the first picture stands.
  await sleep(look.opening < 1 ? 900 : 0);
  const names = ['nodes', 'portrait', 'pad', 'pad-empty', 'cards', 'run', 'agent', 'servers'];
  const [nodes, portrait, pad, empty, cards, run, agent, servers] = await Promise.all(names.map((n) => picture(`${files}${n}.avif`)));
  Object.assign(clips.run, { still: run });
  Object.assign(clips.agent, { still: agent });
  Object.assign(clips.servers, { still: servers });
  stage.furnish({ nodes, portrait, pad, empty, cards }, matchMedia('(pointer: coarse)').matches ? 104 : 150);
  if (import.meta.env.DEV) {
    const seek = (at: number) => {
      let a = 0;
      let b = document.documentElement.scrollHeight - innerHeight;
      for (let i = 0; i < 40; i++) toScore((a + b) / 2) < at ? (a = (a + b) / 2) : (b = (a + b) / 2);
      scrollTo({ top: b, behavior: 'instant' });
      return b;
    };
    Object.assign(window, { stage, look, seek, score: () => t });
    const at = new URLSearchParams(location.search).get('t');
    if (at) seek(+at);
  }
}

measure();
addEventListener('scroll', bar, { passive: true });
if (root.classList.contains('play')) {
  speak(scrollY);
  live().catch((e) => {
    // No 3D here: the acts are pictures.
    console.warn(e);
    root.classList.remove('play', 'live');
    for (const { words } of acts) {
      words.style.cssText = '';
    }
  });
} else addEventListener('resize', measure);
