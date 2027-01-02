import * as THREE from 'three';
import type { JourneyLook } from '../journey';
import { placePetals, Scenery, type PetalRow } from '../scenery';
import type { PaintWorld } from '../shapeKit';
import { NOISE_GLSL } from './glsl';

/** つぼみの底に溜まった露の水面。 */
export const WATER_Y = -5.6;
/** つぼみの口から差す光の向き。自機と飛来物の縁を照らす。 */
export const LIGHT_DIRECTION = new THREE.Vector3(0.42, 0.3, -0.86).normalize();

/**
 * 自機を囲む花びら。口の光から測った向き（度）、距離、半幅、高さ、閉じているときに内へかぶさる量。
 * 口に近い花びらほど低く、先の丸みが画面に収まる。脇と奥は高く、頭の上まで包む。
 */
const PETALS: readonly PetalRow[] = [
  // いちばん外の包み。光の前の二枚だけ低く、先の間から空がのぞく。
  ...Array.from({ length: 10 }, (_, index) => index === 0 || index === 9
    ? [index ? -21 : 21, 980, 318, 340, 0.12] as const
    : [18 + index * 36, 1010, 370, 430 + (index % 3) * 40, 0.4] as const),
  // 光を受ける、いちばん奥の低い二枚。
  [-6, 930, 92, 84, 0.05], [7, 900, 84, 64, 0.05],
  // 奥の重なり。
  [-40, 690, 150, 220, 0.3], [36, 720, 145, 200, 0.3], [-66, 660, 190, 250, 0.34], [64, 680, 190, 240, 0.34], [100, 660, 210, 260, 0.34], [-102, 660, 210, 260, 0.34], [140, 660, 210, 260, 0.34], [180, 660, 210, 260, 0.34], [-140, 660, 210, 260, 0.34],
  // 中ほど。先の丸みと反りが見える。
  [-21, 560, 64, 104, 0.10], [18, 585, 58, 92, 0.10], [-34, 450, 76, 126, 0.16], [30, 470, 68, 112, 0.16],
  // 手前。画面の両脇を縁どる。
  [-52, 300, 74, 122, 0.24], [41, 310, 58, 100, 0.24], [-82, 260, 90, 120, 0.3], [76, 260, 90, 120, 0.3], [150, 260, 100, 120, 0.3], [-150, 260, 100, 120, 0.3],
];
const MAX_BODIES = 14;
const FLOATING = 16;
/** 水面の映りこみの解像度。揺らしてぼかすので、画面より粗くてよい。 */
const REFLECTION_SCALE = 0.4;

export interface WaterBody {
  position: THREE.Vector3;
  radius: number;
}

const COMMON = /* glsl */ `
uniform float time;
uniform vec3 mouth;
uniform vec3 thin;
uniform vec3 flesh;
uniform vec3 shade;
uniform vec3 water;
uniform vec3 glow;
uniform vec3 sky;
uniform float open;
uniform float pulse;
vec3 pearl(float t) { return 0.5 + 0.5 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.62))); }
`;

