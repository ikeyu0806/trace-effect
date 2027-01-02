import { CHAMBER_AT } from '../flight';
import { dice } from './dice';

/**
 * 氷の洞窟の通り道。見た目の壁（GLSL）と、当たりの計算（TypeScript）が同じ式を使う。
 * depthは入口を0とした深さ。物の位置は、曲がりを除いた「まっすぐな通路」の中の座標で持ち、描くときに曲げる。
 */
export interface Passage {
  x: number;
  y: number;
  /** 楕円の横と縦の半径。この中は必ず空いている。 */
  a: number;
  b: number;
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const smooth = (from: number, to: number, x: number): number => {
  const t = clamp01((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};

const OPEN = { from: 30, to: 170 };
const CHAMBER_RAMP = 60;

/** 通り道そのものの曲がり。入口と広間では、まっすぐになる。 */
export function bend(depth: number): { x: number; y: number } {
  const k = smooth(OPEN.from, OPEN.to, depth) * (1 - smooth(CHAMBER_AT - 130, CHAMBER_AT - 10, depth));
  return { x: k * (11 * Math.sin(depth * 0.021) + 4 * Math.sin(depth * 0.047)), y: k * 3.5 * Math.sin(depth * 0.03) };
}

/** 曲がりを除いた、通れる楕円。 */
export function passage(depth: number): Passage {
  const k = smooth(OPEN.from, OPEN.to, depth);
  const hall = smooth(CHAMBER_AT - CHAMBER_RAMP, CHAMBER_AT + CHAMBER_RAMP, depth);
  const mix = (from: number, to: number): number => from + (to - from) * hall;
  return {
    x: mix(k * 2.3 * Math.sin(depth * 0.043 + 1), 0),
    y: mix(0.3 + k * 0.9 * Math.sin(depth * 0.037), 5),
    a: mix(8.4 - k * 0.8 + k * 1.3 * Math.sin(depth * 0.029 + 2), 38),
    b: mix(6.6 - k * 0.9 + k * 0.7 * Math.sin(depth * 0.041 + 0.5), 31),
  };
}

export const PASSAGE_GLSL = /* glsl */ `
#define CHAMBER_AT ${CHAMBER_AT.toFixed(2)}
vec2 bend(float d) {
  float k = smoothstep(${OPEN.from.toFixed(1)}, ${OPEN.to.toFixed(1)}, d) * (1.0 - smoothstep(CHAMBER_AT - 130.0, CHAMBER_AT - 10.0, d));
  return k * vec2(11.0 * sin(d * 0.021) + 4.0 * sin(d * 0.047), 3.5 * sin(d * 0.03));
}
/** xyは中心、zwは横と縦の半径。 */
vec4 passage(float d) {
  float k = smoothstep(${OPEN.from.toFixed(1)}, ${OPEN.to.toFixed(1)}, d);
  float hall = smoothstep(CHAMBER_AT - ${CHAMBER_RAMP.toFixed(1)}, CHAMBER_AT + ${CHAMBER_RAMP.toFixed(1)}, d);
  return mix(vec4(
    k * 2.3 * sin(d * 0.043 + 1.0),
    0.3 + k * 0.9 * sin(d * 0.037),
    8.4 - k * 0.8 + k * 1.3 * sin(d * 0.029 + 2.0),
    6.6 - k * 0.9 + k * 0.7 * sin(d * 0.041 + 0.5)
  ), vec4(0.0, 5.0, 38.0, 31.0), hall);
}
`;

/** 点が壁からどれだけ離れているか。1が壁、0が中心。入口より手前は壁が無い。 */
export function wallRatio(x: number, y: number, depth: number, margin = 0): number {
  if (depth < 0) return 0;
  const tube = passage(depth);
  return Math.hypot((x - tube.x) / Math.max(0.1, tube.a - margin), (y - tube.y) / Math.max(0.1, tube.b - margin));
}

/** 壁から突き出す氷の柱。根もとから先までの、先細りの棒。 */
export interface Pillar {
  depth: number;
  base: { x: number; y: number };
  tip: { x: number; y: number };
  radius: number;
}

const PILLAR_FROM = 190;
/** 柱どうしの間。およそ1.5秒に1本。 */
const PILLAR_GAP = 54;
/** 柱の先から向こうの壁までに、必ず空けておく広さ。 */
export const PILLAR_CLEARANCE = 5.6;

/** 洞窟の柱の並び。左右と上から、かわるがわる突き出す。下からの柱は船に隠れて読めないので使わない。 */
export const PILLARS: readonly Pillar[] = (() => {
  const random = dice(77);
  const sides = [Math.PI, 0, Math.PI * 0.72, Math.PI * 0.28, Math.PI, Math.PI * 0.5, 0];
  const pillars: Pillar[] = [];
  for (let depth = PILLAR_FROM; depth < CHAMBER_AT - 90; depth += PILLAR_GAP) {
    const angle = sides[pillars.length % sides.length] + (random() - 0.5) * 0.3;
    const tube = passage(depth);
    const way = { x: Math.cos(angle), y: Math.sin(angle) };
    const radius = 1.05 + random() * 0.35;
    const edge = (sign: number, grow: number) => ({ x: tube.x + sign * way.x * tube.a * grow, y: tube.y + sign * way.y * tube.b * grow });
    const base = edge(1, 1.5);
    const near = edge(1, 1);
    const far = edge(-1, 1);
    const across = Math.hypot(near.x - far.x, near.y - far.y);
    const reach = Math.max(1.5, Math.min(across - PILLAR_CLEARANCE - radius, across * (0.42 + random() * 0.2)));
    pillars.push({ depth, base, tip: { x: near.x + ((far.x - near.x) / across) * reach, y: near.y + ((far.y - near.y) / across) * reach }, radius });
  }
  return pillars;
})();

/** 柱の中心線から、点までの近さ。離れる向きも返す。 */
export function pillarOffset(pillar: Pillar, x: number, y: number): { distance: number; x: number; y: number } {
  const dx = pillar.tip.x - pillar.base.x;
  const dy = pillar.tip.y - pillar.base.y;
  const t = clamp01(((x - pillar.base.x) * dx + (y - pillar.base.y) * dy) / (dx * dx + dy * dy));
  const ox = x - (pillar.base.x + dx * t);
  const oy = y - (pillar.base.y + dy * t);
  const distance = Math.hypot(ox, oy);
  return distance > 1e-4 ? { distance, x: ox / distance, y: oy / distance } : { distance, x: 0, y: -1 };
}

/** 船を壁の内側へ戻す。動かなければnull。 */
export function keepInside(x: number, y: number, depth: number, margin: number): { x: number; y: number } | null {
  const ratio = wallRatio(x, y, depth, margin);
  if (ratio <= 1) return null;
  const tube = passage(depth);
  return { x: tube.x + (x - tube.x) / ratio, y: tube.y + (y - tube.y) / ratio };
}
