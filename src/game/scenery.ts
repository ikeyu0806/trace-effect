import * as THREE from 'three';
import type { JourneyId } from './journey';
import { Builder, PAINT_LIGHT, smooth, TAU, type PaintWorld } from './shapeKit';

const v3 = (x: number, y: number, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z);
/** 色の代わりに配合を持つ。rは影から肉の色、gは透ける薄い所、bは光の色。場所ごとの色はshaderで決める。 */
const blend = (flesh: number, thin: number, glow = 0): THREE.Color => new THREE.Color(flesh, thin, glow);

interface SceneryPlan {
  build: () => Builder;
  /** 流れていくものの数、横の近い端と遠い端、大きさの幅。 */
  count: number;
  near: number;
  far: number;
  size: readonly [number, number];
  /** 根もとの高さ。 */
  base: number;
  /** 差し色。露、灯、花粉、花の色。 */
  accent: number;
  /** 遠くに立つ大きなもの。横、奥行き、大きさ。 */
  giants: readonly (readonly [number, number, number])[];
}

/** 外の葉: 水から立つ、細く巻いた葉。 */
function sheath(): Builder {
  const builder = new Builder();
  ([[0, 0, 15, 0.1], [1.9, 0.6, 10.5, 0.5], [-1.7, -0.4, 8.5, -0.55]] as const).forEach(([x, z, height, lean]) => {
    builder.add((u, v) => {
      const t = u * 2 - 1;
      const width = 1.5 * Math.pow(Math.sin(Math.PI * (0.16 + 0.83 * v)), 0.8);
      const p = v3(x + t * width + lean * v * v * 4, -1 + v * height, z - 0.9 * width * (1 - t * t) + v * v * 1.5);
      const edge = smooth(0.8, 1, Math.abs(t));
      return { p, c: blend(0.25 + 0.6 * v, 0.2 * v + 0.5 * edge), light: 0 };
    }, 10, 18);
  });
  return builder;
}

/** 露のくぼみ: 茎の上に開いた丸い葉と、載った大きな露。 */
function pad(): Builder {
  const builder = new Builder();
  builder.strand(new THREE.CatmullRomCurve3([v3(0.6, -1), v3(0.1, 4), v3(-0.2, 8), v3(0, 11)]), (v) => 0.26 - 0.06 * v, (v) => blend(0.3 + 0.4 * v, 0.1), 8, 14);
  builder.add((u, v) => {
    const angle = u * TAU;
    const r = 6 * v;
    const fold = 0.55 * v * v * Math.sin(angle * 5 + 0.6) + 0.3 * v * Math.sin(angle * 2);
    const vein = Math.pow(0.5 + 0.5 * Math.cos(angle * 14), 10) * smooth(0.1, 0.4, v);
    return { p: v3(Math.cos(angle) * r, 11 + 1.5 * v * v + fold - 0.2, Math.sin(angle) * r), c: blend(0.45 + 0.35 * v, 0.25 + 0.3 * vein + 0.45 * smooth(0.9, 1, v)), light: 0 };
  }, 84, 12);
  const drop = (x: number, z: number, radius: number) =>
    builder.add((u, v) => {
      const angle = u * TAU;
      const tilt = v * Math.PI;
      return { p: v3(x + Math.cos(angle) * Math.sin(tilt) * radius, 11 + radius * 0.75 - Math.cos(tilt) * radius * 0.82, z + Math.sin(angle) * Math.sin(tilt) * radius), c: blend(0.5 + 0.3 * v, 0.9, 0.55 + 0.45 * smooth(0.55, 0.95, v) - 0.45 * smooth(0.3, 0.55, v) * smooth(0.8, 0.55, v)), light: 0.3 + 0.45 * smooth(0.7, 0.95, v) };
    }, 20, 14);
  drop(0.3, 0.2, 1.7);
  drop(-2.6, 1.4, 0.6);
  return builder;
}

