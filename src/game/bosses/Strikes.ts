import * as THREE from 'three';
import { GAME_CONFIG } from '../config';
import { Builder, mix, rgb, skin, smooth, TAU } from '../shapeKit';
import { strikeHits, type Strike } from './logic';

/** 印が出てから飛び立つまで、飛び立ってから自機の面へ届くまで（秒）。 */
export const WARN_TIME = 0.95;
export const FLIGHT_TIME = 0.95;
const LEAF_LENGTH = { vertical: 11, horizontal: 20 } as const;

interface Flying {
  strike: Strike;
  object: THREE.Object3D;
  mark: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  from: THREE.Vector3;
  age: number;
  delay: number;
}

/** 印の場所は動かさず、奥行きの比べ方だけ後ろへずらす。自機の先が印に沈まない。 */
const MARK_VERTEX = /* glsl */ `
varying vec2 vPlace;
void main() {
  vPlace = position.xy;
  vec4 view = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * view;
  vec4 behind = projectionMatrix * (view - vec4(0.0, 0.0, 4.0, 0.0));
  gl_Position.z = behind.z / behind.w * gl_Position.w;
}
`;
const MARK_FRAGMENT = /* glsl */ `
uniform float charge;
uniform float flying;
uniform vec2 extent;
uniform float round_;
varying vec2 vPlace;
void main() {
  vec2 p = vPlace * extent;
  // 実はひし形の印、葉は通り道の帯。取る物と弱点が丸いので、危ない所は角のある形と紅い縞でそろえる。どちらも外から内へ閉じてくる。
  float inside = round_ > 0.5 ? (extent.x - abs(p.x) - abs(p.y)) * 0.7071 : min(extent.x - abs(p.x), extent.y - abs(p.y));
  float limit = round_ > 0.5 ? extent.x * 0.7071 : min(extent.x, extent.y);
  if (inside < 0.0) discard;
  float border = smoothstep(0.20, 0.12, inside);
  float sweep = smoothstep(0.16, 0.0, abs(inside - limit * charge * 0.94));
  float hatch = step(0.56, fract((p.x + p.y) * (round_ > 0.5 ? 1.3 : 0.62)));
  float fill = (round_ > 0.5 ? 2.4 : 1.0) * (0.07 + 0.11 * hatch) * (0.4 + 0.6 * charge) + 0.10 * flying;
  float alpha = max(max(border * 0.95, sweep * 0.8 * (1.0 - flying)), fill);
  vec3 color = mix(vec3(0.95, 0.10, 0.10), vec3(1.5, 0.55, 0.35), max(border, sweep));
  gl_FragColor = vec4(color, alpha * smoothstep(0.0, 0.12, charge + flying));
}
`;

/** 固い実。暗い皮に、紅い筋が縦に走る。アイテムの金や露の玉と取り違えない色にする。 */
function seedTemplate(): THREE.Mesh {
  return new Builder()
    .add((u, v) => {
      const angle = u * TAU;
      const rib = Math.pow(0.5 + 0.5 * Math.cos(angle * 6 + v * 2), 3);
      const r = 0.62 * Math.pow(Math.sin(Math.PI * (0.02 + 0.96 * v)), 0.75) * (1 + 0.12 * rib);
      return { p: new THREE.Vector3(Math.cos(angle) * r, Math.sin(angle) * r, (v - 0.5) * 1.9), c: mix(rgb(0x3a0a34), rgb(0xff5a3c), rib), light: 0.15 + 1.1 * rib };
    }, 42, 14)
    .mesh(skin(0.5, 0, 1.5));
}

/** 飛んでくる葉。長さ1の向きはY。 */
function leafTemplate(length: number): THREE.Mesh {
  return new Builder()
    .add((u, v) => {
      const t = u * 2 - 1;
      const width = 1.35 * Math.pow(Math.sin(Math.PI * (0.04 + 0.92 * v)), 0.8);
      const edge = smooth(0.74, 1, Math.abs(t));
      const vein = Math.pow(0.5 + 0.5 * Math.cos(t * 9), 5);
      return { p: new THREE.Vector3(t * width, (v - 0.5) * length, 0.55 * (1 - t * t) * width + 1.6 * Math.pow(v * 2 - 1, 2)), c: mix(mix(rgb(0x1c0830), rgb(0x8a3a86), vein * 0.8), rgb(0xff6a4a), edge), light: 0.12 + 1.1 * edge };
    }, 14, 30)
    .mesh(skin(0.55, 0, 1.2));
}

