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
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector3,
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
import { Print } from './print';
import { ARCS, CENTRE, DISC, disc, plate, rail, slab } from './shapes';
import { Works } from './works';

export type Place = readonly [number, number, number];

/** Everything that can move, for one picture. The choreography fills it, the stage only draws it. */
export interface Moment {
  camera: { from: Place; to: Place; high: number; x: number; y: number };
  /** The row of works behind the phone: how far it has gone round, how bright it is, and how far the light reaches to the sides, in degrees. */
  works: { turn: number; light: number; reach: number };
  /** The light on the four rails around the phone. */
  rails: number;
  phone: { at: Place; turn: number; tilt: number; light: number };
  /** The phone's screen shows `a`, or `b` on top of it by `mix`. */
  screen: { a: Texture | null; b: Texture | null; mix: number; light: number };
  graph: { grow: number; leave: number; land: number; shown: number };
  /** The portrait: on the phone's preview, or in its place on the iPad. */
  print: { on: 'phone' | 'pad'; seen: number; form: number; lit: number; flare: number; wide: number };
  pad: { at: Place; turn: number; works: number; light: number; first: number };
  /** A little light on the wall behind everything, so that dark things stand out. */
  halo: { gain: number; x: number; y: number; size: number };
  /** The end: the disc turns white from the middle (radius), on the tile of the icon. */
  icon: { white: number; tile: number };
  /** How strongly what shines spreads. */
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

const GROUND = '#0a0a0b';
/** The height of the bar at the top of the window. */
export const BAR = 56;

/** One point of the phone's screen in units of the stage, and the screen's size. */
export const POINT = (3 / 150) * (66.6 / 402);
export const SCREEN = { width: 402 * POINT, height: 874 * POINT };
/** The preview on the run page of the app: its middle, its height and its corners, in points. */
export const PREVIEW = { x: 201.5, y: 306.3, height: 356.6, corner: 14 };
const EDGE = 0.056;

export async function picture(url: string) {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
  const map = new Texture((await createImageBitmap(await answer.blob())) as unknown as HTMLImageElement);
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
/** What is drawn when the light is gathered. */
const SHINES = 1;

export class Stage {
  readonly renderer: WebGLRenderer;
  readonly camera = new PerspectiveCamera(30, 1, 1, 100);
  private readonly scene = new Scene();
  private readonly glow: Glow;
  private readonly rails: MeshStandardMaterial;
  private readonly metals: { material: MeshStandardMaterial; level: number }[] = [];
  private readonly works?: Works;
  private readonly phone = new Group();
  private readonly screen: ShaderMaterial;
  private readonly mirror: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly tile: Mesh<BufferGeometry, MeshStandardMaterial>;
  private readonly ground: Mesh;
  private readonly base: ShaderMaterial;
  private readonly phoneMetal: MeshStandardMaterial;
  private readonly phoneGlass: MeshStandardMaterial;
  private readonly halo: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly floor: ShaderMaterial[] = [];
  private readonly place = new Matrix4();
  private graph?: Graph;
  private print?: Print;
  private pad?: Pad;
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
      { at: [0, 9, -2.5], size: [13, 2.2], power: 1.7 },
      { at: [0, 4.4, -9], size: [16, 0.5], power: 3 },
      { at: [-8, 3, 1], size: [0.5, 5], power: 0.9 },
      { at: [8, 3, 1], size: [0.5, 5], power: 0.9 },
    ]);
    // For the rails: only their edges catch a line of light.
    const rims = this.surroundings([
      { at: [0, 5.2, -9], size: [18, 0.7], power: 5 },
      { at: [-9, 3.4, -3], size: [0.5, 6], power: 2.4 },
      { at: [9, 3.4, -3], size: [0.5, 6], power: 2.4 },
    ]);
    const edges = this.surroundings([
      { at: [-6.5, 2.4, -4.6], size: [1.1, 8], power: 8 },
      { at: [6.5, 2.4, -4.6], size: [1.1, 8], power: 8 },
      { at: [0, 9, -1], size: [10, 3], power: 3 },
      { at: [4, 4, 9], size: [3, 3], power: 0.4 },
    ]);

    const metal = (color: number, roughness: number, metalness: number, level: number, env = wide) => {
      const m = new MeshStandardMaterial({ color: new Color().setScalar(color), roughness, metalness, envMap: env, envMapIntensity: level });
      this.metals.push({ material: m, level });
      return m;
    };
    const add = <G extends BufferGeometry, M extends Material>(g: G, m: M, parent: Group | Scene = this.scene) => {
      const o = new Mesh(g, m);
      parent.add(o);
      return o;
    };

    this.rails = metal(0.09, 0.22, 1, 1, rims);
    for (const arc of ARCS) add(rail(arc), this.rails).position.z = CENTRE;

    // The floor is polished: it lets a little of what stands on it through.
    this.base = this.polished(DISC + 0.4, 0.93);
    add(disc(DISC, 0.25), this.base).renderOrder = 1;
    this.ground = add(new PlaneGeometry(90, 90).rotateX(-Math.PI / 2), this.polished(15, 0.95));
    this.ground.position.y = -0.25;

