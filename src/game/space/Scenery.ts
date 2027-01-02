import * as THREE from 'three';
import { CHAMBER_AT, legProgress, legOf } from '../flight';
import { SEGMENT_TIME, type GameState } from '../state';
import { boulderTemplate, Cave, IceMoon } from './cave';
import { dice } from './dice';
import { matter, plain, rock, scatter, type Air } from './matter';
import { bend } from './passage';
import { createSky } from './sky';

const ease = (x: number): number => THREE.MathUtils.smootherstep(x, 0, 1);

/** 場所ごとの光。 */
interface Light {
  sun: THREE.Color;
  gain: number;
  above: THREE.Color;
  below: THREE.Color;
  rim: THREE.Color;
  fog: THREE.Color;
  density: number;
}
const light = (sun: number, gain: number, above: number, below: number, rim: number, fog: number, density: number): Light => ({
  sun: new THREE.Color(sun), gain, above: new THREE.Color(above), below: new THREE.Color(below), rim: new THREE.Color(rim), fog: new THREE.Color(fog), density,
});
const SPACE = light(0xfff4e8, 1.6, 0x2a3468, 0x0a0e26, 0x5a78d8, 0x0a0e26, 0.0034);
const RING = light(0xfff4e8, 1.7, 0x2a3468, 0x0a0e26, 0x5a78d8, 0x0a0e26, 0.0042);
const CAVE = light(0xe8f6ff, 1.5, 0x2a78a8, 0x06224a, 0x5ab0e8, 0x2a80b8, 0.0068);
const HALL = light(0xe8f6ff, 1.5, 0x2c5c9c, 0x0c1a46, 0x86b8ff, 0x0c2850, 0.0048);
const DAWN = light(0xffe2c0, 1.9, 0x6a5ca0, 0x2c1c48, 0xffc8a0, 0xa87888, 0.0040);

/** 環の上を飛ぶ間の、惑星の見える向きと大きさ。 */
const NEAR_GLOBE = new THREE.Vector3(-560, -13, -900);
const GLOBE_R = 400;
const FAR_WAY = new THREE.Vector3(-0.40, 0.24, -1).normalize();
const FAR_POLE = new THREE.Vector3(-0.28, 0.86, 0.42).normalize();
const UP = new THREE.Vector3(0, 1, 0);

const MOON_R = 260;
/** 飛び出したあとに振り返る月。惑星と並べて見えるよう、小さくする。 */
const MOON_BACK_R = 92;
/** 広間から出口までの距離。 */
export const EXIT_LENGTH = 265;

/** 当たらない氷の粒。船の通り道には入れず、暗く沈める。 */
function rings(air: Air): THREE.Group {
  const random = dice(11);
  const look = matter(air, { flat: true, span: 300, spin: 22, gloss: 0.5, film: 0.05, rim: 0.3 });
  const group = new THREE.Group();
  for (let kind = 0; kind < 3; kind += 1) {
    group.add(
      scatter(plain(rock(31 + kind * 7, 1, 0.38), 0xc6cbd8), look, 620, (index, o) => {
        const big = index < 16;
        const side = random() < 0.5 ? -1 : 1;
        o.position.set(side * (big ? 19 + random() * 70 : 12 + random() ** 1.5 * 95), -7.9 + (random() - 0.5) * (big ? 5 : 3) + (random() < 0.1 ? random() * 9 : 0), -random() * 300);
        if (!big && random() < 0.16) o.position.set((random() - 0.5) * 60, -8.6 + (random() - 0.5) * 2, o.position.z);
        o.scale.setScalar(big ? 1.2 + random() * 1.9 : 0.08 + random() ** 3 * 0.95);
        o.rotation.set(random() * 6, random() * 6, 0);
        return new THREE.Color(0x23273c).lerp(new THREE.Color(0x737a98), random() ** 1.5);
      }),
    );
  }
  return group;
}

