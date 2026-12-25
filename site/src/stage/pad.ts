import {
  DoubleSide,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
  type Material,
  type Texture,
} from 'three';
import list from './gallery.json';
import { chance, clamp, lerp, seg, smooth, smoother } from './motion';
import { plate, slab } from './shapes';

const cells = list.pad;
export const PAD = { width: 5.5, height: 4.125, edge: 0.125 };
const CORNER = 0.056;

const vertexShader = /* glsl */ `
  attribute vec4 rect; attribute vec2 size; attribute vec2 state;
  varying vec2 vUv; varying vec4 vRect; varying vec2 vPoint; varying vec2 vSize; varying vec2 vState; varying vec3 vNormal_; varying vec3 vView;
  void main() {
    vUv = uv; vRect = rect; vSize = size; vPoint = position.xy * size; vState = state;
    vec4 world = modelMatrix * instanceMatrix * vec4(position.xy * size, 0., 1.);
    vNormal_ = normalize((modelMatrix * instanceMatrix * vec4(0., 0., 1., 0.)).xyz); vView = cameraPosition - world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }`;
const fragmentShader = /* glsl */ `
  uniform sampler2D map; uniform float glow; uniform float radius; uniform float light;
  varying vec2 vUv; varying vec4 vRect; varying vec2 vPoint; varying vec2 vSize; varying vec2 vState; varying vec3 vNormal_; varying vec3 vView;
  void main() {
    vec2 q = abs(vPoint) - vSize * .5 + radius;
    float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - radius; float w = fwidth(d);
    float a = clamp(.5 - d / w, 0., 1.) * vState.y;
    if (a < .003) discard;
    vec3 c = texture2D(map, vRect.xy + vRect.zw * vec2(vUv.x, 1. - vUv.y), -.4).rgb;
    if (!gl_FrontFacing) c = vec3(.006);
    float sheen = pow(1. - abs(dot(normalize(vView), vNormal_)), 3.);
    c = c * vState.x * light + vec3(.02) * sheen * light;
    if (glow > .5) c = max(c - .42, 0.) * .2;
    gl_FragColor = vec4(c, a);
    #include <colorspace_fragment>
  }`;

interface Card {
  size: [number, number];
  cell: Vector3;
  loose: { at: Vector3; turn: Euler; size: number; phase: number };
}

/** The gallery on an iPad. The works float about; one after the other they find their day and their place. */
export class Pad {
  readonly group = new Group();
  /** Where the first work, the portrait, lies on the screen, in units of this group: middle and size. */
  readonly first: { at: Vector3; size: [number, number] };
  private readonly cards: Card[];
  private readonly flying: InstancedMesh;
  private readonly placed: InstancedMesh;
  private readonly screen: MeshBasicMaterial;
  private readonly body = new Group();
  private readonly flyState: InstancedBufferAttribute;
  private readonly placedState: InstancedBufferAttribute;
  private readonly m = new Matrix4();
  private readonly at = new Vector3();
  private readonly s = new Vector3();
  private readonly q = new Quaternion();
  private readonly q1 = new Quaternion();
  private readonly loose = new Vector3();

