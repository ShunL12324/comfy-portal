import { clamp, lerp, seg, smooth } from './motion';

/** The size of the phone's screen in points; the picture has twice as many pixels. */
const WIDE = 402;
const HIGH = 874;

/* The Add Server sheet. Its upper edge in each picture, the place of its button below that edge, and what lies under the button. */
const EDGE = { form: 386 / 3, failed: 1017 / 3, token: 1025 / 3 };
const BUTTON = { form: 360, token: 384, refused: 1302 / 3, failed: 1310 / 3 };
const TALL = 149 / 3;
const FOOT = 121 / 3;
const END = 2597 / 3;
/** The keyboard's upper edge, and the baseline of the address below the edge of the sheet. */
const KEYS = 545;
const LINE = 116;

/* The Workflows page: the button with the plus sign, the menu that comes out of it, and the sheet with the templates. */
const PLUS = { x: 363.9, y: 79.9, r: 22 };
const MENU = { x: 136, y: 62, w: 250, h: 250.7, r: 34 };
const TEMPLATES = 1274 / 3;

/** Rows that can be pointed at: on the first page, where ComfyUI runs; in the menu, how a workflow comes in. */
const ROWS = {
  wifi: [12, 497, 378, 60, 20],
  away: [12, 557, 378, 60, 20],
  cloud: [12, 617, 378, 60, 20],
  plus: [PLUS.x - PLUS.r, PLUS.y - PLUS.r, PLUS.r * 2, PLUS.r * 2, PLUS.r],
  choose: [144, 72.3, 234, 42, 21],
  paste: [144, 114.3, 234, 42, 21],
  templates: [144, 177.3, 234, 42, 21],
  history: [144, 219.3, 234, 42, 21],
  sync: [144, 261.3, 234, 42, 21],
} as const;

export type Scene = 'start' | 'form' | 'failed' | 'token' | 'refused' | 'home' | 'menu' | 'templates';
export type Row = keyof typeof ROWS;
type Picture = 'start' | 'form' | 'failed' | 'token' | 'home' | 'menu' | 'templates';
const NEEDS: Record<Scene, Picture[]> = {
  start: ['start'],
  form: ['start', 'form'],
  failed: ['start', 'form', 'failed'],
  token: ['start', 'form', 'token'],
  refused: ['start', 'form', 'token'],
  home: ['home'],
  menu: ['home', 'menu'],
  templates: ['home', 'templates'],
};

/** A value that swings to its goal and comes to rest there. */
class Swing {
  value = 0;
  private speed = 0;
  goal = 0;
  constructor(private readonly response: number, private readonly damping = 1) {}
  step(dt: number) {
    if (this.value === this.goal && !this.speed) return false;
    const w = (2 * Math.PI) / this.response;
    for (let i = 0; i < 4; i++) {
      const h = dt / 4;
      this.speed += (w * w * (this.goal - this.value) - 2 * this.damping * w * this.speed) * h;
      this.value += this.speed * h;
    }
    if (Math.abs(this.goal - this.value) < 0.0008 && Math.abs(this.speed) < 0.01) this.jump();
    return true;
  }
  jump(to = this.goal) {
    this.value = this.goal = to;
    this.speed = 0;
  }
}

/** The app on the phone of the guides: the screens are real, the address in them is the reader's. */
export class Screen {
  readonly canvas = Object.assign(document.createElement('canvas'), { width: WIDE * 2, height: HIGH * 2 });
  private readonly c = this.canvas.getContext('2d')!;
  private pictures: Partial<Record<Picture, CanvasImageSource>> = {};
  private ready = false;
  private readonly s = {
    home: new Swing(0.5),
    sheet: new Swing(0.5, 0.92),
    keys: new Swing(0.46),
    button: new Swing(0.5, 0.95),
    failed: new Swing(0.5, 0.95),
    token: new Swing(0.55),
    refused: new Swing(0.5, 0.95),
    menu: new Swing(0.44, 0.84),
    templates: new Swing(0.52, 0.92),
    mark: new Swing(0.45),
  };
  private readonly mark = ([0, 1, 2, 3, 4] as const).map(() => new Swing(0.42, 0.95));
  private readonly swings = [...Object.values(this.s), ...this.mark];
  private scene: Scene = 'start';
  private row: Row | null = null;
  private text = '';
  private typed = 0;
  private clock = 0;
  private lit = true;
  private dirty = true;

