import { Float32BufferAttribute, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, Quaternion, ShaderMaterial, Vector3, Vector4, type Texture } from 'three';
import faces from './page.json';
import { lerp, seg, smooth, smoother } from './motion';

type Name = keyof typeof faces;
type Face = { ratio: number; uv: number[]; at?: number[] };
const face = (n: Name) => faces[n] as Face;

/**
 * Where the nodes float before they settle: the middle of each, in windows from the top left, and when its turn comes (0…1).
 * In an upright window they stand above the phone, and `y` counts from the bar at the top (0) to the phone (1).
 */
interface Plan {
  at: Partial<Record<Name, [x: number, y: number, when: number]>>;
  links: [from: Name, port: number, to: Name | 'phone', port: number][];
  /** The width of a node, of the window's width and at most of its height (upright: of the room above the phone). */
  size: [number, number];
  /** The three that are pinned to the page, in the order in which they settle: none crosses the way of another. */
  lands: Name[];
}
const wide: Plan = {
  at: { checkpoint: [0.12, 0.4, 0], prompt: [0.319, 0.245, 0.28], negative: [0.319, 0.402, 0.33], lora: [0.319, 0.573, 0.38], latent: [0.319, 0.744, 0.43], sampler: [0.518, 0.484, 0.68] },
  links: [
    ['checkpoint', 0.5, 'prompt', 0.5],
    ['checkpoint', 0.5, 'negative', 0.5],
    ['checkpoint', 0.5, 'lora', 0.5],
    ['prompt', 0.5, 'sampler', 0.24],
    ['negative', 0.5, 'sampler', 0.41],
    ['lora', 0.5, 'sampler', 0.59],
    ['latent', 0.5, 'sampler', 0.76],
    ['sampler', 0.5, 'phone', 0],
  ],
  size: [0.15, 0.27],
  lands: ['prompt', 'sampler', 'lora'],
};
/** Above an upright phone there is room for one node and the three that belong on the page. */
const tall: Plan = {
  at: { checkpoint: [0.265, 0.445, 0], prompt: [0.735, 0.165, 0.4], sampler: [0.735, 0.445, 0.5], lora: [0.735, 0.745, 0.6] },
  links: [
    ['checkpoint', 0.5, 'prompt', 0.5],
    ['checkpoint', 0.5, 'sampler', 0.5],
    ['checkpoint', 0.5, 'lora', 0.5],
  ],
  size: [0.4, 0.56],
  lands: ['lora', 'sampler', 'prompt'],
};

const faceVertex = /* glsl */ `
  varying vec2 vUv; varying vec2 vPoint; uniform vec2 size;
  void main() { vUv = uv; vPoint = position.xy * size; gl_Position = projectionMatrix * modelViewMatrix * vec4(vPoint, 0., 1.); }`;
const faceFragment = /* glsl */ `
  uniform sampler2D map; uniform vec4 rect; uniform vec2 size; uniform float light, seen, rim; varying vec2 vUv; varying vec2 vPoint;
  void main() {
    float r = .086; vec2 q = abs(vPoint) - size * .5 + r; float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; float w = fwidth(d);
    vec3 c = texture2D(map, rect.xy + rect.zw * vec2(vUv.x, 1. - vUv.y), -.5).rgb * light;
    // In the dark a card needs an edge of its own; the light comes from above.
    float edge = 1. - smoothstep(0., .003 + w, abs(d + .002)); c += edge * mix(.018, .085, vUv.y) * rim * light;
    gl_FragColor = vec4(c, clamp(.5 - d / w, 0., 1.) * seen);
    #include <colorspace_fragment>
  }`;

const threadVertex = /* glsl */ `
  attribute vec3 from; attribute vec3 to; attribute vec2 part; uniform vec2 window; varying float vAcross; varying float vT; varying vec2 vPart;
  vec3 path(float t) {
    float pull = max(abs(to.x - from.x) * .5, .12); vec3 b = from + vec3(pull, 0., 0.); vec3 c = to - vec3(pull, 0., 0.); float s = 1. - t;
    return from * s * s * s + b * 3. * s * s * t + c * 3. * s * t * t + to * t * t * t;
  }
  void main() {
    vT = position.x; vPart = part; vec4 v = projectionMatrix * viewMatrix * vec4(path(vT), 1.);
    vec4 a = projectionMatrix * viewMatrix * vec4(path(max(vT - .01, 0.)), 1.); vec4 b = projectionMatrix * viewMatrix * vec4(path(min(vT + .01, 1.)), 1.);
    vec2 way = normalize((b.xy / b.w - a.xy / a.w) * window + 1e-6);
    // Two and a half points wide, whatever the distance: a line of one point with soft sides.
    vAcross = position.y * 1.6; v.xy += vec2(-way.y, way.x) * vAcross * 2. / window * v.w; gl_Position = v;
  }`;