  constructor(maps: { full: Texture; empty: Texture; cards: Texture }, metal: Material, glass: Material) {
    const { width: w, height: h, edge } = PAD;
    const body = new Mesh(slab(w + edge * 2 + 0.03, h + edge * 2 + 0.03, 0.12, 0.2, 0.028), metal);
    const front = new Mesh(plate(w + edge * 2, h + edge * 2, 0.19, 18), glass);
    front.position.z = 0.004;
    const face = plate(w, h, 0.085, 14);
    const uv = face.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    this.screen = new MeshBasicMaterial({ map: maps.empty });
    const screen = new Mesh(face, this.screen);
    screen.position.z = 0.0068;
    this.body.add(body, front, screen);
    this.group.add(this.body);

    // Loose, the works lie like a dropped pile: anywhere in the window, near and far, turned and tilted.
    const next = chance(29);
    const spots = [...Array(18).keys()].map((i) => [((i % 6) + 0.5) / 6 - 0.5, (Math.floor(i / 6) + 0.5) / 3 - 0.5]);
    for (let i = spots.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [spots[i], spots[j]] = [spots[j], spots[i]];
    }
    // The words stand at the top in the middle: whoever lies there leaves first.
    // The bar with the links stays clear.
    const below = (v: number) => (v > 0 ? v * 0.72 : v);
    const inTheWay = ([u, v]: number[]) => (v > 0.1 && Math.abs(u) < 0.36 ? 1 : 0);
    spots.sort((a, b) => inTheWay(b) - inTheWay(a));
    this.cards = cells.map(({ at: [x, y, cw, ch] }, i) => {
      const [u, v] = spots[i];
      const z = lerp(-1.4, 3.4, next() ** 1.3);
      const near = (12 - z) / 12;
      return {
        size: [cw * w, ch * h],
        cell: new Vector3((x + cw / 2 - 0.5) * w, (0.5 - y - ch / 2) * h, 0.03),
        loose: {
          at: new Vector3((u + (next() - 0.5) * 0.15) * 11.4 * near, below(v + (next() - 0.5) * 0.24) * 6.3 * near, z),
          turn: new Euler((next() - 0.5) * 1.1, (next() - 0.5) * 1.5, (next() - 0.5) * 1.1),
          size: lerp(0.8, 1.35, next()),
          phase: next() * 6.28,
        },
      };
    });
    this.first = { at: this.cards[0].cell, size: this.cards[0].size };

    const n = cells.length;
    const make = (map: Texture, rect: (i: number) => number[], size: (i: number) => number[], order: number) => {
      const g = new PlaneGeometry(1, 1);
      const rects = new Float32Array(n * 4);
      const sizes = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        rects.set(rect(i), i * 4);
        sizes.set(size(i), i * 2);
      }
      const state = new InstancedBufferAttribute(new Float32Array(n * 2), 2);
      g.setAttribute('rect', new InstancedBufferAttribute(rects, 4));
      g.setAttribute('size', new InstancedBufferAttribute(sizes, 2));
      g.setAttribute('state', state);
      const mesh = new InstancedMesh(
        g,
        new ShaderMaterial({ vertexShader, fragmentShader, side: DoubleSide, transparent: true, uniforms: { map: { value: map }, glow: { value: 0 }, radius: { value: CORNER }, light: { value: 1 } } }),
        n,
      );
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      this.group.add(mesh);
      return [mesh, state] as const;
    };
    [this.placed, this.placedState] = make(
      maps.full,
      (i) => {
        const [x, y, cw] = cells[i].at;
        return [x, y, cw, cells[i].end - y];
      },
      (i) => {
        const [, y, cw] = cells[i].at;
        return [cw * w, (cells[i].end - y) * h];
      },
      8,
    );
    cells.forEach(({ at: [x, y, cw], end }, i) => {
      this.m.makeTranslation((x + cw / 2 - 0.5) * w, (0.5 - (y + end) / 2) * h, 0.0085);
      this.placed.setMatrixAt(i, this.m);
    });
    [this.flying, this.flyState] = make(maps.cards, (i) => cells[i].uv, (i) => this.cards[i].size, 9);
  }

  /** When, on the way 0…1, a work has landed. */
  private when(i: number) {
    return 0.02 + 0.56 * (i / (cells.length - 1)) ** 0.92;
  }
  /** The way of the first work, for the picture that comes from the wall. */
  firstWay(fly: number) {
    return seg(fly, 0, 0.42);
  }

  /**
   * @param show 0…1 the works come out of the dark
   * @param fly 0…1 they find their places
   * @param light of the iPad itself
   * @param narrow 0…1 how far the works move together in a narrow window
   */
  update(v: { show: number; fly: number; light: number; time: number; spread: [number, number] }) {
    this.group.visible = v.show > 0.001 || v.light > 0.001;
    if (!this.group.visible) return;
    this.screen.color.setScalar(v.light);
    this.body.visible = v.light > 0.004;
    this.cards.forEach((c, i) => {
      const start = this.when(i);
      const k = seg(v.fly, start, start + 0.4);
      const t = smoother(k);
      const l = c.loose;
      const landed = smooth(seg(k, 0.94, 1));
      const drift = v.time * 0.24 + l.phase;
      this.loose.set((l.at.x + Math.sin(drift) * 0.1) * v.spread[0], (l.at.y + Math.cos(drift * 1.3) * 0.09) * v.spread[1], l.at.z - (1 - smooth(v.show)) * 5);
      const cx = lerp(this.loose.x, c.cell.x, 0.6);
      const cy = lerp(this.loose.y, c.cell.y, 0.6);
      const cz = Math.max(this.loose.z, 0.4) * 0.8 + 0.5;
      const a = (1 - t) ** 2;
      const b = 2 * t * (1 - t);
      const d = t * t;
      this.at.set(this.loose.x * a + cx * b + c.cell.x * d, this.loose.y * a + cy * b + c.cell.y * d, this.loose.z * a + cz * b + c.cell.z * d);
      this.q.setFromEuler(l.turn);
      this.q1.identity();
      this.q.slerp(this.q1, smooth(clamp(k * 1.12)));
      this.m.compose(this.at, this.q, this.s.setScalar(lerp(l.size, 1, smooth(k))));
      this.flying.setMatrixAt(i, this.m);
      const seen = smooth(seg(v.show, (i % 6) * 0.06, 0.6 + (i % 6) * 0.06));
      this.flyState.setXY(i, lerp(0.82 * seen, 1, smooth(k)), i === 0 ? 0 : seen * (1 - smooth(seg(v.fly, start + 0.4, start + 0.43))));
      this.placedState.setXY(i, v.light, landed);
    });
    this.flying.instanceMatrix.needsUpdate = this.flyState.needsUpdate = this.placedState.needsUpdate = true;
  }

  set glow(on: boolean) {
    for (const m of [this.flying, this.placed]) (m.material as ShaderMaterial).uniforms.glow.value = on ? 1 : 0;
    this.screen.color.multiplyScalar(on ? 0.0001 : 10000);
  }
}
