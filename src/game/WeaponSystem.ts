import * as THREE from 'three';
import { ITEM_PRESENTATION, type WeaponId } from './config';
import type { Explosions } from './fx/Explosions';
import type { PlayerShip } from './PlayerShip';
import { GLOW_TEXTURE } from './PlayerShip';
import { leadPoint, type AimCandidate } from './targeting';
import { buildChain, distanceToSegment, linkDepth, scatterTargets, steerTowards, weaponSpec } from './weapons';

/** 弾が当たる球。飛来物と、ボスの弱点や殻が、この形で渡ってくる。 */
export type WeaponTarget = AimCandidate;
export type HitHandler = (target: WeaponTarget, damage: number, point: THREE.Vector3) => void;

export interface WeaponFrame {
  weapon: WeaponId;
  level: number;
  overdrive: boolean;
  firing: boolean;
  /** いま狙っている相手。いなければ、aheadへまっすぐ撃つ。 */
  target: WeaponTarget | null;
  ahead: THREE.Vector3;
  /** 撃てる相手を、先に狙う順に並べたもの。 */
  ranked: readonly WeaponTarget[];
  hazards: readonly WeaponTarget[];
  /** 壁や氷の中か。弾はそこで消える。 */
  blocked: (point: THREE.Vector3) => boolean;
  /** 重力波が届いた相手を引き止める。 */
  onHold: (target: WeaponTarget) => void;
  /** 重力波が通った場所。範囲の中を飛ぶ、ボスの投げた物を消す。 */
  onSweep: (center: THREE.Vector3, radius: number) => void;
}

interface Shot {
  kind: Exclude<WeaponId, 'constellation'>;
  object: THREE.Object3D;
  velocity: THREE.Vector3;
  targetId: number | null;
  damage: number;
  width: number;
  /** 残りの飛べる距離。 */
  left: number;
  age: number;
  /** 貫いた相手。同じ相手には二度当てない。 */
  hit: Set<number>;
}

interface Wave {
  center: THREE.Vector3;
  drift: THREE.Vector3;
  radius: number;
  reach: number;
  age: number;
  damage: number;
  hit: Set<number>;
}

interface Link {
  object: THREE.Group;
  age: number;
}

const FORWARD = new THREE.Vector3(0, 0, -1);
const WAVE_TIME = 0.42;
const LINK_TIME = 0.26;
const ORBIT = { x: 2.9, y: 1.1, speed: 1.9 };
/** 弾が曲がれる速さ（rad/秒）。衛星だけが大きく追う。ほかは、狙いのずれを直す程度。 */
const TURN: Record<Shot['kind'], number> = { meteor: 0.7, satellite: 5.2, comet: 0.9, gravity: 1.4 };

const hdr = (hex: number, gain: number): THREE.Color => new THREE.Color(hex).multiplyScalar(gain);

/** 芯と光の暈を持つ弾の形。材質は武器ごとに一つを使い回す。 */
function shotTemplate(core: THREE.BufferGeometry, coreColor: THREE.Color, glow: THREE.Color, size: number): THREE.Group {
  const group = new THREE.Group();
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW_TEXTURE(), color: glow, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  halo.scale.setScalar(size);
  group.add(new THREE.Mesh(core, new THREE.MeshBasicMaterial({ color: coreColor })), halo);
  return group;
}

/** 彗星の尾。頭から後ろへ、広がりながら薄れる。 */
function cometTail(color: THREE.Color): THREE.Mesh {
  const geometry = new THREE.CylinderGeometry(1, 0.28, 1, 14, 6, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
  return new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: { tint: { value: color } },
      vertexShader: 'varying float vBack; varying vec3 vN; varying vec3 vV; void main() { vBack = position.z; vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -p.xyz; gl_Position = projectionMatrix * p; }',
      fragmentShader: 'uniform vec3 tint; varying float vBack; varying vec3 vN; varying vec3 vV; void main() { float face = abs(dot(normalize(vN), normalize(vV))); gl_FragColor = vec4(tint * pow(max(1.0 - vBack, 0.0), 1.7) * face * face, 1.0); }',
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }),
  );
}

