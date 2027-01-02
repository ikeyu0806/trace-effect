/**
 * 環の惑星の飛び方。どこを、どの速さで飛んでいるかを、道中の秒だけから決める。
 * 曲の小節と景色の切れ目をそろえるため、当たっても速さは変えない。
 */
export const BAR = 1.875;

/** space=宇宙、approach=惑星へ近づく、ring=環をすれすれに、dive=氷の月の割れ目へ、cave=氷の洞窟。 */
export type LegId = 'space' | 'approach' | 'ring' | 'dive' | 'cave';

export interface Leg {
  id: LegId;
  name: string;
  /** 道中の先頭からの秒。 */
  from: number;
  to: number;
  /** 視点が移る間は、攻撃を止める。 */
  calm: boolean;
}

const BARS: readonly [LegId, string, number, boolean][] = [
  ['space', '眠った惑星へ', 10, false],
  ['approach', '環の惑星', 4, true],
  ['ring', '氷の環', 14, false],
  ['dive', '氷の月へ', 5, true],
  ['cave', '氷の洞窟', 16, false],
];

export const LEGS: readonly Leg[] = BARS.reduce<Leg[]>((legs, [id, name, bars, calm]) => {
  const from = legs.length ? legs[legs.length - 1].to : 0;
  return [...legs, { id, name, from, to: from + bars * BAR, calm }];
}, []);

/** 道中の長さ（秒）。 */
export const ROUTE_TIME = LEGS[LEGS.length - 1].to;

export function legAt(elapsed: number): Leg {
  return LEGS.find((leg) => elapsed < leg.to) ?? LEGS[LEGS.length - 1];
}

export function legOf(id: LegId): Leg {
  return LEGS.find((leg) => leg.id === id) as Leg;
}

export function legProgress(elapsed: number, id: LegId): number {
  const { from, to } = legOf(id);
  return Math.min(1, Math.max(0, (elapsed - from) / (to - from)));
}

const RING_SPEED = 38;
const CAVE_SPEED = 36;
/** 割れ目へ加速するときに足す、いちばん速い所の量。 */
const DIVE_RUSH = 80;
export const BOSS_SPEED = 9;

const DIVE = legOf('dive');
const DIVE_TIME = DIVE.to - DIVE.from;
/** 割れ目へ飛び込み始めてから、入口までの距離。 */
const DIVE_LENGTH = DIVE_TIME * (RING_SPEED + DIVE_RUSH * 0.5);

export function cruiseSpeed(elapsed: number): number {
  const { id } = legAt(elapsed);
  if (id === 'space') return 30;
  if (id === 'dive') {
    const u = (elapsed - DIVE.from) / DIVE_TIME;
    return RING_SPEED + DIVE_RUSH * Math.sin(Math.PI * u) ** 2;
  }
  return id === 'cave' ? CAVE_SPEED : RING_SPEED;
}

/** 洞窟の入口を0とした、船の深さ。外にいる間は負で、入口までの残りになる。 */
export function travelAt(elapsed: number): number {
  if (elapsed >= DIVE.to) return (Math.min(elapsed, ROUTE_TIME) - DIVE.to) * CAVE_SPEED;
  if (elapsed < DIVE.from) return -DIVE_LENGTH - (DIVE.from - elapsed) * RING_SPEED;
  const u = (elapsed - DIVE.from) / DIVE_TIME;
  return -DIVE_TIME * (RING_SPEED * (1 - u) + DIVE_RUSH * ((1 - u) / 2 + Math.sin(2 * Math.PI * u) / (4 * Math.PI)));
}

/** 眠りのいる広間が始まる深さ。道中が終わったとき、少し先に見えている。 */
export const CHAMBER_AT = travelAt(ROUTE_TIME) + 30;

/** 激しさ（0〜1）。外から中へ進むほど上がる。 */
export function intensityAt(elapsed: number): number {
  return Math.min(1, Math.max(0, elapsed / ROUTE_TIME));
}

/** 飛来物は、奥から届くまでに時間がかかる。届く先が静かな場面になるなら、出さない。 */
export function mayAttack(elapsed: number, arrival: number): boolean {
  const now = legAt(elapsed);
  const then = elapsed + arrival;
  if (now.calm) return now.to - elapsed < 1.2;
  return then < now.to && then < ROUTE_TIME;
}