  constructor() {
    this.s.button.jump(BUTTON.form);
  }

  /** Fetches the pictures these scenes are made of; the first scene is there at once. */
  async load(folder: string, scenes: Scene[]) {
    const names = [...new Set(scenes.flatMap((s) => NEEDS[s]))];
    await Promise.all(
      names.map(async (n) => {
        const image = new Image();
        image.src = `${folder}guide-${n}.avif`;
        await image.decode();
        this.pictures[n] = image;
      }),
    );
    this.ready = this.dirty = true;
  }

  show(scene: Scene) {
    if (scene === this.scene) return;
    const before = this.scene;
    this.scene = scene;
    // An address that was taken in once stands there at once; the first time it is typed.
    if (scene === 'failed' || scene === 'refused') this.typed = this.text.length;
    if (scene === 'start') this.typed = 0;
    this.clock = 0;
    this.aim(scene === 'templates' && before === 'menu');
  }
  /** Where everything goes in this scene. `held`: the menu stays open for a moment, until its row is chosen. */
  private aim(held = false) {
    const { s, scene } = this;
    const typing = scene === 'form' || (scene === 'token' && this.typed < this.text.length);
    s.sheet.goal = typing || scene === 'token' || scene === 'failed' || scene === 'refused' ? 1 : 0;
    s.keys.goal = typing ? 1 : 0;
    s.token.goal = scene === 'refused' || (scene === 'token' && !typing) ? 1 : 0;
    s.failed.goal = scene === 'failed' ? 1 : 0;
    s.refused.goal = scene === 'refused' ? 1 : 0;
    if (s.sheet.goal) s.button.goal = scene === 'failed' ? BUTTON.failed : scene === 'refused' ? BUTTON.refused : s.token.goal ? BUTTON.token : BUTTON.form;
    s.home.goal = scene === 'home' || scene === 'menu' || scene === 'templates' ? 1 : 0;
    s.menu.goal = scene === 'menu' || held ? 1 : 0;
    s.templates.goal = scene === 'templates' && !held ? 1 : 0;
  }
  /** Lays a light on a row of the page or the menu. It slides from one row to the next. */
  point(row: Row | null) {
    if (row === this.row) return;
    const { mark } = this.s;
    const near = row && this.row && ROWS[row][2] === ROWS[this.row][2];
    this.row = row;
    mark.goal = row ? 1 : 0;
    if (!row) return;
    ROWS[row].forEach((v, i) => (near && mark.value > 0.05 ? (this.mark[i].goal = v) : this.mark[i].jump(v)));
    if (!near) mark.value = 0;
    this.dirty = true;
  }
  write(address: string) {
    if (address === this.text) return;
    if (this.typed >= this.text.length) this.typed = address.length;
    this.text = address;
    this.clock = 0;
    this.dirty = true;
  }
  /** Everything at its place at once. */
  settle() {
    this.typed = this.scene === 'start' ? 0 : this.text.length;
    this.aim();
    for (const s of this.swings) s.jump();
    this.dirty = true;
  }

  /** Moves on by `dt` seconds; true if the picture is a new one. */
  step(dt: number) {
    this.clock += dt;
    let moved = this.dirty;
    for (const s of this.swings) moved = s.step(dt) || moved;
    if ((this.scene === 'form' || this.scene === 'token') && this.typed < this.text.length && this.clock > 0.75) {
      this.typed = Math.min(this.text.length, this.typed + dt * 21);
      moved = true;
      if (this.typed === this.text.length) this.clock = 0.75;
    }
    // Once the address stands there, the token follows; once its row is chosen, the menu makes way for the templates.
    if (this.scene === 'token' && !this.s.token.goal && this.typed >= this.text.length && this.clock > 1.35) this.aim();
    if (this.scene === 'templates' && this.s.menu.goal && this.clock > 0.75) this.aim();
    const lit = this.typed < this.text.length || this.clock % 1.06 < 0.6;
    if (this.s.keys.goal && lit !== this.lit) moved = true;
    this.lit = lit;
    if (moved && this.ready) this.draw();
    this.dirty = false;
    return moved && this.ready;
  }

