import { SEGMENT_TIME, type GameState } from './state';
import { stageAt } from './stages';

type Point = readonly [number, number, number];

/** 演出の視点。weightは、いつもの視点から移る割合（0〜1）。 */
export interface Shot {
  position: Point;
  target: Point;
  fov: number;
  weight: number;
}

const ease = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** fromからtoまでの間だけ1になり、前後はinとoutの秒数をかけて戻る。 */
const window_ = (time: number, from: number, to: number, rampIn: number, rampOut: number): number => ease((time - from) / rampIn) * ease((to - time) / rampOut);

/**
 * いまの場面に合う視点を返す。無ければnull（いつもの視点）。
 * 大きく動くのは、攻撃が来ない場面だけ。ボス戦の撃ち合いの間は、ここでは何も返さない。
 */
export function cinematicShot(state: GameState, ship: { x: number; y: number }, boss: { staggerTime: number | null; staggerLength: number }): Shot | null {
  const time = state.segmentTime;
  switch (state.segment) {
    case 'route': {
      // 見せ場。自機の斜め後ろへ低く下り、行く先の景色を見上げる。
      const [from, to] = stageAt(state.stage).vista;
      const weight = window_(state.elapsed, from, to, 1.8, 1.8);
      return weight > 0 ? { position: [ship.x * 0.5 + 6.5, ship.y * 0.4 - 1.6, 10.5], target: [ship.x * 0.4 - 3, 5.5, -46], fov: 62, weight } : null;
    }
    case 'bossIntro': {
      // 水面すれすれから、立ち上がる姿を見上げる。
      const length = SEGMENT_TIME.bossIntro;
      const drift = ease(time / length);
      return { position: [lerp(-17, -9, drift), lerp(-3.6, -2.2, drift), lerp(-4, 2, drift)], target: [lerp(0, 1, drift), lerp(-2, 9, ease((time - 0.4) / 3)), -47], fov: 58, weight: window_(time, 0, length, 1.1, 1.3) };
    }
    case 'boss': {
      if (boss.staggerTime === null) return null;
      return { position: [ship.x * 0.3 + 7, 4.2, 6], target: [0, 5.5, -47], fov: 50, weight: window_(boss.staggerTime, 0, boss.staggerLength, 0.6, 0.7) };
    }
    case 'bossDown': {
      const length = SEGMENT_TIME.bossDown;
      const turn = lerp(0.35, 1.5, ease(time / length));
      const reach = lerp(50, 44, ease(time / length));
      return { position: [Math.sin(turn) * reach, lerp(3, 15, ease(time / length)), -47 + Math.cos(turn) * reach], target: [0, lerp(4, -2, ease(time / 3)), -47], fov: 52, weight: window_(time, 0, length + 0.2, 0.9, 1.2) };
    }
    case 'depart': {
      // 自機のすぐ後ろへ低く付き、光へ入る。
      const t = ease(time / SEGMENT_TIME.depart);
      return { position: [ship.x * 0.6, ship.y + 1.7, 9.5], target: [ship.x * 0.3 + 4 * t, ship.y + 2 + 4 * t, -60], fov: lerp(54, 76, t), weight: ease(time / 1.3) };
    }
    case 'arrive': {
      // 新しい場所を高い所から見渡し、自機へ降りる。
      const length = SEGMENT_TIME.arrive;
      const t = ease(time / length);
      return { position: [lerp(-34, 0, t), lerp(40, 7, t), lerp(36, 13.2, t)], target: [lerp(6, 0, t), lerp(4, -0.45, t), lerp(-120, -14, t)], fov: lerp(64, 54, t), weight: ease((length - time) / (length * 0.45)) };
    }
  }
}

/** 場面転換の光の濃さ。光へ入って白くなり、次の場所で晴れる。 */
export function passageLight(state: GameState): number {
  if (state.phase !== 'playing') return 0;
  if (state.segment === 'depart') return ease((state.segmentTime - (SEGMENT_TIME.depart - 1.1)) / 1.05);
  if (state.segment === 'arrive') return 1 - ease((state.segmentTime - 0.1) / 1.3);
  return 0;
}