/** 乾いた莢: 上から下がる、葉脈だけになった実。 */
function lantern(): Builder {
  const builder = new Builder();
  builder.strand(new THREE.CatmullRomCurve3([v3(1.5, 46), v3(0.4, 24), v3(-0.3, 12), v3(0, 7.6)]), () => 0.16, () => blend(0.55, 0.2), 6, 16);
  const at = (angle: number, v: number) => {
    const r = 3.6 * Math.pow(Math.sin(Math.PI * (0.04 + 0.93 * Math.pow(v, 0.85))), 0.8);
    return v3(Math.cos(angle) * r, 7.6 - v * 9, Math.sin(angle) * r);
  };
  const ribs = 9;
  for (let index = 0; index < ribs; index += 1) {
    const angle = (index / ribs) * TAU;
    builder.strand(new THREE.CatmullRomCurve3(Array.from({ length: 11 }, (_, step) => at(angle + 0.14 * Math.sin(step * 0.6), step / 10))), () => 0.15, (v) => blend(0.6, 0.25 + 0.4 * v), 5, 20);
    for (let row = 1; row < 8; row += 1) {
      const from = at(angle + 0.06, row / 8.4);
      const to = at(angle + TAU / ribs, (row + (index % 2 ? 0.5 : -0.35)) / 8.4);
      builder.strand(new THREE.LineCurve3(from, to), () => 0.06, () => blend(0.6, 0.3), 4, 1);
    }
  }
  // 中の灯は、吊られた種の房。一つの玉にすると卵に見える。
  for (let index = 0; index < 7; index += 1) {
    const turn = index * 2.39996;
    const root = v3(Math.cos(turn) * 0.5, 5.2 - index * 0.55, Math.sin(turn) * 0.5);
    builder.strand(new THREE.LineCurve3(v3(0, 7.4), root), () => 0.05, () => blend(0.6, 0.3), 4, 1);
    // 薄い羽の付いた種。丸い粒だけにすると、虫の卵や繭に見える。
    const way = v3(Math.cos(turn * 1.7), 0, Math.sin(turn * 1.7));
    builder.add((u, v) => {
      const t = u * 2 - 1;
      const width = 0.42 * Math.pow(Math.sin(Math.PI * (0.05 + 0.8 * v)), 0.8);
      return { p: root.clone().addScaledVector(way, t * width + 0.5 * v * v).add(v3(0, -v * 2)), c: blend(0.3, 0.5 + 0.4 * v, 1 - 0.55 * v), light: 0.4 };
    }, 4, 7);
  }
  return builder;
}

/** 金の粉: 水から立つしべ。先に花粉の袋が載る。 */
function stamen(): Builder {
  const builder = new Builder();
  const stalk = (x: number, z: number, height: number, lean: number) => {
    const curve = new THREE.CatmullRomCurve3([v3(x, -1, z), v3(x + lean * 0.2, height * 0.4, z), v3(x + lean, height, z)]);
    builder.strand(curve, (v) => 0.34 - 0.14 * v, (v) => blend(0.35 + 0.4 * v, 0.25 + 0.4 * v), 8, 18);
    // 先は、粒を載せた細い糸の房。袋を二つ並べると、繭や虫の腹に見える。
    const top = v3(x + lean, height, z);
    for (let index = 0; index < 15; index += 1) {
      const turn = index * 2.39996;
      const tilt = 0.28 * Math.sqrt(index);
      const way = v3(Math.cos(turn) * Math.sin(tilt), Math.cos(tilt), Math.sin(turn) * Math.sin(tilt));
      const end = top.clone().addScaledVector(way, 2.5);
      builder.strand(new THREE.LineCurve3(top, end), () => 0.055, (v) => blend(0.5, 0.6, v * 0.8), 3, 1, 0.1);
      builder.add((u, v) => {
        const r = 0.27 * Math.sin(Math.PI * (0.04 + 0.92 * v));
        return { p: end.clone().add(v3(Math.cos(u * TAU) * r, (v - 0.5) * 0.6, Math.sin(u * TAU) * r)), c: blend(0.3, 0.3, 1), light: 0.25 };
      }, 6, 4);
    }
  };
  stalk(0, 0, 19, 1.5);
  stalk(2.6, -1.4, 13, 2.6);
  stalk(-2.2, 1, 15, -1.8);
  return builder;
}

/** 花の中: 水に浮いて開いた花。 */
function lily(): Builder {
  const builder = new Builder();
  for (let ring = 0; ring < 3; ring += 1) {
    for (let index = 0; index < 8; index += 1) {
      const turn = ((index + ring * 0.5) / 8) * TAU;
      const rise = 0.28 + ring * 0.38;
      const length = 6.4 - ring * 1.1;
      builder.add((u, v) => {
        const t = u * 2 - 1;
        const width = 1.55 * Math.pow(Math.sin(Math.PI * (0.1 + 0.88 * Math.pow(v, 0.9))), 0.8);
        const out = 0.5 + v * length * Math.cos(rise + v * 0.25);
        const up = 0.4 + v * length * Math.sin(rise + v * 0.25) + 0.3 * t * t * width;
        return { p: v3(Math.cos(turn) * out - Math.sin(turn) * t * width, up, Math.sin(turn) * out + Math.cos(turn) * t * width), c: blend(0.45, 0.75, 0.15 + 0.75 * Math.pow(1 - v, 1.3)), light: 0.16 };
      }, 6, 9);
    }
  }
  return builder;
}