  private draw() {
    const { c, s, pictures: p } = this;
    c.setTransform(2, 0, 0, 2, 0, 0);
    c.globalAlpha = 1;
    // One page leaves before the next one comes, so that their words never lie on each other.
    const home = clamp(s.home.value);
    const leave = p.start ? 1 - smooth(seg(home, 0, 0.36)) : 0;
    const come = p.start ? smooth(seg(home, 0.36, 0.9)) : 1;
    if (leave < 1 && come < 1) {
      const wall = c.createLinearGradient(60, 0, 120, HIGH);
      wall.addColorStop(0, 'rgb(61 43 31)');
      wall.addColorStop(1, 'rgb(17 16 15)');
      c.fillStyle = wall;
      c.fillRect(0, 0, WIDE, HIGH);
    }
    for (const [page, a] of [[p.start, leave], [p.home, come]] as const) {
      if (a <= 0 || !page) continue;
      c.globalAlpha = a;
      c.drawImage(page, 0, 0, WIDE, HIGH);
    }
    c.globalAlpha = 1;
    if (s.menu.value > 0.001) this.menu();
    this.light(leave < 1 && come < 1 ? 0 : 1);
    if (s.sheet.value > 0.001) this.form();
    if (s.templates.value > 0.001) this.templates();
  }

  /** The light on a row. */
  private light(strength: number) {
    const { c, s } = this;
    const a = clamp(s.mark.value) * strength * (this.row && ROWS[this.row][2] === 234 ? smooth(seg(s.menu.value, 0.55, 1)) : 1);
    if (a <= 0.004) return;
    const [x, y, w, h, r] = this.mark.map((m) => m.value);
    c.fillStyle = `rgb(255 255 255 / ${0.13 * a})`;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fill();
  }

  /** The menu grows out of the button and brings its rows with it. */
  private menu() {
    const { c, s, pictures: p } = this;
    const open = s.menu.value;
    const x = lerp(PLUS.x - PLUS.r, MENU.x, open);
    const y = lerp(PLUS.y - PLUS.r, MENU.y, open);
    const w = lerp(PLUS.r * 2, MENU.w, open);
    const h = lerp(PLUS.r * 2, MENU.h, open);
    const r = lerp(PLUS.r, MENU.r, clamp(open));
    const there = smooth(seg(open, 0, 0.3));
    // The button is gone while its menu is open; the page behind it lies in the lower part of the picture.
    c.save();
    c.beginPath();
    c.arc(PLUS.x, PLUS.y, PLUS.r + 1.6, 0, 7);
    c.clip();
    c.globalAlpha = there;
    c.drawImage(p.menu!, 0, 800, 120, 120, 1002 / 3, 50, 60, 60);
    c.restore();
    c.save();
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.globalAlpha = there;
    c.shadowColor = 'rgb(0 0 0 / 0.36)';
    c.shadowBlur = 60;
    c.shadowOffsetY = 16;
    c.fillStyle = 'rgb(86 70 62)';
    c.fill();
    c.shadowColor = 'transparent';
    c.clip();
    c.globalAlpha = smooth(seg(open, 0.18, 0.72));
    const kx = w / MENU.w;
    const ky = h / MENU.h;
    c.translate(x - MENU.x * kx, y - MENU.y * ky);
    c.scale(kx, ky);
    c.drawImage(p.menu!, 0, 0, WIDE, HIGH);
    c.restore();
  }

  private templates() {
    const { c, s, pictures: p } = this;
    const up = clamp(s.templates.value, 0, 1.2);
    c.fillStyle = `rgb(0 0 0 / ${0.5 * Math.min(1, up)})`;
    c.fillRect(0, 0, WIDE, HIGH);
    const top = TEMPLATES + (1 - up) * (HIGH - TEMPLATES + 12);
    c.save();
    c.beginPath();
    c.roundRect(8, top, WIDE - 16, END - TEMPLATES + Math.max(0, up - 1) * 200, [38, 38, 54, 54]);
    c.clip();
    c.fillStyle = 'rgb(22 22 24)';
    c.fillRect(0, top, WIDE, HIGH);
    c.drawImage(p.templates!, 0, TEMPLATES * 2, WIDE * 2, (END - TEMPLATES) * 2, 0, top, WIDE, END - TEMPLATES);
    c.restore();
  }