/** 予告の印と、そこへ飛んでくる実と葉。 */
export class Strikes {
  readonly flying: Flying[] = [];
  private readonly seed = seedTemplate();
  private readonly leaves = { vertical: leafTemplate(LEAF_LENGTH.vertical), horizontal: leafTemplate(LEAF_LENGTH.horizontal) };
  private readonly plane = new THREE.PlaneGeometry(2, 2);

  constructor(private readonly scene: THREE.Scene) {}

  /** 先に描いておく物。最初の攻撃で引っかからないようにする。 */
  samples(): THREE.Object3D[] {
    return [this.seed.clone(), this.leaves.vertical.clone(), this.mark({ shape: 'seed', x: 0, y: 0, half: 1 })];
  }

  private mark(strike: Strike): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
    const reach = GAME_CONFIG.shipHitRadius * 0.6;
    const extent = strike.shape === 'seed' ? [(strike.half + reach) * 1.3, (strike.half + reach) * 1.3] : strike.shape === 'vertical' ? [strike.half, 4.6] : [9.5, strike.half];
    const mesh = new THREE.Mesh(
      this.plane,
      new THREE.ShaderMaterial({
        vertexShader: MARK_VERTEX,
        fragmentShader: MARK_FRAGMENT,
        uniforms: { charge: { value: 0 }, flying: { value: 0 }, extent: { value: new THREE.Vector2(extent[0], extent[1]) }, round_: { value: strike.shape === 'seed' ? 1 : 0 } },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    mesh.scale.set(extent[0], extent[1], 1);
    mesh.position.set(strike.x, strike.y, 0);
    mesh.renderOrder = 3;
    return mesh;
  }

  launch(strikes: readonly Strike[], from: THREE.Vector3, delay = 0): void {
    for (const strike of strikes) {
      const mark = this.mark(strike);
      const object = strike.shape === 'seed' ? this.seed.clone() : this.leaves[strike.shape].clone();
      if (strike.shape === 'horizontal') object.rotation.z = Math.PI / 2;
      object.visible = false;
      this.scene.add(mark, object);
      this.flying.push({ strike, object, mark, from: from.clone(), age: 0, delay });
    }
  }

  /** 進めて、自機に当たったものがあればtrue。当たった物は消える。 */
  update(delta: number, ship: THREE.Vector3, onLaunch: () => void): boolean {
    let hit = false;
    let launched = false;
    for (let index = this.flying.length - 1; index >= 0; index -= 1) {
      const item = this.flying[index];
      const before = item.age;
      item.age += delta;
      const warn = WARN_TIME + item.delay;
      const charge = THREE.MathUtils.clamp((item.age - item.delay) / WARN_TIME, 0, 1);
      const flight = (item.age - warn) / FLIGHT_TIME;
      item.mark.material.uniforms.charge.value = charge;
      item.mark.material.uniforms.flying.value = flight > 0 ? 1 : 0;
      if (before < warn && item.age >= warn) launched = true;
      item.object.visible = flight > 0;
      if (flight > 0) {
        const { strike, object } = item;
        // 自機の面を過ぎても、同じ向きのまま抜けていく。
        object.position.set(THREE.MathUtils.lerp(item.from.x, strike.x, flight), THREE.MathUtils.lerp(item.from.y, strike.y, flight), item.from.z * (1 - flight));
        object.scale.setScalar(Math.min(1, 0.35 + flight * 1.1));
        if (strike.shape === 'seed') object.rotation.z += delta * 7;
        else object.rotation.y = Math.sin(item.age * 13) * 0.25;
        if (!hit && Math.abs(object.position.z - ship.z) < 1.3 && strikeHits(strike, ship.x, ship.y)) {
          hit = true;
          this.removeAt(index);
          continue;
        }
        item.mark.visible = flight < 1;
      }
      if (flight > 1.25) this.removeAt(index);
    }
    if (launched) onLaunch();
    return hit;
  }

  /** 範囲の中を飛んでいる実を消し、消した場所を返す。葉は大きいので消えない。 */
  sweep(center: THREE.Vector3, radius: number, depth: number): THREE.Vector3[] {
    const swept: THREE.Vector3[] = [];
    for (let index = this.flying.length - 1; index >= 0; index -= 1) {
      const { object, strike } = this.flying[index];
      if (!object.visible || strike.shape !== 'seed') continue;
      const { x, y, z } = object.position;
      if (Math.abs(z - center.z) > depth || Math.hypot(x - center.x, y - center.y) > radius + strike.half) continue;
      swept.push(object.position.clone());
      this.removeAt(index);
    }
    return swept;
  }

  private removeAt(index: number): void {
    const [item] = this.flying.splice(index, 1);
    item.object.removeFromParent();
    item.mark.removeFromParent();
    item.mark.material.dispose();
  }

  clear(): void {
    while (this.flying.length) this.removeAt(this.flying.length - 1);
  }
}
