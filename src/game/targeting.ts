import * as THREE from 'three';

/** 自動照準が見る相手。ボスの弱点はweakを立てる。 */
export interface AimCandidate {
  id: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  radius: number;
  hp: number;
  weak?: boolean;
}

export interface AimField<T extends AimCandidate> {
  /** 船の位置。 */
  origin: THREE.Vector3;
  /** 船の進む向き（長さ1）。視点とは関係なく、船だけから決める。 */
  forward: THREE.Vector3;
  /** 船がいま動いている横の向き。動かした側の相手を選びやすくする。 */
  steer: THREE.Vector3;
  range: number;
  candidates: readonly T[];
  /** このまま進むと船にぶつかる相手か。 */
  threatens: (candidate: T) => boolean;
  /** 壁や氷に隠れていないか。 */
  visible: (candidate: T) => boolean;
}

/** いま狙っている相手と、狙い始めてからの秒、見失ってからの秒。 */
export interface Lock {
  id: number | null;
  held: number;
  lost: number;
}

export const NO_LOCK: Lock = { id: null, held: 0, lost: 0 };
/** 狙いを替えずに続ける、いちばん短い時間。 */
export const MIN_HOLD = 0.35;
/** 柱の陰へ一瞬入っただけなら、狙いを続ける。 */
export const LOST_GRACE = 0.2;
/** ほかの相手へ移るのに要る、点の差。 */
const SWITCH_MARGIN = 0.9;
const THREAT_BONUS = 1.6;
const WEAK_BONUS = 20;
/** 船を動かした向きへ、狙いの線をずらす量。 */
const STEER_LEAD = 2.2;
/** 前へ広がる狙いの範囲。近くでも、真横の相手は狙わない。 */
const CONE = 1.2;

/**
 * 小さいほど先に狙う。船の進む線からの横のずれを主に、距離を少し足す。
 * 撃てない相手（後ろ、遠い、横すぎる、隠れている）はnull。
 */
export function aimCost<T extends AimCandidate>(field: AimField<T>, candidate: T): number | null {
  if (candidate.hp <= 0) return null;
  const offset = candidate.position.clone().sub(field.origin);
  const ahead = offset.dot(field.forward);
  if (ahead < 2 || ahead - candidate.radius > field.range) return null;
  const side = offset.addScaledVector(field.forward, -ahead);
  if (!candidate.weak && side.length() > 4 + ahead * CONE) return null;
  if (!field.visible(candidate)) return null;
  const miss = side.addScaledVector(field.steer, -STEER_LEAD).length();
  return miss / (2.5 + ahead * 0.045) + ahead * 0.016 - (candidate.weak ? WEAK_BONUS : 0) - (field.threatens(candidate) ? THREAT_BONUS : 0);
}

/** 撃てる相手を、先に狙う順に並べる。 */
export function rankTargets<T extends AimCandidate>(field: AimField<T>): { target: T; cost: number }[] {
  return field.candidates
    .map((target) => ({ target, cost: aimCost(field, target) }))
    .filter((entry): entry is { target: T; cost: number } => entry.cost !== null)
    .sort((a, b) => a.cost - b.cost);
}

/** 狙う相手を決める。少しの間は同じ相手を続け、はっきり良い相手がいるときだけ替える。 */
export function updateLock<T extends AimCandidate>(lock: Lock, field: AimField<T>, delta: number, ranked = rankTargets(field)): { lock: Lock; target: T | null } {
  const best = ranked[0];
  const current = ranked.find((entry) => entry.target.id === lock.id);
  if (!current) {
    const kept = lock.id === null ? undefined : field.candidates.find((candidate) => candidate.id === lock.id && candidate.hp > 0);
    const gone = !kept || kept.position.clone().sub(field.origin).dot(field.forward) < 2;
    if (!gone && !best?.target.weak && lock.lost + delta < LOST_GRACE) return { lock: { ...lock, held: lock.held + delta, lost: lock.lost + delta }, target: kept };
    return best ? { lock: { id: best.target.id, held: 0, lost: 0 }, target: best.target } : { lock: NO_LOCK, target: null };
  }
  const urgent = best.target.weak === true && current.target.weak !== true;
  const better = lock.held >= MIN_HOLD && best.cost < current.cost - SWITCH_MARGIN;
  if (best.target.id !== current.target.id && (urgent || better)) return { lock: { id: best.target.id, held: 0, lost: 0 }, target: best.target };
  return { lock: { id: current.target.id, held: lock.held + delta, lost: 0 }, target: current.target };
}

/** 弾が届くころに相手がいる所。 */
export function leadPoint(origin: THREE.Vector3, target: Pick<AimCandidate, 'position' | 'velocity'>, speed: number): THREE.Vector3 {
  const point = target.position.clone();
  for (let step = 0; step < 4; step += 1) {
    const time = origin.distanceTo(point) / speed;
    point.copy(target.position).addScaledVector(target.velocity, time);
  }
  return point;
}
