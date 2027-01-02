import * as THREE from 'three';
import { WATER_Y } from '../render/BudBackdrop';
import { Builder, mix, paint, PAINT_LIGHT, rgb, smooth, TAU, type PaintWorld } from '../shapeKit';

/** 大きさの倍率。自機の全長の、およそ15倍の高さになる。 */
const SCALE = 1.62;
/** 弱点の灯の、付け根からの高さ。 */
const CORE_HEIGHT = 3.1;
const RIM = rgb(0xff8a72).multiplyScalar(0.5);

/** 花びらの束。閉じた長さ、半幅、開いたときに倒れる度合い、半径の余白。 */
interface Layer {
  count: number;
  length: number;
  half: number;
  spread: number;
  gap: number;
  turn: number;
  /** 0=しべを包む花びら、1=内の葉、2=外の葉。 */
  kind: 0 | 1 | 2;
}
const LAYERS: readonly Layer[] = [
  { count: 8, length: 18, half: 3.4, spread: 0.72, gap: 0, turn: 0, kind: 0 },
  { count: 8, length: 20, half: 3.7, spread: 0.94, gap: 0.3, turn: 0.39, kind: 0 },
  { count: 6, length: 23, half: 5.0, spread: 1.1, gap: 0.7, turn: 0.2, kind: 1 },
  { count: 6, length: 25, half: 5.4, spread: 1.24, gap: 1.2, turn: 0.72, kind: 2 },
];

const PETAL_VERTEX = /* glsl */ `
attribute vec4 leafA; // 向き、長さ、半幅、倒れ方
attribute vec3 leafB; // 余白、種類、種
uniform float openness;
uniform float flatness;
uniform vec3 shed;
uniform float time;
varying float vAcross;
varying float vAlong;
varying float vKind;
varying float vSeed;
varying vec3 vWorld;
varying vec3 vNormalWorld;

vec3 leafPoint(float t, float s) {
  float seed = leafB.z;
  float fallen = leafB.y < 0.5 ? 0.0 : (leafB.y < 1.5 ? shed.x * step(0.5, fract(seed * 0.5) * 2.0) + shed.y * step(fract(seed * 0.5) * 2.0, 0.5) : shed.z);
  float o = clamp(openness * (1.0 + 0.12 * sin(seed * 2.4)), 0.0, 1.3) + fallen * 0.5;
  float away = leafA.w * (1.0 + flatness * 0.25);
  // 付け根の向きと、先へ向けての曲がり。閉じると先で一点に集まり、開くと外へ反る。
  float a = mix(1.2, 0.62 * away + 0.35, min(o, 1.0)) + max(0.0, o - 1.0);
  float b = mix(-2.34, 0.86 * away, min(o, 1.0));
  float along = s * leafA.y;
  float turn = abs(b) < 0.02 ? 0.02 : b;
  float outward = leafA.y * (cos(a) - cos(a + turn * s)) / turn + leafB.x * (1.0 - 0.7 * s);
  float upward = leafA.y * (sin(a + turn * s) - sin(a)) / turn;
  float width = (0.62 + 0.38 * sin(min(s / 0.34, 1.0) * 1.5708)) * pow(max(1.0 - pow(max(0.0, (s - 0.32) / 0.68), 1.7), 0.0), 0.9) * leafA.z;
  float bend = mix(max(outward, 0.6), 15.0, clamp(o, 0.0, 1.0));
  // 葉先は一点に溶けず、一枚ずつ外へ反って浮く。
  float loose = (1.0 - min(o, 1.0)) * (0.8 + 0.5 * sin(seed * 4.1)) * (leafB.y > 0.5 ? 1.0 : 0.3);
  outward += loose * (pow(s, 9.0) * 2.6 + 0.55 * smoothstep(0.0, 0.5, s) * sin(seed * 1.9) * 0.5);
  float arc = clamp(t * width / bend, -1.9, 1.9);
  float ripple = 0.22 * t * t * sin(s * 9.0 + seed * 3.0 + time * 0.9) * smoothstep(0.0, 0.5, s);
  float across = sin(arc) * bend;
  outward += (cos(arc) - 1.0) * bend * 0.95 + ripple + (t * 0.5 + 0.34 * pow(abs(t), 6.0)) * (1.0 - min(o, 1.0) * 0.8);
  float angle = leafA.x + 0.10 * sin(time * 0.6 + seed) * o * 0.2;
  vec3 radial = vec3(sin(angle), 0.0, cos(angle));
  vec3 side = vec3(cos(angle), 0.0, -sin(angle));
  vec3 p = radial * outward + side * across + vec3(0.0, upward, 0.0);
  // 離れた葉は、外へ滑って水へ沈む。
  p += radial * fallen * 9.0 - vec3(0.0, 15.0 * fallen * fallen, 0.0);
  return p;
}
void main() {
  float t = uv.x * 2.0 - 1.0;
  float s = min(1.0 - pow(1.0 - uv.y, 1.7), 0.998);
  vec3 p = leafPoint(t, s);
  vec3 dt = leafPoint(t + 0.02, s) - leafPoint(t - 0.02, s);
  vec3 ds = leafPoint(t, min(s + 0.006, 0.999)) - leafPoint(t, max(s - 0.006, 0.0));
  vNormalWorld = normalize(mat3(modelMatrix) * cross(ds, dt) + 1e-5);
  vAcross = t;
  vAlong = s;
  vKind = leafB.y;
  vSeed = leafB.z;
  vec4 world = modelMatrix * vec4(p, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const PETAL_FRAGMENT = /* glsl */ `
