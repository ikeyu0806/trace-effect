import * as THREE from 'three';
import { dice } from '../space/dice';
import { joined, tinted } from '../space/matter';

const VERTEX = /* glsl */ `
attribute vec3 tint;
varying vec3 vTint; varying vec3 vPlace; varying vec3 vN; varying vec3 vSelf;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vPlace = w.xyz; vTint = tint; vSelf = position;
  vN = mat3(modelMatrix) * normal;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

/** 眠っている間は色の無い輪。芯の光に近い面だけが暖かく照らされ、起きると淡い虹が戻る。 */
const FRAGMENT = /* glsl */ `
uniform vec3 core; uniform float lit; uniform float flash; uniform float wake; uniform float heat; uniform float time; uniform float fade;
varying vec3 vTint; varying vec3 vPlace; varying vec3 vN; varying vec3 vSelf;
float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  if (fade < 0.999 && hash12(floor(gl_FragCoord.xy)) > fade) discard;
  vec3 v = normalize(cameraPosition - vPlace);
  vec3 n = normalize(vN);
  if (dot(n, v) < 0.0) n = -n;
  float facing = clamp(dot(n, v), 0.0, 1.0);
  float top = 0.5 + 0.5 * dot(n, normalize(vec3(-0.35, 0.80, 0.50)));
  float r = length(vSelf.xz);
  vec3 color = vTint * (0.10 + 0.95 * top * top);
  color += vTint * vec3(0.35, 0.50, 0.95) * pow(1.0 - facing, 3.0) * 0.9;
  vec3 to = core - vPlace;
  float reach = exp(-length(to) * 0.11);
  color += vec3(1.5, 0.86, 0.42) * vTint * reach * max(dot(n, normalize(to)), 0.0) * (0.5 + lit * 3.2);
  // 傷むほど、輪の溝から光がにじむ。
  float groove = pow(0.5 + 0.5 * sin(r * 7.0), 12.0);
  color += vec3(1.3, 0.62, 0.30) * groove * heat * 0.55;
  vec3 iris = 0.55 + 0.45 * cos(6.28318 * (r * 0.075 - time * 0.10 + facing * 0.4 + vec3(0.0, 0.33, 0.67)));
  color = mix(color, iris * (0.35 + 0.9 * top) * (0.55 + 0.6 * vTint.b) + vec3(1.0, 0.9, 1.1) * groove * 0.5, wake);
  gl_FragColor = vec4(mix(color, vec3(1.5, 1.3, 1.2), flash), 1.0);
}`;

interface Layer {
  mesh: THREE.Object3D;
  y: number;
  /** 真ん中から数えた段。開くとき、遠い段ほど大きく離れる。 */
  rank: number;
  spin: number;
  radius: number;
}

interface Arc {
  pivot: THREE.Object3D;
  spin: number;
  tilt: THREE.Euler;
}

/** 輪の広さ。糸巻きのように、広い輪と狭い輪が不ぞろいに積み重なる。丸い球にはしない。 */
const WIDTHS = [2.2, 3.6, 5.2, 8.6, 6.0, 4.4, 7.6, 10.4, 5.4, 4.6, 6.8, 9.2, 11.2, 6.2, 4.2, 7.0, 4.6, 2.8];
const MIDDLE = 8.5;
const CENTER = new THREE.Vector3(0, 6, -50);
const LEAN = new THREE.Euler(0.24, 0, -0.5);

const cold = new THREE.Color(0xe0d2ec);
const dark = new THREE.Color(0x33264e);

function ringPiece(radius: number, inner: number, from: number, sweep: number, thick: number, k: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, radius, from, from + sweep, false);
  shape.absarc(0, 0, inner, from + sweep, from, true);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: true, bevelSize: 0.13, bevelThickness: 0.13, bevelSegments: 2, curveSegments: Math.ceil(sweep * 14) });
  geometry.translate(0, 0, -thick / 2).rotateX(-Math.PI / 2);
  return tinted(geometry, (p, n) => {
    const line = 0.5 + 0.5 * Math.sin((Math.hypot(p.x, p.z) / radius) * 46);
    return [dark.clone().lerp(cold, (0.22 + 0.6 * k) * (Math.abs(n.y) > 0.6 ? 0.35 + 0.65 * line : 0.85)), 0];
  });
}

/** ボス「環の眠り」。惑星の眠りが、外した輪を何枚も着込んで固まったもの。すき間が開くと、芯の光がもれる。 */
export class RingModel {
  readonly root = new THREE.Group();
  /** 芯の光の中心。弱点の位置。 */
  readonly core = CENTER.clone();
  readonly coreRadius = 3.3;
  readonly center = CENTER.clone();
  readonly shellRadius = 9.5;
  readonly uniforms = {
    core: { value: this.core }, lit: { value: 0 }, flash: { value: 0 }, wake: { value: 0 }, heat: { value: 0 }, time: { value: 0 }, fade: { value: 1 },
  };
  private readonly layers: Layer[] = [];
  private readonly arcs: Arc[] = [];
  private readonly column: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly halo: THREE.Sprite;

  constructor(glow: THREE.Texture) {
    const random = dice(41);
    const material = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.DoubleSide });
    let y = 0;
    WIDTHS.forEach((radius, index) => {
      const thick = 0.62 + random() * 0.5;
      const pieces = 3 + Math.floor(random() * 3);
      const parts: THREE.BufferGeometry[] = [];
      let from = random() * 6.28;
      for (let piece = 0; piece < pieces; piece += 1) {
        const sweep = (Math.PI * 2) / pieces - 0.08 - random() * 0.14;
        const middle = from + sweep / 2;
        const out = random() * 0.35;
        parts.push(ringPiece(radius, radius * 0.52, from, sweep, thick, index / (WIDTHS.length - 1)).translate(Math.cos(middle) * out, 0, -Math.sin(middle) * out));
        from += sweep + 0.08 + random() * 0.1;
      }
      y += thick * 0.5 + 0.2;
      const mesh = new THREE.Mesh(joined(parts), material);
      this.layers.push({ mesh, y, rank: index - MIDDLE, spin: (index % 2 ? 1 : -1) * (0.10 + random() * 0.16), radius });
      this.root.add(mesh);
      y += thick * 0.5;
    });
    for (const layer of this.layers) layer.y -= y / 2;
    // 振り払うための、外れた輪。腕や脚に見えないよう、体につながず、まわりを回る。
    for (const [radius, tilt, lean, from, sweep] of [[15.5, 0.2, 0.16, 2.5, 2], [18, -0.14, -0.22, 5.4, 1.6], [13.6, 0.42, -0.1, 0.1, 1.3]] as const) {
      const pivot = new THREE.Group();
      pivot.add(new THREE.Mesh(ringPiece(radius, radius - 1.9, from, sweep, 0.34, 0.9), material));
      this.arcs.push({ pivot, spin: 0.34 + this.arcs.length * 0.09, tilt: new THREE.Euler(tilt, 0, lean) });
      this.root.add(pivot);
    }
    // 芯を縦に貫く光。丸い玉にはせず、細い柱のまま、開いたすき間からだけ見せる。
    this.column = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 1, 32, 1, true),
      new THREE.ShaderMaterial({
        uniforms: { power: { value: 0 }, time: this.uniforms.time, fade: { value: 1 } },
        vertexShader: 'varying vec2 vU; varying vec3 vN; varying vec3 vV; void main() { vU = uv; vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -p.xyz; gl_Position = projectionMatrix * p; }',
        fragmentShader: `uniform float power; uniform float time; uniform float fade; varying vec2 vU; varying vec3 vN; varying vec3 vV;
          void main() {
            float face = abs(dot(normalize(vN), normalize(vV)));
            float run = 0.75 + 0.25 * sin(vU.y * 40.0 - time * 5.0) * sin(vU.y * 23.0 + time * 3.0);
            vec3 color = mix(vec3(1.5, 0.62, 0.25), vec3(2.2, 1.75, 1.15), face * face);
            gl_FragColor = vec4(fade * color * run * (0.25 + power) * smoothstep(0.0, 0.12, vU.y) * smoothstep(1.0, 0.88, vU.y), 1.0);
          }`,
        side: THREE.DoubleSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    this.root.add(this.column);
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: new THREE.Color(0.5, 0.3, 0.13), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.root.add(this.halo);
    this.root.rotation.copy(LEAN);
    this.root.position.copy(CENTER);
    this.visible = false;
  }

  get visible(): boolean {
    return this.root.visible;
  }

  set visible(value: boolean) {
    this.root.visible = value;
  }

  /**
   * gatherは散らばった輪が集まる進み、openはすき間の開き、shedは外れた輪が離れた数、releaseは輪がほどけて広がる進み。
   */
  pose(elapsed: number, { gather, open, shed, release, sway }: { gather: number; open: number; shed: number; release: number; sway: number }): void {
    this.uniforms.time.value = elapsed;
    this.root.position.set(CENTER.x + Math.sin(elapsed * 0.42) * 3.2 * sway, CENTER.y + Math.sin(elapsed * 0.63) * 1.1 * sway, CENTER.z);
    this.core.copy(this.root.position);
    this.center.copy(this.root.position);
    this.root.rotation.set(LEAN.x * (1 - release), 0, (LEAN.z + Math.sin(elapsed * 0.5) * 0.09 * sway) * (1 - release));
    const loose = 1 - gather;
    for (const { mesh, y, rank, spin, radius } of this.layers) {
      const side = Math.sign(rank);
      const far = Math.abs(rank) / MIDDLE;
      const gap = open * (2.3 + 2.2 * far) + release * (1 + 5 * far);
      mesh.position.set(Math.sin(rank * 2.4) * loose * 26, y + side * gap + loose * (rank * 1.6 + 7 * Math.cos(rank * 1.7)), Math.cos(rank * 2.4) * loose * 20);
      const grow = 1 + release * (1.1 + ((radius * 7) % 3)) + loose * 0.5;
      mesh.scale.set(grow, 1 - release * 0.55, grow);
      mesh.rotation.set(loose * Math.sin(rank) * 1.4, elapsed * spin * (1 + open * 0.8 + release * 3.5), loose * Math.cos(rank) * 1.4);
    }
    this.arcs.forEach(({ pivot, spin, tilt }, index) => {
      const away = THREE.MathUtils.clamp(shed - index, 0, 1);
      const reach = 1 + away * 2.4 + release + loose;
      pivot.rotation.set(tilt.x + away * 0.5, elapsed * spin * (index % 2 ? -1 : 1), tilt.z - away * 0.4);
      pivot.scale.setScalar(reach);
      pivot.visible = away < 0.98;
    });
  }

  /** 芯の光の強さ。pulseは拍、hurtは当たった瞬間。 */
  light(power: number, pulse: number, hurt: number, release = 0): void {
    this.uniforms.lit.value = power;
    this.column.material.uniforms.power.value = power * (1.15 + pulse * 0.3) + hurt * 1.6;
    // ほどけるとき、柱は上下へ伸びながら薄れて消える。
    this.column.material.uniforms.fade.value = Math.max(0, 1 - release * 1.5) ** 2;
    const wide = 1.15 + power * 0.35 + hurt * 0.3;
    this.column.scale.set(wide, 17 + release * 30, wide);
    this.halo.scale.set(8 + power * 9 + release * 16, 17 + power * 11 + release * 30, 1);
    (this.halo.material as THREE.SpriteMaterial).opacity = Math.min(1, 0.12 + power * 0.6 + hurt * 0.3);
  }
}
