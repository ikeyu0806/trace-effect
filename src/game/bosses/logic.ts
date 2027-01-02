import { GAME_CONFIG } from '../config';
import type { AttackId, BossPhaseSpec, BossSpec } from './specs';

/** closed=閉じている、opening/closing=動いている途中、open=弱点が出ている、stagger=段が変わる間（攻撃も被害もない）。 */
export type BossPosture = 'closed' | 'opening' | 'open' | 'closing' | 'stagger' | 'defeated';

export interface BossState {
  hp: number;
  phase: number;
  posture: BossPosture;
  postureTime: number;
  /** 閉じた殻がどれだけゆるんだか。 */
  loosened: number;
  attackTimer: number;
  attackIndex: number;
}

export type BossEvent = { type: 'attack'; attack: AttackId } | { type: 'open' } | { type: 'close' } | { type: 'phase'; phase: number };

export const OPENING_TIME = 0.9;
export const CLOSING_TIME = 0.7;
export const STAGGER_TIME = 2.2;
/** 弱点の外に当てた弾が、体力へ通る割合。 */
export const SHELL_LEAK = 0.06;

export function createBoss(spec: BossSpec): BossState {
  return { hp: spec.hp, phase: 0, posture: 'closed', postureTime: 0, loosened: 0, attackTimer: 1.2, attackIndex: 0 };
}

const phaseOf = (state: BossState, spec: BossSpec): BossPhaseSpec => spec.phases[state.phase];
const enter = (state: BossState, posture: BossPosture): BossState => ({ ...state, posture, postureTime: 0 });

/** 時間を進め、起きたことを返す。撃たれなくても必ず開く。 */
export function advanceBoss(state: BossState, spec: BossSpec, delta: number): { state: BossState; events: BossEvent[] } {
  if (state.posture === 'defeated') return { state, events: [] };
  const phase = phaseOf(state, spec);
  const events: BossEvent[] = [];
  let next: BossState = { ...state, postureTime: state.postureTime + delta };
  switch (next.posture) {
    case 'closed':
      if (next.postureTime >= phase.closed || next.loosened >= phase.guard) {
        next = { ...enter(next, 'opening'), loosened: 0 };
        events.push({ type: 'open' });
      }
      break;
    case 'opening':
      if (next.postureTime >= OPENING_TIME) next = { ...enter(next, 'open'), attackTimer: Math.max(next.attackTimer, 0.9), attackIndex: 0 };
      break;
    case 'open':
      if (next.postureTime >= phase.open) {
        next = enter(next, 'closing');
        events.push({ type: 'close' });
      }
      break;
    case 'closing':
    case 'stagger':
      if (next.postureTime >= (next.posture === 'closing' ? CLOSING_TIME : STAGGER_TIME)) next = { ...enter(next, 'closed'), loosened: 0, attackTimer: 0.5, attackIndex: 0 };
      break;
  }
  if (next.posture === 'closed' || next.posture === 'open') {
    next = { ...next, attackTimer: next.attackTimer - delta };
    if (next.attackTimer <= 0) {
      const list = next.posture === 'closed' ? phase.closedAttacks : phase.openAttacks;
      events.push({ type: 'attack', attack: list[next.attackIndex % list.length] });
      next = { ...next, attackTimer: phase.interval * (next.posture === 'open' ? 1.15 : 1), attackIndex: next.attackIndex + 1 };
    }
  }
  return { state: next, events };
}

/** 開いていて弱点に当たれば全部、それ以外はわずかだけ通す。閉じた殻は、当てた量だけゆるむ。段の境を越える分は切り捨て、段ごとの見せ場を飛ばさない。 */
export function damageBoss(state: BossState, spec: BossSpec, amount: number, part: 'core' | 'shell'): { state: BossState; events: BossEvent[] } {
  if (state.posture === 'defeated' || state.posture === 'stagger' || amount <= 0) return { state, events: [] };
  const open = state.posture === 'open' || state.posture === 'opening';
  const floor = spec.phases[state.phase].until * spec.hp;
  const last = state.phase >= spec.phases.length - 1;
  const hp = Math.max(floor, state.hp - amount * (open && part === 'core' ? 1 : SHELL_LEAK));
  const hurt = { ...state, hp, loosened: open ? state.loosened : state.loosened + amount };
  if (hp > floor) return { state: hurt, events: [] };
  if (last) return { state: enter({ ...hurt, hp: 0 }, 'defeated'), events: [] };
  const phase = state.phase + 1;
  return { state: { ...enter({ ...hurt, phase, loosened: 0 }, 'stagger'), attackIndex: 0 }, events: [{ type: 'phase', phase }] };
}

