import * as THREE from 'three';
import type { Explosions } from '../fx/Explosions';
import type { WeaponTarget } from '../WeaponSystem';
import { WrapModel } from './WrapModel';
import { advanceBoss, createBoss, damageBoss, forceOpen, OPENING_TIME, planAttack, type BossEvent, type BossState } from './logic';
import type { BossSpec } from './specs';
import { Strikes } from './Strikes';
import type { PaintWorld } from '../shapeKit';

/** 飛来物のidは1から始まるので、重ならない負の値にする。 */
export const CORE_ID = -1;
export const SHELL_ID = -2;

const GOLD = new THREE.Color(1.6, 1.1, 0.4);
const PALE = new THREE.Color(1.2, 1.1, 0.8);
const CORAL = new THREE.Color(1.3, 0.5, 0.35);

const target = (id: number): WeaponTarget => ({ id, position: new THREE.Vector3(), velocity: new THREE.Vector3(), radius: 1, hp: 1 });

/** ボス1体の戦い。状態の計算はlogicへ任せ、姿、攻撃、当たりの球をここで合わせる。 */
export class BossBattle {
  readonly model: WrapModel;
  readonly strikes: Strikes;
  state: BossState;
  private readonly core = target(CORE_ID);
  private readonly shell = target(SHELL_ID);
  private openness = 0;
  private hurt = 0;
  private burstTimer = 0;
  private readonly shed = new THREE.Vector3();

  constructor(
    readonly spec: BossSpec,
    world: PaintWorld,
    glowMap: THREE.Texture,
    scene: THREE.Scene,
    private readonly explosions: Explosions,
  ) {
    this.model = new WrapModel(world, glowMap);
    this.strikes = new Strikes(scene);
    scene.add(this.model.root);
    this.state = createBoss(spec);
  }

  reset(): void {
    this.state = createBoss(this.spec);
    this.hide();
    this.openness = this.hurt = this.burstTimer = 0;
    this.shed.set(0, 0, 0);
    this.model.uniforms.shed.value.set(0, 0, 0);
    this.model.uniforms.heat.value = 0;
  }

  /** 武器の標的。閉じている間は葉だけ、開いている間は手前に灯、奥に花びらがある。 */
  get targets(): readonly WeaponTarget[] {
    return this.exposed ? [this.core, this.shell] : [this.shell];
  }

  /** 弱点に当たる状態か。 */
  get exposed(): boolean {
    return this.state.posture === 'open' || (this.state.posture === 'opening' && this.state.postureTime > OPENING_TIME * 0.5);
  }

  /** 登場。tは0から1。水から立ち上がる。 */
  updateIntro(delta: number, elapsed: number, t: number): void {
    this.model.visible = true;
    const rise = THREE.MathUtils.smootherstep(t, 0.1, 0.72);
    this.model.pose(0, rise, 0, elapsed);
    this.model.light(0.12 * THREE.MathUtils.smoothstep(t, 0.7, 0.9), 0, 0);
    this.burstTimer -= delta;
    if (rise > 0.02 && rise < 0.96 && this.burstTimer <= 0) {
      this.burstTimer = 0.07;
      const angle = Math.random() * Math.PI * 2;
      const at = new THREE.Vector3(Math.cos(angle) * 9, -5, this.model.core.z + Math.sin(angle) * 7);
      this.explosions.smoke.spawn({ position: at, velocity: new THREE.Vector3(Math.cos(angle) * 5, 5 + Math.random() * 7, Math.sin(angle) * 4), life: 1.5, size: 2.4, sizeEnd: 7, color: new THREE.Color(0xb8dcd8), alpha: 0.3, drag: 1.4 });
      this.explosions.glow.spawn({ position: at, velocity: new THREE.Vector3(Math.cos(angle) * 4, 12 + Math.random() * 9, Math.sin(angle) * 4), life: 0.7, size: 0.35, sizeEnd: 0.1, color: new THREE.Color(0.5, 0.8, 0.8), drag: 1 });
    }
  }