/** 花びらの形。tは左右-1〜1、sは付け根0〜先1。petalは向き、距離、ゆらぎの種。sizeは半幅、高さ、かぶさり。 */
const PETAL_SHAPE = /* glsl */ `
float petalWidth(float s) {
  // 細い付け根から中ほどへふくらみ、先はやわらかくとがる。
  float end = max(0.0, (s - 0.36) / 0.64);
  return (0.66 + 0.34 * sin(min(s / 0.36, 1.0) * 1.5708)) * pow(max(1.0 - pow(end, 1.45), 0.0), 0.98);
}
vec3 petalPoint(float t, float s, vec3 petal, vec3 size) {
  // 口に近い花びらほど、先に大きく脇へ退く。
  float away = mod(petal.x + 3.14159, 6.28318) - 3.14159;
  float part = smoothstep(0.0, 0.4, open) * 0.06 + smoothstep(0.34, 1.0, open) * 0.10;
  // 光の真下の低い花びらは動かない。
  part *= smoothstep(0.14, 0.26, abs(away));
  float angle = atan(mouth.x, -mouth.z) + petal.x + sign(away) * part * exp(-abs(away) * 1.1);
  vec3 outward = vec3(sin(angle), 0.0, -cos(angle));
  vec3 across = vec3(cos(angle), 0.0, sin(angle));
  float peel = smoothstep(0.30, 1.0, open);
  // 閉じているときは内へかぶさり、満開では外へ反って寝る。
  float lean = mix(-size.z - 0.03 * sin(petal.z), 0.52, peel);
  float rise = mix(1.0, 0.9, peel);
  vec2 belly = vec2(mix(0.20, 0.02, peel), 0.52);
  vec2 spine = 2.0 * s * (1.0 - s) * belly + s * s * vec2(lean, rise);
  float curl = pow(s, 7.0);
  spine += curl * vec2(0.15, -0.03);
  // 匙のようなくぼみ。縁だけは薄く外へ返り、ゆるく波打つ。
  float bend = t * petalWidth(s);
  float cup = mix(0.52, 0.34, peel);
  float lip = pow(abs(t), 5.0);
  float wave = 0.035 * t * t * sin(s * 8.0 + petal.z * 3.0 + t * 1.5 + time * 0.15);
  float inward = cup * bend * bend - (0.16 * lip * petalWidth(s) + wave);
  return vec3(0.0, ${(WATER_Y - 3).toFixed(1)}, 0.0) + outward * (petal.y + spine.x * size.y - inward * size.x)
    + vec3(0.0, spine.y * size.y, 0.0) + across * (bend * size.x + size.x * 0.10 * sin(petal.z * 2.0) * s * s);
}
`;

