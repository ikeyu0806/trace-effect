import * as THREE from 'three';
import { HAZARD_STATS, type HazardKind } from './config';
import { maxPips, remainingPips } from './integrity';
import { dream, type DreamTemplates } from './space/dreams';
import type { Air } from './space/matter';

/** まっすぐな通路の座標から、画面の中の曲がった位置への差。 */
export type Bend = (z: number, out: THREE.Vector3) => THREE.Vector3;

export interface Hazard {
  id: number;
  kind: HazardKind;
  object: THREE.Object3D;
  /** まっすぐな通路の中の位置。当たりと動きは、ここで計算する。 */
  lane: THREE.Vector3;
  /** 画面の中の位置。弾と狙いは、ここへ向かう。 */
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  hp: number;
  maxHp: number;
  radius: number;
  flash: number;
  age: number;
  /** 揺れて飛ぶ傘の、揺れの中心と始まり。 */
  sway: { x: number; phase: number };
  /** 窓が破片をこぼすまでの秒。 */
  spill: number;
  /** 重力波に引き止められている残りの秒。 */
  held: number;
  light: { hurt: { value: number }; edge: THREE.LineBasicMaterial; base: THREE.Color };
  pips: THREE.Sprite[];
}

const PIP_LIVE = new THREE.Color(1.0, 0.92, 0.97);
const PIP_CRITICAL = new THREE.Color(1.0, 0.34, 0.3);
const PIP_GONE = new THREE.Color(0.1, 0.12, 0.18);
const FLASH = new THREE.Color(3, 2.4, 3);
/** 窓が止まって、破片をこぼす所。 */
export const WINDOW_STOP = -36;
const WINDOW_STAY = 5.2;
const SWAY = { reach: 3.4, rate: 1.7 };
const HELD_SPEED = 0.35;

/** 明るい氷の前でも暗い宇宙の前でも数えられるよう、濃い縁を付けた点。 */
const PIP_TEXTURE = (() => {
  let texture: THREE.Texture | null = null;
  return () => {
    if (texture) return texture;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D canvas is unavailable');
    for (const [fill, radius] of [['#04101f', 30], ['#fff', 19]] as const) {
      context.fillStyle = fill;
      context.beginPath();
      context.arc(32, 32, radius, 0, Math.PI * 2);
      context.fill();
    }
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  };
})();

/** 惑星からこぼれた夢のかけら（破片、窓、傘、階段、街灯）の生成・移動・被弾発光・破棄を扱う。 */
export class HazardField {
  readonly hazards: Hazard[] = [];
  private nextId = 1;
  private readonly turn = new THREE.Vector3();
  private readonly pipMaterials = {
    live: this.pipMaterial(PIP_LIVE, 1), critical: this.pipMaterial(PIP_CRITICAL, 1), gone: this.pipMaterial(PIP_GONE, 0.3),
  };

  constructor(private readonly templates: DreamTemplates, private readonly air: Air, private readonly scene: THREE.Scene, private readonly bendAt: Bend) {}

  private pipMaterial(color: THREE.Color, opacity: number): THREE.SpriteMaterial {
    return new THREE.SpriteMaterial({ map: PIP_TEXTURE(), color, opacity, depthWrite: false, transparent: true });
  }

  /** 先に一度描いておく物。最初の撃破で画面が止まらないようにする。 */
  samples(): THREE.Object3D[] {
    return [...Object.values(this.templates).map((template) => dream(this.air, template).object), new THREE.Sprite(this.pipMaterials.live)];
  }

