import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { calculateShotVelocity, segmentIntersectsSphere } from './aiming';
import { GAME_CONFIG, ITEM_PRESENTATION, type WeaponId } from './config';
import type { Explosions } from './fx/Explosions';
import { rootPath, writeRibbon } from './fx/Ribbon';
import type { PlayerShip } from './PlayerShip';
import { GLOW_TEXTURE } from './PlayerShip';
import { buildChain, createSpreadTargets, distanceToSegment, nearestTarget, rootDepth, steerTowards, sunFocus, weaponSpec } from './weapons';

/** 弾が当たる球。飛来物と、ボスの弱点や葉が、この形で渡ってくる。 */
export interface WeaponTarget {
  id: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  radius: number;
  hp: number;
}

export type HitHandler = (target: WeaponTarget, damage: number, point: THREE.Vector3) => void;

export interface WeaponFrame {
  weapon: WeaponId;
  level: number;
  overdrive: boolean;
  firing: boolean;
  aimPoint: THREE.Vector3;
  hazards: readonly WeaponTarget[];
  /** 波紋が通った場所。範囲の中を飛ぶ実を消す。 */
  onSweep: (center: THREE.Vector3, radius: number) => void;
}

interface Bolt {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  damage: number;
}

interface Missile {
  object: THREE.Object3D;
  velocity: THREE.Vector3;
  targetId: number | null;
  age: number;
  damage: number;
  trail: THREE.Vector3[];
  vine: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
}

interface WaveRing {
  group: THREE.Group;
  velocity: THREE.Vector3;
  radius: number;
  maxRadius: number;
  age: number;
  damage: number;
  hit: Set<number>;
}

interface RootStrand {
  core: THREE.Group;
  glow: THREE.Group;
  face: THREE.MeshBasicMaterial;
  age: number;
  life: number;
}

const BEAM_VERTEX = /* glsl */ `
varying vec2 vUv;
varying float vFacing;
void main() {
  vUv = uv;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vec3 viewNormal = normalize(normalMatrix * normal);
  vFacing = abs(dot(viewNormal, normalize(-mvPosition.xyz)));
  gl_Position = projectionMatrix * mvPosition;
}
`;

const BEAM_FRAGMENT = /* glsl */ `
uniform float time;
uniform float intensity;
uniform vec3 color;
uniform float sharpness;
varying vec2 vUv;
varying float vFacing;
void main() {
  float pulse = 0.75 + 0.25 * sin(vUv.y * 160.0 - time * 70.0);
  float fadeEnd = smoothstep(1.0, 0.82, vUv.y) * smoothstep(0.0, 0.01, vUv.y);
  float body = pow(vFacing, sharpness);
  gl_FragColor = vec4(color * body * pulse * fadeEnd * intensity, 1.0);
}
`;

function hdr(hex: number, gain: number): THREE.Color {
  return new THREE.Color(hex).multiplyScalar(gain);
}

/** 武器ごとの弾（花粉、つる、日ざし、波紋、根）の生成と命中判定。命中の結果処理はゲーム側へ渡す。 */
export class WeaponSystem {
  private readonly bolts: Bolt[] = [];
  private readonly missiles: Missile[] = [];
  private readonly waves: WaveRing[] = [];
  private readonly roots: RootStrand[] = [];
  private cooldown = 0;
  private muzzleToggle = 0;
  private laserTick = 0;
  private focusId: number | null = null;
  private focusTime = 0;
  private readonly vineMaterial = new THREE.MeshBasicMaterial({ color: hdr(0x2fc765, 0.9), side: THREE.DoubleSide });
  private readonly rootSheath = new THREE.MeshBasicMaterial({ color: 0x4a2a1c, side: THREE.DoubleSide });
  private readonly boltGeometry: THREE.BufferGeometry;
  private readonly boltCoreMaterial: THREE.MeshBasicMaterial;
  private readonly boltOuterMaterial: THREE.MeshBasicMaterial;
  /** 粒の後ろ側だけに見せる濃い縁。明るい花びらの前でも弾が溶けない。 */
  private readonly boltSheathMaterial = new THREE.MeshBasicMaterial({ color: 0x4a2404, side: THREE.BackSide });
  private readonly boltSheathGeometry = new THREE.IcosahedronGeometry(0.29, 1).scale(1, 1, 2.1);
  /** 波紋の弾は、切れた三つの弧。閉じた輪にすると、アイテムを包む玉と紛れる。 */
  private readonly waveGeometry = mergeGeometries([0, 1, 2].map((part) => new THREE.TorusGeometry(1, 0.04, 6, 24, 1.15).rotateZ((part / 3) * Math.PI * 2 + 0.47)));
  private readonly waveMaterial: THREE.MeshBasicMaterial;
  private readonly waveInnerMaterial: THREE.MeshBasicMaterial;
  private readonly beam = new THREE.Group();
  private readonly beamCore: THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>;
  private readonly beamOuter: THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>;
  private readonly beamMuzzle: THREE.Sprite;
  private beamIntensity = 0;
  private readonly origin = new THREE.Vector3();
  private readonly scratch = new THREE.Vector3();
  private readonly forward = new THREE.Vector3(0, 0, -1);

