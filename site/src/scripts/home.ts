import './copy';
import { clamp, lerp, seg, smooth } from '../stage/motion';
import type { Act, Look, Screens } from '../stage/score';
import type { Stage } from '../stage/stage';
import { ground } from './bar';

const main = document.querySelector<HTMLElement>('main')!;
const canvas = main.querySelector<HTMLCanvasElement>('.stage')!;
const solid = main.querySelector<HTMLElement>('.solid')!;
const upright = matchMedia('(max-aspect-ratio: 4 / 5)');
const files = main.dataset.stage!;
const root = document.documentElement;
const play = () => root.classList.contains('play');

/** The acts: where each stands on the score, and when its words are there (see score.ts). */
const SCORE: Record<Act, { time: [number, number]; said: [number, number] }> = {
  open: { time: [0.5, 1], said: [-1, 0.66] },
  page: { time: [1, 3], said: [2.46, 3] },
  shape: { time: [3, 5], said: [4.55, 5] },
  gallery: { time: [5, 7], said: [5.86, 6.9] },
  end: { time: [8, 9], said: [8.74, 99] },
};
const acts = [...main.querySelectorAll<HTMLElement>('[data-act]')].map((el) => ({ el, words: el.querySelector<HTMLElement>('.words')!, ...SCORE[el.dataset.act as Act] }));
const last = acts[acts.length - 1];

/* The film opens over the page. */
const film = document.querySelector<HTMLDialogElement>('.film')!;
const video = film.querySelector('video')!;
function playFilm() {
  film.classList.add('on');
  video.controls = true;
  video.play().catch(() => {
    film.classList.remove('on');
    video.controls = false;
    video.load();
  });
}
function openFilm() {
  if (film.open) return;
  film.showModal();
  film.focus();
  // Someone who comes by a link has not touched this page yet, and browsers do not play a film with sound then: the poster waits.
  if (video.currentTime || (navigator.userActivation?.isActive ?? true)) playFilm();
}
film.querySelector('.go')!.addEventListener('click', () => (playFilm(), film.focus()));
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

/** Where every act begins on the page and where it ends, in pixels. */
let places: { from: number; to: number }[] = [];
let view = innerHeight;
let edge = { top: 0, bottom: 0 };
let text = { top: 0, bottom: 0 };
let spoken: Pick<Look, 'words' | 'last'> = { words: { open: 0, page: 0, gallery: 0 }, last: 0 };
/** The text gets a ground under the bar; the stage does not need one, but for the icon at the end (its size and place: `end` in score.ts). */
function bar() {
  const y = scrollY;
  const end = places[places.length - 1].to + spoken.last - 1.42 * clamp(0.155 * view, 60, 148);
  ground(play() ? Math.max(Math.min(seg(y, text.top - 104, text.top - 64), 1 - seg(y, text.bottom, text.bottom + 40)), seg(y, end - 104, end - 64)) : seg(y, 8, 48));
}
function measure() {
  view = canvas.clientHeight || innerHeight;
  const y = scrollY;
  const r = solid.getBoundingClientRect();
  edge = { top: r.top + y, bottom: r.bottom + y };
  text = { top: edge.top + solid.querySelector('h2')!.offsetTop, bottom: solid.lastElementChild!.getBoundingClientRect().bottom + y };
  places = acts.map(({ el }, i) => {
    const top = el.getBoundingClientRect().top + y;
    if (i === acts.length - 1) return { from: top - view * 0.7, to: top + el.offsetHeight - view };
    // The last one is over before the text below comes into the window.
    return { from: top, to: Math.max(top + 1, Math.min(top + el.offsetHeight, edge.top - view * 0.94)) };
  });
  const low = (name: Act) => {
    const { words } = acts.find(({ el }) => el.dataset.act === name)!;
    return words.offsetTop + words.offsetHeight;
  };
  spoken = { words: { open: low('open'), page: low('page'), gallery: low('gallery') }, last: last.words.offsetTop };
  bar();
}
/** The place on the score that belongs to a place on the page, and the other way round. */
function toScore(y: number) {
  for (let i = acts.length - 1; i >= 0; i--) {
    const { from, to } = places[i];
    if (y >= from || i === 0) return lerp(acts[i].time[0], acts[i].time[1], clamp((y - from) / (to - from)));
  }
  return 0;
}
function toPage(t: number) {
  let i = acts.length - 1;
  while (i > 0 && t < acts[i].time[0]) i--;
  return lerp(places[i].from, places[i].to, seg(t, ...acts[i].time));
}