/** 環の惑星の景色の全部。場面の進みを受け取り、宇宙から洞窟、次の惑星までを途切れずにつなぐ。 */
export class Scenery {
  readonly group = new THREE.Group();
  readonly air: Air = {
    time: { value: 0 }, scroll: { value: 0 }, sun: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color() },
    above: { value: new THREE.Color() }, below: { value: new THREE.Color() }, rim: { value: new THREE.Color() }, fog: { value: new THREE.Color() },
    fogDensity: { value: 0.004 }, bend: { value: 0 },
  };
  readonly boulder: THREE.Group;
  readonly cave: Cave;
  /** 入口を0とした船の深さ。外にいる間は負。 */
  travel = -1e4;
  /** 起きた惑星の色の戻り具合（0〜1）。 */
  wake = 0;
  private readonly sky = createSky(this.air);
  private readonly moon: IceMoon;
  private readonly rings: THREE.Group;
  private readonly sunLight = new THREE.DirectionalLight(0xffffff, 2.4);
  private readonly hemisphere = new THREE.HemisphereLight(0xdcecff, 0x2c3a62, 0.6);
  private readonly key = new THREE.DirectionalLight(0xf2f6ff, 2.1);
  private readonly mixed = light(0, 0, 0, 0, 0, 0, 0);
  private readonly globe = new THREE.Vector3();

  constructor() {
    this.boulder = boulderTemplate(this.air);
    this.cave = new Cave(this.air);
    this.moon = new IceMoon(this.air, this.cave.uniforms);
    this.rings = rings(this.air);
    // 船体の銀白は、どこでも同じ向きの光で見せる。
    this.key.position.set(-8, 12, 14);
    this.group.add(this.sky.mesh, this.rings, this.moon.mesh, this.cave.group, this.sunLight, this.hemisphere, this.key);
  }

  /** まっすぐな通路の座標から、画面の中の曲がった位置への差。 */
  bendAt(z: number, out: THREE.Vector3): THREE.Vector3 {
    if (this.travel < -400) return out.set(0, 0, 0);
    const there = bend(Math.max(0, this.travel - z));
    const here = bend(Math.max(0, this.travel));
    return out.set(there.x - here.x, there.y - here.y, 0);
  }

  /** 洞窟の出口を、いまの場所の先に開ける。 */
  openExit(travel: number): void {
    this.cave.uniforms.exitAt.value = travel + EXIT_LENGTH;
  }

  reset(): void {
    const { open, dawn, exitAt } = this.cave.uniforms;
    open.value = dawn.value = this.wake = 0;
    exitAt.value = 1e9;
    this.sky.uniforms.spin.value = 0;
    this.sky.uniforms.wave.value = 0;
  }

  update(delta: number, state: GameState, speed: number, still = false): void {
    const { air, cave, sky } = this;
    const { segment, segmentTime: time, elapsed } = state;
    air.time.value += delta;
    air.scroll.value += delta * speed;
    const inside = this.travel > 0 && this.travel < cave.uniforms.exitAt.value;
    const outside = this.travel >= cave.uniforms.exitAt.value;
    this.updateWake(delta, state);

    // 洞窟と月
    cave.group.visible = this.travel > -360 && (!outside || this.travel < cave.uniforms.exitAt.value + 30);
    cave.update(this.travel);
    const leaving = segment === 'depart' || segment === 'lookBack' || segment === 'ahead';
    this.moon.mesh.visible = leaving ? outside && (segment !== 'ahead' || time < 3) : this.travel < 60 && elapsed > legOf('approach').from;
    if (leaving) this.moon.place(this.travel - cave.uniforms.exitAt.value, MOON_BACK_R, -1);
    else this.moon.place(Math.max(this.travel, -2300), MOON_R, 1, ease(legProgress(elapsed, 'approach')));
    const settle = ease(legProgress(elapsed, 'approach'));
    this.rings.visible = settle > 0.02 && !inside && !leaving;
    this.rings.position.y = (1 - settle) * -60;

    // 空
    const u = sky.uniforms;
    if (leaving) {
      const away = segment === 'depart' ? 0 : segment === 'lookBack' ? time / SEGMENT_TIME.lookBack : 1;
      u.globeAt.value.set(-4.4, 1.3 + away * 0.3, 10);
      u.globeR.value = 3.7 - ease(away) * 0.9;
      u.pole.value.set(0.34, 0.88, -0.30).normalize();
      u.near.value = 0;
      air.sun.value.set(0.55, 0.45, -0.62).normalize();
    } else if (this.travel > 40) {
      u.globeAt.value.set(-1.2, 7.4, -13.5);
      u.globeR.value = 2.6;
      u.pole.value.set(0.35, 0.72, 0.60).normalize();
      u.near.value = 0;
      air.sun.value.set(0.55, 0.62, 0.35).normalize();
    } else {
      const fly = Math.min(1, elapsed / legOf('approach').to);
      const close = THREE.MathUtils.lerp(Math.pow(fly, 1.5) * 0.35, 1, settle);
      const distance = Math.exp(THREE.MathUtils.lerp(Math.log(3300), Math.log(NEAR_GLOBE.length()), close));
      u.pole.value.copy(FAR_POLE).lerp(UP, settle).normalize();
      this.globe.copy(NEAR_GLOBE).normalize().multiplyScalar(settle).addScaledVector(FAR_WAY, 1 - settle).normalize().multiplyScalar(distance);
      // 環の面までの高さを、上から下へなめらかに下げる。途中で面をまたがない。
      const height = THREE.MathUtils.lerp(-420, NEAR_GLOBE.y, settle);
      u.globeAt.value.copy(this.globe).addScaledVector(u.pole.value, height - this.globe.dot(u.pole.value));
      u.globeR.value = GLOBE_R;
      u.near.value = THREE.MathUtils.smoothstep(settle, 0.7, 1);
      air.sun.value.set(0.86, 0.40, 0.16).lerp(this.globe.set(0.52, 0.20, -0.72), settle).normalize();
    }
    // 次の惑星は、振り返っている間に前方へ置く。
    const ahead = segment === 'ahead' ? ease(time / SEGMENT_TIME.ahead) : state.phase === 'complete' ? 1 : 0;
    u.seaR.value = segment === 'ahead' || (segment === 'lookBack' && time > 2) ? THREE.MathUtils.lerp(1.7, 3.6, ahead) : 0;
    u.seaAt.value.set(THREE.MathUtils.lerp(1.2, 2.6, ahead), THREE.MathUtils.lerp(1.5, 0.6, ahead), -10);
    // 視差軽減では、視点が一度に替わるので、光もすぐ替える。
    if (segment === 'ahead' && (still || time > 1.6)) {
      u.globeR.value = 0;
      air.sun.value.set(-0.75, 0.45, 0.10).normalize();
    }

    this.applyLight(settle);
  }

  /** 眠りが解けてから、色、光、自転が戻っていく。 */
  private updateWake(delta: number, state: GameState): void {
    const { open, dawn } = this.cave.uniforms;
    const u = this.sky.uniforms;
    const time = state.segmentTime;
    if (state.segment === 'bossDown') {
      const t = time / SEGMENT_TIME.bossDown;
      dawn.value = THREE.MathUtils.smoothstep(t, 0.22, 0.75);
      open.value = ease((t - 0.3) / 0.55);
      this.wake = 0.5 * THREE.MathUtils.smoothstep(t, 0.35, 0.95);
      u.wave.value = 0;
    } else if (state.segment === 'depart') this.wake = Math.max(0.25, this.wake - delta * 0.1);
    else if (state.segment === 'lookBack') {
      this.wake = Math.max(this.wake, THREE.MathUtils.lerp(0.25, 1, ease((time - 1.6) / 3.6)));
      u.wave.value = THREE.MathUtils.lerp(1.15, 3.3, THREE.MathUtils.smoothstep(time, 2.0, 6.4));
    }
    u.wake.value = this.wake;
    u.spin.value += delta * this.wake * 0.16;
  }

  private applyLight(settle: number): void {
    const { air, mixed } = this;
    const blend = (to: Light, k: number): void => {
      mixed.sun.lerp(to.sun, k); mixed.above.lerp(to.above, k); mixed.below.lerp(to.below, k); mixed.rim.lerp(to.rim, k); mixed.fog.lerp(to.fog, k);
      mixed.gain += (to.gain - mixed.gain) * k;
      mixed.density += (to.density - mixed.density) * k;
    };
    blend(SPACE, 1);
    blend(RING, settle);
    const { exitAt, dawn } = this.cave.uniforms;
    const out = THREE.MathUtils.smoothstep(this.travel, exitAt.value - 40, exitAt.value + 10);
    blend(CAVE, THREE.MathUtils.smoothstep(this.travel, -30, 50));
    blend(HALL, THREE.MathUtils.smoothstep(this.travel, CHAMBER_AT - 70, CHAMBER_AT + 40));
    blend(DAWN, dawn.value * 0.85);
    blend(SPACE, out);
    air.sunColor.value.copy(mixed.sun).multiplyScalar(mixed.gain);
    air.above.value.copy(mixed.above);
    air.below.value.copy(mixed.below);
    air.rim.value.copy(mixed.rim);
    air.fog.value.copy(mixed.fog);
    air.fogDensity.value = mixed.density;
    this.sunLight.color.copy(mixed.sun);
    this.sunLight.position.copy(air.sun.value).multiplyScalar(60);
    this.hemisphere.color.copy(mixed.above).lerp(new THREE.Color(0xdcecff), 0.5);
    this.hemisphere.groundColor.copy(mixed.below);
  }

  /** 船を照らす光を、視点の左上後ろへ置く。振り返っても船体が沈まない。 */
  aimKey(camera: THREE.Camera): void {
    this.key.position.set(-8, 12, 14).applyQuaternion(camera.quaternion);
  }
}