  spawn(kind: HazardKind, lane: THREE.Vector3, velocity: THREE.Vector3): Hazard {
    const stats = HAZARD_STATS[kind];
    const { object: body, hurt, edge } = dream(this.air, this.templates[kind]);
    body.scale.setScalar(stats.radius);
    const any = (reach: number) => (Math.random() - 0.5) * 2 * reach;
    // 形が読める向きを保ち、少しだけ傾ける。
    if (kind === 'window') body.rotation.set(any(0.3), any(0.5), any(0.5));
    else if (kind === 'umbrella') body.rotation.set(-0.9 + any(0.3), any(0.4), any(0.3));
    else if (kind === 'lamp') body.rotation.set(any(0.25), any(1), any(0.45));
    else body.rotation.set(any(1.2), any(1.2), any(Math.PI));
    const object = new THREE.Group();
    object.add(body);
    const pips = this.createPips(stats.hp, stats.radius);
    object.add(...pips);
    const spin = new THREE.Vector3(any(0.6), any(0.6), any(0.6));
    if (kind === 'stairs') spin.set(0.12, 0.1, 0.9 * Math.sign(any(1) || 1));
    if (kind === 'umbrella') spin.set(0, 2.6, 0);
    if (kind === 'window') spin.set(0, 0, any(0.25));
    if (kind === 'lamp') spin.set(0, 0.5, any(0.2));
    const hazard: Hazard = {
      id: this.nextId++, kind, object, lane: lane.clone(), position: object.position, velocity: velocity.clone(), spin, hp: stats.hp, maxHp: stats.hp, radius: stats.radius,
      flash: 0, age: 0, sway: { x: lane.x, phase: Math.random() * Math.PI * 2 }, spill: 0.9, held: 0, light: { hurt, edge, base: edge.color.clone() }, pips,
    };
    object.position.copy(lane).add(this.bendAt(lane.z, this.turn));
    this.scene.add(object);
    this.hazards.push(hazard);
    this.refreshPips(hazard);
    return hazard;
  }

  private createPips(maxHp: number, radius: number): THREE.Sprite[] {
    const count = maxPips(maxHp);
    const spacing = Math.min(0.38, (radius * 1.7) / Math.max(1, count - 1));
    return Array.from({ length: count }, (_, index) => {
      const pip = new THREE.Sprite(this.pipMaterials.live);
      pip.position.set((index - (count - 1) * 0.5) * spacing, radius + 0.55, 0);
      pip.scale.setScalar(0.3);
      return pip;
    });
  }

  private refreshPips(hazard: Hazard): void {
    const live = remainingPips(hazard.hp);
    const { live: full, critical, gone } = this.pipMaterials;
    hazard.pips.forEach((pip, index) => (pip.material = index >= live ? gone : live <= 2 && hazard.maxHp > 2 ? critical : full));
  }

  /** ほどけたらtrue。 */
  damage(hazard: Hazard, amount: number): boolean {
    if (hazard.hp <= 0) return false;
    hazard.hp -= amount;
    hazard.flash = Math.min(1, hazard.flash + 0.6);
    this.refreshPips(hazard);
    return hazard.hp <= 0;
  }

  /** 壁や柱の中を通らないよう、置く側が直す。 */
  keep: (lane: THREE.Vector3, radius: number) => void = () => undefined;

  /** onSpillは、窓が破片をこぼすとき。 */
  update(delta: number, onSpill: (from: Hazard) => void = () => undefined): void {
    for (const hazard of [...this.hazards]) {
      hazard.held = Math.max(0, hazard.held - delta);
      const step = delta * (hazard.held > 0 ? HELD_SPEED : 1);
      hazard.age += step;
      this.steer(hazard, step, onSpill);
      hazard.lane.addScaledVector(hazard.velocity, step);
      this.keep(hazard.lane, hazard.radius);
      hazard.position.copy(hazard.lane).add(this.bendAt(hazard.lane.z, this.turn));
      const body = hazard.object.children[0];
      body.rotation.x += hazard.spin.x * step;
      if (hazard.kind === 'umbrella') body.rotateY(hazard.spin.y * step);
      else body.rotation.y += hazard.spin.y * step;
      body.rotation.z += hazard.spin.z * step;
      // 遠くで急に現れないよう、出た直後は拡大しながら見せる。
      hazard.object.scale.setScalar(Math.min(1, 0.3 + hazard.age * 1.4));
      hazard.flash = Math.max(0, hazard.flash - delta * 10);
      const broken = 1 - Math.max(0, hazard.hp) / hazard.maxHp;
      const { hurt, edge, base } = hazard.light;
      hurt.value = Math.max(hazard.flash * 0.55, broken * 0.16);
      edge.color.copy(base).lerp(FLASH, hazard.flash * 0.8);
      const near = THREE.MathUtils.clamp((hazard.lane.z + 110) / 90, 0.15, 1);
      for (const pip of hazard.pips) pip.scale.setScalar(0.36 - near * 0.06);
    }
  }