  constructor(
    private readonly scene: THREE.Scene,
    private readonly explosions: Explosions,
    private readonly vineTemplate: THREE.Object3D,
    private readonly ship: PlayerShip,
    private readonly onFire: (weapon: WeaponId) => void = () => undefined,
  ) {
    this.boltGeometry = new THREE.IcosahedronGeometry(0.19, 1).scale(1, 1, 2);
    this.boltCoreMaterial = new THREE.MeshBasicMaterial({ color: hdr(0xfff0b0, 2.6) });
    this.boltOuterMaterial = new THREE.MeshBasicMaterial({ color: hdr(0xffc227, 1.9) });
    this.waveMaterial = new THREE.MeshBasicMaterial({ color: hdr(0x4fa8ff, 1.5), transparent: true, depthWrite: false });
    this.waveInnerMaterial = new THREE.MeshBasicMaterial({ color: hdr(0xd8efff, 1.2), transparent: true, depthWrite: false });

    const beamGeometry = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true).translate(0, 0.5, 0).rotateX(-Math.PI / 2);
    const makeBeam = (color: THREE.Color, sharpness: number) =>
      new THREE.Mesh(
        beamGeometry,
        new THREE.ShaderMaterial({
          vertexShader: BEAM_VERTEX,
          fragmentShader: BEAM_FRAGMENT,
          uniforms: { time: { value: 0 }, intensity: { value: 0 }, color: { value: color }, sharpness: { value: sharpness } },
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
    this.beamCore = makeBeam(new THREE.Color(2.8, 2.5, 1.8), 2.5);
    this.beamOuter = makeBeam(hdr(0xff8a3c, 1.5), 1.2);
    this.beamMuzzle = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: GLOW_TEXTURE(), color: 0xffc890, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
    );
    this.beam.add(this.beamCore, this.beamOuter, this.beamMuzzle);
    this.beam.visible = false;
    this.scene.add(this.beam);
  }

  update(delta: number, elapsed: number, frame: WeaponFrame, camera: THREE.Camera, onHit: HitHandler): void {
    this.cooldown = Math.max(0, this.cooldown - delta);
    const spec = weaponSpec(frame.weapon, frame.level);
    const interval = spec.interval * (frame.overdrive ? 0.55 : 1);
    if (frame.firing && frame.weapon !== 'sun' && this.cooldown <= 0) {
      this.cooldown = interval;
      this.fire(frame, camera, onHit);
      this.onFire(frame.weapon);
    }
    this.updateLaser(delta, elapsed, frame, onHit);
    this.updateBolts(delta, frame.hazards, onHit);
    this.updateMissiles(delta, camera, frame.hazards, onHit);
    this.updateWaves(delta, frame.hazards, onHit, frame.onSweep);
    this.updateRoots(delta);
  }

  private muzzle(index: number, target: THREE.Vector3): THREE.Vector3 {
    const muzzles = this.ship.muzzles;
    if (muzzles.length === 0) return target.copy(this.ship.root.position);
    return muzzles[index % muzzles.length].getWorldPosition(target);
  }

  private fire(frame: WeaponFrame, camera: THREE.Camera, onHit: HitHandler): void {
    const spec = weaponSpec(frame.weapon, frame.level);
    const color = new THREE.Color(ITEM_PRESENTATION[frame.weapon].color);
    switch (frame.weapon) {
      case 'pollen': {
        const targets = createSpreadTargets(frame.aimPoint, spec.width, spec.count);
        targets.forEach((target, index) => {
          const start = this.muzzle(index === 0 ? 2 : index, new THREE.Vector3());
          this.spawnBolt(start, calculateShotVelocity(start, target, GAME_CONFIG.projectileSpeed * 1.25), spec.damage, index === 0);
        });
        for (let index = 0; index < 2; index += 1) this.explosions.burst(this.muzzle(index, this.scratch), color, 3, 4, 0.5, 0.12);
        break;
      }
      case 'vine': {
        const locked = new Set(this.missiles.map((missile) => missile.targetId).filter((id): id is number => id !== null));
        for (let index = 0; index < spec.count; index += 1) {
          const pods = this.ship.missilePods;
          const pod = pods.length ? pods[(this.muzzleToggle + index) % pods.length] : this.ship.root;
          const start = pod.getWorldPosition(new THREE.Vector3());
          const side = start.x >= this.ship.root.position.x ? 1 : -1;
          const target = nearestTarget(start, frame.hazards, locked, 170) ?? nearestTarget(start, frame.hazards, new Set(), 170);
          if (target) locked.add(target.id);
          this.spawnMissile(start, new THREE.Vector3(side * (6 + Math.random() * 4), 3 + Math.random() * 4, -16), target?.id ?? null, spec.damage);
        }
        this.muzzleToggle += 1;
        break;
      }
      case 'ripple': {
        const start = this.muzzle(2, new THREE.Vector3());
        const direction = frame.aimPoint.clone().sub(start).normalize();
        const group = new THREE.Group();
        const outer = new THREE.Mesh(this.waveGeometry, this.waveMaterial.clone());
        const inner = new THREE.Mesh(this.waveGeometry, this.waveInnerMaterial.clone());
        inner.scale.setScalar(0.76);
        inner.rotation.z = Math.PI / 3;
        const heart = new THREE.Mesh(this.waveGeometry, this.waveMaterial.clone());
        heart.scale.setScalar(0.5);
        group.add(outer, inner, heart);
        group.position.copy(start);
        group.quaternion.setFromUnitVectors(this.forward, direction);
        group.scale.setScalar(0.5);
        this.scene.add(group);
        this.waves.push({ group, velocity: direction.multiplyScalar(50), radius: 0.5, maxRadius: spec.width, age: 0, damage: spec.damage, hit: new Set() });
        this.explosions.burst(start, color, 6, 6, 0.7, 0.2);
        break;
      }
      case 'root': {
        const start = this.muzzle(2, new THREE.Vector3());
        const chain = buildChain(start, frame.hazards, spec.count, spec.range, 80);
        let from = start;
        if (chain.length === 0) {
          const end = frame.aimPoint.clone().add(new THREE.Vector3((Math.random() - 0.5) * 4, (Math.random() - 0.5) * 3, 0));
          this.spawnRoot(start, end, camera, 0.7);
        }
        const depth = rootDepth(spec.count, chain.length);
        for (const hazard of chain) {
          const end = hazard.position.clone().add(new THREE.Vector3().randomDirection().multiplyScalar(hazard.radius * 0.35));
          this.spawnRoot(from, end, camera, 0.8 + depth * 0.25);
          this.explosions.impact(end, color, hazard.velocity, 0.8);
          onHit(hazard, spec.damage * depth, end);
          from = end;
        }
        this.explosions.burst(start, color, 5, 5, 0.6, 0.15);
        break;
      }
      case 'sun':
        break;
    }
  }

  private spawnBolt(start: THREE.Vector3, velocity: THREE.Vector3, damage: number, center: boolean): void {
    const mesh = new THREE.Mesh(this.boltGeometry, center ? this.boltCoreMaterial : this.boltOuterMaterial);
    mesh.position.copy(start);
    mesh.quaternion.setFromUnitVectors(this.forward, this.scratch.copy(velocity).normalize());
    mesh.add(new THREE.Mesh(this.boltSheathGeometry, this.boltSheathMaterial));
    if (!center) mesh.scale.set(0.8, 0.8, 0.75);
    this.scene.add(mesh);
    this.bolts.push({ mesh, velocity, damage });
  }

  private spawnMissile(start: THREE.Vector3, velocity: THREE.Vector3, targetId: number | null, damage: number): void {
    const object = this.vineTemplate.clone(true);
    object.position.copy(start);
    const vine = new THREE.Mesh(new THREE.BufferGeometry(), this.vineMaterial);
    vine.frustumCulled = false;
    this.scene.add(object, vine);
    this.missiles.push({ object, velocity, targetId, age: 0, damage, trail: Array.from({ length: 12 }, () => start.clone()), vine });
  }

  /** 伸びた根。太い一本から、細い枝が途中で分かれる。明るい花びらの前でも読めるよう、土の色で縁どる。 */
  private spawnRoot(start: THREE.Vector3, end: THREE.Vector3, camera: THREE.Camera, strength: number): void {
    const main = rootPath(start, end, 14, 0.07);
    const strands = [{ points: main, width: 0.2 * strength }];
    for (const at of [5, 8, 10]) {
      const tip = main[at].clone().lerp(end, 0.45).add(new THREE.Vector3((Math.random() - 0.5) * 3.4, (Math.random() - 0.5) * 2.6, 0));
      strands.push({ points: rootPath(main[at], tip, 7, 0.12), width: 0.1 * strength });
    }
    const core = new THREE.Group();
    const glow = new THREE.Group();
    const face = new THREE.MeshBasicMaterial({ color: hdr(0xfff0d4, 1.9), transparent: true, side: THREE.DoubleSide });
    for (const { points, width } of strands) {
      for (const [parent, material, scale] of [[core, face, 1], [glow, this.rootSheath, 2.1]] as const) {
        const geometry = new THREE.BufferGeometry();
        writeRibbon(geometry, points, width * scale, camera.position, 0.7);
        const mesh = new THREE.Mesh(geometry, material);
        mesh.frustumCulled = false;
        mesh.renderOrder = parent === core ? 2 : 1;
        parent.add(mesh);
      }
    }
    this.scene.add(glow, core);
    this.roots.push({ core, glow, face, age: 0, life: 0.15 });
  }

  private updateLaser(delta: number, elapsed: number, frame: WeaponFrame, onHit: HitHandler): void {
    const active = frame.weapon === 'sun' && frame.firing;
    this.beamIntensity = THREE.MathUtils.damp(this.beamIntensity, active ? 1 : 0, active ? 30 : 18, delta);
    this.beam.visible = this.beamIntensity > 0.02;
    if (!this.beam.visible) return;
    const spec = weaponSpec('sun', frame.weapon === 'sun' ? frame.level : 1);
    const start = this.muzzle(2, this.origin);
    const direction = this.scratch.copy(frame.aimPoint).sub(start).normalize();
    const end = start.clone().addScaledVector(direction, spec.range);
    this.beam.position.copy(start);
    this.beam.quaternion.setFromUnitVectors(this.forward, direction);
    // 同じ物へ当て続けるほど、太く明るくなる。
    const focus = active ? sunFocus(this.focusTime) : 1;
    const flicker = (1 + Math.sin(elapsed * 90) * 0.06) * (0.7 + 0.3 * focus);
    this.beamCore.scale.set(spec.width * 0.32 * flicker, spec.width * 0.32 * flicker, spec.range);
    this.beamOuter.scale.set(spec.width * flicker, spec.width * flicker, spec.range);
    for (const mesh of [this.beamCore, this.beamOuter]) {
      mesh.material.uniforms.time.value = elapsed;
      mesh.material.uniforms.intensity.value = this.beamIntensity * (0.75 + 0.35 * focus);
    }
    this.beamMuzzle.scale.setScalar((1.6 + spec.width * 3) * this.beamIntensity * flicker);
    if (!active) {
      this.focusId = null;
      this.focusTime = 0;
      return;
    }
    this.laserTick -= delta;
    const emit = this.laserTick <= 0;
    if (emit) this.laserTick = spec.interval;
    const damage = spec.damage * delta * (frame.overdrive ? 1.6 : 1) * focus;
    let first: WeaponTarget | null = null;
    const color = new THREE.Color(ITEM_PRESENTATION.sun.color);
    for (const hazard of frame.hazards) {
      if (hazard.position.z > start.z + 1) continue;
      if (distanceToSegment(hazard.position, start, end) > hazard.radius + spec.width * 0.5) continue;
      if (!first || hazard.position.z > first.position.z) first = hazard;
      const point = hazard.position.clone().addScaledVector(direction, -hazard.radius * 0.8);
      if (emit) this.explosions.impact(point, color, hazard.velocity, 0.6);
      onHit(hazard, damage, point);
    }
    this.focusTime = first && first.id === this.focusId ? this.focusTime + delta : 0;
    this.focusId = first?.id ?? null;
  }

  private updateBolts(delta: number, hazards: readonly WeaponTarget[], onHit: HitHandler): void {
    const previous = new THREE.Vector3();
    for (let index = this.bolts.length - 1; index >= 0; index -= 1) {
      const bolt = this.bolts[index];
      previous.copy(bolt.mesh.position);
      bolt.mesh.position.addScaledVector(bolt.velocity, delta);
      const hazard = hazards.find((candidate) => candidate.hp > 0 && segmentIntersectsSphere(previous, bolt.mesh.position, candidate.position, candidate.radius));
      if (hazard) {
        const point = bolt.mesh.position.clone();
        this.explosions.impact(point, new THREE.Color(ITEM_PRESENTATION.pollen.color), hazard.velocity, 0.5);
        onHit(hazard, bolt.damage, point);
        this.removeAt(this.bolts, index, (item) => item.mesh.removeFromParent());
        continue;
      }
      if (bolt.mesh.position.z < GAME_CONFIG.spawnZ - 20) this.removeAt(this.bolts, index, (item) => item.mesh.removeFromParent());
    }
  }

  private readonly dropMissile = (item: Missile): void => {
    item.object.removeFromParent();
    item.vine.removeFromParent();
    item.vine.geometry.dispose();
  };

  private updateMissiles(delta: number, camera: THREE.Camera, hazards: readonly WeaponTarget[], onHit: HitHandler): void {
    const flame = new THREE.Color(0.3, 1.1, 0.5);
    for (let index = this.missiles.length - 1; index >= 0; index -= 1) {
      const missile = this.missiles[index];
      missile.age += delta;
      let target = missile.targetId === null ? undefined : hazards.find((hazard) => hazard.id === missile.targetId && hazard.hp > 0);
      if (!target && missile.age > 0.1) {
        target = nearestTarget(missile.object.position, hazards, new Set(), 140) ?? undefined;
        missile.targetId = target?.id ?? null;
      }
      const speed = Math.min(72, missile.velocity.length() + 95 * delta);
      missile.velocity.setLength(speed);
      if (target && missile.age > 0.12) {
        const turnRate = 3 + missile.age * 6;
        missile.velocity.copy(steerTowards(missile.velocity, missile.object.position, target.position, turnRate, delta));
      } else if (missile.age > 0.35) {
        missile.velocity.copy(steerTowards(missile.velocity, missile.object.position, missile.object.position.clone().add(this.forward), 2, delta));
      }
      missile.object.position.addScaledVector(missile.velocity, delta);
      missile.object.quaternion.setFromUnitVectors(this.forward, this.scratch.copy(missile.velocity).normalize());
      missile.object.rotateZ(missile.age * 9);
      // 通った跡に、つるが伸びる。
      missile.trail.unshift(missile.object.position.clone());
      missile.trail.length = 12;
      writeRibbon(missile.vine.geometry, missile.trail, 0.2, camera.position, 0.85);
      const hit = hazards.find((hazard) => hazard.hp > 0 && hazard.position.distanceTo(missile.object.position) < hazard.radius + 0.45);
      if (hit) {
        const point = missile.object.position.clone();
        this.explosions.impact(point, flame, hit.velocity, 1.2);
        this.explosions.burst(point, flame, 6, 9, 0.5, 0.18);
        onHit(hit, missile.damage, point);
        this.removeAt(this.missiles, index, this.dropMissile);
        continue;
      }
      if (missile.age > 3.6 || missile.object.position.z < GAME_CONFIG.spawnZ - 30) {
        this.explosions.burst(missile.object.position, flame, 4, 5, 0.4, 0.18);
        this.removeAt(this.missiles, index, this.dropMissile);
      }
    }
  }

  private updateWaves(delta: number, hazards: readonly WeaponTarget[], onHit: HitHandler, onSweep: WeaponFrame['onSweep']): void {
    const lateral = new THREE.Vector3();
    const color = new THREE.Color(ITEM_PRESENTATION.ripple.color);
    for (let index = this.waves.length - 1; index >= 0; index -= 1) {
      const wave = this.waves[index];
      wave.age += delta;
      wave.radius = THREE.MathUtils.lerp(0.5, wave.maxRadius, 1 - Math.exp(-wave.age * 5));
      wave.group.position.addScaledVector(wave.velocity, delta);
      wave.group.scale.setScalar(wave.radius);
      wave.group.rotation.z += delta * 3;
      const fade = Math.min(1, wave.age * 8) * Math.max(0, 1 - Math.max(0, wave.age - 1.2) / 1.0);
      for (const child of wave.group.children) ((child as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = fade;
      onSweep(wave.group.position, wave.radius);
      for (const hazard of hazards) {
        if (hazard.hp <= 0 || wave.hit.has(hazard.id)) continue;
        if (Math.abs(hazard.position.z - wave.group.position.z) > hazard.radius + 1) continue;
        lateral.set(hazard.position.x - wave.group.position.x, hazard.position.y - wave.group.position.y, 0);
        if (lateral.length() > wave.radius + hazard.radius * 0.6) continue;
        wave.hit.add(hazard.id);
        const point = hazard.position.clone();
        this.explosions.impact(point, color, hazard.velocity, 0.9);
        onHit(hazard, wave.damage, point);
      }
      if (wave.age > 2.2) {
        this.removeAt(this.waves, index, (item) => {
          item.group.removeFromParent();
          item.group.children.forEach((child) => ((child as THREE.Mesh).material as THREE.Material).dispose());
        });
      }
    }
  }

  private updateRoots(delta: number): void {
    for (let index = this.roots.length - 1; index >= 0; index -= 1) {
      const bolt = this.roots[index];
      bolt.age += delta;
      const fade = Math.max(0, 1 - bolt.age / bolt.life);
      bolt.face.opacity = Math.min(1, fade * 1.6);
      bolt.glow.visible = fade > 0.35;
      if (bolt.age >= bolt.life) {
        this.removeAt(this.roots, index, (item) => {
          for (const group of [item.core, item.glow]) {
            group.removeFromParent();
            for (const child of group.children) (child as THREE.Mesh).geometry.dispose();
          }
          item.face.dispose();
        });
      }
    }
  }

  private removeAt<T>(list: T[], index: number, cleanup: (item: T) => void): void {
    const [item] = list.splice(index, 1);
    if (item) cleanup(item);
  }

  clear(): void {
    while (this.bolts.length) this.removeAt(this.bolts, 0, (item) => item.mesh.removeFromParent());
    while (this.missiles.length) this.removeAt(this.missiles, 0, this.dropMissile);
    this.updateWaves(10, [], () => undefined, () => undefined);
    this.updateRoots(10);
    this.beamIntensity = 0;
    this.beam.visible = false;
    this.cooldown = 0;
  }
}
