import * as THREE from 'three';
import type { WeaponId } from './config';

/**
 * どの武器も相手を自動で狙う。違いは、届く範囲、同時に狙える数、貫く、広がる、つながる、で付ける。
 * widthは散らばりや広がりの半径、rangeは狙える距離、linkは次の相手へつながる距離。
 */
export interface WeaponLevelSpec {
  interval: number;
  damage: number;
  count: number;
  width: number;
  range: number;
  speed: number;
}

export const WEAPON_SPECS: Record<WeaponId, readonly WeaponLevelSpec[]> = {
  // 近い相手に強い。散るので、遠いほど当たる数が減り、先は届かない。
  meteor: [
    { interval: 0.17, damage: 1, count: 4, width: 0.085, range: 62, speed: 98 },
    { interval: 0.15, damage: 1, count: 5, width: 0.09, range: 66, speed: 98 },
    { interval: 0.13, damage: 1.1, count: 6, width: 0.095, range: 70, speed: 98 },
  ],
  // 衛星の数だけ、別々の相手を同時に追う。
  satellite: [
    { interval: 0.46, damage: 2.4, count: 2, width: 0, range: 105, speed: 66 },
    { interval: 0.42, damage: 2.5, count: 3, width: 0, range: 110, speed: 68 },
    { interval: 0.38, damage: 2.6, count: 4, width: 0, range: 115, speed: 70 },
  ],
  // いちばん遠くまで届き、並んだ相手をまとめて貫く。間が長い。
  comet: [
    { interval: 0.72, damage: 7, count: 1, width: 1.1, range: 150, speed: 120 },
    { interval: 0.64, damage: 8.5, count: 1, width: 1.3, range: 150, speed: 125 },
    { interval: 0.56, damage: 10.5, count: 1, width: 1.5, range: 150, speed: 130 },
  ],
  // 当たった所から広がり、まわりの相手を引き止め、ボスの投げた物を消す。
  gravity: [
    { interval: 0.86, damage: 4.6, count: 1, width: 7, range: 85, speed: 62 },
    { interval: 0.76, damage: 5.4, count: 1, width: 8.5, range: 90, speed: 64 },
    { interval: 0.66, damage: 6.4, count: 1, width: 10, range: 95, speed: 66 },
  ],
  // 撃った瞬間に届き、近い相手から順につながる。
  constellation: [
    { interval: 0.34, damage: 1.9, count: 3, width: 20, range: 72, speed: 0 },
    { interval: 0.3, damage: 2, count: 4, width: 22, range: 76, speed: 0 },
    { interval: 0.26, damage: 2.1, count: 6, width: 24, range: 80, speed: 0 },
  ],
};

/** ボス1体へ当てたときの効き目。どの武器でも、倒すまでの時間が大きく離れないようにする。 */
export const BOSS_POWER: Record<WeaponId, number> = { meteor: 0.62, satellite: 1.25, comet: 1.25, gravity: 1.9, constellation: 1.35 };

/** つなぐ相手が足りない星座は、残りの分だけ同じ相手へ深くつながる。 */
export function linkDepth(links: number, linked: number): number {
  return linked === 0 ? 0 : 1 + (Math.max(0, links - linked) * 0.4) / linked;
}

export function weaponSpec(weapon: WeaponId, level: number): WeaponLevelSpec {
  const levels = WEAPON_SPECS[weapon];
  return levels[Math.min(levels.length, Math.max(1, Math.round(level))) - 1];
}

/** 狙う点へ向かう円すいの中に、決まった数の点を散らす。遠いほど広がる。最初の一つは狙った点そのもの。 */
export function scatterTargets(origin: THREE.Vector3, center: THREE.Vector3, spread: number, count: number, turn: number): THREE.Vector3[] {
  const way = center.clone().sub(origin);
  const reach = way.length() * spread;
  const side = new THREE.Vector3().crossVectors(way, Math.abs(way.y) > way.length() * 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize();
  const over = new THREE.Vector3().crossVectors(side, way).normalize();
  return Array.from({ length: count }, (_, index) => {
    if (index === 0) return center.clone();
    const angle = turn + (index / (count - 1)) * Math.PI * 2;
    return center.clone().addScaledVector(side, Math.cos(angle) * reach).addScaledVector(over, Math.sin(angle) * reach);
  });
}

/** 現在の速度を、目標方向へ最大turnRate[rad/s]だけ回す。速さは保つ。 */
export function steerTowards(
  velocity: THREE.Vector3,
  position: THREE.Vector3,
  target: THREE.Vector3,
  turnRate: number,
  delta: number,
): THREE.Vector3 {
  const speed = velocity.length();
  if (speed === 0) return velocity.clone();
  const current = velocity.clone().divideScalar(speed);
  const desired = target.clone().sub(position);
  if (desired.lengthSq() === 0) return velocity.clone();
  desired.normalize();
  const angle = current.angleTo(desired);
  const maxTurn = turnRate * delta;
  if (angle <= maxTurn || angle === 0) return desired.multiplyScalar(speed);
  const axis = new THREE.Vector3().crossVectors(current, desired);
  if (axis.lengthSq() < 1e-12) axis.set(0, 1, 0);
  axis.normalize();
  return current.applyAxisAngle(axis, maxTurn).multiplyScalar(speed);
}

export interface Targetable {
  id: number;
  position: THREE.Vector3;
}

/** 最初の相手から、range以内のまだつないでいない相手へ、近い順につなぐ。 */
export function buildChain<T extends Targetable>(first: T | null, candidates: readonly T[], links: number, range: number): T[] {
  const chain: T[] = [];
  let cursor = first;
  while (cursor && chain.length < links) {
    chain.push(cursor);
    const from: T = cursor;
    cursor = null;
    let nearest = range;
    for (const candidate of candidates) {
      if (chain.includes(candidate)) continue;
      const distance = candidate.position.distanceTo(from.position);
      if (distance >= nearest) continue;
      cursor = candidate;
      nearest = distance;
    }
  }
  return chain;
}

/** 点から線分までの距離。弾が一コマで進む間の当たりと、さえぎる氷の判定に使う。 */
export function distanceToSegment(point: THREE.Vector3, start: THREE.Vector3, end: THREE.Vector3): number {
  const segment = end.clone().sub(start);
  const lengthSquared = segment.lengthSq();
  if (lengthSquared === 0) return point.distanceTo(start);
  const t = THREE.MathUtils.clamp(point.clone().sub(start).dot(segment) / lengthSquared, 0, 1);
  return start.clone().addScaledVector(segment, t).distanceTo(point);
}
