import { DoubleSide, InstancedBufferAttribute, InstancedMesh, Matrix4, PlaneGeometry, Quaternion, ShaderMaterial, Vector3, type Texture } from 'three';
import { DARK } from './shapes';
import row from './works.json';
import { clamp } from './motion';

const UP = new Vector3(0, 1, 0);
/** The middle of the row above the floor. */
const HIGH = 2.36;
/** Room for the soft edge around a picture. */
const ROOM = 0.16;

const vertexShader = /* glsl */ `
  attribute vec4 place; attribute vec2 size; attribute float lit;
  varying vec4 vRect; varying vec2 vPoint; varying vec2 vSize; varying float vLit;
  void main() {
    vRect = place; vSize = size; vLit = lit; vPoint = position.xy * (size + ${(ROOM * 2).toFixed(2)});
    gl_Position = lit > .001 ? projectionMatrix * modelViewMatrix * instanceMatrix * vec4(vPoint, 0., 1.) : vec4(2., 2., 2., 1.);
  }`;

const fragmentShader = /* glsl */ `
  uniform sampler2D map; uniform float blur; varying vec4 vRect; varying vec2 vPoint; varying vec2 vSize; varying float vLit;
  void main() {
    // Behind the phone, a lens lets the pictures go soft: sixteen looks around the point instead of one.
    float r = .05; vec2 q = abs(vPoint) - vSize * .5 + r; float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
    float soft = blur * .9 + fwidth(d) * .7; float a = smoothstep(soft, -soft, d);
    if (a < .004) discard;
    vec2 at = vPoint / vSize + .5; vec3 c = vec3(0.);
    for (int i = 0; i < 16; i++) {
      float turn = float(i) * 2.39996; float far = sqrt((float(i) + .5) / 16.);
      vec2 p = clamp(at + vec2(cos(turn), sin(turn)) * far * blur / vSize, vec2(.004), vec2(.996));
      c += texture2D(map, vRect.xy + vRect.zw * vec2(p.x, 1. - p.y), .6).rgb;
    }
    // The light comes from above; what it does not reach has the colour of the dark.
    gl_FragColor = vec4(mix(${DARK}, c / 16. * mix(.58, 1.06, at.y), vLit), a);
    #include <colorspace_fragment>
  }`;

/** One row of works around the phone, far behind it. Only what hangs at the back is seen; the light falls off to both sides. */
export class Works {
  readonly mesh: InstancedMesh<PlaneGeometry, ShaderMaterial>;
  private readonly lit: InstancedBufferAttribute;
  private readonly matrix = new Matrix4();
  private readonly turn = new Quaternion();
  private readonly where = new Vector3();
  private readonly one = new Vector3(1, 1, 1);

  constructor(map: Texture) {
    const g = new PlaneGeometry(1, 1);
    const n = row.list.length;
    const place = new Float32Array(n * 4);
    const size = new Float32Array(n * 2);
    row.list.forEach((w, i) => {
      place.set(w.uv, i * 4);
      size.set([row.height * w.ratio, row.height], i * 2);
    });
    g.setAttribute('place', new InstancedBufferAttribute(place, 4));
    g.setAttribute('size', new InstancedBufferAttribute(size, 2));
    g.setAttribute('lit', (this.lit = new InstancedBufferAttribute(new Float32Array(n), 1)));
    const material = new ShaderMaterial({ vertexShader, fragmentShader, side: DoubleSide, transparent: true, depthWrite: false, uniforms: { map: { value: map }, blur: { value: 0.02 } } });
    this.mesh = new InstancedMesh(g, material, n);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  /**
   * @param turn how far the row has gone round, in degrees
   * @param light 0…1
   * @param reach how far the light reaches to both sides, in degrees
   */
  place(turn: number, light: number, reach: number) {
    this.mesh.visible = light > 0.001;
    if (!this.mesh.visible) return;
    row.list.forEach((w, i) => {
      const a = ((((w.angle + turn) % 360) + 360) % 360) - 180;
      const rad = ((a + 180) * Math.PI) / 180;
      this.turn.setFromAxisAngle(UP, rad + Math.PI);
      this.where.set(row.radius * Math.sin(rad), HIGH, row.radius * Math.cos(rad));
      this.mesh.setMatrixAt(i, this.matrix.compose(this.where, this.turn, this.one));
      this.lit.setX(i, light * Math.exp(-((a / reach) ** 2)) * clamp((80 - Math.abs(a)) / 12));
    });
    this.mesh.instanceMatrix.needsUpdate = this.lit.needsUpdate = true;
  }
}