const PETAL_VERTEX = /* glsl */ `
attribute vec3 petal;
attribute vec3 size;
varying float vAcross;
varying float vAlong;
varying vec3 vPetal;
varying vec3 vWorld;
varying vec3 vNormalWorld;
varying vec3 vEdge;
${COMMON}
${PETAL_SHAPE}
void main() {
  float t = uv.x * 2.0 - 1.0;
  // 先の丸みが角張らないよう、格子を先へ寄せる。
  float s = min(1.0 - pow(1.0 - uv.y, 2.0), 0.9985);
  vec3 p = petalPoint(t, s, petal, size);
  vec3 dt = petalPoint(t + 0.01, s, petal, size) - petalPoint(t - 0.01, s, petal, size);
  vec3 ds = petalPoint(t, min(s + 0.002, 0.9995), petal, size) - petalPoint(t, max(s - 0.004, 0.0), petal, size);
  vNormalWorld = normalize(cross(ds, dt) + 1e-5);
  vEdge = normalize(dt + 1e-5);
  vAcross = t;
  vAlong = s;
  vPetal = petal;
  vWorld = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

const PETAL_FRAGMENT = /* glsl */ `
uniform float mirrored;
varying float vAcross;
varying float vAlong;
varying vec3 vPetal;
varying vec3 vWorld;
varying vec3 vNormalWorld;
varying vec3 vEdge;
${COMMON}
void main() {
  if (mirrored > 0.5 && vWorld.y < ${WATER_Y.toFixed(2)}) discard;
  vec3 view = normalize(cameraPosition - vWorld);
  vec3 n = normalize(vNormalWorld);
  if (dot(n, view) < 0.0) n = -n;
  float facing = clamp(dot(n, view), 0.0, 1.0);
  float edge = 1.0 - abs(vAcross);
  vec3 toMouth = normalize(mouth - vWorld);
  // 光の見える向きに近い花びらほど、逆光で透ける。
  float toward = clamp(dot(-view, normalize(mouth - cameraPosition)), 0.0, 1.0);
  float back = exp((toward - 1.0) * 7.0);
  float wrap = 0.5 + 0.5 * dot(n, toMouth);
  float above = vWorld.y - (${WATER_Y.toFixed(2)});
  // 肉の厚み。中央の付け根ほど厚く、縁と先ほど薄い。
  float thickness = (0.30 + 0.80 * pow(clamp(edge, 0.0, 1.0), 0.7)) * (1.35 - 1.10 * vAlong);
  float through = exp(-thickness * 1.9);

  // 付け根の影から先の明るさへ、ゆっくり移る。くぼみの中は沈み、張った所が光を受ける。
  // 左右へ回りこむ丸みの陰影。光から遠い脇ほど沈む。
  float turn = dot(normalize(vEdge), toMouth) * vAcross;
  float round_ = 0.5 + 0.5 * clamp(turn * 1.1 + 0.55 * sqrt(max(0.0, 1.0 - vAcross * vAcross)) - 0.15, -1.0, 1.0);
  float body = 0.42 * vAlong * vAlong + 0.30 * wrap * wrap + 0.62 * round_ * round_ - 0.06;
  vec3 color = mix(shade * 0.62, flesh, clamp(body, 0.0, 1.0));
  color = mix(color, thin * 0.92, through * (0.35 + 0.65 * back));
  // 光を背にした花びらほど、上半分が内側から灯る。
  color += mix(thin, glow, 0.5) * back * (0.10 + 0.30 * through) * smoothstep(0.1, 0.8, vAlong) * (1.0 + 0.25 * pulse);
  // 脈は、光の透ける薄い所にだけ、先へ集まるように淡く出る。
  float vein = pow(0.5 + 0.5 * cos(vAcross * 30.0 + 2.0 * sin(vAlong * 2.0 + vPetal.z)), 5.0);
  color *= 1.0 - 0.10 * vein * smoothstep(0.08, 0.4, through) * smoothstep(0.03, 0.2, edge);
  // 自機と同じ真珠の膜。面の向きで薄い虹が動く。
  vec3 film = pearl(facing * 0.8 + vAlong * 1.1 + vPetal.z * 0.15);
  color = mix(color, color * (0.50 + 1.0 * film), 0.28);
  color += film * thin * 0.20 * pow(1.0 - facing, 2.5);
  // 縁の厚み。丸い縁が光を拾い、そのすぐ内側がわずかに沈む。
  float rim = min(edge, (1.0 - vAlong) * 2.2);
  float soft = fwidth(rim);
  color *= 1.0 - 0.16 * smoothstep(0.02, 0.05, rim) * smoothstep(0.20, 0.06, rim);
  // 光の側の縁だけが強く光り、反対側は肉の色のまま回りこむ。均一な白い線は切り紙に見える。
  float lit = smoothstep(-0.25, 0.85, dot(normalize(vAcross * vEdge + vec3(0.0, 0.25, 0.0)), toMouth));
  float uneven = 0.55 + 0.45 * sin(vAlong * 9.0 + vPetal.z * 2.0 + sign(vAcross));
  color += thin * 0.16 * smoothstep(0.20, 0.0, rim) * (0.25 + 0.75 * lit);
  color += (thin * 0.34 + glow * 0.14) * smoothstep(0.030 + soft, 0.004, rim) * lit * uneven * (0.35 + 0.65 * back);
  // 水際は影がたまる。
  float foot = above / vPetal.y;
  color *= 0.34 + 0.66 * smoothstep(0.0, 0.13, foot);
  // 水面の照り返しが、足もとで揺れる。
  color += thin * 0.10 * exp(-foot * 46.0) * (0.6 + 0.4 * sin(vWorld.x * 0.09 + vWorld.z * 0.07 + time * 0.8));
  // 奥の花びらほど光の靄に包まれ、手前との重なりが分かれる。
  float haze = 1.0 - exp(-vPetal.y * 0.00062);
  color = mix(color, mix(flesh, thin, 0.55) * 0.78, haze * (0.45 + 0.45 * back));
  gl_FragColor = vec4(color, 1.0);
}
`;

const SKY_VERTEX = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

/** つぼみの外。花びらのすき間と、満開のあとに見える明け方の空。 */
const SKY_FRAGMENT = /* glsl */ `
varying vec3 vWorld;
${COMMON}
${NOISE_GLSL}
void main() {
  vec3 d = normalize(vWorld - cameraPosition);
  vec3 toMouth = normalize(mouth - cameraPosition);
  float h = max(d.y, 0.0);
  float g = length(d - toMouth);
  vec3 color = mix(mix(thin, glow, 0.35) * 0.62, sky * 0.6, smoothstep(0.0, 0.16, h));
  color = mix(color, mix(sky, shade, 0.7) * 0.7, smoothstep(0.14, 0.75, h));
  // 真珠雲。高い空で先に光る薄い膜。
  vec2 q = d.xz / (h + 0.14);
  float n = fbm(vec3(q.x * 0.5 + q.y * 0.15, q.y * 0.24, time * 0.01), 4);
  float veil = smoothstep(0.42, 0.72, n) * smoothstep(0.01, 0.10, h);
  color = mix(color, color * 0.82 + pearl(n * 2.4 + h * 2.0) * 0.24, veil * 0.55);
  color += glow * (exp(-g * 12.0) * (0.34 + 0.10 * pulse) + exp(-g * 3.0) * 0.14);
  float halo = exp(-pow((g - 0.24) * 70.0, 2.0));
  color += pearl(g * 9.0) * halo * 0.16 * smoothstep(0.3, 1.0, open);
  gl_FragColor = vec4(color * 0.92, 1.0);
}
`;

/** 露の水面。花びらを映し、手前ほど深い色に沈む。波の輪と二筋の灯が、速さと距離を教える。 */
const WATER_FRAGMENT = /* glsl */ `
uniform sampler2D reflection;
uniform vec2 resolution;
uniform float travel;
uniform vec4 bodies[${MAX_BODIES}];
uniform vec3 landing;
varying vec3 vWorld;
${COMMON}
${NOISE_GLSL}
void main() {
  vec3 ray = vWorld - cameraPosition;
  float range = length(ray);
  vec3 d = ray / range;
  vec2 p = vec2(vWorld.x, vWorld.z - travel);
  float calm = exp(-range * 0.008);
  vec2 swell = vec2(valueNoise(vec3(p * 0.16, time * 0.2)), valueNoise(vec3(p * 0.16 + 19.0, time * 0.2))) - 0.5;
  vec2 fine = vec2(valueNoise(vec3(p.x * 0.9, p.y * 0.42, time * 0.4)), valueNoise(vec3(p.y * 0.42 + 7.0, p.x * 0.9, time * 0.4))) - 0.5;
  vec2 bend = swell * (0.040 * calm + 0.003) + fine * 0.012 * calm;

  // 進む向きに並ぶ静かな波の輪。同じ間隔で近づくので、奥行きの目盛りになる。
  float ringAt = (length(vec2(vWorld.x, vWorld.z + 190.0)) - 190.0 - travel) / 22.0;
  float ringEdge = abs(fract(ringAt) - 0.5) * 22.0;
  float ringSoft = max(fwidth(ringAt) * 22.0, 0.10);
  float ring = smoothstep(ringSoft + 0.7, 0.0, ringEdge) * smoothstep(190.0, 60.0, range) * smoothstep(46.0, 10.0, abs(vWorld.x)) * min(1.0, 0.30 / ringSoft);
  // 通り道の正面では消し、越えてはいけない線に見せない。
  ring *= smoothstep(3.0, 13.0, abs(vWorld.x));

  // 動ける範囲の両脇を流れる、水の中の灯。
  vec2 lane = vec2(abs(vWorld.x) - 14.0, (fract(p.y / 22.0 + 0.5) - 0.5) * 22.0);
  float lamp = exp(-(lane.x * lane.x * 2.2 + lane.y * lane.y * 1.4)) + 0.18 * exp(-(lane.x * lane.x * 0.35 + lane.y * lane.y * 0.22));
  lamp *= smoothstep(190.0, 70.0, range);

  // 浮いている物の真下の影。高いほど広く淡い。輪郭の線は付けない。線があると穴や罠に見える。
  float dark = 0.0;
  if (vWorld.z > -170.0) {
    for (int i = 0; i < ${MAX_BODIES}; i++) {
      vec4 body = bodies[i];
      if (body.z <= 0.0) continue;
      float away = length((vWorld.xz - body.xy) * vec2(1.0, 0.8));
      float wide = body.z * (1.0 + body.w * 0.04);
      float firm = 1.0 / (1.0 + body.w * 0.16);
      dark = max(dark, smoothstep(wide * 1.45, 0.0, away) * firm);
    }
  }
  // 着水した自機から広がる輪。
  float spread = 0.0;
  if (landing.z > 0.0) {
    float away = length(vWorld.xz - landing.xy);
    float wave = sin(away * 0.9 - landing.z * 5.0);
    spread = smoothstep(0.80, 1.0, wave) * smoothstep(landing.z * 9.0, landing.z * 9.0 - 8.0, away) * exp(-away * 0.035) * exp(-landing.z * 0.10);
  }

  vec2 uv = gl_FragCoord.xy / resolution + bend;
  // 縮小した段を読んで、ぼかす。遠いほど鏡に近い。
  vec3 mirror = textureLod(reflection, uv, 1.1 + 1.7 * calm).rgb;
  float fresnel = pow(1.0 - clamp(-d.y, 0.0, 1.0), 3.0);
  // 銀白の自機と弾は手前の水を背にするので、手前ほど映りこみを弱めて暗く保つ。
  float near = smoothstep(14.0, 130.0, range);
  vec3 color = mix(water * (0.75 + 0.35 * swell.x), mirror, (0.16 + 0.74 * fresnel) * mix(0.48, 1.0, near));
  color *= 1.0 - 0.78 * dark;
  color += thin * ring * 0.075;
  color += (glow * 0.35 + thin * 0.4) * lamp * 0.30;
  color += glow * spread * 0.17;
  gl_FragColor = vec4(color, 1.0);
}
`;

/** つぼみの中の景色。立体の花びら、外の空、底の水面、水に浮く落ちた花びらを持つ。 */
export class BudBackdrop {
  readonly group = new THREE.Group();
  private readonly uniforms = {
    time: { value: 0 },
    mouth: { value: new THREE.Vector3(198, 110, -890) },
    thin: { value: new THREE.Color() },
    flesh: { value: new THREE.Color() },
    shade: { value: new THREE.Color() },
    water: { value: new THREE.Color() },
    glow: { value: new THREE.Color() },
    sky: { value: new THREE.Color() },
    open: { value: 0 },
    pulse: { value: 0 },
  };
  private readonly reflection = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  private readonly waterUniforms = {
    reflection: { value: this.reflection.texture },
    resolution: { value: new THREE.Vector2(1, 1) },
    travel: { value: 0 },
    bodies: { value: Array.from({ length: MAX_BODIES }, () => new THREE.Vector4()) },
    landing: { value: new THREE.Vector3() },
  };
  private readonly mirrored = { value: 0 };
  /** 花びらと空だけの場面。水面への映りこみと、環境mapに使う。 */
  private readonly distant = new THREE.Scene();
  private readonly petals = new THREE.InstancedBufferGeometry();
  private readonly scenery: Scenery;
  private place = '';
  private readonly mirrorCamera = new THREE.PerspectiveCamera();
  private readonly flip = new THREE.Matrix4().makeTranslation(0, WATER_Y * 2, 0).scale(new THREE.Vector3(1, -1, 1));
  private readonly skyMesh: THREE.Mesh;
  private readonly floating: THREE.InstancedMesh;
  /** 浮いている物から真下の影へ下りる露の糸。どの影がどの物のものかを結ぶ。 */
  private readonly threads = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0),
    new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 vUv; void main() { float side = 1.0 - abs(vUv.x * 2.0 - 1.0); gl_FragColor = vec4(vec3(0.86, 0.95, 1.0), side * 0.34 * pow(1.0 - vUv.y, 1.6)); }',
      transparent: true,
      depthWrite: false,
    }),
    MAX_BODIES,
  );
  private readonly floatingSpots: { x: number; z: number; turn: number; size: number }[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly rotation = new THREE.Quaternion();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);

  constructor(first: JourneyLook) {
    this.applyLook(first, 0);
    this.skyMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1900, 48, 24),
      new THREE.ShaderMaterial({ vertexShader: SKY_VERTEX, fragmentShader: SKY_FRAGMENT, uniforms: this.uniforms, side: THREE.DoubleSide, depthWrite: false, depthTest: false }),
    );
    this.skyMesh.renderOrder = -100;
    this.skyMesh.frustumCulled = false;
    const petals = this.createPetals();
    this.scenery = new Scenery(this.paintWorld, this.uniforms);
    this.distant.add(this.skyMesh, petals, this.scenery.mirror);
    this.setPlace(first);

    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(3600, 3600).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({ vertexShader: SKY_VERTEX, fragmentShader: WATER_FRAGMENT, uniforms: { ...this.uniforms, ...this.waterUniforms } }),
    );
    water.position.y = WATER_Y;
    water.renderOrder = -40;
    water.frustumCulled = false;
    this.floating = this.createFloating();
    // 映りこみ用の場面と同じmeshを、本番の場面にも置く。objectは親を一つしか持てないので、形と材質を分け合う別のmeshにする。
    const sky = new THREE.Mesh(this.skyMesh.geometry, this.skyMesh.material);
    const bud = new THREE.Mesh(petals.geometry, petals.material);
    sky.renderOrder = -100;
    bud.renderOrder = -60;
    sky.frustumCulled = bud.frustumCulled = false;
    this.group.add(sky, bud, water, this.floating, this.threads, this.scenery.group);
    this.threads.frustumCulled = false;
    this.mirrorCamera.matrixAutoUpdate = false;
    this.mirrorCamera.matrixWorldAutoUpdate = false;
  }

  private createPetals(): THREE.Mesh {
    const grid = new THREE.PlaneGeometry(1, 1, 24, 44);
    const geometry = this.petals;
    geometry.index = grid.index;
    geometry.setAttribute('position', grid.attributes.position);
    geometry.setAttribute('uv', grid.attributes.uv);
    geometry.setAttribute('petal', new THREE.InstancedBufferAttribute(new Float32Array(PETALS.length * 3), 3));
    geometry.setAttribute('size', new THREE.InstancedBufferAttribute(new Float32Array(PETALS.length * 3), 3));
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({ vertexShader: PETAL_VERTEX, fragmentShader: PETAL_FRAGMENT, uniforms: { ...this.uniforms, mirrored: this.mirrored }, side: THREE.DoubleSide }),
    );
    mesh.frustumCulled = false;
    return mesh;
  }

  /** 水に寝て流れる、落ちた花びら。動ける範囲の外だけに置き、当たらない景色だと分かるようにする。 */
  private createFloating(): THREE.InstancedMesh {
    const geometry = new THREE.PlaneGeometry(2, 2, 10, 14).rotateX(-Math.PI / 2);
    const position = geometry.attributes.position;
    for (let index = 0; index < position.count; index += 1) {
      const t = position.getX(index);
      const s = (position.getZ(index) + 1) / 2;
      const width = Math.pow(Math.sin(Math.PI * Math.min(1, 0.06 + 0.94 * Math.pow(s, 0.75))), 0.7);
      position.setXYZ(index, t * width * 0.62, 0.05 + 0.24 * t * t * width + 0.28 * Math.pow(Math.abs(s * 2 - 1), 2.5), position.getZ(index) * 1.15);
    }
    geometry.computeVertexNormals();
    const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ color: 0x2f6878, roughness: 0.9, side: THREE.DoubleSide }), FLOATING);
    mesh.frustumCulled = false;
    for (let index = 0; index < FLOATING; index += 1) this.floatingSpots.push(this.dropPetal(20 - (index / FLOATING) * 230));
    return mesh;
  }

  private dropPetal(z: number): { x: number; z: number; turn: number; size: number } {
    return { x: (Math.random() < 0.5 ? -1 : 1) * (17 + Math.random() * 30), z, turn: Math.random() * Math.PI * 2, size: 0.5 + Math.random() * 0.6 };
  }

  /** 場所に合わせて、遠くの花びらの立ち方と、近くに立つものを入れ替える。 */
  private setPlace(look: JourneyLook): void {
    if (this.place === look.id) return;
    this.place = look.id;
    const rows = placePetals(look.id, PETALS);
    const petal = this.petals.getAttribute('petal') as THREE.InstancedBufferAttribute;
    const size = this.petals.getAttribute('size') as THREE.InstancedBufferAttribute;
    rows.forEach(([bearing, distance, halfWidth, height, lean], index) => {
      petal.setXYZ(index, THREE.MathUtils.degToRad(bearing), distance, 1 + index * 2.3);
      size.setXYZ(index, halfWidth, height, lean);
    });
    petal.needsUpdate = size.needsUpdate = true;
    this.petals.instanceCount = rows.length;
    this.scenery.setPlace(look.id);
  }

  /** ボスなど、光源を使わずに描くものへ渡す共有の値。 */
  get paintWorld(): PaintWorld {
    return { time: this.uniforms.time, mirrored: this.mirrored };
  }

  /** 水面に映すものを足す。 */
  addReflected(object: THREE.Object3D): void {
    this.distant.add(object);
  }

  createEnvironmentScene(): THREE.Scene {
    return this.distant;
  }

  /** つぼみの口の位置。 */
  get mouth(): THREE.Vector3 {
    return this.uniforms.mouth.value;
  }

  /** 光の見える場所を、つぼみの口へ伝える。縦長の画面では口ごと中央へ寄る。 */
  aim(bearing: THREE.Vector2, from: THREE.Vector3): void {
    this.uniforms.mouth.value.set(from.x + bearing.x * 900, from.y + bearing.y * 900, from.z - 900);
  }

  /** 着水からの秒数。0なら輪を出さない。 */
  setLanding(x: number, z: number, seconds: number): void {
    this.waterUniforms.landing.value.set(x, z, seconds);
  }

  private applyLook(look: JourneyLook, bloom: number): void {
    for (const key of ['thin', 'flesh', 'shade', 'water', 'glow', 'sky'] as const) this.uniforms[key].value.setHex(look[key]);
    this.uniforms.open.value = THREE.MathUtils.lerp(look.open, 1, bloom);
  }

  /** bloomは満開の場面の進み。worldSpeedは水面の流れの速さ。 */
  update(delta: number, elapsed: number, look: JourneyLook, bloom: number, pulse: number, worldSpeed: number, bodies: readonly WaterBody[]): void {
    this.applyLook(look, bloom);
    this.setPlace(look);
    this.uniforms.time.value = elapsed;
    this.uniforms.pulse.value = pulse;
    const flow = worldSpeed * 0.72 * delta;
    this.scenery.update(flow);
    this.waterUniforms.travel.value = this.waterUniforms.travel.value + flow;
    this.waterUniforms.bodies.value.forEach((slot, index) => {
      const body = bodies[index];
      const shown = body !== undefined && body.position.z < 16 && body.position.z > -150;
      const height = shown ? Math.max(0, body.position.y - WATER_Y) : 0;
      if (shown) slot.set(body.position.x, body.position.z, body.radius, height);
      else slot.set(0, 0, 0, 0);
      // 先頭は自機なので、糸を付けない。遠い糸が1画素より細くならないよう、奥ほど太くする。
      const reach = shown && index > 0 ? Math.max(0, height - body.radius * 0.8) : 0;
      this.matrix.makeScale(shown ? 0.04 + Math.max(0, 10 - body.position.z) * 0.0014 : 0, reach, 1);
      if (shown) this.matrix.setPosition(body.position.x, WATER_Y + 0.02, body.position.z);
      this.threads.setMatrixAt(index, this.matrix);
    });
    this.threads.instanceMatrix.needsUpdate = true;
    this.floatingSpots.forEach((spot, index) => {
      spot.z += flow;
      if (spot.z > 24) Object.assign(spot, this.dropPetal(-210));
      const sink = THREE.MathUtils.smoothstep(spot.z, -210, -150);
      this.matrix.compose(
        new THREE.Vector3(spot.x, WATER_Y + 0.05, spot.z),
        this.rotation.setFromAxisAngle(this.upAxis, spot.turn + Math.sin(elapsed * 0.3 + index) * 0.15),
        new THREE.Vector3().setScalar(spot.size * sink),
      );
      this.floating.setMatrixAt(index, this.matrix);
    });
    this.floating.instanceMatrix.needsUpdate = true;
  }

  /** 本番の描画の前に、水面の下から見上げた花びらを描いておく。 */
  renderReflection(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): void {
    const size = renderer.getDrawingBufferSize(this.waterUniforms.resolution.value);
    const width = Math.max(4, Math.round(size.x * REFLECTION_SCALE));
    const height = Math.max(4, Math.round(size.y * REFLECTION_SCALE));
    if (this.reflection.width !== width || this.reflection.height !== height) this.reflection.setSize(width, height);
    camera.updateMatrixWorld();
    const mirror = this.mirrorCamera;
    mirror.matrixWorld.multiplyMatrices(this.flip, camera.matrixWorld);
    mirror.matrixWorldInverse.copy(mirror.matrixWorld).invert();
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    mirror.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    const target = renderer.getRenderTarget();
    const toneMapping = renderer.toneMapping;
    this.mirrored.value = 1;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(this.reflection);
    renderer.render(this.distant, mirror);
    renderer.setRenderTarget(target);
    renderer.toneMapping = toneMapping;
    this.mirrored.value = 0;
  }
}