/** Words come and go in their place, by themselves: wherever the page stops, they are whole. */
function speak(t: number) {
  for (const { words, said } of acts) {
    const on = t >= said[0] && t < said[1];
    if (on !== words.classList.contains('on')) words.classList.toggle('on', on);
  }
  // While the picture takes shape, it has the window to itself.
  root.classList.toggle('still', t > 3.12 && t < SCORE.shape.said[0]);
}
/** The keyboard brings the words of an act into the window. */
main.addEventListener('focusin', (e) => {
  const act = play() && acts.find(({ words }) => words.contains(e.target as Node));
  if (act && !act.words.classList.contains('on')) scrollTo({ top: toPage(lerp(act.said[0], Math.min(act.said[1], act.time[1]), 0.6)), behavior: 'instant' });
});

/** What the agent does runs once, when it comes into view. */
const story = main.querySelector<HTMLElement>('[data-story]')!;
new IntersectionObserver(([e], me) => e.isIntersecting && (story.classList.add('run'), me.disconnect()), { rootMargin: '0px 0px -42% 0px' }).observe(story.querySelector('.talk')!);
const later = new IntersectionObserver((list) => list.forEach((e) => e.isIntersecting && (e.target.classList.add('seen'), later.unobserve(e.target))), { rootMargin: '0px 0px -14% 0px' });
for (const el of main.querySelectorAll('.solid h2, .solid .lead, .connect li, .connect .where, .questions > div')) later.observe(el);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function live() {
  if (!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true })) throw new Error('This browser draws no 3D pictures.');
  const [{ Stage, picture, VideoTexture, SRGBColorSpace, LinearMipmapLinearFilter }, { compose, camera }] = await Promise.all([import('../stage/stage'), import('../stage/score')]);
  const [works, gallery] = await Promise.all([picture(`${files}works.avif`), picture(`${files}gallery.avif`)]);

  /** The recording of the app that plays on the phone once the words have come. Until then its first picture stands there. */
  const run = {
    video: Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'none' }),
    map: null as import('three').VideoTexture | null,
    still: null as import('three').Texture | null,
    began: 0,
    load() {
      if (this.map) return;
      this.map = Object.assign(new VideoTexture(this.video), { flipY: false, colorSpace: SRGBColorSpace, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, anisotropy: 8 });
      Object.assign(this.video, { src: `${files}run.mp4`, preload: 'auto' });
      this.video.load();
    },
    play(on: boolean) {
      if (on === !!this.began) return;
      this.began = on ? performance.now() : 0;
      if (!on) return this.video.pause();
      this.load();
      this.video.currentTime = 0;
      this.video.play().catch(() => {});
    },
    /** It has come to where the page of the run stands. */
    get over() {
      return !!this.began && this.video.currentTime > 3.2;
    },
    get picture() {
      return this.began && this.video.readyState >= 2 && this.video.currentTime > 0 ? this.map : this.still;
    },
  };
  let bare: import('three').Texture | null = null;
  let open: import('three').Texture | null = null;

  const stage: Stage = new Stage(canvas, { works, screen: gallery });
  const look: Look = { upright: false, width: 1, height: 1, ...spoken, time: 0, px: 0, py: 0, opening: 0 };
  let ratio = Math.min(devicePixelRatio, 2);
  const arrange = () => stage.arrange(camera(2, look), look.upright);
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
  if (t > 0.62 || shown > 0) look.opening = 1;
  const pointer = { x: 0, y: 0 };
  addEventListener('pointermove', (e) => e.pointerType === 'mouse' && Object.assign(pointer, { x: (e.clientX / innerWidth) * 2 - 1, y: 1 - (e.clientY / view) * 2 }));
  document.addEventListener('pointerleave', () => Object.assign(pointer, { x: 0, y: 0 }));

  let before = performance.now();
  let slow = 0;
  let count = 0;
  let words = 0;
  let turned = t > 3 ? 1 : 0;
  let dip = false;
  function tick(now: number) {
    requestAnimationFrame(tick);
    const gone = now - before;
    const dt = Math.min(0.05, gone / 1000);
    before = now;
    const y = scrollY;
    goal = toScore(y);
    // At the end the stage goes on with the page.
    const up = Math.max(0, y - places[places.length - 1].to);
    main.style.setProperty('--up', `${-up}px`);
    if (document.hidden || (y > edge.top && y + view < edge.bottom)) return speak((t = goal));
    // A jump over several acts goes through the dark instead of rushing through all of them.
    const far = Math.abs(goal - t) > 1.6;
    shade += ((far ? 0 : 1) - shade) * (1 - Math.exp(-dt / 0.08));
    if (far && shade < 0.04) turned = (t = goal - Math.sign(goal - t) * 0.06) > 3 ? 1 : 0;
    if (!far) t += (goal - t) * (1 - Math.exp(-dt / 0.13));
    if (Math.abs(goal - t) < 0.0002) t = goal;
    speak(far ? -9 : t);
    look.time += dt;
    look.opening = Math.min(1, look.opening + dt / 3.2);
    look.px += (pointer.x - look.px) * (1 - Math.exp(-dt / 0.45));
    look.py += (pointer.y - look.py) * (1 - Math.exp(-dt / 0.45));

    if (t > 0.9) run.load();
    // The recording waits until the words have come.
    const said = acts[1].words.classList.contains('on');
    words = said ? words + dt : t > 3 && t < 3.7 ? words : 0;
    run.play(words > 1.3);
    const want = t > 3 ? 1 : 0;
    if (turned === 1 - want) dip = !run.over;
    turned = clamp(turned + (want ? dt : -dt) / (t > 3.2 ? 0.25 : 0.8));
    const screens: Screens = { gallery, bare, run: run.picture, open, turned, dip };
    const m = compose(stage.furnished ? t : Math.min(t, 1.24), look, screens);
    m.light *= smooth(shade);
    stage.draw(m);

    // If the computer can't keep up, the picture gets a little coarser.
    if (++count > 20) slow += (gone > 24 ? 1 : 0) - slow * 0.03;
    if (slow > 9 && ratio > 1) {
      ratio = Math.max(1, ratio * 0.8);
      slow = count = 0;
      stage.resize(canvas.clientWidth, view, ratio);
    }
  }
  requestAnimationFrame(tick);
  root.classList.add('live');
  if (shown > 0) {
    canvas.style.transition = 'none';
    cover.animate({ opacity: [shown, 0], visibility: ['visible', 'visible'] }, 700);
  }
  read();

  // The rest of the scenery follows once the first picture stands.
  await sleep(look.opening < 1 ? 900 : 0);
  const small = innerWidth * devicePixelRatio < 1400;
  const names = ['nodes', small ? 'portrait-small' : 'portrait', 'pad', 'pad-empty', 'cards', 'run', 'run-bare', 'run-open'];
  const [nodes, portrait, pad, empty, cards, still, page, running] = await Promise.all(names.map((n) => picture(`${files}${n}.avif`)));
  run.still = still;
  bare = page;
  open = running;
  stage.furnish({ nodes, portrait, pad, empty, cards });
  if (import.meta.env.MODE !== 'production') {
    const seek = (at: number) => {
      const y = toPage(at);
      scrollTo({ top: y, behavior: 'instant' });
      return y;
    };
    Object.assign(window, { stage, look, seek, toPage, score: () => t });
    const at = new URLSearchParams(location.search).get('t');
    if (at) seek(+at);
  }
}

measure();
addEventListener('scroll', bar, { passive: true });
if (play()) {
  speak(toScore(scrollY));
  live().catch((e) => {
    // No 3D here: the acts are pictures.
    console.warn(e);
    root.classList.remove('play', 'live');
  });
} else addEventListener('resize', measure);