/** 閉じた殻を一息に開かせる（開花）。 */
export function forceOpen(state: BossState, spec: BossSpec): BossState {
  return state.posture === 'closed' ? { ...state, loosened: spec.phases[state.phase].guard } : state;
}

// ---- 攻撃の形 ----

/** 自機の面（z=0）での、飛んでくる物の通り道。 */
export interface Strike {
  shape: 'seed' | 'vertical' | 'horizontal';
  x: number;
  y: number;
  /** 実は半径、葉は幅の半分。 */
  half: number;
}

export const SEED_RADIUS = 0.55;
/** 縦の葉の通り道の中心。 */
export const LANES = [-5.1, -1.7, 1.7, 5.1] as const;
export const BRACT_HALF = 1.35;
const SWEEP_HALF = 1.5;
/** 実の壁で、必ず空けておく逃げ場の半径。 */
const WALL_GAP = 2.5;

/** 自機の今の位置から、攻撃の通り道を決める。rollは0以上1未満。fluffは飛来物を使うので、ここでは空。 */
export function planAttack(attack: AttackId, ship: { x: number; y: number }, roll: number): Strike[] {
  const limit = GAME_CONFIG.fieldWidth * 0.5;
  switch (attack) {
    case 'fan':
      return [-4.2, 0, 4.2].map((offset) => ({ shape: 'seed' as const, x: ship.x + offset, y: ship.y, half: SEED_RADIUS }));
    case 'bracts': {
      // 自機のいる列と、もう一列。残りの二列へ逃げられる。
      const own = LANES.reduce((best, lane, index) => (Math.abs(lane - ship.x) < Math.abs(LANES[best] - ship.x) ? index : best), 0);
      const other = (own + 2) % LANES.length;
      return [own, other].map((lane) => ({ shape: 'vertical' as const, x: LANES[lane], y: 0, half: BRACT_HALF }));
    }
    case 'sweep': {
      const middle = (GAME_CONFIG.fieldMinY + GAME_CONFIG.fieldMaxY) * 0.5;
      const upper = ship.y > middle;
      return [{ shape: 'horizontal', x: 0, y: upper ? GAME_CONFIG.fieldMaxY - 0.9 : GAME_CONFIG.fieldMinY + 0.9, half: SWEEP_HALF }];
    }
    case 'wall': {
      // 逃げ場は、自機から歩いて届く横に開ける。
      const side = ship.x > 0 ? -1 : 1;
      const gapX = Math.max(-limit, Math.min(limit, ship.x + side * (2.4 + roll * 2)));
      const gapY = Math.max(GAME_CONFIG.fieldMinY + 0.6, Math.min(GAME_CONFIG.fieldMaxY - 0.6, ship.y));
      const strikes: Strike[] = [];
      for (let column = 0; column < 6; column += 1) {
        for (let row = 0; row < 3; row += 1) {
          const x = -7 + column * 2.8;
          const y = GAME_CONFIG.fieldMinY + row * 2.6 + (column % 2) * 0.5;
          if (Math.hypot(x - gapX, y - gapY) < WALL_GAP) continue;
          strikes.push({ shape: 'seed', x, y, half: SEED_RADIUS });
        }
      }
      return strikes;
    }
    case 'fluff':
      return [];
  }
}

/** 自機の中心がこの位置にあるとき、その攻撃に当たるか。 */
export function strikeHits(strike: Strike, x: number, y: number, shipRadius: number = GAME_CONFIG.shipHitRadius): boolean {
  switch (strike.shape) {
    case 'seed':
      return Math.hypot(strike.x - x, strike.y - y) < strike.half + shipRadius;
    case 'vertical':
      return Math.abs(strike.x - x) < strike.half + shipRadius * 0.7;
    case 'horizontal':
      return Math.abs(strike.y - y) < strike.half + shipRadius * 0.7;
  }
}
