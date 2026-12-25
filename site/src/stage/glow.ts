import {
  AddEquation,
  AdditiveBlending,
  CustomBlending,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NoBlending,
  OneFactor,
  OneMinusDstColorFactor,
  OrthographicCamera,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';

const vertexShader = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;
const LEVELS = 6;

/**
 * The soft light around everything that shines. What shines is drawn at half size, made smaller five times and larger again;
 * on the way back every size adds its own light. The result has no steps, however wide it is.
 */
export class Glow {
  private readonly levels = Array.from({ length: LEVELS }, (_, i) => new WebGLRenderTarget(4, 4, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: i === 0 }));
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly down = this.pass(
    /* glsl */ `
      vec4 c = texture2D(map, vUv) * 4.;
      c += texture2D(map, vUv + h) + texture2D(map, vUv - h) + texture2D(map, vUv + vec2(h.x, -h.y)) + texture2D(map, vUv + vec2(-h.x, h.y));
      gl_FragColor = c / 8.;`,
    false,
  );
  private readonly up = this.pass(
    /* glsl */ `
      vec4 c = texture2D(map, vUv + vec2(-h.x * 2., 0.)) + texture2D(map, vUv + vec2(h.x * 2., 0.)) + texture2D(map, vUv + vec2(0., h.y * 2.)) + texture2D(map, vUv + vec2(0., -h.y * 2.));
      c += (texture2D(map, vUv + h) + texture2D(map, vUv - h) + texture2D(map, vUv + vec2(h.x, -h.y)) + texture2D(map, vUv + vec2(-h.x, h.y))) * 2.;
      gl_FragColor = c / 12. * strength;`,
    true,
  );
  private readonly lay = this.pass(
    /* glsl */ `
      vec3 c = texture2D(map, vUv).rgb * strength;
      float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5;
      gl_FragColor = vec4(pow(c, vec3(1. / 2.2)) * .8 + grain * step(.0002, c.r + c.g + c.b) / 255., 1.);`,
    true,
  );

  constructor(private readonly renderer: WebGLRenderer) {
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.down);
    this.quad.frustumCulled = false;
    // Light over light: what is bright already does not get brighter than white.
    Object.assign(this.lay, { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneMinusDstColorFactor, blendDst: OneFactor });
  }

  private pass(body: string, add: boolean) {
    return new ShaderMaterial({
      vertexShader,
      fragmentShader: `uniform sampler2D map; uniform vec2 h; uniform float strength; varying vec2 vUv; void main() { ${body} }`,
      uniforms: { map: { value: null }, h: { value: new Vector2() }, strength: { value: 1 } },
      depthTest: false,
      depthWrite: false,
      blending: add ? AdditiveBlending : NoBlending,
      transparent: add,
    });
  }

  resize(width: number, height: number) {
    this.levels.forEach((l, i) => l.setSize(Math.max(2, Math.round(width / 2 ** (i + 1))), Math.max(2, Math.round(height / 2 ** (i + 1)))));
  }

  private run(pass: ShaderMaterial, from: WebGLRenderTarget, to: WebGLRenderTarget | null, texel: { width: number; height: number }, strength = 1) {
    const u = pass.uniforms;
    u.map.value = from.texture;
    u.h.value.set(0.5 / texel.width, 0.5 / texel.height);
    u.strength.value = strength;
    this.quad.material = pass;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.quad, this.camera);
  }

  /** Draws what shines with `draw` and spreads it. */
  gather(draw: () => void) {
    const r = this.renderer;
    const l = this.levels;
    r.setRenderTarget(l[0]);
    r.clear();
    draw();
    for (let i = 1; i < LEVELS; i++) this.run(this.down, l[i - 1], l[i], l[i]);
    for (let i = LEVELS - 1; i > 1; i--) this.run(this.up, l[i], l[i - 1], l[i], 0.92);
    r.setRenderTarget(null);
  }

  /** Lays the light over the finished picture. */
  add(strength: number) {
    if (strength < 0.004) return;
    this.run(this.lay, this.levels[1], null, this.levels[1], strength * 0.34);
  }
}
