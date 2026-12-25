import { Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, ShaderMaterial, Vector3, type Material, type Texture } from 'three';
import cells from './gallery.json';
import { DARK, plate, slab } from './shapes';

export const PAD = { width: 5.5, height: 4.125, edge: 0.125 };
export const CORNER = 0.056;
const [fx, fy, fw, fh] = cells[0].at;
/** Where the first work, the portrait, hangs on the screen: its middle and its height, from the middle of the iPad. */
export const FIRST = { x: (fx + fw / 2 - 0.5) * PAD.width, y: (0.5 - fy - fh / 2) * PAD.height, height: fh * PAD.height };
/** How far the works hang from the first one, 0…1: the light goes from it to the others. */
const FAR = cells.map(({ at: [x, y, w, h] }) => Math.hypot((x + w / 2 - 0.5) * PAD.width - FIRST.x, (0.5 - y - h / 2) * PAD.height - FIRST.y));
const MOST = Math.max(...FAR);

const vertexShader = /* glsl */ `
  attribute vec4 rect; attribute vec2 size; attribute vec2 state; varying vec2 vUv; varying vec4 vRect; varying vec2 vPoint; varying vec2 vSize; varying vec2 vState;
  void main() { vUv = uv; vRect = rect; vSize = size; vPoint = position.xy * size; vState = state; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(vPoint, 0., 1.); }`;
const fragmentShader = /* glsl */ `
  uniform sampler2D map; varying vec2 vUv; varying vec4 vRect; varying vec2 vPoint; varying vec2 vSize; varying vec2 vState;
  void main() {
    float r = ${CORNER}; vec2 q = abs(vPoint) - vSize * .5 + r; float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; float a = clamp(.5 - d / fwidth(d), 0., 1.) * vState.y;
    if (a < .003) discard;
    // Without light a work has the colour of the dark, so that no black frame waits for it.
    gl_FragColor = vec4(mix(${DARK}, texture2D(map, vRect.xy + vRect.zw * vec2(vUv.x, 1. - vUv.y), -.4).rgb, vState.x), a);
    #include <colorspace_fragment>
  }`;

/** The gallery on an iPad. At first only its works are there, in the dark; the light goes from one to the next, then the iPad around them comes up. */
export class Pad {
  readonly group = new Group();
  private readonly screen: MeshBasicMaterial;
  private readonly body = new Group();
  private readonly loose: InstancedBufferAttribute;
  private readonly placed: InstancedBufferAttribute;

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

    const n = cells.length;
    const m = new Matrix4();
    const make = (map: Texture, rect: (i: number) => number[], end: (i: number) => number, z: number, order: number) => {
      const g = new PlaneGeometry(1, 1);
      const rects = new Float32Array(n * 4);
      const sizes = new Float32Array(n * 2);
      const state = new InstancedBufferAttribute(new Float32Array(n * 2), 2);
      const mesh = new InstancedMesh(g, new ShaderMaterial({ vertexShader, fragmentShader, transparent: true, depthWrite: false, uniforms: { map: { value: map } } }), n);
      cells.forEach(({ at: [x, y, cw] }, i) => {
        rects.set(rect(i), i * 4);
        sizes.set([cw * w, (end(i) - y) * h], i * 2);
        mesh.setMatrixAt(i, m.makeTranslation((x + cw / 2 - 0.5) * w, (0.5 - (y + end(i)) / 2) * h, z));
      });
      g.setAttribute('rect', new InstancedBufferAttribute(rects, 4));
      g.setAttribute('size', new InstancedBufferAttribute(sizes, 2));
      g.setAttribute('state', state);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      this.group.add(mesh);
      return state;
    };
    // The works in full, and as the app shows them: the last row goes on behind the dock.
    this.loose = make(maps.cards, (i) => cells[i].uv, (i) => cells[i].at[1] + cells[i].at[3], 0.0085, 8);
    this.placed = make(maps.full, (i) => [cells[i].at[0], cells[i].at[1], cells[i].at[2], cells[i].end - cells[i].at[1]], (i) => cells[i].end, 0.0088, 9);
  }

  /**
   * @param works 0…1 the light goes from the portrait to the other works
   * @param light of the iPad and of what its screen shows around the works
   * @param first 1 the portrait hangs here itself, 0 its place is still taken
   */
  update(v: { works: number; light: number; first: number }, light: number) {
    this.group.visible = (v.works > 0.001 || v.light > 0.001) && light > 0.001;
    if (!this.group.visible) return;
    this.screen.color.setScalar(v.light * light);
    this.body.visible = v.light > 0.004;
    cells.forEach((_, i) => {
      const t = Math.min(1, Math.max(0, (v.works - (FAR[i] / MOST) * 0.62) / 0.38));
      const lit = t * t * (3 - 2 * t) * light;
      this.loose.setXY(i, lit, i === 0 ? 0 : t > 0 ? 1 : 0);
      this.placed.setXY(i, lit, i === 0 ? v.first : v.light);
    });
    this.loose.needsUpdate = this.placed.needsUpdate = true;
  }

  /** Where the portrait hangs, in the world. */
  first(out: Matrix4) {
    this.group.updateMatrixWorld(true);
    return out.makeTranslation(new Vector3(FIRST.x, FIRST.y, 0.0095)).premultiply(this.group.matrixWorld).scale(new Vector3(FIRST.height, FIRST.height, 1));
  }
}
