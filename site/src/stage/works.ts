import {
  DoubleSide,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
  type Texture,
} from 'three';
import list from './works.json';
import { ARCS, CENTRE, RAIL_HEIGHT } from './shapes';

/** The works stand on the three outer rails. Ring 0 is the inner one and the lowest. */
export const RING_HEIGHT = [0.62, 1.62, 2.62];
const TALL = 0.92;
const UP = new Vector3(0, 1, 0);
const SIDE = new Vector3(1, 0, 0);
const MIRROR = new Matrix4().makeScale(1, -1, 1);

const vertexShader = /* glsl */ `
  attribute vec4 place;
  attribute vec2 size;
  attribute float lit;
  varying vec2 vPlace; varying vec4 vRect; varying vec2 vPoint; varying vec2 vSize; varying float vLit; varying float vHeight;
  void main() {
    vRect = place; vSize = size; vLit = lit;
    vPlace = vec2(uv.x, uv.y);
    vPoint = vec2(position.x, position.y - .5) * size;
    vec4 world = modelMatrix * instanceMatrix * vec4(position.xy * size, 0., 1.);
    vHeight = abs(world.y);
    gl_Position = projectionMatrix * viewMatrix * world;
  }`;

const fragmentShader = /* glsl */ `
  uniform sampler2D map; uniform float glow; uniform float mirror; uniform float light;
  varying vec2 vPlace; varying vec4 vRect; varying vec2 vPoint; varying vec2 vSize; varying float vLit; varying float vHeight;
  void main() {
    float r = .052;
    vec2 q = abs(vPoint) - vSize * .5 + r;
    float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
    float w = fwidth(d);
    float a = clamp(.5 - d / w, 0., 1.);
    if (a < .01) discard;
    vec2 inset = vec2(.0016, .004);
    vec2 uv = vRect.xy + mix(inset, vRect.zw - inset, vec2(vPlace.x, 1. - vPlace.y));
    vec3 c = mirror > .5 ? texture2D(map, uv, 2.6).rgb : texture2D(map, uv, -.35).rgb;
    bool front = mirror > .5 ? !gl_FrontFacing : gl_FrontFacing;
    if (!front) c = vec3(.0032);
    c *= vLit * light;
    if (glow > .5) c = max(c - .42, 0.) * .26;
    if (mirror > .5) c *= exp(-vHeight * .55);
    gl_FragColor = vec4(c, a);
    #include <colorspace_fragment>
  }`;

export class Works {
  readonly material: ShaderMaterial;
  readonly mesh: InstancedMesh;
  readonly reflection: InstancedMesh;
  private readonly lit: InstancedBufferAttribute;
  private readonly matrix = new Matrix4();
  private readonly turn = new Quaternion();
  private readonly fold = new Quaternion();
  private readonly where = new Vector3();
  private readonly one = new Vector3();

  constructor(map: Texture) {
    const g = new PlaneGeometry(1, 1).translate(0, 0.5, 0);
    const n = list.length;
    const place = new Float32Array(n * 4);
    const size = new Float32Array(n * 2);
    list.forEach((w, i) => {
      place.set(w.uv, i * 4);
      size.set([TALL * w.ratio, TALL], i * 2);
    });
    g.setAttribute('place', new InstancedBufferAttribute(place, 4));
    g.setAttribute('size', new InstancedBufferAttribute(size, 2));
    this.lit = new InstancedBufferAttribute(new Float32Array(n).fill(1), 1);
    g.setAttribute('lit', this.lit);
    const make = (mirror: number) =>
      new ShaderMaterial({
        vertexShader,
        fragmentShader,
        side: DoubleSide,
        alphaToCoverage: true,
        uniforms: { map: { value: map }, glow: { value: 0 }, mirror: { value: mirror }, light: { value: 1 } },
      });
    this.material = make(0);
    this.mesh = new InstancedMesh(g, this.material, n);
    this.reflection = new InstancedMesh(g, make(1), n);
    for (const m of [this.mesh, this.reflection]) m.frustumCulled = false;
  }

  /**
   * @param rings turn (degrees) and height (0…1) of the three rings
   * @param stand how far a work stands up: 0 it lies on its back, 1 it stands
   */
  place(rings: { turn: number; lift: number }[], stand: (ring: number, order: number) => number, light: (ring: number, order: number) => number) {
    const count = [0, 0, 0];
    list.forEach((w) => count[w.ring]++);
    const seen = [0, 0, 0];
    list.forEach((w, i) => {
      const ring = rings[w.ring];
      const [r0, r1] = ARCS[2 - w.ring];
      const r = (r0 + r1) / 2;
      const a = ((w.angle + ring.turn) * Math.PI) / 180;
      const order = seen[w.ring]++ / (count[w.ring] - 1);
      const up = stand(w.ring, order);
      // It looks at the middle; lying down, its top points away from it.
      this.turn.setFromAxisAngle(UP, a + Math.PI);
      this.fold.setFromAxisAngle(SIDE, (-(1 - up) * 88 * Math.PI) / 180);
      this.turn.multiply(this.fold);
      this.where.set(r * Math.sin(a), RING_HEIGHT[w.ring] * ring.lift + RAIL_HEIGHT + 0.005, CENTRE + r * Math.cos(a));
      const s = Math.max(0.001, Math.min(1, up * 6));
      this.matrix.compose(this.where, this.turn, this.one.set(s, s, s));
      this.mesh.setMatrixAt(i, this.matrix);
      this.reflection.setMatrixAt(i, this.matrix.premultiply(MIRROR));
      this.lit.setX(i, light(w.ring, order));
    });
    this.mesh.instanceMatrix.needsUpdate = this.reflection.instanceMatrix.needsUpdate = this.lit.needsUpdate = true;
  }

  set glow(on: boolean) {
    this.material.uniforms.glow.value = on ? 1 : 0;
    this.reflection.visible = !on;
  }
  set light(v: number) {
    for (const m of [this.mesh, this.reflection]) (m.material as ShaderMaterial).uniforms.light.value = v;
  }
}