/** 武器5種の弾の生成と当たりの計算。当たった結果の処理は、ゲーム側へ渡す。 */
export class WeaponSystem {
  private readonly shots: Shot[] = [];
  private readonly waves: Wave[] = [];
  private readonly links: Link[] = [];
  private readonly satellites: THREE.Group[] = [];
  private cooldown = 0;
  private turn = 0;
  private readonly templates: Record<Shot['kind'], THREE.Group>;
  private readonly lineGeometry = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, -0.5);
  private readonly lineMaterial = new THREE.MeshBasicMaterial({ color: hdr(0xfff0c8, 1.5) });
  private readonly nodeMaterial = new THREE.SpriteMaterial({ map: GLOW_TEXTURE(), color: hdr(0xfff2d8, 1.8), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  private readonly nodeGeometry = new THREE.OctahedronGeometry(0.34).scale(0.55, 1.5, 0.55);
  private readonly scratch = new THREE.Vector3();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly explosions: Explosions,
    satellite: THREE.Object3D,
    private readonly ship: PlayerShip,
    private readonly onFire: (weapon: WeaponId) => void = () => undefined,
  ) {
    const streak = (radius: number, length: number) => new THREE.CapsuleGeometry(radius, length, 4, 8).rotateX(Math.PI / 2);
    const comet = shotTemplate(new THREE.IcosahedronGeometry(0.5, 2), new THREE.Color(2.2, 2.7, 3), new THREE.Color(0.35, 0.95, 1.7), 4.6);
    const tail = cometTail(new THREE.Color(0.5, 1.25, 2.1));
    tail.scale.set(1, 1, 11);
    comet.add(tail);
    const gravity = shotTemplate(new THREE.IcosahedronGeometry(0.36, 2), new THREE.Color(0.06, 0.04, 0.2), new THREE.Color(0.6, 0.55, 1.7), 3);
    // 二つの弧が回りながら進む。
    for (const from of [0, Math.PI]) gravity.add(new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.07, 6, 20, 2.1).rotateZ(from), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.3, 1.2, 2.6) })));
    this.templates = {
      meteor: shotTemplate(streak(0.1, 1.5), new THREE.Color(1.9, 1.6, 0.95), new THREE.Color(0.55, 0.34, 0.09), 1.3),
      satellite: shotTemplate(streak(0.15, 0.7), new THREE.Color(1.5, 2.7, 2.1), new THREE.Color(0.18, 1.1, 0.6), 2.1),
      comet,
      gravity,
    };
    for (let index = 0; index < 4; index += 1) {
      const object = new THREE.Group();
      const body = satellite.clone(true);
      body.scale.setScalar(0.38);
      object.add(body);
      object.visible = false;
      scene.add(object);
      this.satellites.push(object);
    }
  }

  /** 先に一度描いておく物。 */
  samples(): THREE.Object3D[] {
    return [...Object.values(this.templates).map((template) => template.clone(true)), this.link(new THREE.Vector3(), new THREE.Vector3(0, 0, -3))];
  }

  update(delta: number, elapsed: number, frame: WeaponFrame, onHit: HitHandler): void {
    this.cooldown = Math.max(0, this.cooldown - delta);
    const spec = weaponSpec(frame.weapon, frame.level);
    this.placeSatellites(elapsed, frame.weapon === 'satellite' ? spec.count : 0);
    if (frame.firing && this.cooldown <= 0) {
      this.cooldown = spec.interval * (frame.overdrive ? 0.55 : 1);
      this.fire(frame, onHit);
      this.onFire(frame.weapon);
    }
    this.updateShots(delta, frame, onHit);
    this.updateWaves(delta, frame, onHit);
    this.updateLinks(delta);
  }

  /** 衛星は船のまわりを回る。撃っていない間も見えて、いまの武器が分かる。 */
  private placeSatellites(elapsed: number, count: number): void {
    this.satellites.forEach((object, index) => {
      object.visible = index < count && this.ship.model.visible;
      if (!object.visible) return;
      const angle = elapsed * ORBIT.speed + (index / count) * Math.PI * 2;
      object.position.copy(this.ship.root.position).add(this.scratch.set(Math.cos(angle) * ORBIT.x, 0.35 + Math.sin(angle) * ORBIT.y, Math.sin(angle) * 1.2));
      object.rotation.set(0.3, angle * 0.5, 0.2);
    });
  }

  private bow(): THREE.Vector3 {
    const muzzle = this.ship.muzzles[2];
    return muzzle ? muzzle.getWorldPosition(new THREE.Vector3()) : this.ship.root.position.clone();
  }

  private fire(frame: WeaponFrame, onHit: HitHandler): void {
    const { weapon, target, ahead } = frame;
    const spec = weaponSpec(weapon, frame.level);
    const color = new THREE.Color(ITEM_PRESENTATION[weapon].color);
    const start = this.bow();
    const goal = target ? leadPoint(start, target, spec.speed || 1e4) : ahead;
    switch (weapon) {
      case 'meteor': {
        this.turn += 1.1;
        scatterTargets(start, goal, spec.width, spec.count, this.turn).forEach((point, index) => {
          const from = this.ship.muzzles[index % 3]?.getWorldPosition(new THREE.Vector3()) ?? start;
          this.launch('meteor', from, point, spec.damage, 0, spec.range, spec.speed, index === 0 ? (target?.id ?? null) : null);
        });
        break;
      }
      case 'satellite':
        // 衛星ごとに、別の相手を受け持つ。相手が足りなければ、同じ相手を囲む。
        for (let index = 0; index < spec.count; index += 1) {
          const from = this.satellites[index].position.clone();
          const own = frame.ranked.length ? frame.ranked[index % frame.ranked.length] : null;
          const out = from.clone().sub(this.ship.root.position).multiplyScalar(2.4).add(from).add(new THREE.Vector3(0, 0, -7));
          this.launch('satellite', from, own ? out : ahead, spec.damage, 0, spec.range * 1.5, spec.speed, own?.id ?? null);
          this.explosions.burst(from, color, 2, 3, 0.5, 0.12);
        }
        break;
      case 'comet':
        this.launch('comet', start, goal, spec.damage, spec.width, spec.range, spec.speed, target?.id ?? null).object.scale.setScalar(spec.width / 1.1);
        this.explosions.burst(start, color, 5, 6, 0.6, 0.16);
        break;
      case 'gravity':
        this.launch('gravity', start, goal, spec.damage, spec.width, spec.range, spec.speed, target?.id ?? null);
        break;
      case 'constellation': {
        const chain = buildChain(target, frame.ranked, spec.count, spec.width);
        const depth = linkDepth(spec.count, chain.length);
        let from = start;
        if (!chain.length) this.addLink(from, start.clone().lerp(ahead, 0.5));
        for (const hazard of chain) {
          const end = hazard.position.clone();
          this.addLink(from, end);
          this.explosions.impact(end, color, hazard.velocity, 0.7);
          onHit(hazard, spec.damage * depth, end);
          from = end;
        }
        break;
      }
    }
  }

  private launch(kind: Shot['kind'], start: THREE.Vector3, goal: THREE.Vector3, damage: number, width: number, left: number, speed: number, targetId: number | null): Shot {
    const object = this.templates[kind].clone(true);
    const velocity = goal.clone().sub(start);
    if (velocity.lengthSq() < 1e-6) velocity.copy(FORWARD);
    velocity.setLength(speed);
    object.position.copy(start);
    object.quaternion.setFromUnitVectors(FORWARD, this.scratch.copy(velocity).normalize());
    this.scene.add(object);
    const shot: Shot = { kind, object, velocity, targetId, damage, width, left, age: 0, hit: new Set() };
    this.shots.push(shot);
    return shot;
  }

  private updateShots(delta: number, frame: WeaponFrame, onHit: HitHandler): void {
    const before = new THREE.Vector3();
    for (let index = this.shots.length - 1; index >= 0; index -= 1) {
      const shot = this.shots[index];
      const { object, velocity, kind } = shot;
      shot.age += delta;
      before.copy(object.position);
      let target = shot.targetId === null ? undefined : frame.hazards.find((hazard) => hazard.id === shot.targetId && hazard.hp > 0);
      if (!target && kind === 'satellite' && shot.age > 0.15 && frame.ranked.length) {
        target = frame.ranked[index % frame.ranked.length];
        shot.targetId = target.id;
      }
      if (target && !shot.hit.has(target.id) && (kind !== 'satellite' || shot.age > 0.08)) {
        velocity.copy(steerTowards(velocity, object.position, leadPoint(object.position, target, velocity.length()), TURN[kind] * (kind === 'satellite' ? 1 + shot.age : 1), delta));
        object.quaternion.setFromUnitVectors(FORWARD, this.scratch.copy(velocity).normalize());
      }
      object.position.addScaledVector(velocity, delta);
      if (kind === 'gravity') object.children.slice(2).forEach((arc) => (arc.rotation.z += delta * 9));
      shot.left -= velocity.length() * delta;
      if (this.collide(shot, before, frame, onHit) || shot.left <= 0 || frame.blocked(object.position)) {
        if (shot.left > 0 && frame.blocked(object.position)) this.explosions.impact(before, new THREE.Color(0.7, 1.1, 1.4), new THREE.Vector3(), 0.3);
        object.removeFromParent();
        this.shots.splice(index, 1);
      }
    }
  }

  /** 当てて、弾が消えるならtrue。 */
  private collide(shot: Shot, before: THREE.Vector3, frame: WeaponFrame, onHit: HitHandler): boolean {
    const { object, kind } = shot;
    const reach = kind === 'comet' ? shot.width : 0.3;
    const struck = frame.hazards.filter((hazard) => hazard.hp > 0 && !shot.hit.has(hazard.id) && distanceToSegment(hazard.position, before, object.position) < hazard.radius + reach);
    if (!struck.length) return false;
    const color = new THREE.Color(ITEM_PRESENTATION[kind].color);
    for (const hazard of struck) {
      const point = hazard.position.clone().addScaledVector(this.scratch.copy(shot.velocity).normalize(), -hazard.radius * 0.7);
      if (kind === 'gravity') {
        this.openWave(object.position.clone(), hazard.velocity, shot, frame);
        return true;
      }
      this.explosions.impact(point, color, hazard.velocity, kind === 'comet' ? 1.2 : 0.5);
      onHit(hazard, shot.damage, point);
      if (kind !== 'comet') return true;
      shot.hit.add(hazard.id);
    }
    return false;
  }

  private openWave(center: THREE.Vector3, drift: THREE.Vector3, shot: Shot, frame: WeaponFrame): void {
    this.waves.push({ center, drift: drift.clone(), radius: 0.5, reach: shot.width, age: 0, damage: shot.damage, hit: new Set() });
    const color = new THREE.Color(ITEM_PRESENTATION.gravity.color);
    this.explosions.ring(center, 1, shot.width * 2.1, WAVE_TIME, color.clone().multiplyScalar(1.5));
    this.explosions.ring(center, 0.5, shot.width * 1.4, WAVE_TIME * 0.8, color);
    this.explosions.burst(center, color, 14, shot.width * 2.2, 0.5, 0.3);
    frame.onSweep(center, shot.width);
  }

  private updateWaves(delta: number, frame: WeaponFrame, onHit: HitHandler): void {
    for (let index = this.waves.length - 1; index >= 0; index -= 1) {
      const wave = this.waves[index];
      wave.age += delta;
      wave.center.addScaledVector(wave.drift, delta);
      wave.radius = wave.reach * Math.min(1, 1 - (1 - wave.age / WAVE_TIME) ** 2);
      frame.onSweep(wave.center, wave.radius);
      // 弱点が開いていれば弱点だけに効かせ、殻と二重に数えない。
      const weak = frame.hazards.some((hazard) => hazard.weak);
      for (const hazard of frame.hazards) {
        if (hazard.hp <= 0 || wave.hit.has(hazard.id) || (weak && hazard.id < 0 && !hazard.weak)) continue;
        if (hazard.position.distanceTo(wave.center) > wave.radius + hazard.radius) continue;
        wave.hit.add(hazard.id);
        frame.onHold(hazard);
        onHit(hazard, wave.damage, hazard.position.clone());
      }
      if (wave.age >= WAVE_TIME) this.waves.splice(index, 1);
    }
  }

  private link(from: THREE.Vector3, to: THREE.Vector3): THREE.Group {
    const group = new THREE.Group();
    const line = new THREE.Mesh(this.lineGeometry, this.lineMaterial);
    line.position.copy(from);
    line.quaternion.setFromUnitVectors(FORWARD, to.clone().sub(from).normalize());
    line.scale.set(0.07, 0.07, from.distanceTo(to));
    group.add(line);
    // 角の一つずつに、星が灯る。
    for (const turn of [0, Math.PI / 2]) {
      const star = new THREE.Mesh(this.nodeGeometry, this.lineMaterial);
      star.position.copy(to);
      star.rotation.z = turn;
      star.scale.setScalar(turn ? 0.75 : 1.1);
      group.add(star);
    }
    const halo = new THREE.Sprite(this.nodeMaterial);
    halo.position.copy(to);
    halo.scale.setScalar(2.4);
    group.add(halo);
    return group;
  }

  private addLink(from: THREE.Vector3, to: THREE.Vector3): void {
    const object = this.link(from, to);
    this.scene.add(object);
    this.links.push({ object, age: 0 });
  }

  private updateLinks(delta: number): void {
    for (let index = this.links.length - 1; index >= 0; index -= 1) {
      const link = this.links[index];
      link.age += delta;
      const left = Math.max(0, 1 - link.age / LINK_TIME);
      const [line, ...stars] = link.object.children;
      line.scale.x = line.scale.y = 0.07 * left + 0.005;
      stars[2].scale.setScalar(2.4 * left);
      stars[0].scale.setScalar(1.1 * left);
      stars[1].scale.setScalar(0.75 * left);
      if (left > 0) continue;
      link.object.removeFromParent();
      this.links.splice(index, 1);
    }
  }

  clear(): void {
    for (const { object } of [...this.shots, ...this.links]) object.removeFromParent();
    this.shots.length = this.links.length = this.waves.length = 0;
    for (const object of this.satellites) object.visible = false;
    this.cooldown = 0;
  }
}