const threadFragment = /* glsl */ `
  varying float vAcross; varying float vT; varying vec2 vPart; uniform float light;
  void main() {
    float a = smoothstep(1.25, .25, abs(vAcross)) * step(vPart.x, vT) * step(vT, vPart.y);
    // It comes and goes softly at its two ends.
    a *= mix(1., smoothstep(vPart.y, vPart.y - .14, vT), step(vPart.y, .9995)) * mix(1., smoothstep(vPart.x, vPart.x + .14, vT), step(.0005, vPart.x));
    if (a < .004) discard; gl_FragColor = vec4(vec3(.30, .30, .31), a * light * .82);
    #include <colorspace_fragment>
  }`;
const dotFragment = /* glsl */ `
  varying vec2 vUv; uniform float light;
  void main() { float d = length(vUv - .5) * 2.; float w = fwidth(d); gl_FragColor = vec4(vec3(.36, .36, .37), clamp((1. - d) / w, 0., 1.) * light);
    #include <colorspace_fragment>
  }`;

interface Node {
  name: Name;
  mesh: Mesh<PlaneGeometry, ShaderMaterial>;
  dots: Mesh<PlaneGeometry, ShaderMaterial>[];
  high: number;
  home: Vector3;
  when: number;
  at: Vector3;
  scale: number;
}

/** A small workflow in the dark. Threads lead from node to node and into the phone; then three nodes settle on its page. */
export class Graph {
  readonly group = new Group();
  private nodes: Node[] = [];
  private plan = wide;
  private threads!: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private from!: InstancedBufferAttribute;
  private to!: InstancedBufferAttribute;
  private part!: InstancedBufferAttribute;
  private size = 1;
  private readonly target = new Vector3();
  private readonly side = new Vector3();

  /** @param wideAs the width of a card on the phone's page, in units of the stage */
  constructor(
    private readonly map: Texture,
    private readonly wideAs: number,
  ) {}

  /** Puts the nodes where the window has room for them; `spot` turns a place in the window into one on the stage, `room` is what lies above the phone. */
  layout(upright: boolean, window: { width: number; height: number }, room: [from: number, to: number], spot: (x: number, y: number) => Vector3) {
    const plan = upright ? tall : wide;
    if (plan !== this.plan || !this.nodes.length) this.build((this.plan = plan));
    const across = spot(1, 0.5).distanceTo(spot(0, 0.5));
    const [from, to] = upright ? room : [0, 1];
    const down = spot(0.5, to).distanceTo(spot(0.5, from));
    this.size = Math.min(plan.size[0] * across, plan.size[1] * down) / this.wideAs;
    for (const n of this.nodes) {
      const [x, y] = plan.at[n.name]!;
      n.home.copy(spot(x, lerp(from, to, y)));
    }
    this.threads.material.uniforms.window.value = [window.width, window.height];
  }