uniform float mirrored;
uniform float openness;
uniform float flash;
uniform vec3 rim;
uniform float heat;
varying float vAcross;
varying float vAlong;
varying float vKind;
varying float vSeed;
varying vec3 vWorld;
varying vec3 vNormalWorld;
${PAINT_LIGHT}
void main() {
  if (mirrored > 0.5 && vWorld.y < ${WATER_Y.toFixed(2)}) discard;
  float edge = 1.0 - abs(vAcross);
  float rib = pow(0.5 + 0.5 * cos(vAcross * 15.0 * (1.0 - 0.3 * vAlong)), 4.0);
  float border = smoothstep(0.16, 0.02, edge) + smoothstep(0.90, 1.0, vAlong);
  vec3 tint;
  float glow;
  if (vKind < 0.5) {
    // しべを包む花びら。中の灯が、薄い所ほど透ける。赤みを入れると口の中に見えるので、淡い黄緑から乳白にする。
    tint = mix(vec3(0.25, 0.27, 0.04), vec3(0.50, 0.43, 0.27), smoothstep(0.0, 0.62, vAlong));
    tint = mix(tint, vec3(0.34, 0.15, 0.46), 0.85 * smoothstep(0.62, 1.0, vAlong));
    tint *= 1.0 - 0.34 * rib;
    glow = 0.04 + 0.7 * exp(-vAlong * 5.0) * openness;
  } else {
    vec3 deep = vKind < 1.5 ? vec3(0.052, 0.020, 0.088) : vec3(0.026, 0.012, 0.054);
    vec3 lit = vKind < 1.5 ? vec3(0.20, 0.070, 0.30) : vec3(0.115, 0.045, 0.20);
    tint = mix(deep, lit, 0.25 + 0.6 * rib + 0.25 * vAlong);
    tint = mix(tint, vec3(1.0, 0.80, 0.46), 0.80 * clamp(border, 0.0, 1.0) + 0.14 * rib * vAlong);
    // すき間から漏れる灯。傷むほど明るい。
    glow = 0.15 + border * (0.1 + 0.35 * heat);
  }
  // 付け根は重なりの影へ沈める。
  tint *= 0.45 + 0.55 * smoothstep(0.0, 0.22, vAlong);
  gl_FragColor = vec4(paintLight(tint, glow, vNormalWorld, vWorld, rim, flash * (vKind < 0.5 ? 0.25 : 0.5)), 1.0);
}
`;

/** ボス1 つつみ。葉に包まれたつぼみと、しべの灯。 */
export class WrapModel {
  readonly root = new THREE.Group();
  /** 水面の映りこみ用の写し。 */
  readonly mirror = new THREE.Group();
  readonly core = new THREE.Vector3();
  readonly center = new THREE.Vector3();
  readonly coreRadius = 3.6;
  readonly shellRadius = 9.5;
  readonly uniforms = {
    openness: { value: 0 },
    flatness: { value: 0 },
    shed: { value: new THREE.Vector3() },
    flash: { value: 0 },
    heat: { value: 0 },
  };
  private readonly heads: THREE.Group[] = [];
  private readonly stems: THREE.Object3D[] = [];
  private readonly coreMaterial: THREE.ShaderMaterial;
  private readonly coreFlash = { value: 0 };
  private readonly halo: THREE.Sprite;
  private readonly home = new THREE.Vector3(0, 0, -47);
  private readonly axis = new THREE.Vector3();

  constructor(world: PaintWorld, glowMap: THREE.Texture) {
    const petals = new THREE.ShaderMaterial({
      vertexShader: PETAL_VERTEX,
      fragmentShader: PETAL_FRAGMENT,
      uniforms: { ...this.uniforms, time: world.time, mirrored: world.mirrored, rim: { value: RIM } },
      side: THREE.DoubleSide,
    });
    const geometry = this.petalGeometry();
    this.coreMaterial = paint(world, WATER_Y, rgb(0xffd070).multiplyScalar(0.2), { flash: this.coreFlash });
    const wood = paint(world, WATER_Y, RIM);
    const pistil = this.buildPistil().mesh(this.coreMaterial);
    const stem = this.buildStem().mesh(wood);
    for (const parent of [this.root, this.mirror]) {
      const head = new THREE.Group();
      const bud = new THREE.Mesh(geometry, petals);
      const heart = new THREE.Mesh(pistil.geometry, this.coreMaterial);
      const stalk = new THREE.Mesh(stem.geometry, wood);
      for (const mesh of [bud, heart, stalk]) mesh.frustumCulled = false;
      head.add(bud, heart);
      head.scale.setScalar(SCALE);
      this.heads.push(head);
      this.stems.push(stalk);
      parent.add(head, stalk);
      parent.visible = false;
    }
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowMap, color: new THREE.Color(0.62, 0.32, 0.05), blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true }));
    this.root.add(this.halo);
    this.pose(0, 0, 0, 0);
  }

  private petalGeometry(): THREE.InstancedBufferGeometry {
    const grid = new THREE.PlaneGeometry(1, 1, 18, 36);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = grid.index;
    geometry.setAttribute('position', grid.attributes.position);
    geometry.setAttribute('uv', grid.attributes.uv);
    const a: number[] = [];
    const b: number[] = [];
    LAYERS.forEach((layer) => {
      for (let index = 0; index < layer.count; index += 1) {
        a.push(layer.turn + (index / layer.count) * TAU, layer.length * (1 - 0.06 * (index % 2)), layer.half, layer.spread);
        b.push(layer.gap, layer.kind, index + 1);
      }
    });
    geometry.setAttribute('leafA', new THREE.InstancedBufferAttribute(new Float32Array(a), 4));
    geometry.setAttribute('leafB', new THREE.InstancedBufferAttribute(new Float32Array(b), 3));
    geometry.instanceCount = a.length / 4;
    return geometry;
  }

  /** 中央の灯。目に見えないよう、一つの玉にせず、金の粒の束と、周りのしべにする。 */
  private buildPistil(): Builder {
    const builder = new Builder();
    const gold = rgb(0xffc84a);
    const pale = rgb(0xffd66a);
    const bud = (center: THREE.Vector3, way: THREE.Vector3, radius: number, length: number, color: THREE.Color, light: number) => {
      const side = new THREE.Vector3(1, 0.01, 0).cross(way).normalize();
      const over = way.clone().cross(side);
      builder.add((u, v) => {
        const r = radius * Math.pow(Math.sin(Math.PI * (0.03 + 0.94 * v)), 0.6);
        return { p: center.clone().addScaledVector(way, (v - 0.5) * length).addScaledVector(side, Math.cos(u * TAU) * r).addScaledVector(over, Math.sin(u * TAU) * r), c: mix(color, pale, v), light };
      }, 8, 6);
    };
    for (let index = 0; index < 26; index += 1) {
      const turn = index * 2.39996;
      const tilt = 0.24 * Math.sqrt(index);
      const way = new THREE.Vector3(Math.cos(turn) * Math.sin(tilt), Math.cos(tilt), Math.sin(turn) * Math.sin(tilt));
      bud(way.clone().multiplyScalar(1.25).add(new THREE.Vector3(0, CORE_HEIGHT - 0.9, 0)), way, 0.32, 1.15, rgb(0xff9a1c), 0.12);
    }
    for (let index = 0; index < 44; index += 1) {
      const turn = index * 2.39996;
      const reach = 2.9 + 1.5 * ((index * 7) % 11) / 11;
      const lean = 0.62 + 0.5 * ((index * 5) % 13) / 13;
      const at = (part: number, tilt: number) => new THREE.Vector3(Math.cos(turn) * Math.sin(tilt) * reach * part, 0.3 + Math.cos(tilt) * reach * part * 1.2, Math.sin(turn) * Math.sin(tilt) * reach * part);
      builder.strand(new THREE.QuadraticBezierCurve3(at(0.1, lean), at(0.6, lean * 0.7), at(1, lean)), () => 0.055, (v) => mix(rgb(0xb8a040), pale, v), 4, 6, 0.35);
      const way = at(1, lean).sub(at(0.8, lean)).normalize();
      bud(at(1, lean), way, 0.17, 0.62, gold, 0.1);
    }
    return builder;
  }

  /** 水から上がる太い茎と、根もとを支える葉。高さ1を、付け根までの長さへ伸ばして使う。 */
  private buildStem(): Builder {
    const builder = new Builder();
    builder.add((u, v) => {
      const angle = u * TAU;
      const ridge = Math.pow(0.5 + 0.5 * Math.cos(angle * 6), 2);
      const r = (1.25 + 0.9 * smooth(0.7, 1, v) + 1.3 * smooth(0.25, 0, v)) * (1 + 0.14 * ridge);
      return { p: new THREE.Vector3(Math.cos(angle) * r, v, Math.sin(angle) * r), c: mix(rgb(0x1a0c2c), rgb(0x5a3080), ridge * 0.8), light: 0.1 };
    }, 48, 14);
    return builder;
  }

  /**
   * 姿を決める。opennessは葉の開き、riseは水から上がった割合、settleは撃破のあと水へ寝る割合。
   */
  pose(openness: number, rise: number, settle: number, elapsed: number): void {
    this.uniforms.openness.value = openness;
    this.uniforms.flatness.value = settle;
    const breathe = Math.sin(elapsed * 1.3) * 0.18 * (1 - settle);
    // 閉じている間は立ち、開くと、しべを自機へ向けて傾く。倒されると、上を向いて水に浮く。
    const tilt = THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.1, 1.02, openness), 0.34, settle);
    const height = THREE.MathUtils.lerp(THREE.MathUtils.lerp(-4.2, 1.0, openness), -4.4, settle) + breathe - (1 - rise) * 34;
    const sway = Math.sin(elapsed * 0.7) * 0.05 * (1 - settle);
    this.axis.set(Math.sin(sway), Math.cos(tilt), Math.sin(tilt)).normalize();
    for (let index = 0; index < this.heads.length; index += 1) {
      const head = this.heads[index];
      head.position.set(this.home.x, height, this.home.z);
      head.rotation.set(tilt, 0, -sway, 'XYZ');
      const stalk = this.stems[index];
      const foot = WATER_Y - 2;
      stalk.position.set(this.home.x, foot, this.home.z);
      stalk.scale.set(1, Math.max(0.01, height - foot + 0.6), 1);
    }
    this.core.copy(this.heads[0].position).addScaledVector(this.axis, CORE_HEIGHT * SCALE);
    this.center.copy(this.heads[0].position).add(new THREE.Vector3(0, THREE.MathUtils.lerp(11, 4, openness), THREE.MathUtils.lerp(0, -6.5, openness)));
  }

  /** 灯の明るさ。弱点が出ている間だけ、はっきり脈打つ。 */
  light(level: number, pulse: number, hurt: number): void {
    this.coreFlash.value = hurt * 0.55;
    this.halo.position.copy(this.core).z += 2;
    this.halo.scale.setScalar((7 + pulse * 2.5) * (0.3 + level));
    this.halo.material.opacity = Math.min(1, level * (0.42 + pulse * 0.2));
    this.halo.visible = level > 0.02;
  }

  set visible(shown: boolean) {
    this.root.visible = this.mirror.visible = shown;
  }

  get visible(): boolean {
    return this.root.visible;
  }
}