  /** The Add Server sheet: it rides on the keyboard, and stands on the lower edge of the screen without it. */
  private form() {
    const { c, s, pictures: p } = this;
    const up = clamp(s.sheet.value, 0, 1.2);
    const keys = clamp(s.keys.value);
    const failed = clamp(s.failed.value);
    const token = clamp(s.token.value);
    const refused = clamp(s.refused.value);
    const button = s.button.value;
    c.fillStyle = `rgb(0 0 0 / ${0.4 * Math.min(1, up)})`;
    c.fillRect(0, 0, WIDE, HIGH);

    const rest = lerp(END - FOOT - TALL - button, EDGE.form, keys);
    const top = rest + (1 - up) * (HIGH - rest + 12);
    // A strip of a sheet, `from` … `to` below its upper edge, drawn `at` below the edge as it is now.
    const strip = (of: Picture, edge: number, from: number, to: number, a = 1, at = from, left = 0, right = WIDE) => {
      if (a <= 0 || !p[of]) return;
      c.globalAlpha = a;
      c.drawImage(p[of], left * 2, (edge + from) * 2, (right - left) * 2, (to - from) * 2, left, top + at, right - left, to - from);
      c.globalAlpha = 1;
    };
    c.save();
    c.beginPath();
    c.roundRect(8, top, WIDE - 16, lerp(button + TALL + FOOT, HIGH, keys), 38);
    c.clip();
    c.fillStyle = 'rgb(22 22 24)';
    c.fillRect(0, top, WIDE, HIGH);
    strip('form', EDGE.form, 0, 250);
    // The row of the token: the words about it leave, then the dots come.
    const gone = 1 - smooth(seg(token, 0, 0.36));
    const here = smooth(seg(token, 0.36, 0.8));
    strip('form', EDGE.form, 250, 270, 1, 250, 0, 220);
    strip('form', EDGE.form, 250, 270, gone, 250, 220);
    strip('form', EDGE.form, 270, 297, gone);
    if (token > 0) {
      strip('token', EDGE.token, 250, 270, here, 250, 220);
      strip('token', EDGE.token, 272, 302, here, 272, 0, lerp(24, WIDE, smooth(seg(token, 0.4, 1))));
      // The line below is about Keychain, and in red if the server did not take the token.
      c.globalAlpha = here * (1 - smooth(seg(refused, 0, 0.4)));
      c.drawImage(p.token!, 0, 0, WIDE * 2, 46, 0, top + 910 / 3, WIDE, 23);
      c.globalAlpha = 1;
      strip('token', EDGE.token, 304, 400, smooth(seg(refused, 0.4, 1)));
    }
    strip('failed', EDGE.failed, 297, 426, smooth(seg(failed, 0.45, 1)));
    // The button moves with what stands above it; after a failure it is named anew.
    strip('form', EDGE.form, 356, 414, 1, button - 4);
    strip('failed', EDGE.failed, BUTTON.failed - 4, BUTTON.failed + 54, smooth(seg(failed, 0.2, 0.8)), button - 4);

    c.beginPath();
    c.rect(20, top + 80, 351, 60);
    c.clip();
    c.font = '500 21.6px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, "Segoe UI", Plex, sans-serif';
    c.fillStyle = 'rgb(245 245 246)';
    let text = this.text.slice(0, Math.floor(this.typed));
    let wide = c.measureText(text).width;
    let shift = Math.min(0, 332 - wide);
    // A long address shows its end while it is written, and its beginning afterwards.
    if (shift < 0 && !s.keys.goal && keys < 0.5) {
      while (c.measureText(`${text}…`).width > 332) text = text.slice(0, -1);
      text += '…';
      shift = wide = 0;
    }
    c.fillText(text, 31 + shift, top + LINE);
    if (this.lit && s.keys.goal && keys > 0.3) {
      c.fillStyle = '#f2601f';
      c.beginPath();
      c.roundRect(31.8 + wide + shift, top + LINE - 20.6, 2, 26.6, 1);
      c.fill();
    }
    c.restore();

    if (keys > 0.001) {
      const y = KEYS + (1 - keys) * (HIGH - KEYS + 8);
      c.save();
      c.beginPath();
      c.roundRect(0, y, WIDE, HIGH, 27);
      c.clip();
      c.drawImage(p.form!, 0, KEYS * 2, WIDE * 2, (HIGH - KEYS) * 2, 0, y, WIDE, HIGH - KEYS);
      c.restore();
    }
  }
}
