import { clamp, lerp, seg, smooth } from './motion';

/** The size of the phone's screen in points; the picture has twice as many pixels. */
const WIDE = 402;
const HIGH = 874;
/** Where the sheet begins with the keyboard and after a failure, and where the address stands in it. */
const FORM = 386 / 3;
const FAILED = 339;
const END = 2597 / 3;
const LINE = 116;
const KEYS = 545;

export type Scene = 'start' | 'form' | 'failed' | 'done';
type Pictures = Record<Scene, CanvasImageSource>;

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
  jump() {
    this.value = this.goal;
    this.speed = 0;
  }
}

/** The app on the phone of the guide: the screens are real, the address in them is the reader's. */
export class Screen {
  readonly canvas = Object.assign(document.createElement('canvas'), { width: WIDE * 2, height: HIGH * 2 });
  private readonly c = this.canvas.getContext('2d')!;
  private pictures?: Pictures;
  private readonly sheet = new Swing(0.5, 0.92);
  private readonly keys = new Swing(0.46, 1);
  private readonly failed = new Swing(0.5, 0.95);
  private readonly done = new Swing(0.5, 1);
  private scene: Scene = 'start';
  private text = '';
  private typed = 0;
  private clock = 0;
  private lit = true;
  private dirty = true;

  async load(folder: string) {
    const names: Scene[] = ['start', 'form', 'failed', 'done'];
    const all = await Promise.all(
      names.map(async (n) => {
        const image = new Image();
        image.src = `${folder}guide-${n}.avif`;
        await image.decode();
        return image;
      }),
    );
    this.pictures = Object.fromEntries(names.map((n, i) => [n, all[i]])) as Pictures;
    this.dirty = true;
  }

  show(scene: Scene) {
    if (scene === this.scene) return;
    // An address that was taken in once stands there at once; the first time it is typed.
    if (scene === 'failed') this.typed = this.text.length;
    if (scene === 'start') this.typed = 0;
    this.scene = scene;
    this.sheet.goal = scene === 'form' || scene === 'failed' ? 1 : 0;
    this.keys.goal = scene === 'form' ? 1 : 0;
    this.failed.goal = scene === 'failed' ? 1 : 0;
    this.done.goal = scene === 'done' ? 1 : 0;
    this.clock = 0;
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
    for (const s of [this.sheet, this.keys, this.failed, this.done]) s.jump();
    this.typed = this.scene === 'start' ? 0 : this.text.length;
    this.dirty = true;
  }

  /** Moves on by `dt` seconds; true if the picture is a new one. */
  step(dt: number) {
    this.clock += dt;
    let moved = this.dirty;
    for (const s of [this.sheet, this.keys, this.failed, this.done]) moved = s.step(dt) || moved;
    if (this.scene === 'form' && this.typed < this.text.length && this.clock > 0.75) {
      this.typed = Math.min(this.text.length, this.typed + dt * 21);
      moved = true;
    }
    const lit = this.typed < this.text.length || this.clock % 1.06 < 0.6;
    if (this.scene === 'form' && lit !== this.lit) moved = true;
    this.lit = lit;
    if (moved && this.pictures) this.draw(this.pictures);
    this.dirty = false;
    return moved && !!this.pictures;
  }

  private draw(p: Pictures) {
    const { c } = this;
    const up = clamp(this.sheet.value, 0, 1.2);
    const keys = clamp(this.keys.value);
    const failed = clamp(this.failed.value);
    const done = clamp(this.done.value);
    c.setTransform(2, 0, 0, 2, 0, 0);
    c.globalAlpha = 1;
    // One page leaves before the next one comes, so that their words never lie on each other.
    const leave = 1 - smooth(seg(done, 0, 0.36));
    const come = smooth(seg(done, 0.36, 0.9));
    if (leave < 1 && come < 1) {
      const wall = c.createLinearGradient(60, 0, 120, HIGH);
      wall.addColorStop(0, 'rgb(61 43 31)');
      wall.addColorStop(1, 'rgb(17 16 15)');
      c.fillStyle = wall;
      c.fillRect(0, 0, WIDE, HIGH);
    }
    for (const [page, a] of [[p.start, leave], [p.done, come]] as const) {
      if (a <= 0) continue;
      c.globalAlpha = a;
      c.drawImage(page, 0, 0, WIDE, HIGH);
    }
    c.globalAlpha = 1;
    if (up <= 0.001) return;
    c.fillStyle = `rgb(0 0 0 / ${0.4 * Math.min(1, up)})`;
    c.fillRect(0, 0, WIDE, HIGH);

    const rest = lerp(FORM, FAILED, failed);
    const top = rest + (1 - up) * (HIGH - rest + 12);
    // A strip of a sheet, `from` … `to` below its upper edge, drawn `at` below the edge as it is now.
    const strip = (of: CanvasImageSource, edge: number, from: number, to: number, at = from) => c.drawImage(of, 0, (edge + from) * 2, WIDE * 2, (to - from) * 2, 0, top + at, WIDE, to - from);
    c.save();
    c.beginPath();
    c.roundRect(8, top, WIDE - 16, lerp(HIGH, END - FAILED, failed), 38);
    c.clip();
    c.fillStyle = 'rgb(22 22 24)';
    c.fillRect(0, top, WIDE, HIGH);
    strip(p.form, FORM, 0, 295);
    // The message takes its place, and the button moves down and is named anew.
    const button = lerp(356, 432, failed);
    strip(p.form, FORM, 356, 414, button);
    if (failed > 0) {
      c.globalAlpha = smooth(seg(failed, 0.45, 1));
      strip(p.failed, FAILED, 295, 426);
      c.globalAlpha = smooth(seg(failed, 0.2, 0.8));
      strip(p.failed, FAILED, 432, 490, button);
      c.globalAlpha = 1;
    }
    c.beginPath();
    c.rect(20, top + 80, 351, 60);
    c.clip();
    c.font = '500 21.6px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, "Segoe UI", Plex, sans-serif';
    c.fillStyle = 'rgb(245 245 246)';
    const text = this.text.slice(0, Math.floor(this.typed));
    const wide = c.measureText(text).width;
    const shift = Math.min(0, 332 - wide);
    c.fillText(text, 31 + shift, top + LINE);
    if (this.lit && keys > 0.3 && failed < 0.5) {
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
      c.drawImage(p.form, 0, KEYS * 2, WIDE * 2, (HIGH - KEYS) * 2, 0, y, WIDE, HIGH - KEYS);
      c.restore();
    }
  }
}
