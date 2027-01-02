import * as THREE from 'three';
import { GAME_CONFIG } from '../config';
import { ARC_HALF, strikeHits, type Strike } from './logic';

/** 印が出てから飛び立つまで、飛び立ってから自機の面へ届くまで（秒）。 */
export const WARN_TIME = 0.95;
export const FLIGHT_TIME = 0.95;
const ARC_LENGTH = { vertical: 11, horizontal: 20 } as const;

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
uniform float inside_;
varying vec2 vPlace;
void main() {
  vec2 p = vPlace * extent;
  // 玉は六角の印、輪の欠片は通り道の帯。取る物と弱点の丸、狙いのひし形と分ける。
  // 来る前は縞の枠が外から内へ閉じ、飛んでくると一面が紅くなる。自機が中にいる印だけが強く光る。
  vec2 q = abs(p);
  float inside = round_ > 0.5 ? extent.x * 0.866 - max(q.x * 0.866 + q.y * 0.5, q.y) : min(extent.x - abs(p.x), extent.y - abs(p.y));
  float limit = round_ > 0.5 ? extent.x * 0.866 : min(extent.x, extent.y);
  if (inside < 0.0) discard;
  float border = smoothstep(0.20, 0.12, inside);
  float sweep = smoothstep(0.16, 0.0, abs(inside - limit * charge * 0.94));
  float hatch = step(0.56, fract((p.x + p.y) * (round_ > 0.5 ? 1.3 : 0.62)));
  float fill = mix((round_ > 0.5 ? 1.8 : 1.0) * 0.17 * hatch * (0.4 + 0.6 * charge), 0.42, flying);
  float alpha = max(max(border * 0.95, sweep * 0.8 * (1.0 - flying)), fill);
  vec3 color = mix(vec3(0.95, 0.10, 0.10), vec3(1.5, 0.55, 0.35), max(border, sweep));
  gl_FragColor = vec4(color, alpha * mix(0.42, 1.0, inside_) * smoothstep(0.0, 0.12, charge + flying));
}
`;

const DARK = new THREE.Color(0x1a0c24);
/** 避ける物の縁は、どれも赤い橙にそろえる。 */
const HOT = new THREE.Color(2.2, 0.62, 0.22);

const body = (): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.35, emissive: 0x5a1a20, emissiveIntensity: 0.5, flatShading: true, fog: false, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 2 });

/** 暗い氷の玉。 */
function orbTemplate(): THREE.Group {
  const geometry = new THREE.IcosahedronGeometry(0.66, 0);
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geometry, body()), new THREE.LineSegments(new THREE.EdgesGeometry(geometry), new THREE.LineBasicMaterial({ color: HOT, fog: false })));
  return group;
}

/** 輪の欠片。長い向きはYで、奥へ反る。溝の筋が、もとの輪の向きを見せる。 */
function arcTemplate(length: number, half: number): THREE.Group {
  const curve = (geometry: THREE.BufferGeometry): THREE.BufferGeometry => {
    const { position } = geometry.attributes;
    for (let index = 0; index < position.count; index += 1) position.setZ(index, position.getZ(index) - position.getY(index) ** 2 / (length * 1.5));
    geometry.computeVertexNormals();
    return geometry;
  };
  const group = new THREE.Group();
  group.add(new THREE.Mesh(curve(new THREE.BoxGeometry(half * 1.9, length, 0.5, 1, 20, 1)), body()));
  const hot = new THREE.MeshBasicMaterial({ color: HOT, fog: false });
  const groove = new THREE.MeshBasicMaterial({ color: HOT.clone().multiplyScalar(0.28), fog: false });
  for (const side of [-1, 1]) group.add(new THREE.Mesh(curve(new THREE.BoxGeometry(0.16, length, 0.6, 1, 20, 1).translate(side * half * 0.95, 0, 0)), hot));
  for (const side of [-0.45, 0, 0.45]) group.add(new THREE.Mesh(curve(new THREE.BoxGeometry(0.07, length * 0.94, 0.56, 1, 20, 1).translate(side * half, 0, 0)), groove));
  return group;
}

/** 予告の印と、そこへ飛んでくる玉と輪の欠片。 */
export class Strikes {
  readonly flying: Flying[] = [];
  /** 自機がいま、攻撃の来る所にいるか。 */
  threatened = false;
  private readonly orb = orbTemplate();
  private readonly arcs = { vertical: arcTemplate(ARC_LENGTH.vertical, ARC_HALF), horizontal: arcTemplate(ARC_LENGTH.horizontal, ARC_HALF) };
  private readonly plane = new THREE.PlaneGeometry(2, 2);

  constructor(private readonly scene: THREE.Scene) {}

  /** 先に描いておく物。最初の攻撃で引っかからないようにする。 */
  samples(): THREE.Object3D[] {
    return [this.orb.clone(), this.arcs.vertical.clone(), this.mark({ shape: 'orb', x: 0, y: 0, half: 1 })];
  }

  private mark(strike: Strike): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
    const reach = GAME_CONFIG.shipHitRadius * 0.6;
    const extent = strike.shape === 'orb' ? [(strike.half + reach) * 1.07, (strike.half + reach) * 1.07] : strike.shape === 'vertical' ? [strike.half, 4.6] : [9.5, strike.half];
    const mesh = new THREE.Mesh(
      this.plane,
      new THREE.ShaderMaterial({
        vertexShader: MARK_VERTEX,
        fragmentShader: MARK_FRAGMENT,
        uniforms: { charge: { value: 0 }, flying: { value: 0 }, inside_: { value: 0 }, extent: { value: new THREE.Vector2(extent[0], extent[1]) }, round_: { value: strike.shape === 'orb' ? 1 : 0 } },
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
      const object = strike.shape === 'orb' ? this.orb.clone() : this.arcs[strike.shape].clone();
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
    this.threatened = false;
    for (let index = this.flying.length - 1; index >= 0; index -= 1) {
      const item = this.flying[index];
      const before = item.age;
      item.age += delta;
      const warn = WARN_TIME + item.delay;
      const charge = THREE.MathUtils.clamp((item.age - item.delay) / WARN_TIME, 0, 1);
      const flight = (item.age - warn) / FLIGHT_TIME;
      item.mark.material.uniforms.charge.value = charge;
      item.mark.material.uniforms.flying.value = flight > 0 ? 1 : 0;
      const threatened = strikeHits(item.strike, ship.x, ship.y);
      item.mark.material.uniforms.inside_.value = THREE.MathUtils.damp(item.mark.material.uniforms.inside_.value, threatened ? 1 : 0, 18, delta);
      if (threatened && flight < 1 && charge > 0) this.threatened = true;
      if (before < warn && item.age >= warn) launched = true;
      item.object.visible = flight > 0;
      if (flight > 0) {
        const { strike, object } = item;
        // 自機の面を過ぎても、同じ向きのまま抜けていく。
        object.position.set(THREE.MathUtils.lerp(item.from.x, strike.x, flight), THREE.MathUtils.lerp(item.from.y, strike.y, flight), item.from.z * (1 - flight));
        object.scale.setScalar(Math.min(1, 0.35 + flight * 1.1));
        if (strike.shape === 'orb') object.rotation.z += delta * 7;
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

  /** 範囲の中を飛んでいる玉を消し、消した場所を返す。輪の欠片は大きいので消えない。 */
  sweep(center: THREE.Vector3, radius: number, depth: number): THREE.Vector3[] {
    const swept: THREE.Vector3[] = [];
    for (let index = this.flying.length - 1; index >= 0; index -= 1) {
      const { object, strike } = this.flying[index];
      if (!object.visible || strike.shape !== 'orb') continue;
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
    this.threatened = false;
    while (this.flying.length) this.removeAt(this.flying.length - 1);
  }
}
