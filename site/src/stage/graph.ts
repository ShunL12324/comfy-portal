import {
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Float32BufferAttribute,
  Mesh,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
  Vector4,
  type Material,
  type Texture,
} from 'three';
import faces from './nodes.json';
import { clamp, fast, lerp, seg, slow, smooth, smoother, spring } from './motion';
import { slab } from './shapes';

type Name = keyof typeof faces;
const WIDE = 1.12;
const PORTS: Partial<Record<Name, [number, number]>> = {
  checkpoint: [0, 3],
  image: [0, 2],
  lora: [1, 2],
  adapter: [2, 1],
  latent: [0, 1],
  control: [2, 1],
  sampler: [5, 1],
  decode: [1, 2],
};

/** Where the nodes float: place in the window (-1…1 from the middle), how far before the phone, and when the light arrives. */
interface Plan {
  at: Partial<Record<Name, [number, number, number]>>;
  light: Partial<Record<Name, number>>;
  links: [Name, number, Name, number][];
  size: number;
  /** In which order the pinned nodes land. */
  order: Partial<Record<Name, number>>;
  /** Their way: how soon they are above their place, how high and how far forward they swing. */
  arch: [number, number, number];
}
const wide: Plan = {
  size: 1,
  at: {
    checkpoint: [-0.83, 0.4, -0.7],
    image: [-0.83, -0.24, -0.9],
    lora: [-0.49, 0.62, 0.1],
    adapter: [-0.5, 0.06, -0.3],
    mask: [-0.5, -0.4, -0.7],
    prompt: [-0.17, 0.75, 0.5],
    negative: [-0.18, 0.34, 0.3],
    latent: [-0.17, -0.06, 0.5],
    control: [-0.17, -0.5, 0.1],
    sampler: [0.13, 0.12, 0.9],
    decode: [0.5, 0.67, -0.6],
    upscale: [0.84, 0.74, -1.0],
    video: [0.86, 0.36, -1.0],
  },
  light: { checkpoint: 0.05, image: 0.1, lora: 0.25, adapter: 0.3, mask: 0.3, prompt: 0.42, negative: 0.46, latent: 0.42, control: 0.5, sampler: 0.68, decode: 0.84, upscale: 0.97, video: 0.97 },
  links: [
    ['checkpoint', 0, 'lora', 0],
    ['checkpoint', 1, 'adapter', 0],
    ['image', 0, 'adapter', 1],
    ['image', 1, 'mask', 0],
    ['lora', 0, 'prompt', 0],
    ['lora', 1, 'negative', 0],
    ['mask', 0, 'control', 0],
    ['prompt', 0, 'sampler', 0],
    ['negative', 0, 'sampler', 1],
    ['adapter', 0, 'sampler', 2],
    ['latent', 0, 'sampler', 3],
    ['control', 0, 'sampler', 4],
    ['sampler', 0, 'decode', 0],
    ['decode', 0, 'upscale', 0],
    ['decode', 1, 'video', 0],
  ],
  order: { lora: 0, prompt: 1, sampler: 2 },
  arch: [0.55, 0.35, 1.1],
};
const tall: Plan = {
  size: 1,
  at: {
    checkpoint: [-0.66, 0.67, 0],
    image: [-0.66, 0.41, -0.2],
    latent: [-0.66, 0.2, 0],
    lora: [0, 0.765, 0.2],
    prompt: [0, 0.59, 0.4],
    negative: [0, 0.45, 0.2],
    control: [0, 0.28, 0],
    sampler: [0.655, 0.5, 0.4],
  },
  light: { checkpoint: 0.05, image: 0.1, latent: 0.2, lora: 0.35, prompt: 0.42, negative: 0.46, control: 0.5, sampler: 0.8 },
  links: [
    ['checkpoint', 0, 'lora', 0],
    ['checkpoint', 1, 'prompt', 0],
    ['checkpoint', 2, 'negative', 0],
    ['image', 0, 'control', 0],
    ['lora', 0, 'sampler', 0],
    ['prompt', 0, 'sampler', 1],
    ['negative', 0, 'sampler', 2],
    ['latent', 0, 'control', 1],
    ['control', 0, 'sampler', 3],
  ],
  order: { sampler: 0, lora: 1, prompt: 2 },
  arch: [0.8, 0.1, 0.45],
};

/** The three nodes that are pinned to the page: where on the screen, in points. */
const PINNED: Partial<Record<Name, [number, number]>> = { lora: [201, 800], prompt: [201, 597], sampler: [201, 716] };
const LAYERS: [number, number] = [38, 822];

const faceVertex = /* glsl */ `
  varying vec2 vUv; varying vec2 vPoint; uniform vec2 size;
  void main() { vUv = uv; vPoint = position.xy * size; gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy * size, 0., 1.); }`;