  private build(plan: Plan) {
    this.group.clear();
    const dot = new PlaneGeometry(0.03, 0.03);
    this.nodes = (Object.keys(plan.at) as Name[]).map((name) => {
      const f = face(name);
      const high = this.wideAs * f.ratio;
      const mesh = new Mesh(
        new PlaneGeometry(1, 1),
        new ShaderMaterial({
          vertexShader: faceVertex,
          fragmentShader: faceFragment,
          transparent: true,
          depthWrite: false,
          uniforms: { map: { value: this.map }, rect: { value: new Vector4(...f.uv) }, size: { value: [this.wideAs, high] }, light: { value: 1 }, seen: { value: 0 }, rim: { value: 1 } },
        }),
      );
      mesh.renderOrder = 6;
      const ends = new Map<string, [number, number]>();
      for (const [a, i, b, j] of plan.links) {
        if (a === name) ends.set(`1${i}`, [1, i]);
        if (b === name) ends.set(`0${j}`, [-1, j]);
      }
      const dots = [...ends.values()].map(([side, y]) => {
        const m = new Mesh(dot, new ShaderMaterial({ vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`, fragmentShader: dotFragment, transparent: true, depthWrite: false, uniforms: { light: { value: 1 } } }));
        m.position.set((side * this.wideAs) / 2, high * (0.5 - y), 0.004);
        m.renderOrder = 7;
        mesh.add(m);
        return m;
      });
      this.group.add(mesh);
      return { name, mesh, dots, high, home: new Vector3(), when: plan.at[name]![2], at: new Vector3(), scale: 1 };
    });
    const n = plan.links.length;
    const g = new InstancedBufferGeometry();
    const steps = 64;
    const position: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= steps; i++) {
      position.push(i / steps, -1, 0, i / steps, 1, 0);
      if (i < steps) index.push(i * 2, i * 2 + 2, i * 2 + 3, i * 2, i * 2 + 3, i * 2 + 1);
    }
    g.setAttribute('position', new Float32BufferAttribute(position, 3));
    g.setIndex(index);
    g.setAttribute('from', (this.from = new InstancedBufferAttribute(new Float32Array(n * 3), 3)));
    g.setAttribute('to', (this.to = new InstancedBufferAttribute(new Float32Array(n * 3), 3)));
    g.setAttribute('part', (this.part = new InstancedBufferAttribute(new Float32Array(n * 2), 2)));
    g.instanceCount = n;
    this.threads = new Mesh(g, new ShaderMaterial({ vertexShader: threadVertex, fragmentShader: threadFragment, transparent: true, depthWrite: false, depthTest: false, side: 2, uniforms: { window: { value: [1, 1] }, light: { value: 1 } } }));
    this.threads.frustumCulled = false;
    this.threads.renderOrder = 5;
    this.group.add(this.threads);
  }

  /**
   * @param grow 0…1 node after node comes out of the dark, and the threads between them
   * @param leave 0…1 the threads run into the phone, and what is not pinned goes dark
   * @param land 0…1 the pinned nodes settle on the page, one after the other
   * @param point a place on the phone's screen, in points
   */
  update(v: { grow: number; leave: number; land: number; shown: number }, point: (x: number, y: number, lift: number, out: Vector3) => void, facing: Quaternion) {
    this.group.visible = v.grow > 0.001 && v.shown > 0.001;
    if (!this.group.visible) return;
    for (const n of this.nodes) {
      const order = this.plan.lands.indexOf(n.name);
      const seen = smooth(seg(v.grow, n.when, n.when + 0.3));
      const u = n.mesh.material.uniforms;
      let gone = 0;
      let k = 0;
      n.at.copy(n.home);
      if (order >= 0) {
        // They overlap a little: the next one sets out while the one before comes to rest.
        k = seg(v.land, order * 0.24, order * 0.24 + 0.52);
        const t = smoother(k);
        const [x, y] = face(n.name).at!;
        point(x, y, lerp(0.14, 0.0032 + order * 0.0004, smooth(seg(t, 0.55, 1))), this.target);
        n.at.lerpVectors(n.home, this.target, t);
        n.at.y += Math.sin(Math.PI * t) * 0.1;
        n.scale = lerp(this.size, 1, t);
      } else {
        n.scale = this.size;
        gone = smooth(seg(v.leave, n.when * 0.5, n.when * 0.5 + 0.6));
      }
      n.mesh.position.copy(n.at);
      n.mesh.quaternion.copy(facing);
      n.mesh.scale.setScalar(n.scale);
      u.light.value = 1;
      u.seen.value = seen * (1 - gone) * v.shown;
      u.rim.value = 1 - smooth(seg(k, 0.6, 1));
      n.mesh.visible = u.seen.value > 0.002;
      const dots = seen * (1 - gone) * (1 - smooth(seg(v.leave, 0.35, 0.9))) * (1 - smooth(seg(k, 0, 0.2)));
      for (const d of n.dots) (d.material.uniforms.light.value = dots), (d.visible = dots > 0.01);
    }
    const find = (name: string) => this.nodes.find((p) => p.name === name)!;
    this.plan.links.forEach(([a, i, b, j], n) => {
      const A = find(a);
      const end = (o: Node, side: number, y: number) => this.side.set((side * this.wideAs) / 2, o.high * (0.5 - y), 0.002).multiplyScalar(o.scale).applyQuaternion(facing).add(o.home);
      end(A, 1, i);
      this.from.setXYZ(n, this.side.x, this.side.y, this.side.z);
      const T0 = A.when + 0.16;
      let T1 = 1;
      if (b === 'phone') {
        point(-9, face('sampler').at![1], -0.02, this.side);
      } else {
        const B = find(b);
        T1 = B.when + 0.18;
        end(B, -1, j);
      }
      this.to.setXYZ(n, this.side.x, this.side.y, this.side.z);
      const off = b === 'phone' ? 0.42 : T0 * 0.4;
      this.part.setXY(n, 1.02 * smooth(seg(v.leave, off, off + 0.5)), smooth(seg(v.grow, T0, Math.max(T1, T0 + 0.12))));
    });
    this.threads.material.uniforms.light.value = v.shown;
    this.from.needsUpdate = this.to.needsUpdate = this.part.needsUpdate = true;
  }
}
