import {
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Float32BufferAttribute,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  Vector3,
  type Texture,
} from 'three';
import { chance } from './motion';

/** The portrait as a wall of columns: noise at first, then every column finds its height and its colour. */
export const WALL = { width: 3.35 * (1280 / 1603), height: 3.35 };

const vertexShader = /* glsl */ `
  attribute vec2 cell; attribute vec4 rnd;
  uniform float front; uniform float time; uniform vec2 size; uniform vec2 step_; uniform vec3 touch;
  varying vec2 vUv; varying float vNoise; varying float vEdge; varying float vBeat; varying float vTop; varying float vDeep; varying vec4 vRnd;
  void main() {
    float x = cell.x * 2.; float y = cell.y * 2.;
    float wave = .5 + .25 * sin(x * 3.1 + y * 1.7 + 1.) + .25 * sin(x * 5.3 - y * 4.1 + .4);
    float order = -y * 1.25 + x * .28 + (wave - .5) * .55 + (rnd.x - .5) * .42;
    float f = clamp((order - front + .72) / .72, 0., 1.); f = f * f * (3. - 2. * f);
    float edge = exp(-pow((f - .30) / .20, 2.)) * step(.002, f);
    vec2 away = cell * size - touch.xy;
    float near = exp(-dot(away, away) / .16) * touch.z;
    float g = clamp(near * 1.5 - rnd.x * .55, 0., 1.);
    f = max(f, g * .92);
    float w = .5 + .25 * sin(x * 3.1 + y * 1.7 + 1. + time * 2.6) + .25 * sin(x * 5.3 - y * 4.1 + .4 - time * 3.3);
    float beat = .5 + .5 * sin(6.2832 * (rnd.z + time * (.55 + 1.1 * rnd.w)));
    float h = f * (.04 + .34 * pow(w, 1.5) + .34 * pow(rnd.y, 2.2) * (.35 + .65 * beat)) + edge * .05 * rnd.y + near * f * .16 * (.4 + rnd.y);
    vec2 half_ = step_ * .5 * mix(1.004, .91, clamp(f * 6., 0., 1.));
    vec2 at = cell * size + position.xy * 2. * half_;
    vUv = at / size + .5; vNoise = f; vEdge = edge; vBeat = beat; vTop = normal.z; vRnd = rnd; vDeep = position.z;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(at, mix(-.10, h, position.z), 1.);
  }`;
const fragmentShader = /* glsl */ `
  uniform sampler2D map; uniform float light; uniform float glow;
  varying vec2 vUv; varying float vNoise; varying float vEdge; varying float vBeat; varying float vTop; varying float vDeep; varying vec4 vRnd;
  void main() {
    vec3 picture = texture2D(map, vec2(vUv.x, 1. - vUv.y)).rgb;
    vec3 hot = vec3(.887, .117, .0137);
    float grey = .03 + .30 * pow(vRnd.y, 1.7);
    bool ember = vRnd.w < .035;
    vec3 tint = ember ? hot * 1.25 : vec3(grey, grey, grey * 1.02);
    tint = tint * (.45 + .75 * vBeat) + hot * vEdge * (.25 + .75 * vRnd.x) * .95;
    vec3 c = mix(picture, tint, clamp(vNoise * 1.15, 0., 1.));
    if (vTop < .5) c = c * (.02 + .13 * vDeep * vDeep) + (vec3(.0045) + hot * .014 * (1. - vDeep)) * vNoise;
    if (glow > .5) c = vTop > .5 ? hot * (vEdge * vRnd.x * .5 + (ember ? .5 * vBeat : 0.)) * vNoise : vec3(0.);
    gl_FragColor = vec4(c * light, 1.);
    #include <colorspace_fragment>
  }`;

export class Wall {
  readonly group = new Group();
  readonly picture: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly columns: Mesh<InstancedBufferGeometry, ShaderMaterial>;