const faceFragment = /* glsl */ `
  uniform sampler2D map; uniform vec4 rect; uniform vec2 size; uniform float light; uniform float ring; uniform float blank; uniform float gone; uniform float glow;
  varying vec2 vUv; varying vec2 vPoint;
  void main() {
    float r = .058;
    vec2 q = abs(vPoint) - size * .5 + r;
    float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
    float w = fwidth(d);
    float a = clamp(.5 - d / w, 0., 1.);
    vec3 c = mix(texture2D(map, rect.xy + rect.zw * vec2(vUv.x, 1. - vUv.y), -.5).rgb, vec3(.0112, .0112, .0130), blank);
    float up = vPoint.y / size.y + .5;
    c = c * light * (.86 + .5 * up * up) + vec3(.010) * light * up;
    float rim = 1. - smoothstep(.0, .007 + w, abs(d + .004));
    c += rim * mix(.035, .16, up) * light;
    float line = 1. - smoothstep(.0, .008 + w, abs(d + .010));
    c = mix(c, vec3(.887, .117, .0137) * 1.15, line * min(ring, 1.));
    if (glow > .5) c = vec3(.887, .117, .0137) * line * ring * 1.6;
    gl_FragColor = vec4(c, a * (1. - gone));
    #include <colorspace_fragment>
  }`;

const cableVertex = /* glsl */ `
  attribute vec3 from; attribute vec3 to; attribute vec4 lit;
  uniform float width;
  varying vec2 vAt; varying vec4 vLit;
  vec3 path(float t) {
    float pull = max(abs(to.x - from.x), .55) * .52;
    vec3 a = from; vec3 b = from + vec3(pull, 0., 0.); vec3 c = to - vec3(pull, 0., 0.); vec3 d = to; float s = 1. - t;
    return a * s * s * s + b * 3. * s * s * t + c * 3. * s * t * t + d * t * t * t;
  }
  void main() {
    float t = position.x; vAt = vec2(t, position.y); vLit = lit;
    vec4 v = viewMatrix * vec4(path(t), 1.);
    vec3 way = (viewMatrix * vec4(path(min(t + .012, 1.)) - path(max(t - .012, 0.)), 0.)).xyz;
    vec2 n = normalize(vec2(-way.y, way.x) + 1e-6);
    v.xy += n * position.y * width;
    gl_Position = projectionMatrix * v;
  }`;
const cableFragment = /* glsl */ `
  uniform float glow; varying vec2 vAt; varying vec4 vLit;
  void main() {
    if (vAt.x < vLit.x) discard;
    float round = sqrt(max(1. - vAt.y * vAt.y, 0.));
    float w = fwidth(vAt.y); float a = clamp((1. - abs(vAt.y)) / w, 0., 1.) * vLit.w;
    float on = smoothstep(vLit.y + .004, vLit.y - .004, vAt.x);
    float head = exp(-max(vLit.y - vAt.x, 0.) * 16.) * step(vLit.y, .999);
    vec3 steel = vec3(.012) + vec3(.09) * pow(max(round * .75 + vAt.y * .5, 0.), 6.) ;
    vec3 orange = vec3(.887, .117, .0137) * (.45 + .75 * round) + vec3(1., .45, .2) * head * .8;
    vec3 c = mix(steel, orange * vLit.z, on);
    if (glow > .5) { c = orange * on * vLit.z * .9; }
    gl_FragColor = vec4(c, a);
    #include <colorspace_fragment>
  }`;

const dotFragment = /* glsl */ `
  varying vec2 vUv; uniform float light;
  void main() { vec2 p = (vUv - .5) * 2.; float d = length(p); float a = clamp((1. - d) / fwidth(d), 0., 1.) * light; float s = pow(max(dot(normalize(vec3(p, sqrt(max(1. - d * d, 0.)))), normalize(vec3(-.4, .7, .6))), 0.), 5.); gl_FragColor = vec4(vec3(.02 + s * .5), a);
    #include <colorspace_fragment>
  }`;

interface Plate {
  name: Name;
  group: Group;
  face: ShaderMaterial;
  body: Mesh;
  high: number;
  home: Vector3;
  mid: Vector3;
  dots: { side: -1 | 1; k: number; material: ShaderMaterial }[];
}

export class Graph {
  readonly group = new Group();
  private plates: Plate[] = [];
  private plan = wide;
  /** The nodes that leave the window, from the left to the right: the words need the place. */
  private order: Name[] = [];
  private cables!: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private from!: InstancedBufferAttribute;
  private to!: InstancedBufferAttribute;
  private lit!: InstancedBufferAttribute;
  private readonly target = new Vector3();
  private readonly turn = new Quaternion();
  private readonly rest = new Quaternion();

