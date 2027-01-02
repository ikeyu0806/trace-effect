import * as THREE from 'three';
import { legProgress } from './flight';
import { bend, keepInside } from './space/passage';
import { SEGMENT_TIME, type GameState } from './state';

type Point = readonly [number, number, number];

export interface View {
  position: Point;
  target: Point;
  fov: number;
}

/** 演出の視点。weightは、いつもの視点から移る割合（0〜1）。 */
export interface Shot extends View {
  weight: number;
}

export interface Follow {
  x: number;
  y: number;
}

const ease = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const mix = (a: Point, b: Point, t: number): Point => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const mixView = (a: View, b: View, t: number): View => ({ position: mix(a.position, b.position, t), target: mix(a.target, b.target, t), fov: lerp(a.fov, b.fov, t) });
/** fromからtoまでの間だけ1になり、前後はinとoutの秒数をかけて戻る。 */
const window_ = (time: number, from: number, to: number, rampIn: number, rampOut: number): number => ease((time - from) / rampIn) * ease((to - time) / rampOut);

/** 壁と視点の間に空けておく距離。 */
const WALL_MARGIN = 1.3;
/** 道の曲がりを、どれだけ先回りして見るか。 */
const ROAD_LEAD = 0.72;
/** 縦長の画面でも、船の動く範囲が横に収まるようにする、横の半分の広さ（奥行き1あたり）。 */
const SIDE_ROOM = 0.35;

/** 撃ち合いの間の視点。どこでも船の後ろから進む先を見るので、操作の向きと画面の向きは変わらない。hallは広間への移り具合。 */
export function chaseView(elapsed: number, travel: number, ship: Follow, hall: number): View {
  const space: View = { position: [ship.x * 0.28, 5.2 + ship.y * 0.55, 13.6], target: [ship.x * 0.34, 1.2 + ship.y * 0.6, -20], fov: 54 };
  const ring: View = { position: [ship.x * 0.3, 4.6 + ship.y * 0.6, 13.2], target: [ship.x * 0.36, 1.9 + ship.y * 0.6, -20], fov: 56 };
  const open = mixView(space, ring, ease(legProgress(elapsed, 'approach')));
  const inside = ease(legProgress(elapsed, 'dive') * 1.1);
  if (inside === 0) return open;
  const room: View = { position: [ship.x * 0.3, 5.4 + ship.y * 0.5, 14.4], target: [ship.x * 0.3, 2.7 + ship.y * 0.4, -18], fov: 60 };
  return mixView(mixView(open, caveView(travel, ship), inside), room, hall);
}

/** 洞窟の中の視点。道の曲がりについていき、壁の中へは入らない。 */
function caveView(travel: number, ship: Follow): View {
  const back = 9.4;
  const depth = Math.max(0, travel - back);
  const here = bend(Math.max(0, travel));
  const behind = bend(depth);
  const ahead = bend(Math.max(0, travel + 20));
  const at = { x: ship.x * 0.62, y: 2.1 + ship.y * 0.72 };
  const kept = travel > back ? (keepInside(at.x, at.y, depth, WALL_MARGIN) ?? at) : at;
  return {
    position: [kept.x + behind.x - here.x, kept.y + behind.y - here.y, back],
    target: [ship.x * 0.5 + (ahead.x - here.x) * ROAD_LEAD, 0.7 + ship.y * 0.6 + (ahead.y - here.y) * ROAD_LEAD, -20],
    fov: 64,
  };
}

/** 縦長の画面では、画角を広げて横の見える範囲を保つ。 */
export function fitFov(fov: number, aspect: number): number {
  return Math.max(fov, THREE.MathUtils.radToDeg(2 * Math.atan(SIDE_ROOM / aspect)));
}

/** 船のまわりを回る視点。turnは0で真後ろ、πで正面。 */
function around(ship: Follow, turn: number, reach: number, lift: number, fov: number): View {
  const x = Math.sin(turn);
  const z = Math.cos(turn);
  return { position: [ship.x + x * reach, ship.y + lift, z * reach], target: [ship.x - x * 20 - z * 0.9, ship.y + lift * 0.9, -z * 20], fov };
}

const FRONT = Math.PI + 0.24;

/**
 * いまの場面に合う視点を返す。無ければnull（いつもの視点）。
 * 大きく動くのは、攻撃が来ない場面だけ。stillは視差軽減で、途中を動かさずに切り替える。
 */
export function cinematicShot(state: GameState, ship: Follow, boss: { staggerTime: number | null; staggerLength: number }, still = false): Shot | null {
  const time = state.segmentTime;
  switch (state.segment) {
    case 'route':
      return null;
    case 'bossIntro': {
      // 下から、集まってくる輪を見上げる。
      if (still) return null;
      const length = SEGMENT_TIME.bossIntro;
      const drift = ease(time / length);
      return { position: [lerp(-13, -6, drift), lerp(-5.5, -1.5, drift), lerp(2, 10, drift)], target: [0, lerp(2, 7.5, ease((time - 0.3) / 3.2)), -50], fov: 58, weight: window_(time, 0, length, 1.2, 1.3) };
    }
    case 'boss':
      if (still || boss.staggerTime === null) return null;
      return { position: [ship.x * 0.3 + 7, 4.2, 7], target: [0, 5.5, -50], fov: 50, weight: window_(boss.staggerTime, 0, boss.staggerLength, 0.6, 0.7) };
    case 'bossDown': {
      // ほどけて広がる輪と、開いていく天井を、引きながら見上げる。
      if (still) return null;
      const t = ease(time / SEGMENT_TIME.bossDown);
      return { position: [lerp(7, -5, t), lerp(2.5, -1.5, t), lerp(6, 12, t)], target: [0, lerp(6, 15, t), -50], fov: lerp(52, 70, t), weight: window_(time, 0, SEGMENT_TIME.bossDown + 0.2, 0.9, 1.2) };
    }
    case 'depart': {
      // 自機のすぐ後ろへ低く付き、出口の光へ向かう。
      const t = ease(time / SEGMENT_TIME.depart);
      const shot = around(ship, 0, 9.5, 1.7, still ? 58 : lerp(54, 76, t));
      return { ...shot, weight: ease(time / 1.3) };
    }
    case 'lookBack': {
      const t = still ? 1 : ease((time - 0.15) / 2.9);
      return { ...around(ship, FRONT * t, lerp(9.5, 12.6, t), lerp(1.7, 2.8, t), lerp(still ? 50 : 76, 50, t)), weight: 1 };
    }
    case 'ahead': {
      const t = still ? 1 : ease(time / 3.4);
      return { ...around(ship, lerp(FRONT, Math.PI * 2, t), lerp(12.6, 13.4, t), lerp(2.8, 3.1, t), lerp(50, 54, t)), weight: 1 };
    }
  }
}
