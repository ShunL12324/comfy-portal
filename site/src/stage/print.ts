import { DataTexture, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, PlaneGeometry, RepeatWrapping, ShaderMaterial, type Texture } from 'three';
import { chance } from './motion';

/** The picture of the page: a portrait, 4 to 5. Everything here is measured in its height; its middle is 0. */
export const PRINT = { ratio: 1712 / 2144 };
/** The point of her face that comes out of the noise last. */
const FACE = [0.26, 0.09];

const vertexShader = /* glsl */ `varying vec2 at; void main() { at = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
const fragmentShader = /* glsl */ `
  uniform sampler2D map; uniform sampler2D noise; uniform float light, seen, form, lit, flare, wide, time, glow, corner; varying vec2 at;
  // Noise that never stands still and never jumps: independent fields that turn into each other.
  float grain(vec2 p, float speed) {
    vec4 n = texture2D(noise, p) - .5; float a = time * speed;
    return (n.r * cos(a) + n.g * sin(a) + n.b * cos(a * 1.31 + 1.) + n.a * sin(a * 1.31 + 1.)) * 1.5;
  }
  vec3 look(vec2 p, float lod) { return textureLod(map, vec2(p.x, 1. - p.y), lod).rgb; }
  void main() {
    vec2 half_ = vec2(${(PRINT.ratio / 2).toFixed(5)}, .5);
    vec2 q = abs(at) - half_ + corner; float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - corner; float w = fwidth(d);
    float inside = clamp(.5 - d / w, 0., 1.);
    // Beyond its frame it grows until it fills the window.
    float reach = wide * wide * 3.6; float a = max(inside, smoothstep(reach, reach * .55 - .02, d) * step(.0005, wide)) * seen;
    if (a < .002) discard;
    vec2 uv = at / (half_ * 2.) + .5; float open = smoothstep(0., .25, wide);

    // How far this place has come out of the noise: what lies around her first, her face last.
    vec2 f = at - vec2(${FACE.join(', ')}); float near = exp(-dot(f, f) * 4.);
    float here = clamp(form * 1.55 - .55 * near, 0., 1.); here = here * here * (3. - 2. * here); float rough = 1. - here;
    float fine = grain(at * 1.18, 1.1); float coarse = grain(at * .5 + .57, .7);

    // The picture, soft at first. Around it the studio goes on and gets dark.
    float lod = 6.4 * pow(rough, .7); vec2 stray = vec2(fine, coarse) * exp2(lod) * .0005;
    vec2 calm = clamp(uv, vec2(.03, .02), vec2(.97, .98)); vec3 c = look(clamp(uv + stray, 0., 1.), lod);
    float over = smoothstep(-.10, .0, d) * open;
    if (over > .001) { vec3 room = look(calm, 5.5) * smoothstep(-.60, -.42, at.y); float fall = exp(-pow(max(d, 0.) * 1.35, 1.6)); c = mix(c, mix(vec3(.0031), room, fall), over); }

    // In an upright window she ends in the dark.
    c = mix(c, vec3(.0038), smoothstep(-.33, -.50, at.y) * open);

    // Without its light the picture is grey. The one line of warm light then runs down her face, and the colour comes with it.
    float warm = (c.r - c.b) / (c.r + .0015); float line = smoothstep(.74, .92, warm) * smoothstep(.012, .06, c.r) * smoothstep(.40, .56, uv.x);
    float y = 1. - uv.y; float ran = smoothstep(y - .16, y + .03, lit * 1.2 + (uv.x - .72) * .12); float day = smoothstep(.15, 1., lit);
    float grey = dot(c, vec3(.2126, .7152, .0722)); vec3 cold = vec3(grey) * vec3(.97, 1., 1.05) * .92; vec3 rest = mix(cold, c, day);
    vec3 full = mix(cold * .12, c, ran); vec3 shown = mix(rest, full, line); vec3 spark = c * line * ran * flare;

    // The noise as the app shows it. In the large it is darker, and where she will be there is already a little light in it.
    vec2 u = at - vec2(.10, .47); vec2 v = at - vec2(-.40, -.46);
    float app = .016 + .20 * exp(-dot(u * vec2(1.5, 1.25), u * vec2(1.5, 1.25)) * 4.2) + .15 * exp(-dot(v * vec2(1.3, 2.), v * vec2(1.3, 2.)) * 5.);
    float haze = 0.;
    if (rough > .001) {
      for (int i = 0; i < 12; i++) { float s = float(i) * 2.39996; vec2 o = vec2(cos(s), sin(s)) * sqrt((float(i) + .5) / 12.) * .16; haze += look(clamp(uv + o, vec2(.02), vec2(.98)), 5.5).g; }
      haze = .0075 + haze / 12. * mix(.42, 1., smoothstep(.0, .5, here)) * exp(-pow(max(d, 0.) * 1.1, 2.));
    }
    vec3 fog = mix(app * vec3(1.16, .97, .84), haze * vec3(1., 1., 1.04), open);
    float dust = 1. + (fine * .95 + coarse * .45) * mix(1., .9, open); fog *= max(dust, .12);
    shown = mix(fog, shown * max(1. + (fine * .95 + coarse * .45) * rough, .12), smoothstep(.0, .55, here));
    shown += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) * .0011;

    gl_FragColor = glow > .5 ? vec4(spark * light * here, a) : vec4(max(shown + spark * .55, 0.) * light, a);
    #include <colorspace_fragment>
  }`;

/** Noise that becomes a picture. It begins in the preview on the phone, fills the window, and ends as the first work of the gallery. */
export class Print {
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>;

  constructor(map: Texture) {
    const size = 512;
    const next = chance(11);
    const data = new Uint8Array(size * size * 4).map(() => next() * 256);
    const noise = new DataTexture(data, size, size);
    Object.assign(noise, { wrapS: RepeatWrapping, wrapT: RepeatWrapping, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter, generateMipmaps: true, needsUpdate: true });
    this.mesh = new Mesh(
      new PlaneGeometry(9, 6),
      new ShaderMaterial({
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        uniforms: { map: { value: map }, noise: { value: noise }, light: { value: 1 }, seen: { value: 0 }, form: { value: 0 }, lit: { value: 0 }, flare: { value: 0 }, wide: { value: 0 }, time: { value: 0 }, glow: { value: 0 }, corner: { value: 0.04 } },
      }),
    );
    this.mesh.matrixAutoUpdate = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 12;
  }

  update(on: Matrix4, v: { light: number; seen: number; form: number; lit: number; flare: number; wide: number; corner: number }, time: number) {
    this.mesh.visible = v.seen > 0.001 && v.light > 0.001;
    if (!this.mesh.visible) return;
    this.mesh.matrix.copy(on);
    this.mesh.matrixWorldNeedsUpdate = true;
    const u = this.mesh.material.uniforms;
    for (const k of ['light', 'seen', 'form', 'lit', 'flare', 'wide', 'corner'] as const) u[k].value = v[k];
    u.time.value = time;
  }
  set glow(on: boolean) {
    this.mesh.material.uniforms.glow.value = on ? 1 : 0;
  }
}