  constructor(
    private readonly map: Texture,
    private readonly metal: Material,
  ) {}

  /** Builds the nodes for this shape of window and puts them where `spot` says. */
  layout(upright: boolean, spot: (u: number, v: number, depth: number) => Vector3) {
    const plan = upright ? tall : wide;
    if (plan !== this.plan || !this.plates.length) this.build((this.plan = plan));
    for (const p of this.plates) {
      const [u, v, z] = plan.at[p.name]!;
      p.home.copy(spot(u, v, z));
    }
  }

  private build(plan: Plan) {
    this.group.clear();
    this.order = (Object.keys(plan.at) as Name[]).filter((n) => !PINNED[n]).sort((a, b) => plan.at[a]![0] - plan.at[a]![1] * 0.2 - (plan.at[b]![0] - plan.at[b]![1] * 0.2));
    this.plates = (Object.keys(plan.at) as Name[]).map((name) => {
      const high = WIDE * faces[name].ratio;
      const group = new Group();
      const face = new ShaderMaterial({
        vertexShader: faceVertex,
        fragmentShader: faceFragment,
        transparent: true,
        uniforms: {
          map: { value: this.map },
          rect: { value: new Vector4(...faces[name].uv) },
          size: { value: [WIDE, high] },
          light: { value: 1 },
          ring: { value: 0 },
          blank: { value: 0 },
          gone: { value: 0 },
          glow: { value: 0 },
        },
      });
      const front = new Mesh(new PlaneGeometry(1, 1), face);
      front.renderOrder = 6;
      const body = new Mesh(slab(WIDE - 0.004, high - 0.004, 0.05, 0.056, 0.012), this.metal);
      body.position.z = -0.004;
      group.add(body, front);
      const [left, right] = PORTS[name] ?? [1, 1];
      const dots: Plate['dots'] = [];
      for (const [side, count] of [
        [-1, left],
        [1, right],
      ] as const)
        for (let k = 0; k < count; k++) {
          const material = new ShaderMaterial({
            vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
            fragmentShader: dotFragment,
            transparent: true,
            uniforms: { light: { value: 1 } },
          });
          const dot = new Mesh(new PlaneGeometry(0.036, 0.036), material);
          dot.position.set((side * WIDE) / 2, high / 2 - 0.104 - k * 0.128, 0.008);
          dot.renderOrder = 8;
          group.add(dot);
          dots.push({ side, k, material });
        }
      this.group.add(group);
      return { name, group, face, body, high, home: new Vector3(), mid: new Vector3(), dots };
    });

    const n = plan.links.length;
    const g = new InstancedBufferGeometry();
    const steps = 72;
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
    g.setAttribute('lit', (this.lit = new InstancedBufferAttribute(new Float32Array(n * 4), 4)));
    g.instanceCount = n;
    this.cables = new Mesh(g, new ShaderMaterial({ vertexShader: cableVertex, fragmentShader: cableFragment, transparent: true, depthWrite: false, side: 2, uniforms: { width: { value: 0.0135 }, glow: { value: 0 } } }));
    this.cables.frustumCulled = false;
    this.cables.renderOrder = 5;
    this.group.add(this.cables);
  }

