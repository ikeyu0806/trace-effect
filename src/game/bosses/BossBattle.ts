import * as THREE from 'three';
import type { Explosions } from '../fx/Explosions';
import type { WeaponTarget } from '../WeaponSystem';
import { RingModel } from './RingModel';
import { advanceBoss, createBoss, damageBoss, forceOpen, OPENING_TIME, planAttack, type BossEvent, type BossState } from './logic';
import type { BossSpec } from './specs';
import { Strikes } from './Strikes';

/** 飛来物のidは1から始まるので、重ならない負の値にする。 */
export const CORE_ID = -1;
export const SHELL_ID = -2;

const GOLD = new THREE.Color(1.6, 1.0, 0.45);
const PALE = new THREE.Color(0.9, 1.0, 1.4);
const CORAL = new THREE.Color(1.3, 0.5, 0.35);

const target = (id: number): WeaponTarget => ({ id, position: new THREE.Vector3(), velocity: new THREE.Vector3(), radius: 1, hp: 1, weak: id === CORE_ID });

/** ボス1体の戦い。状態の計算はlogicへ任せ、姿、攻撃、当たりの球をここで合わせる。 */
export class BossBattle {
  readonly model: RingModel;
  readonly strikes: Strikes;
  state: BossState;
  private readonly core = target(CORE_ID);
  private readonly shell = target(SHELL_ID);
  private openness = 0;
  private shed = 0;
  private hurt = 0;
  private burstTimer = 0;

  constructor(readonly spec: BossSpec, glowMap: THREE.Texture, scene: THREE.Scene, private readonly explosions: Explosions) {
    this.model = new RingModel(glowMap);
    this.strikes = new Strikes(scene);
    scene.add(this.model.root);
    this.state = createBoss(spec);
  }

  reset(): void {
    this.state = createBoss(this.spec);
    this.hide();
    this.openness = this.hurt = this.burstTimer = this.shed = 0;
    const { heat, wake, flash, fade } = this.model.uniforms;
    heat.value = wake.value = flash.value = 0;
    fade.value = 1;
  }

  /** 武器の標的。閉じている間は輪、開いている間は中の光だけ。 */
  get targets(): readonly WeaponTarget[] {
    return [this.exposed ? this.core : this.shell];
  }

  /** 弱点に当たる状態か。 */
  get exposed(): boolean {
    return this.state.posture === 'open' || (this.state.posture === 'opening' && this.state.postureTime > OPENING_TIME * 0.5);
  }

  /** 登場。tは0から1。広間に散っていた輪が集まり、積み重なる。 */
  updateIntro(delta: number, elapsed: number, t: number): void {
    this.model.visible = true;
    const gather = THREE.MathUtils.smootherstep(t, 0.08, 0.74);
    this.model.uniforms.fade.value = THREE.MathUtils.smoothstep(t, 0, 0.16);
    this.model.pose(elapsed, { gather, open: 0.25 * THREE.MathUtils.smoothstep(t, 0.6, 0.75) * (1 - THREE.MathUtils.smoothstep(t, 0.8, 0.95)), shed: 0, release: 0, sway: gather });
    this.model.light(0.1 + 0.3 * THREE.MathUtils.smoothstep(t, 0.6, 0.78) * (1 - THREE.MathUtils.smoothstep(t, 0.82, 1)), 0, 0);
    this.burstTimer -= delta;
    if (gather > 0.2 && gather < 0.98 && this.burstTimer <= 0) {
      this.burstTimer = 0.06;
      const at = this.model.core.clone().add(new THREE.Vector3().randomDirection().multiplyScalar(13));
      this.explosions.glow.spawn({ position: at, velocity: this.model.core.clone().sub(at).multiplyScalar(0.9), life: 0.8, size: 0.4, sizeEnd: 0.1, color: PALE, drag: 0.2, alpha: 0.6 });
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
    this.shed = THREE.MathUtils.damp(this.shed, state.phase, 1.6, delta);
    this.model.uniforms.heat.value = Math.min(1, 1 - state.hp / this.spec.hp + 0.35 * (state.loosened / this.spec.phases[state.phase].guard));
    this.hurt = Math.max(0, this.hurt - delta * 7);
    this.model.pose(elapsed, { gather: 1, open: this.openness, shed: this.shed, release: 0, sway: 1 });
    this.model.uniforms.flash.value = this.exposed ? 0 : this.hurt * 0.14;
    this.model.light(this.exposed ? 1 : 0.1 + 0.25 * this.openness, pulse, this.exposed ? this.hurt : 0);
    this.core.position.copy(this.model.core);
    this.core.radius = this.model.coreRadius;
    this.shell.position.copy(this.model.center);
    this.shell.radius = this.model.shellRadius;
    return { events, struck: this.strikes.update(delta, ship, onLaunch) };
  }

  private muzzle(): THREE.Vector3 {
    return this.model.core.clone().add(new THREE.Vector3(0, 0, 9));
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

  /** 超新星の光で、飛んでいる物を消し、閉じた輪を開かせ、中の光へも届かせる。 */
  nova(): { events: BossEvent[]; defeated: boolean } {
    for (const { object } of this.strikes.flying) if (object.visible) this.explosions.burst(object.position, CORAL, 8, 8, 0.4, 0.3);
    this.strikes.clear();
    const result = this.exposed ? this.damage(CORE_ID, 24) : { events: [], defeated: false };
    this.state = forceOpen(this.state, this.spec);
    return result;
  }

  /** 起きる。砕けずに、輪が一枚ずつほどけて回りだし、色が戻る。tは0から1。 */
  updateDown(delta: number, elapsed: number, t: number): void {
    this.openness = THREE.MathUtils.lerp(this.openness, 1, THREE.MathUtils.smoothstep(t, 0, 0.2));
    this.shed = THREE.MathUtils.lerp(this.shed, 0, THREE.MathUtils.smoothstep(t, 0.1, 0.5));
    const release = THREE.MathUtils.smootherstep(t, 0.16, 0.95);
    const { heat, flash, wake, fade } = this.model.uniforms;
    heat.value = 1 - THREE.MathUtils.smoothstep(t, 0.1, 0.5);
    flash.value = 0;
    wake.value = THREE.MathUtils.smoothstep(t, 0.12, 0.5);
    fade.value = 1 - THREE.MathUtils.smoothstep(t, 0.8, 1);
    this.model.pose(elapsed, { gather: 1, open: this.openness, shed: this.shed, release, sway: 1 - release });
    this.model.light((1 + 0.5 * THREE.MathUtils.smoothstep(t, 0.2, 0.6)) * fade.value, 0.5 + 0.5 * Math.sin(elapsed * 4), 0, release);
    this.burstTimer -= delta;
    if (t < 0.85 && this.burstTimer <= 0) {
      this.burstTimer = 0.09;
      const angle = Math.random() * Math.PI * 2;
      const at = this.model.core.clone().add(new THREE.Vector3(Math.cos(angle) * 12, (Math.random() - 0.5) * 20, Math.sin(angle) * 12));
      this.explosions.burst(at, new THREE.Color().setHSL(Math.random(), 0.55, 0.7), 10, 6, 0.4, 1.4);
    }
    if (t >= 1) this.hide();
  }

  hide(): void {
    this.model.visible = false;
    this.strikes.clear();
  }
}