  constructor(map: Texture, rows: number) {
    const cols = Math.round((rows * WALL.width) / WALL.height);
    const g = new InstancedBufferGeometry();
    // The front and four sides of a column; the back is never seen.
    const p: number[] = [];
    const n: number[] = [];
    const index: number[] = [];
    const face = (a: number[][], normal: number[]) => {
      const k = p.length / 3;
      for (const v of a) p.push(...v), n.push(...normal);
      index.push(k, k + 1, k + 2, k, k + 2, k + 3);
    };
    const [l, r, b, t] = [-0.5, 0.5, -0.5, 0.5];
    face([[l, b, 1], [r, b, 1], [r, t, 1], [l, t, 1]], [0, 0, 1]);
    face([[r, b, 1], [r, b, 0], [r, t, 0], [r, t, 1]], [1, 0, 0]);
    face([[l, b, 0], [l, b, 1], [l, t, 1], [l, t, 0]], [-1, 0, 0]);
    face([[l, t, 1], [r, t, 1], [r, t, 0], [l, t, 0]], [0, 1, 0]);
    face([[l, b, 0], [r, b, 0], [r, b, 1], [l, b, 1]], [0, -1, 0]);
    g.setAttribute('position', new Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new Float32BufferAttribute(n, 3));
    g.setIndex(index);
    const count = rows * cols;
    const cell = new Float32Array(count * 2);
    const rnd = new Float32Array(count * 4);
    const next = chance(3);
    for (let i = 0; i < count; i++) {
      cell.set([((i % cols) + 0.5) / cols - 0.5, (Math.floor(i / cols) + 0.5) / rows - 0.5], i * 2);
      rnd.set([next(), next(), next(), next()], i * 4);
    }
    g.setAttribute('cell', new InstancedBufferAttribute(cell, 2));
    g.setAttribute('rnd', new InstancedBufferAttribute(rnd, 4));
    g.instanceCount = count;
    this.columns = new Mesh(
      g,
      new ShaderMaterial({
        vertexShader,
        fragmentShader,
        uniforms: {
          map: { value: map },
          front: { value: 0 },
          time: { value: 0 },
          light: { value: 1 },
          glow: { value: 0 },
          size: { value: new Vector2(WALL.width, WALL.height) },
          step_: { value: new Vector2(WALL.width / cols, WALL.height / rows) },
          touch: { value: new Vector3(0, 0, 0) },
        },
      }),
    );
    this.columns.frustumCulled = false;
    this.picture = new Mesh(
      new PlaneGeometry(WALL.width, WALL.height),
      new ShaderMaterial({
        vertexShader: /* glsl */ `varying vec2 vUv; varying vec2 vPoint; void main() { vUv = uv; vPoint = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D map; uniform float light; uniform float radius; uniform vec2 size; uniform float fade; varying vec2 vUv; varying vec2 vPoint;
          void main() {
            vec2 q = abs(vPoint) - size * .5 + radius;
            float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - radius; float a = clamp(.5 - d / fwidth(d), 0., 1.);
            gl_FragColor = vec4(texture2D(map, vec2(vUv.x, 1. - vUv.y)).rgb * light, a * fade);
            #include <colorspace_fragment>
          }`,
        transparent: true,
        uniforms: { map: { value: map }, light: { value: 1 }, radius: { value: 0.0001 }, fade: { value: 1 }, size: { value: new Vector2(WALL.width, WALL.height) } },
      }),
    );
    this.picture.renderOrder = 7;
    this.group.add(this.columns, this.picture);
  }

  /** @param done 0 noise everywhere … 1 the picture */
  update(done: number, time: number, light: number, touch: Vector3, radius: number, fade: number) {
    this.group.visible = light > 0.002 && fade > 0.002;
    if (!this.group.visible) return;
    const still = done >= 1 && touch.z < 0.02;
    this.columns.visible = !still;
    this.picture.visible = still;
    const u = this.columns.material.uniforms;
    u.front.value = -2.15 + done * 5;
    u.time.value = time;
    u.light.value = light;
    u.touch.value.copy(touch);
    const v = this.picture.material.uniforms;
    v.light.value = light;
    v.radius.value = Math.max(0.0001, radius);
    v.fade.value = fade;
  }

  set glow(on: boolean) {
    this.columns.material.uniforms.glow.value = on ? 1 : 0;
    this.picture.material.uniforms.light.value *= on ? 0.0001 : 10000;
  }
}