  /**
   * @param show 0…1 the nodes come out of the dark
   * @param run 0…1 the light runs through the cables
   * @param cut 0…1 the cables let go
   * @param fly 0…1 the nodes find their place on the page
   * @param point the place on the phone's screen, in points, and its direction
   */
  update(v: { show: number; run: number; cut: number; fly: number; time: number }, point: (x: number, y: number, lift: number, out: Vector3) => void, facing: Quaternion, scale: number) {
    this.group.visible = v.show > 0.001 && v.fly < 1;
    if (!this.group.visible) return;
    const { size, light, links, arch } = this.plan;
    for (const p of this.plates) {
      const pinned = PINNED[p.name];
      const u = p.face.uniforms;
      const arrive = light[p.name]!;
      const lit = smooth(seg(v.run, arrive - 0.04, arrive + 0.05));
      const flash = v.run > arrive ? Math.exp(-(v.run - arrive) / 0.09) : 0;
      const g = p.group;
      const sway = 0.022;
      const phase = p.home.x * 1.7 + p.home.y;
      const s = v.time;
      p.mid.copy(p.home);
      p.mid.x += Math.sin(s * 0.5 + phase) * sway;
      p.mid.y += Math.sin(s * 0.63 + phase * 2) * sway;
      this.rest.setFromAxisAngle(this.target.set(0.25, 1, 0).normalize(), 0.12 + Math.sin(s * 0.4 + phase) * 0.03);
      let gone = 0;
      let blank = 0;
      let ring = 0;
      if (pinned) {
        const [x, y] = pinned;
        const order = this.plan.order[p.name]!;
        const start = 0.03 + order * 0.2;
        const k = seg(v.fly, start, start + 0.42);
        const lift = spring(seg(v.fly, 0, 0.3), 0.7, 0.9);
        ring = smooth(seg(v.cut, 0.3 + order * 0.1, 0.8 + order * 0.1)) * (1 - smooth(seg(v.fly, start + 0.4, start + 0.52)));
        p.mid.z += 0.55 * lift;
        const t = smoother(k);
        point(x, y, 0.1 - 0.074 * slow(seg(v.fly, start + 0.36, start + 0.46)), this.target);
        const cx = lerp(p.mid.x, this.target.x, arch[0]);
        const cy = lerp(p.mid.y, this.target.y, 0.55) + arch[1];
        const cz = lerp(p.mid.z, this.target.z, 0.55) + arch[2];
        const a = (1 - t) ** 2;
        const b = 2 * t * (1 - t);
        const c = t * t;
        g.position.set(p.mid.x * a + cx * b + this.target.x * c, p.mid.y * a + cy * b + this.target.y * c, p.mid.z * a + cz * b + this.target.z * c);
        g.quaternion.slerpQuaternions(this.rest, facing, smooth(k));
        g.scale.setScalar(lerp(size, scale / WIDE, smooth(k)));
        blank = smooth(seg(v.fly, start + 0.39, start + 0.45));
        gone = smooth(seg(v.fly, start + 0.45, start + 0.55));
      } else {
        const start = 0.3 * (this.order.indexOf(p.name) / Math.max(1, this.order.length - 1));
        const k = seg(v.fly, start, start + 0.34);
        const t = smoother(k);
        point(LAYERS[0], LAYERS[1], 0.05, this.target);
        const cx = lerp(p.mid.x, this.target.x, 0.5);
        const cy = lerp(p.mid.y, this.target.y, 0.35) - 0.2;
        const cz = lerp(p.mid.z, this.target.z, 0.5) + 0.8;
        const a = (1 - t) ** 2;
        const b = 2 * t * (1 - t);
        const c = t * t;
        g.position.set(p.mid.x * a + cx * b + this.target.x * c, p.mid.y * a + cy * b + this.target.y * c, p.mid.z * a + cz * b + this.target.z * c);
        g.quaternion.slerpQuaternions(this.rest, facing, smooth(k));
        g.scale.setScalar(size * lerp(1, 0.035, fast(k, 1.6)));
        gone = smooth(seg(v.fly, start + 0.3, start + 0.345));
      }
      g.position.z -= (1 - fast(v.show)) * 1.6;
      u.light.value = v.show * (0.36 + 0.64 * lit + 0.6 * flash);
      u.ring.value = ring;
      u.blank.value = blank;
      // They come out of the dark as light, not as black plates.
      const there = smooth(seg(v.show, 0, 0.55));
      u.gone.value = 1 - (1 - gone) * there;
      g.visible = gone < 1;
      p.body.visible = blank < 0.5 && gone < 0.5 && there > 0.98;
      for (const d of p.dots) d.material.uniforms.light.value = v.show * (1 - blank) * (1 - smooth(seg(v.cut, 0.6, 1)) * (pinned ? 1 : 0));
      g.updateMatrixWorld(true);
    }
    const find = (name: Name) => this.plates.find((p) => p.name === name)!;
    links.forEach(([a, i, b, j], n) => {
      const A = find(a);
      const B = find(b);
      this.target.set(WIDE / 2, A.high / 2 - 0.104 - i * 0.128, 0.006).applyMatrix4(A.group.matrixWorld);
      this.from.setXYZ(n, this.target.x, this.target.y, this.target.z);
      this.target.set(-WIDE / 2, B.high / 2 - 0.104 - j * 0.128, 0.006).applyMatrix4(B.group.matrixWorld);
      this.to.setXYZ(n, this.target.x, this.target.y, this.target.z);
      const T0 = light[a]! + 0.02;
      const T1 = Math.max(light[b]! + 0.005, T0 + 0.1);
      const cut = slow(clamp(v.cut * 1.5 - n * 0.03), 2) * 1.02;
      this.lit.setXYZW(n, v.cut > 0 ? cut : 0, 1.02 * smooth(seg(v.run, T0, T1)), 0.95, v.show);
    });
    this.from.needsUpdate = this.to.needsUpdate = this.lit.needsUpdate = true;
  }

  set glow(on: boolean) {
    for (const p of this.plates) {
      p.face.uniforms.glow.value = on ? 1 : 0;
      for (const d of p.dots) d.material.visible = !on;
    }
    if (this.cables) this.cables.material.uniforms.glow.value = on ? 1 : 0;
  }
}