  /** 戦い。返り値は、起きたことと、自機に当たったか。 */
  updateFight(delta: number, elapsed: number, ship: THREE.Vector3, pulse: number, onLaunch: () => void): { events: BossEvent[]; struck: boolean } {
    const { state, events } = advanceBoss(this.state, this.spec, delta);
    this.state = state;
    for (const event of events) {
      if (event.type === 'attack') this.strikes.launch(planAttack(event.attack, ship, Math.random()), this.muzzle());
    }
    const open = state.posture === 'open' || state.posture === 'opening' ? 1 : state.posture === 'stagger' ? 0.3 : 0;
    this.openness = THREE.MathUtils.damp(this.openness, open, open === 1 ? 4.5 : 6, delta);
    this.shed.z = THREE.MathUtils.damp(this.shed.z, state.phase >= 1 ? 1 : 0, 1.6, delta);
    this.shed.x = THREE.MathUtils.damp(this.shed.x, state.phase >= 2 ? 1 : 0, 1.6, delta);
    this.applyShed();
    this.model.uniforms.heat.value = Math.min(1, 1 - state.hp / this.spec.hp + 0.25 * (state.loosened / this.spec.phases[state.phase].guard));
    this.hurt = Math.max(0, this.hurt - delta * 7);
    this.model.pose(this.openness, 1, 0, elapsed);
    this.model.uniforms.flash.value = this.exposed ? 0 : this.hurt * 0.14;
    this.model.light(this.exposed ? 1 : 0.1 + 0.25 * this.openness, pulse, this.exposed ? this.hurt : 0);
    this.placeTargets();
    return { events, struck: this.strikes.update(delta, ship, onLaunch) };
  }

  private applyShed(): void {
    this.model.uniforms.shed.value.set(this.shed.x, 0, this.shed.z);
  }

  private placeTargets(): void {
    this.core.position.copy(this.model.core);
    this.core.radius = this.model.coreRadius;
    this.shell.position.copy(this.model.center);
    this.shell.radius = this.model.shellRadius;
  }

  private muzzle(): THREE.Vector3 {
    return this.model.core.clone().setY(Math.max(3, this.model.core.y)).add(new THREE.Vector3(0, 0, 5));
  }

  /** 当てる。倒したらtrue。 */
  damage(id: number, amount: number): { events: BossEvent[]; defeated: boolean } {
    const before = this.state.posture;
    const { state, events } = damageBoss(this.state, this.spec, amount, id === CORE_ID ? 'core' : 'shell');
    this.state = state;
    this.hurt = Math.min(1, this.hurt + 0.35);
    const defeated = state.posture === 'defeated' && before !== 'defeated';
    if (events.length || defeated) {
      this.strikes.clear();
      this.explosions.ring(this.model.core, 3, 46, 1, PALE);
      this.explosions.burst(this.model.core, GOLD, 90, 26, 0.7, 0.9);
    }
    return { events, defeated };
  }

  /** 開花の光で、飛んでいる物を消し、閉じた葉を開かせ、灯へも届かせる。 */
  bloom(): { events: BossEvent[]; defeated: boolean } {
    for (const { object } of this.strikes.flying) if (object.visible) this.explosions.burst(object.position, CORAL, 8, 8, 0.4, 0.3);
    this.strikes.clear();
    const result = this.exposed ? this.damage(CORE_ID, 24) : { events: [], defeated: false };
    this.state = forceOpen(this.state, this.spec);
    return result;
  }

  /** 撃破。砕けずに、葉を全部ほどいて開き、水に浮く。tは0から1。 */
  updateDown(delta: number, elapsed: number, t: number): void {
    const open = THREE.MathUtils.lerp(this.openness, 1, THREE.MathUtils.smoothstep(t, 0, 0.25));
    this.openness = open;
    this.shed.x = Math.max(this.shed.x, THREE.MathUtils.smoothstep(t, 0.1, 0.5));
    this.shed.z = Math.max(this.shed.z, THREE.MathUtils.smoothstep(t, 0, 0.35));
    const rest = THREE.MathUtils.smoothstep(t, 0.16, 0.6);
    this.model.uniforms.shed.value.set(this.shed.x, rest, this.shed.z);
    this.model.uniforms.heat.value = 1;
    this.model.uniforms.flash.value = 0;
    this.model.pose(open, 1, THREE.MathUtils.smootherstep(t, 0.24, 0.8), elapsed);
    this.model.light(1 + 1.1 * THREE.MathUtils.smoothstep(t, 0.3, 0.7), 0.5 + 0.5 * Math.sin(elapsed * 4), 0);
    this.burstTimer -= delta;
    if (t < 0.78 && this.burstTimer <= 0) {
      this.burstTimer = t < 0.3 ? 0.16 : 0.1;
      const way = new THREE.Vector3().randomDirection();
      const at = this.model.core.clone().addScaledVector(way.setY(Math.abs(way.y) * 0.6), 4 + Math.random() * 9);
      if (t < 0.3) this.explosions.ring(at, 0.6, 9, 0.5, GOLD);
      this.explosions.burst(at, GOLD, 16, 7, 0.45, 1.3);
    }
  }

  /** 通り過ぎる場面。水に浮いた花が、後ろへ流れる。 */
  drift(distance: number): void {
    for (const group of [this.model.root, this.model.mirror]) group.position.z += distance;
  }

  hide(): void {
    this.model.visible = false;
    for (const group of [this.model.root, this.model.mirror]) group.position.z = 0;
    this.strikes.clear();
  }
}