    if (maps.works) {
      this.works = new Works(maps.works);
      this.scene.add(this.works.mesh);
    }

    // A plain modern phone, without any maker's marks.
    const w = SCREEN.width + EDGE * 2;
    const h = SCREEN.height + EDGE * 2;
    const round = 62 * POINT;
    this.phoneMetal = metal(0.075, 0.26, 1, 1, edges);
    this.phoneGlass = metal(0.002, 0.08, 0, 0.5, edges);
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
              vec3 next = seen(texture2D(b, vec2(max(x, 0.), p.y), -.35).rgb, film.y); c = mix(c, next, mixed > .9995 ? 1. : smoothstep(0., .003, x));
            }
            gl_FragColor = vec4(c * light * ${dim.toFixed(2)}, 1.);
            #include <colorspace_fragment>
          }`,
        uniforms: { a: { value: maps.screen as Texture }, b: { value: maps.screen }, mixed: { value: 0 }, light: { value: 1 }, film: { value: new Vector2() } },
      });
    this.screen = glassy(1);
    const front = plate(SCREEN.width, SCREEN.height, round, 26);
    add(front, this.screen, this.phone).position.z = 0.0066;
    this.mirror = add(front, glassy(0.9));
    this.mirror.matrixAutoUpdate = false;
    this.mirror.material.uniforms = this.screen.uniforms;
    add(plate(122 * POINT, 36 * POINT, 18 * POINT), new MeshBasicMaterial({ color: 0x000000 }), this.phone).position.set(0, SCREEN.height / 2 - 32.5 * POINT, 0.0076);
    this.scene.add(this.phone);

    this.tile = add(slab(10.24, 10.24, 0.5, 2.3, 0.07).rotateX(-Math.PI / 2), metal(0.014, 0.34, 0.4, 1));
    this.tile.position.y = -0.255;
    this.tile.visible = false;

    this.halo = add(
      new PlaneGeometry(1, 1),
      new ShaderMaterial({
        vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
        fragmentShader: /* glsl */ `
          uniform float gain; varying vec2 vUv; float grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
          void main() { float a = pow(smoothstep(1., 0., length((vUv - .5) * 2.)), 1.9) * gain; gl_FragColor = vec4(vec3(.52, .52, .55) * a + (grain(gl_FragCoord.xy) - .5) / 255., a); }`,
        uniforms: { gain: { value: 0 } },
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.halo.renderOrder = -1;
  }

  /** The parts of the acts further down; they may come later. */
  furnish(p: Pictures) {
    this.graph = new Graph(p.nodes, 369.35 * POINT);
    this.print = new Print(p.portrait);
    this.print.mesh.layers.enable(SHINES);
    this.pad = new Pad({ full: p.pad, empty: p.empty, cards: p.cards }, this.phoneMetal, this.phoneGlass);
    this.scene.add(this.graph.group, this.print.mesh, this.pad.group);
    this.onLayout?.();
  }
  onLayout?: () => void;
  get furnished() {
    return !!this.graph;
  }
  /** The nodes float where the picture of this camera has room for them. */
  arrange(camera: Moment['camera'], upright: boolean) {
    if (!this.graph) return;
    this.look(camera);
    const p = new Vector3();
    const roof = this.project([0, 1.62 + SCREEN.height / 2 + EDGE, 0.63])[1];
    this.graph.layout(upright, { width: this.width, height: this.height }, [BAR / this.height, roof / this.height], (x, y) => {
      p.set(x * 2 - 1, 1 - y * 2, 0.5).unproject(this.camera).sub(this.camera.position);
      return p.multiplyScalar((0.8 - this.camera.position.z) / p.z).add(this.camera.position).clone();
    });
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

  private polished(reach: number, opacity: number) {
    const m = new ShaderMaterial({
      vertexShader: /* glsl */ `varying vec3 vWorld; void main() { vec4 w = modelMatrix * vec4(position, 1.); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        uniform vec3 color, back; uniform float reach; uniform float opacity; uniform float light; uniform float white; varying vec3 vWorld;
        void main() {
          // Far away the floor has the colour of the dark: there is no horizon.
          vec3 v = normalize(cameraPosition - vWorld);
          float grazing = pow(1. - max(v.y, 0.), 4.);
          float far = length(vWorld.xz) / reach;
          float sheen = exp(-dot(vWorld.xz - vec2(0., 1.2), vWorld.xz - vec2(0., 1.2)) * .10) * .010 * light;
          float a = mix(opacity, opacity - .16, grazing);
          a = mix(a, 1., smoothstep(.45, 1., far));
          vec3 tone = mix(color, back, smoothstep(.2, .8, far));
          float paper = white > 0. ? smoothstep(white, white - .12, length(vWorld.xz)) : 0.;
          gl_FragColor = mix(vec4(tone + sheen, a), vec4(vec3(.80, .80, .806) * light, 1.), paper);
          #include <colorspace_fragment>
          // Between two of the darkest greys there is no step to be seen.
          gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255.;
        }`,
      uniforms: { color: { value: new Color(GROUND).multiplyScalar(0.75) }, back: { value: new Color(GROUND) }, reach: { value: reach }, opacity: { value: opacity }, light: { value: 1 }, white: { value: 0 } },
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
    c.near = d / 10;
    c.far = d * 3 + 60;
    c.updateProjectionMatrix();
    // The middle of the picture may stand beside the middle of the window.
    c.projectionMatrix.elements[8] -= x * 2;
    c.projectionMatrix.elements[9] -= y * 2;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    c.updateMatrixWorld();
  }

  draw(m: Moment) {
    this.look(m.camera);
    this.works?.place(m.works.turn, m.works.light * m.light, m.works.reach);
    for (const { material, level } of this.metals) material.envMapIntensity = level * m.light;
    const near = Math.max(m.phone.light, m.pad.light) * m.light;
    this.phoneMetal.envMapIntensity = near;
    this.phoneGlass.envMapIntensity = 0.5 * near;
    for (const f of this.floor) f.uniforms.light.value = m.light;
    this.base.uniforms.white.value = m.icon.white;
    const white = m.icon.white > 0 ? Math.min(1, m.icon.white / DISC) : 0;
    this.tile.visible = m.icon.tile > 0.001;
    this.ground.position.y = this.tile.visible ? -0.78 : -0.25;
    this.tile.material.envMapIntensity = m.icon.tile;
    this.rails.color.setScalar(0.09 * (1 - white) + 0.004 * white);
    this.rails.envMapIntensity = m.rails * m.light * (1 - 0.75 * white);

    const p = this.phone;
    p.position.set(...m.phone.at);
    p.rotation.set((m.phone.tilt * Math.PI) / 180, (m.phone.turn * Math.PI) / 180, 0);
    p.visible = m.phone.light > 0.001;
    this.mirror.visible = p.visible;
    p.updateMatrixWorld(true);
    this.mirror.matrix.copy(MIRROR).multiply(p.matrixWorld);
    this.mirror.matrixWorldNeedsUpdate = true;
    const u = this.screen.uniforms;
    if (m.screen.a) u.a.value = m.screen.a;
    if (m.screen.b) u.b.value = m.screen.b;
    u.mixed.value = m.screen.b ? m.screen.mix : 0;
    const film = (t: Texture | null) => ((t as VideoTexture | null)?.isVideoTexture ? 1 : 0);
    u.film.value.set(film(u.a.value), film(u.b.value));
    u.light.value = m.phone.light * m.screen.light * m.light;

    if (this.graph && this.print && this.pad) {
      this.graph.update({ ...m.graph, shown: m.graph.shown * m.light }, (x, y, lift, out) => out.set((x - 201) * POINT, (437 - y) * POINT, 0.0066 + lift).applyMatrix4(p.matrixWorld), p.quaternion);
      const a = this.pad;
      a.group.position.set(...m.pad.at);
      a.group.rotation.set(0, (m.pad.turn * Math.PI) / 180, 0);
      a.update(m.pad, m.light);
      const phone = m.print.on === 'phone';
      if (phone) this.place.makeTranslation((PREVIEW.x - 201) * POINT, (437 - PREVIEW.y) * POINT, 0.0082).premultiply(p.matrixWorld).scale(new Vector3(PREVIEW.height * POINT, PREVIEW.height * POINT, 1));
      else a.first(this.place);
      this.print.update(this.place, { ...m.print, light: m.light, corner: phone ? PREVIEW.corner / PREVIEW.height : 0.0613 }, m.time);
    }

    const h = this.halo;
    h.visible = m.halo.gain > 0.0005;
    if (h.visible) {
      h.position.set(m.halo.x, m.halo.y, -13).applyAxisAngle(new Vector3(0, 1, 0), Math.atan2(this.camera.position.x, this.camera.position.z));
      h.lookAt(this.camera.position);
      h.scale.set(m.halo.size, m.halo.size, 1);
      h.material.uniforms.gain.value = m.halo.gain * m.light;
    }

    const r = this.renderer;
    const shines = m.glow > 0 && !!this.print?.mesh.visible;
    if (shines) {
      this.print!.glow = true;
      this.camera.layers.set(SHINES);
      r.setClearColor('#000000', 1);
      this.glow.gather(() => r.render(this.scene, this.camera));
      r.setClearColor(GROUND, 1);
      this.camera.layers.set(0);
      this.print!.glow = false;
    }
    r.clear();
    r.render(this.scene, this.camera);
    if (shines) this.glow.add(m.glow);
  }

  /** Where a point of the stage stands in the window, in CSS pixels. */
  project(p: Place) {
    const v = new Vector3(...p).project(this.camera);
    return [((v.x + 1) / 2) * this.width, ((1 - v.y) / 2) * this.height] as const;
  }
}