  private steer(hazard: Hazard, step: number, onSpill: (from: Hazard) => void): void {
    if (hazard.kind === 'umbrella') {
      hazard.velocity.x = Math.cos(hazard.age * SWAY.rate + hazard.sway.phase) * SWAY.reach * SWAY.rate;
      return;
    }
    if (hazard.kind !== 'window' || hazard.sway.phase === Infinity || hazard.lane.z < WINDOW_STOP) return;
    // 窓は手前で止まり、破片をこぼしてから、通り過ぎる。
    if (hazard.sway.phase >= 0) {
      hazard.sway = { x: hazard.velocity.z, phase: -WINDOW_STAY };
      hazard.velocity.set(0, 0, 0);
    }
    hazard.sway.phase += step;
    hazard.velocity.set(Math.sin(hazard.age * 1.1) * 1.6, Math.cos(hazard.age * 0.9) * 0.8, 0);
    hazard.spill -= step;
    if (hazard.spill <= 0) {
      hazard.spill = 1.7;
      onSpill(hazard);
    }
    if (hazard.sway.phase >= 0) {
      hazard.velocity.set(0, 0, hazard.sway.x);
      hazard.sway.phase = Infinity;
    }
  }

  remove(hazard: Hazard): void {
    const index = this.hazards.indexOf(hazard);
    if (index >= 0) this.hazards.splice(index, 1);
    hazard.object.removeFromParent();
    hazard.object.children[0].traverse((child) => {
      if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) (child.material as THREE.Material).dispose();
    });
  }

  clear(): void {
    while (this.hazards.length) this.remove(this.hazards[this.hazards.length - 1]);
  }
}

/** 環の上を漂う、当たる氷。撃っても壊れず、弾もさえぎる。白く光る縁が印。 */
export interface Boulder {
  lane: THREE.Vector3;
  velocity: THREE.Vector3;
  radius: number;
  object: THREE.Object3D;
  spin: THREE.Vector3;
}

export class BoulderField {
  readonly boulders: Boulder[] = [];

  constructor(private readonly template: THREE.Object3D, private readonly scene: THREE.Scene) {}

  spawn(lane: THREE.Vector3, velocity: THREE.Vector3, radius: number): void {
    const object = this.template.clone(true);
    object.rotation.set(Math.random() * 6, Math.random() * 6, 0);
    object.scale.setScalar(radius);
    object.position.copy(lane);
    this.scene.add(object);
    this.boulders.push({ lane: object.position, velocity: velocity.clone(), radius, object, spin: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, 0) });
  }

  update(delta: number): void {
    for (const boulder of [...this.boulders]) {
      boulder.lane.addScaledVector(boulder.velocity, delta);
      boulder.object.rotation.x += boulder.spin.x * delta;
      boulder.object.rotation.y += boulder.spin.y * delta;
      if (boulder.lane.z < 16) continue;
      boulder.object.removeFromParent();
      this.boulders.splice(this.boulders.indexOf(boulder), 1);
    }
  }

  clear(): void {
    for (const { object } of this.boulders) object.removeFromParent();
    this.boulders.length = 0;
  }
}