const PLANS: Record<JourneyId, SceneryPlan> = {
  leaf: { build: sheath, accent: 0xffffff, count: 12, near: 26, far: 92, size: [0.7, 1.25], base: -5.6, giants: [[-150, -430, 7], [205, -520, 8]] },
  dew: { build: pad, accent: 0xd8f2ff, count: 22, near: 24, far: 110, size: [0.7, 1.7], base: -5.6, giants: [[-205, -520, 15], [-88, -690, 11], [235, -470, 13], [95, -800, 9], [-330, -700, 17]] },
  pods: { build: lantern, accent: 0xffb648, count: 20, near: 23, far: 100, size: [1, 2], base: 5, giants: [[-150, -430, 10], [-62, -640, 8], [150, -380, 9], [228, -560, 12], [-290, -560, 13], [70, -760, 7]] },
  pollen: { build: stamen, accent: 0xffb420, count: 30, near: 22, far: 105, size: [0.8, 1.6], base: -5.6, giants: [[-120, -400, 9], [-215, -480, 11], [-55, -620, 8], [150, -420, 10], [245, -520, 12], [85, -700, 8], [-320, -620, 13]] },
  bloom: { build: lily, accent: 0xffb7a0, count: 20, near: 24, far: 100, size: [0.9, 2], base: -5.5, giants: [[-170, -420, 13], [220, -480, 14], [-60, -720, 10], [-330, -640, 17]] },
};

const VERTEX = /* glsl */ `
attribute vec3 color;
attribute float light;
uniform float time;
varying vec3 vBlend;
varying float vLight;
varying vec3 vWorld;
varying vec3 vNormalWorld;
void main() {
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  float phase = instanceMatrix[3].x * 0.7 + instanceMatrix[0].x * 3.0;
  float scale = length(instanceMatrix[1].xyz);
  world.x += sin(time * 0.7 + phase) * 0.006 * position.y * position.y * 0.3 * scale * step(0.0, position.y);
  vWorld = world.xyz;
  vNormalWorld = normalize(mat3(instanceMatrix) * normal);
  vBlend = color;
  vLight = light;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FRAGMENT = /* glsl */ `
