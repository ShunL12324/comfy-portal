import {
  AdditiveBlending,
  Color,
  DoubleSide,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NoToneMapping,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Quaternion,
  Raycaster,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector3,
  Plane,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
  type VideoTexture,
} from 'three';
/** For the pages, so that they don't pull in the whole library a second time. */
export { CanvasTexture, LinearMipmapLinearFilter, SRGBColorSpace, VideoTexture } from 'three';
import { Glow } from './glow';
import { Graph } from './graph';
import { Pad } from './pad';
import { ARCS, band, CENTRE, DISC, disc, plate, rail, RAIL_HEIGHT, slab, ticks } from './shapes';
import { Wall, WALL } from './wall';
import { Works } from './works';

export type Place = readonly [number, number, number];

/** Everything that can move, for one picture. The choreography fills it, the stage only draws it. */
export interface Moment {
  camera: { from: Place; to: Place; high: number; x: number; y: number };
  /** The four rails from the outside in: the part that is lit (0…1), how bright, turned by degrees, lifted by units. */
  rails: { start: number; end: number; gain: number; turn: number; lift: number }[];
  works: { stand: (ring: number, order: number) => number; light: (ring: number, order: number) => number };
  phone: { at: Place; turn: number; tilt: number; light: number };
  /** The phone's screen shows `a`, or `b` on top of it by `mix`. */
  screen: { a: Texture | null; b: Texture | null; mix: number };
  halo: { gain: number; x: number; y: number; size: number; color: string };
  graph: { show: number; run: number; cut: number; fly: number };
  wall: { at: Place; turn: number; scale: number; done: number; light: number; touch: number };
  pad: { show: number; fly: number; light: number; at: Place; turn: number; tilt: number; spread: [number, number] };
  /** The end: the disc turns white from the middle (radius), on the tile of the icon. */
  icon: { white: number; tile: number };
  glow: number;
  /** 1 the whole stage, 0 darkness */
  light: number;
  time: number;
}

export interface Pictures {
  nodes: Texture;
  portrait: Texture;
  pad: Texture;
  empty: Texture;
  cards: Texture;
}

const ORANGE = new Color('#f2601f');
const GROUND = '#0a0a0b';

/** One point of the phone's screen in units of the stage, and the screen's size. */
export const POINT = (3 / 150) * (66.6 / 402);
export const SCREEN = { width: 402 * POINT, height: 874 * POINT };
const EDGE = 0.056;

export async function picture(url: string) {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
  const map = new Texture(await createImageBitmap(await answer.blob()) as unknown as HTMLImageElement);
  map.flipY = false;
  map.colorSpace = SRGBColorSpace;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
}

const MIRROR = new Matrix4().makeScale(1, -1, 1);

export class Stage {
  readonly renderer: WebGLRenderer;
  readonly camera = new PerspectiveCamera(30, 1, 0.05, 120);
  private readonly scene = new Scene();
  private readonly glow: Glow;
  private readonly solid: Material[] = [];
  private readonly rails: { group: Group; light: ShaderMaterial; body: MeshStandardMaterial }[] = [];
  private readonly metals: { material: MeshStandardMaterial; level: number }[] = [];
  private readonly works?: Works;
  private readonly phone = new Group();
  private readonly screen: ShaderMaterial;
  private readonly mirror: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly tile: Mesh;
  private readonly ground: Mesh;
  private readonly base: ShaderMaterial;
  private readonly bodies: { material: MeshStandardMaterial; color: Color }[] = [];
  private readonly phoneMetal: MeshStandardMaterial;
  private readonly phoneGlass: MeshStandardMaterial;
  private readonly plateMetal: MeshStandardMaterial;
  private graph?: Graph;
  private wall?: Wall;
  private pad?: Pad;
  private readonly inks: MeshBasicMaterial[] = [];
  private readonly touch = new Vector3();
  private readonly ray = new Raycaster();
  /** The pointer in the window, -1…1. */
  readonly pointer = new Vector2(9, 9);
  onLayout?: () => void;
  private readonly halo: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly floor: ShaderMaterial[] = [];
  private width = 1;
  private height = 1;