uniform float mirrored;
uniform vec3 thin;
uniform vec3 flesh;
uniform vec3 shade;
uniform vec3 accent;
uniform vec3 mouth;
varying vec3 vBlend;
varying float vLight;
varying vec3 vWorld;
varying vec3 vNormalWorld;
${PAINT_LIGHT}
void main() {
  if (mirrored > 0.5 && vWorld.y < -5.6) discard;
  vec3 tint = mix(shade, flesh, vBlend.r);
  tint = mix(tint, thin, vBlend.g * 0.8);
  tint = mix(tint, accent, vBlend.b * 0.9);
  // 光の見える向きに近いほど、逆光で透ける。
  float toward = clamp(dot(normalize(vWorld - cameraPosition), normalize(mouth - cameraPosition)), 0.0, 1.0);
  vec3 color = paintLight(tint * 0.72, vLight + 0.25 * vBlend.g * exp((toward - 1.0) * 6.0), vNormalWorld, vWorld, thin * 0.10, 0.0);
  // 自機と飛来物より沈め、遠いものは空気の色へ溶かす。
  float range = length(vWorld - cameraPosition);
  color = mix(color, mix(flesh, thin, 0.5) * 0.82, 1.0 - exp(-range * 0.0017));
  // 手前へ迫ったものは、視界をふさがないよう消す。
  float fade = smoothstep(6.0, 26.0, range);
  if (fade < fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453)) discard;
  gl_FragColor = vec4(color, 1.0);
}
`;

const REACH = 260;

/**
 * 場所ごとに違う、立っているもの。自機の通り道の外側を流れ、遠くには大きなものが動かずに立つ。
 * 当たらない景色だと分かるよう、動ける範囲へは入れない。
 */
export class Scenery {
  readonly group = new THREE.Group();
  /** 水面の映りこみ用。 */
  readonly mirror = new THREE.Group();
  private readonly meshes = new Map<JourneyId, THREE.InstancedMesh[]>();
  private readonly spots: { x: number; z: number; turn: number; size: number }[] = [];
  private current: JourneyId | null = null;
  private readonly matrix = new THREE.Matrix4();
  private readonly place = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3();
  private readonly up = v3(0, 1, 0);

  constructor(world: PaintWorld, tints: Record<'thin' | 'flesh' | 'shade' | 'mouth', { value: unknown }>) {
    for (const [id, plan] of Object.entries(PLANS) as [JourneyId, SceneryPlan][]) {
      const material = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: { time: world.time, mirrored: world.mirrored, ...tints, accent: { value: new THREE.Color(plan.accent) } }, side: THREE.DoubleSide });
      const source = plan.build().mesh(material);
      const pair = [this.group, this.mirror].map((parent) => {
        const mesh = new THREE.InstancedMesh(source.geometry, material, plan.count + plan.giants.length);
        mesh.frustumCulled = false;
        mesh.visible = false;
        parent.add(mesh);
        return mesh;
      });
      // 映りこみ用は、同じ置き場所の表を分け合う。
      pair[1].instanceMatrix = pair[0].instanceMatrix;
      this.meshes.set(id, pair);
    }
  }

  setPlace(id: JourneyId): void {
    if (this.current === id) return;
    this.current = id;
    for (const [key, pair] of this.meshes) for (const mesh of pair) mesh.visible = key === id;
    const plan = PLANS[id];
    this.spots.length = 0;
    for (let index = 0; index < plan.count; index += 1) this.spots.push(this.drop(plan, 20 - (index / plan.count) * REACH, index));
    plan.giants.forEach(([x, z, size], index) => this.write(plan.count + index, x, plan.base, z, index * 1.7, size));
  }

  private drop(plan: SceneryPlan, z: number, index: number): { x: number; z: number; turn: number; size: number } {
    const side = index % 2 ? 1 : -1;
    return { x: side * (plan.near + (plan.far - plan.near) * Math.pow(Math.random(), 1.4)), z, turn: Math.random() * TAU, size: THREE.MathUtils.lerp(plan.size[0], plan.size[1], Math.random()) };
  }

  private write(index: number, x: number, y: number, z: number, turn: number, size: number): void {
    const mesh = this.meshes.get(this.current!)![0];
    this.matrix.compose(this.place.set(x, y, z), this.rotation.setFromAxisAngle(this.up, turn), this.scale.setScalar(size));
    mesh.setMatrixAt(index, this.matrix);
    mesh.instanceMatrix.needsUpdate = true;
  }

  update(flow: number): void {
    if (!this.current) return;
    const plan = PLANS[this.current];
    this.spots.forEach((spot, index) => {
      spot.z += flow;
      if (spot.z > 24) Object.assign(spot, this.drop(plan, spot.z - REACH, index));
      // 奥で急に現れないよう、小さく始める。
      this.write(index, spot.x, plan.base, spot.z, spot.turn, spot.size * THREE.MathUtils.smoothstep(spot.z, -REACH + 22, -REACH + 70));
    });
  }
}

/** 場所ごとの、遠くの花びらの立ち方。 */
export type PetalRow = readonly [number, number, number, number, number];
export function placePetals(id: JourneyId, base: readonly PetalRow[]): readonly PetalRow[] {
  switch (id) {
    case 'leaf':
      return base;
    case 'dew':
      // 低く遠のいて、空が広い。
      return base.filter((row) => row[1] > 600).map(([bearing, distance, half, height, lean]) => [bearing, distance * 1.15, half * 1.05, height * 0.42, lean * 0.6] as const);
    case 'pods':
      // 細く高い花びらが、すき間を空けて並ぶ。
      return base.filter((row) => row[1] > 400).map(([bearing, distance, half, height, lean], index) => [bearing + (index % 2 ? 4 : -4), distance, half * 0.5, height * 1.25, lean * 0.7] as const);
    case 'pollen':
      return base.filter((row) => row[1] > 640).map(([bearing, distance, half, height, lean]) => [bearing, distance * 1.25, half * 1.2, height * 0.7, lean * 0.3] as const);
    case 'bloom':
      // 外へ倒れはじめ、根もとから空が開く。
      return base.map(([bearing, distance, half, height, lean]) => [bearing, distance * 1.05, half * 1.12, height * 0.72, lean * -1.1 - 0.1] as const);
  }
}