  constructor(canvas: HTMLCanvasElement, maps: { works: Texture | null; screen: Texture }) {
    const r = (this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.outputColorSpace = SRGBColorSpace;
    r.toneMapping = NoToneMapping;
    r.setClearColor(GROUND, 1);
    r.autoClear = false;
    this.glow = new Glow(r);

    const wide = this.surroundings([
      { at: [0, 9, -2.5], size: [13, 2.2], power: 1.9 },
      { at: [0, 4.4, -9], size: [16, 0.5], power: 4 },
      { at: [-8, 3, 1], size: [0.5, 5], power: 1.1 },
      { at: [8, 3, 1], size: [0.5, 5], power: 1.1 },
    ]);
    const edges = this.surroundings([
      { at: [-6.5, 2.4, -4.6], size: [1.1, 8], power: 9 },
      { at: [6.5, 2.4, -4.6], size: [1.1, 8], power: 9 },
      { at: [0, 9, -1], size: [10, 3], power: 3 },
      { at: [4, 4, 9], size: [3, 3], power: 0.4 },
    ]);

    const metal = (color: number, roughness: number, metalness: number, level: number, env = wide) => {
      const m = new MeshStandardMaterial({ color: new Color().setScalar(color), roughness, metalness, envMap: env, envMapIntensity: level });
      this.metals.push({ material: m, level });
      this.solid.push(m);
      return m;
    };
    const add = (g: BufferGeometry, m: Material, parent: Group | Scene = this.scene) => {
      const o = new Mesh(g, m);
      parent.add(o);
      return o;
    };

    // The rails, each with its line of light and its fine scale.
    const ink = new MeshBasicMaterial({ color: new Color().setScalar(0.16), transparent: true, opacity: 0.8 });
    this.solid.push(ink);
    this.inks.push(ink);
    for (const arc of ARCS) {
      const group = new Group();
      const body = metal(0.034, 0.3, 0.9, 1);
      add(rail(arc), body, group);
      const light = this.line();
      add(band((arc[0] + arc[1]) / 2, 0.04, RAIL_HEIGHT - 0.004), light, group);
      const fine = add(ticks(arc[1] - 0.034, arc[1] - 0.1, RAIL_HEIGHT + 0.0012, 580, 0.0034), ink, group);
      fine.renderOrder = 3;
      group.position.z = CENTRE;
      this.scene.add(group);
      this.rails.push({ group, light, body });
    }

    // The floor is polished: it lets a little of the mirrored works through.
    this.base = this.polished(DISC + 0.4, 0.93);
    const base = add(disc(DISC, 0.25), this.base);
    base.renderOrder = 1;
    this.ground = add(new PlaneGeometry(70, 70).rotateX(-Math.PI / 2), this.polished(15, 0.95));
    this.ground.position.y = -0.25;
    const scale = add(ticks(3.6, 3.74, 0.002, 200, 0.009), ink);
    scale.position.z = CENTRE;
    scale.renderOrder = 3;

    if (maps.works) {
      this.works = new Works(maps.works);
      this.scene.add(this.works.mesh, this.works.reflection);
    }

    // A plain modern phone, without any maker's marks.
    const w = SCREEN.width + EDGE * 2;
    const h = SCREEN.height + EDGE * 2;
    const round = 62 * POINT;
    this.phoneMetal = metal(0.075, 0.26, 1, 1, edges);
    this.phoneGlass = metal(0.002, 0.08, 0, 0.5, edges);
    this.plateMetal = metal(0.03, 0.4, 0.8, 0.9, edges);
    add(slab(w + 0.03, h + 0.03, 0.172, round + EDGE + 0.015, 0.03), this.phoneMetal, this.phone);
    add(plate(w, h, round + EDGE, 22), this.phoneGlass, this.phone).position.z = 0.004;
    const glassy = (dim: number) =>
      new ShaderMaterial({
        vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D a; uniform sampler2D b; uniform float mixed; uniform float light; uniform vec2 film; varying vec2 vUv;
          // A recording arrives as it is stored; a picture is already turned into light.
          vec3 seen(vec3 c, float raw) { return raw > .5 ? mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)) : c; }
          void main() {
            // The next page comes in from the right and lies over the one before, as on a phone.
            vec2 p = vec2(vUv.x, 1. - vUv.y); vec3 c = seen(texture2D(a, vec2(p.x + mixed * .3, p.y), -.35).rgb, film.x);
            if (mixed > .0005) {
              float x = p.x - (1. - mixed); c *= 1. - .55 * mixed; c *= 1. - .35 * smoothstep(-.10, 0., x) * (1. - mixed);
              vec3 next = seen(texture2D(b, vec2(max(x, 0.), p.y), -.35).rgb, film.y); c = mix(c, next, smoothstep(0., .003, x));
            }
            gl_FragColor = vec4(c * light * ${dim.toFixed(2)}, 1.);
            #include <colorspace_fragment>
          }`,
        uniforms: { a: { value: maps.screen as Texture }, b: { value: maps.screen }, mixed: { value: 0 }, light: { value: 1 }, film: { value: new Vector2() } },
      });
    this.screen = glassy(1);
    const face = plate(SCREEN.width, SCREEN.height, round, 26);
    const front = add(face, this.screen, this.phone);
    front.position.z = 0.0066;
    this.mirror = add(face, glassy(0.9)) as unknown as Mesh<BufferGeometry, ShaderMaterial>;
    this.mirror.matrixAutoUpdate = false;
    this.mirror.material.uniforms = this.screen.uniforms;
    const isle = new MeshBasicMaterial({ color: 0x000000 });
    this.solid.push(isle);
    add(plate(122 * POINT, 36 * POINT, 18 * POINT), isle, this.phone).position.set(0, SCREEN.height / 2 - 32.5 * POINT, 0.0076);
    this.scene.add(this.phone);

    this.tile = add(slab(10.24, 10.24, 0.5, 2.3, 0.07).rotateX(-Math.PI / 2), metal(0.014, 0.34, 0.4, 1));
    this.tile.position.y = -0.255;
    this.tile.visible = false;

    this.halo = new Mesh(
      new PlaneGeometry(1, 1),
      new ShaderMaterial({
        vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
        fragmentShader: /* glsl */ `
          uniform vec3 color; uniform float gain; varying vec2 vUv;
          float grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
          void main() {
            float d = length((vUv - .5) * 2.);
            float a = pow(smoothstep(1., 0., d), 1.7) * gain;
            gl_FragColor = vec4(color, 1.) * a + (grain(gl_FragCoord.xy) - .5) / 255.;
          }`,
        uniforms: { color: { value: new Color() }, gain: { value: 0 } },
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.halo.renderOrder = -1;
    this.scene.add(this.halo);
  }

  /** The parts of the acts further down; they may come later. */
  furnish(p: Pictures, columns: number) {
    this.graph = new Graph(p.nodes, this.plateMetal);
    this.wall = new Wall(p.portrait, columns);
    this.pad = new Pad({ full: p.pad, empty: p.empty, cards: p.cards }, this.phoneMetal, this.phoneGlass);
    this.scene.add(this.graph.group, this.wall.group, this.pad.group);
    this.onLayout?.();
  }
  get furnished() {
    return !!this.graph;
  }
  /** The nodes float where the picture of this camera has room for them. */
  arrange(camera: Moment['camera'], upright: boolean) {
    if (!this.graph) return;
    this.look(camera);
    const p = new Vector3();
    this.graph.layout(upright, (u, v, depth) => {
      p.set(u, v, 0.5).unproject(this.camera).sub(this.camera.position);
      const z = 0.65 + depth;
      return p.multiplyScalar((z - this.camera.position.z) / p.z).add(this.camera.position).clone();
    });
  }
  /** Where the first work of the gallery lies, in the world. */
  firstCell(pad: Moment['pad']) {
    const { at, size } = this.pad!.first;
    const q = new Quaternion().setFromEuler(this.pad!.group.rotation.clone().set((pad.tilt * Math.PI) / 180, (pad.turn * Math.PI) / 180, 0));
    return { at: at.clone().applyQuaternion(q).add(new Vector3(...pad.at)), scale: size[1] / WALL.height };
  }

  /** What the metal reflects: a dark room with a few large soft lights. */
  private surroundings(lamps: { at: Place; size: [number, number]; power: number }[]) {
    const room = new Scene();
    room.background = new Color().setScalar(0.004);
    for (const l of lamps) {
      const m = new Mesh(new PlaneGeometry(...l.size), new MeshBasicMaterial({ color: new Color().setScalar(l.power), side: DoubleSide }));
      m.position.set(...l.at);
      m.lookAt(0, 0.8, 0);
      room.add(m);
    }
    const maker = new PMREMGenerator(this.renderer);
    const map = maker.fromScene(room, 0.012, 0.1, 60).texture;
    maker.dispose();
    return map;
  }

  /** The line of light in a rail, lit from `start` to `end`, with a hotter head. */
  private line() {
    return new ShaderMaterial({
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: /* glsl */ `
        uniform vec3 color; uniform float start; uniform float end; uniform float gain; uniform float glow; varying vec2 vUv;
        void main() {
          float soft = .004;
          float on = clamp((vUv.x - start) / soft, 0., 1.) * clamp((end - vUv.x) / soft, 0., 1.);
          float head = pow(max(1. - max(end - vUv.x, 0.) * 5., 0.), 3.) * step(end, 1.);
          float level = on * (.62 + head * 1.4) * gain;
          vec3 c = color * level + vec3(1., .42, .16) * max(level - .9, 0.) * .5;
          gl_FragColor = vec4(glow > .5 ? c * 1.6 : c + vec3(.0015), 1.);
          #include <colorspace_fragment>
        }`,
      uniforms: { color: { value: ORANGE }, start: { value: 0 }, end: { value: 1 }, gain: { value: 1 }, glow: { value: 0 } },
    });
  }

  private polished(reach: number, opacity: number) {
    const m = new ShaderMaterial({
      vertexShader: /* glsl */ `varying vec3 vWorld; void main() { vec4 w = modelMatrix * vec4(position, 1.); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        uniform vec3 color; uniform float reach; uniform float opacity; uniform float light; uniform float white; varying vec3 vWorld;
        void main() {
          vec3 v = normalize(cameraPosition - vWorld);
          float grazing = pow(1. - max(v.y, 0.), 4.);
          float far = length(vWorld.xz) / reach;
          float sheen = exp(-dot(vWorld.xz - vec2(0., 1.2), vWorld.xz - vec2(0., 1.2)) * .10) * .010 * light;
          float a = mix(opacity, opacity - .16, grazing);
          a = mix(a, 1., smoothstep(.45, 1., far));
          float paper = white > 0. ? smoothstep(white, white - .12, length(vWorld.xz)) : 0.;
          gl_FragColor = mix(vec4(color + sheen, a), vec4(vec3(.80, .80, .806) * light, 1.), paper);
          #include <colorspace_fragment>
        }`,
      uniforms: { color: { value: new Color(GROUND).multiplyScalar(0.75) }, reach: { value: reach }, opacity: { value: opacity }, light: { value: 1 }, white: { value: 0 } },
      transparent: true,
    });
    this.floor.push(m);
    return m;
  }

  resize(width: number, height: number, ratio: number) {
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    this.glow.resize(width, height);
  }

  private look({ from, to, high, x, y }: Moment['camera']) {
    const c = this.camera;
    const d = Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2]);
    c.position.set(...from);
    c.lookAt(...to);
    c.fov = (2 * Math.atan(high / 2 / d) * 180) / Math.PI;
    c.aspect = this.width / this.height;
    c.updateProjectionMatrix();
    // The middle of the picture may stand beside the middle of the window.
    c.projectionMatrix.elements[8] -= x * 2;
    c.projectionMatrix.elements[9] -= y * 2;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    c.updateMatrixWorld();
  }

  draw(m: Moment) {
    this.look(m.camera);
    m.rails.forEach((v, i) => {
      const { group, light } = this.rails[i];
      group.rotation.y = (v.turn * Math.PI) / 180;
      group.position.y = v.lift;
      light.uniforms.start.value = v.start;
      light.uniforms.end.value = v.end;
      light.uniforms.gain.value = v.gain * m.light;
    });
    this.works?.place(
      [2, 1, 0].map((i, ring) => ({ turn: m.rails[i].turn, lift: m.rails[i].lift / [0.62, 1.62, 2.62][ring] })),
      m.works.stand,
      m.works.light,
    );
    if (this.works) this.works.light = 0.96 * m.light;
    for (const { material, level } of this.metals) material.envMapIntensity = level * m.light;
    this.phoneMetal.envMapIntensity = Math.max(m.phone.light, m.pad.light) * m.light;
    this.phoneGlass.envMapIntensity = 0.5 * Math.max(m.phone.light, m.pad.light) * m.light;
    for (const f of this.floor) f.uniforms.light.value = m.light;
    this.base.uniforms.white.value = m.icon.white;
    const white = m.icon.white > 0 ? Math.min(1, m.icon.white / DISC) : 0;
    this.tile.visible = m.icon.tile > 0.001;
    this.ground.position.y = this.tile.visible ? -0.78 : -0.25;
    (this.tile.material as MeshStandardMaterial).envMapIntensity = m.icon.tile;
    for (const i of this.inks) i.opacity = 0.8 * (1 - white) * m.light;
    for (const r of this.rails) r.body.color.setScalar(0.034 * (1 - white) + 0.004 * white);
    if (white > 0) for (const r of this.rails) r.body.envMapIntensity *= 1 - 0.75 * white;

    const p = this.phone;
    p.position.set(...m.phone.at);
    p.rotation.set((m.phone.tilt * Math.PI) / 180, (m.phone.turn * Math.PI) / 180, 0);
    p.visible = m.phone.light > 0.001;
    this.mirror.visible = p.visible && m.phone.at[1] > 1.5;
    p.updateMatrixWorld(true);
    this.mirror.matrix.copy(MIRROR).multiply(p.matrixWorld);
    this.mirror.matrixWorldNeedsUpdate = true;
    const u = this.screen.uniforms;
    if (m.screen.a) u.a.value = m.screen.a;
    if (m.screen.b) u.b.value = m.screen.b;
    u.mixed.value = m.screen.b ? m.screen.mix : 0;
    const film = (t: Texture | null) => ((t as VideoTexture | null)?.isVideoTexture ? 1 : 0);
    u.film.value.set(film(u.a.value), film(u.b.value));
    u.light.value = m.phone.light * m.light;

    if (this.graph && this.wall && this.pad) {
      this.graph.update({ ...m.graph, time: m.time }, (x, y, lift, out) => out.set((x - 201) * POINT, (437 - y) * POINT, lift).applyMatrix4(p.matrixWorld), p.quaternion, 370 * POINT);
      const w = this.wall;
      w.group.position.set(...m.wall.at);
      w.group.rotation.set(0, (m.wall.turn * Math.PI) / 180, 0);
      w.group.scale.setScalar(m.wall.scale);
      w.group.updateMatrixWorld(true);
      if (m.wall.touch > 0.01) this.feel(w.group);
      this.touch.z += ((m.wall.touch > 0.5 && this.near(w.group) ? 1 : 0) - this.touch.z) * 0.12;
      const small = 1 - Math.min(1, Math.max(0, (m.wall.scale - 0.2) / 0.5));
      w.update(m.wall.done, m.time, m.wall.light * m.light, this.touch, m.wall.done >= 1 ? (0.056 * Math.min(1, small * 1.4)) / m.wall.scale : 0, 1);
      const a = this.pad;
      a.group.position.set(...m.pad.at);
      a.group.rotation.set((m.pad.tilt * Math.PI) / 180, (m.pad.turn * Math.PI) / 180, 0);
      a.update({ show: m.pad.show, fly: m.pad.fly, light: m.pad.light * m.light, time: m.time, spread: m.pad.spread });
    }

    const h = this.halo;
    h.visible = m.halo.gain > 0.002;
    if (h.visible) {
      h.position.set(m.halo.x, m.halo.y, -13).applyAxisAngle(new Vector3(0, 1, 0), Math.atan2(this.camera.position.x, this.camera.position.z));
      h.lookAt(this.camera.position);
      h.scale.set(m.halo.size * 1.5, m.halo.size, 1);
      h.material.uniforms.gain.value = m.halo.gain * m.light;
      (h.material.uniforms.color.value as Color).set(m.halo.color);
    }

    const r = this.renderer;
    if (m.glow > 0) {
      this.shine(true);
      this.glow.gather(() => r.render(this.scene, this.camera));
      this.shine(false);
    }
    r.clear();
    r.render(this.scene, this.camera);
    if (m.glow > 0) this.glow.add(m.glow);
  }

  /** The place under the pointer, on the wall of columns. */
  private feel(on: Group) {
    this.ray.setFromCamera(this.pointer, this.camera);
    const n = new Vector3(0, 0, 1).applyQuaternion(on.quaternion);
    const hit = this.ray.ray.intersectPlane(new Plane().setFromNormalAndCoplanarPoint(n, on.position), new Vector3());
    if (!hit) return;
    on.worldToLocal(hit);
    this.touch.x += (hit.x - this.touch.x) * 0.22;
    this.touch.y += (hit.y - this.touch.y) * 0.22;
  }
  private near(on: Group) {
    void on;
    return Math.abs(this.pointer.x) <= 1 && Math.abs(this.pointer.y) <= 1 && Math.abs(this.touch.x) < WALL.width * 0.62 && Math.abs(this.touch.y) < WALL.height * 0.6;
  }

  /** While the light is gathered, everything that does not shine is black but still stands in the way. */
  private shine(on: boolean) {
    for (const s of this.solid) s.colorWrite = !on;
    for (const f of this.floor) f.colorWrite = !on;
    for (const { light } of this.rails) light.uniforms.glow.value = on ? 1 : 0;
    if (this.works) this.works.glow = on;
    if (this.graph?.group.visible) this.graph.glow = on;
    if (this.wall?.group.visible) this.wall.glow = on;
    if (this.pad?.group.visible) this.pad.glow = on;
    this.mirror.material.colorWrite = !on;
    const h = this.halo.visible;
    this.halo.visible = h && !on;
    if (!on && this.halo.material.uniforms.gain.value > 0.002) this.halo.visible = true;
    this.renderer.setClearColor(on ? '#000000' : GROUND, 1);
    this.screen.uniforms.light.value *= on ? 0.05 : 1 / 0.05;
  }

  /** Where a point of the stage stands in the window, in CSS pixels. */
  project(p: Place) {
    const v = new Vector3(...p).project(this.camera);
    return [((v.x + 1) / 2) * this.width, ((1 - v.y) / 2) * this.height] as const;
  }
}
