import { GAME_CONFIG, type ItemKind, type WeaponId, WEAPON_IDS } from './config';
import { hasBoss, isLastStage, stageAt } from './stages';

export type GamePhase = 'ready' | 'playing' | 'paused' | 'approach' | 'gameover' | 'complete';

/**
 * ステージの中の流れ。route=道中、bossIntro=登場、boss=ボス戦、bossDown=撃破、
 * depart=光へ入る、arrive=次の場所を見渡す。当たり判定があるのはrouteとbossだけ。
 */
export type Segment = 'route' | 'bossIntro' | 'boss' | 'bossDown' | 'depart' | 'arrive';

export const SEGMENT_TIME: Record<Exclude<Segment, 'route' | 'boss'>, number> = { bossIntro: 5.625, bossDown: 5.2, depart: 2.6, arrive: 4.2 };

/** ステージに入った時点の控え。ページを開いている間だけ持つ。 */
export interface Checkpoint {
  stage: number;
  weapon: WeaponId;
  weaponLevel: number;
  novaStock: number;
  score: number;
  kills: number;
  extendsAwarded: number;
}

export interface GameState {
  phase: GamePhase;
  stage: number;
  segment: Segment;
  segmentTime: number;
  /** このステージからやり直した回数。 */
  retries: number;
  checkpoint: Checkpoint;
  lives: number;
  depth: number;
  elapsed: number;
  score: number;
  combo: number;
  comboTimer: number;
  weapon: WeaponId;
  weaponLevel: number;
  shield: boolean;
  novaStock: number;
  overdrive: number;
  invulnerable: number;
  extendsAwarded: number;
  kills: number;
}

export type CollisionOutcome = 'ignored' | 'shieldBroken' | 'lifeLost' | 'gameover';

export function createGameState(): GameState {
  return {
    phase: 'ready',
    stage: 0,
    segment: 'route',
    segmentTime: 0,
    retries: 0,
    checkpoint: { stage: 0, weapon: 'pollen', weaponLevel: 1, novaStock: 1, score: 0, kills: 0, extendsAwarded: 0 },
    lives: GAME_CONFIG.startLives,
    depth: 0,
    elapsed: 0,
    score: 0,
    combo: 0,
    comboTimer: 0,
    weapon: 'pollen',
    weaponLevel: 1,
    shield: false,
    novaStock: 1,
    overdrive: 0,
    invulnerable: 0,
    extendsAwarded: 0,
    kills: 0,
  };
}

export function comboMultiplier(combo: number): number {
  return Math.min(GAME_CONFIG.maxComboMultiplier, 1 + Math.floor(combo / GAME_CONFIG.comboStep) * 0.5);
}

export function extendThreshold(index: number): number {
  const fixed = GAME_CONFIG.extendScores;
  if (index < fixed.length) return fixed[index];
  return fixed[fixed.length - 1] + (index - fixed.length + 1) * GAME_CONFIG.extendEvery;
}

function awardScore(state: GameState, points: number): GameState {
  let { lives, extendsAwarded } = state;
  const score = state.score + points;
  while (score >= extendThreshold(extendsAwarded)) {
    extendsAwarded += 1;
    lives = Math.min(GAME_CONFIG.maxLives, lives + 1);
  }
  return { ...state, score, lives, extendsAwarded };
}

export function registerCut(state: GameState, basePoints = 100): GameState {
  if (state.phase !== 'playing') return state;
  const combo = state.combo + 1;
  const points = Math.round(basePoints * comboMultiplier(combo));
  return awardScore(
    {
      ...state,
      depth: Math.min(GAME_CONFIG.maxDepth, state.depth + 1),
      combo,
      comboTimer: GAME_CONFIG.comboWindow,
      kills: state.kills + 1,
    },
    points,
  );
}

export function resolveCollision(state: GameState): { state: GameState; outcome: CollisionOutcome } {
  if (!isContested(state) || state.invulnerable > 0) return { state, outcome: 'ignored' };
  if (state.shield) {
    return {
      state: { ...state, shield: false, invulnerable: GAME_CONFIG.invulnerableAfterShieldBreak },
      outcome: 'shieldBroken',
    };
  }
  const lives = Math.max(0, state.lives - 1);
  const droppedLevel = state.weaponLevel - 1;
  const next: GameState = {
    ...state,
    lives,
    depth: Math.max(0, state.depth - 1),
    weapon: droppedLevel <= 0 ? 'pollen' : state.weapon,
    weaponLevel: Math.max(1, droppedLevel),
    combo: 0,
    comboTimer: 0,
    overdrive: 0,
    invulnerable: GAME_CONFIG.invulnerableAfterHit,
    phase: lives === 0 ? 'gameover' : state.phase,
  };
  return { state: next, outcome: lives === 0 ? 'gameover' : 'lifeLost' };
}

export function registerCollision(state: GameState): GameState {
  return resolveCollision(state).state;
}

function isWeapon(kind: ItemKind): kind is WeaponId {
  return (WEAPON_IDS as readonly string[]).includes(kind);
}

export function collectItem(state: GameState, kind: ItemKind): GameState {
  if (state.phase !== 'playing') return state;
  if (isWeapon(kind)) {
    if (kind === state.weapon) {
      if (state.weaponLevel >= GAME_CONFIG.maxWeaponLevel) return awardScore(state, 1000);
      return { ...state, weaponLevel: state.weaponLevel + 1 };
    }
    return { ...state, weapon: kind };
  }
  switch (kind) {
    case 'skin':
      return state.shield ? awardScore(state, 500) : { ...state, shield: true };
    case 'bulb':
      return state.lives >= GAME_CONFIG.maxLives ? awardScore(state, 2000) : { ...state, lives: state.lives + 1 };
    case 'bloom':
      return state.novaStock >= GAME_CONFIG.maxNovaStock
        ? awardScore(state, 1000)
        : { ...state, novaStock: state.novaStock + 1 };
    case 'dew':
      return { ...state, overdrive: GAME_CONFIG.overdriveDuration };
  }
}

export function consumeNova(state: GameState): GameState | null {
  if (!isContested(state) || state.novaStock <= 0) return null;
  return {
    ...state,
    novaStock: state.novaStock - 1,
    invulnerable: Math.max(state.invulnerable, GAME_CONFIG.invulnerableAfterNova),
  };
}

/** 撃ち合いの最中か。登場や場面転換の間は、当たらず、減らない。 */
export function isContested(state: GameState): boolean {
  return state.phase === 'playing' && (state.segment === 'route' || state.segment === 'boss');
}

function enterSegment(state: GameState, segment: Segment): GameState {
  return { ...state, segment, segmentTime: 0 };
}

function takeCheckpoint(state: GameState): GameState {
  const { stage, weapon, weaponLevel, novaStock, score, kills, extendsAwarded } = state;
  return { ...state, checkpoint: { stage, weapon, weaponLevel, novaStock, score, kills, extendsAwarded } };
}

/** 道中かボスを終えたあとの行き先。最後のステージなら、花が開く場面へ移る。 */
function leaveStage(state: GameState): GameState {
  return isLastStage(state.stage) ? { ...enterSegment(state, 'depart'), phase: 'approach' } : enterSegment(state, 'depart');
}

export function advanceFlight(state: GameState, delta: number): GameState {
  if (state.phase !== 'playing') return state;
  const step = Math.max(0, delta);
  const contested = isContested(state);
  const comboTimer = contested ? Math.max(0, state.comboTimer - step) : state.comboTimer;
  const next: GameState = {
    ...state,
    segmentTime: state.segmentTime + step,
    comboTimer,
    combo: comboTimer > 0 ? state.combo : 0,
    overdrive: contested ? Math.max(0, state.overdrive - step) : state.overdrive,
    invulnerable: Math.max(0, state.invulnerable - step),
  };
  switch (next.segment) {
    case 'route': {
      const { duration } = stageAt(next.stage);
      next.elapsed = Math.min(duration, next.elapsed + step);
      if (next.elapsed < duration) return next;
      return hasBoss(next.stage) ? enterSegment(next, 'bossIntro') : leaveStage(next);
    }
    case 'boss':
      return next;
    case 'bossIntro':
      return next.segmentTime >= SEGMENT_TIME.bossIntro ? enterSegment(next, 'boss') : next;
    case 'bossDown':
      return next.segmentTime >= SEGMENT_TIME.bossDown ? leaveStage(next) : next;
    case 'depart':
      return next.segmentTime >= SEGMENT_TIME.depart ? takeCheckpoint(enterSegment({ ...next, stage: next.stage + 1, elapsed: 0 }, 'arrive')) : next;
    case 'arrive':
      return next.segmentTime >= SEGMENT_TIME.arrive ? enterSegment(next, 'route') : next;
  }
}

/** ボスを倒した。得点を入れて、撃破の場面へ移る。 */
export function defeatBoss(state: GameState, points: number): GameState {
  if (state.phase !== 'playing' || state.segment !== 'boss') return state;
  return enterSegment(registerCut(state, points), 'bossDown');
}

/**
 * 入った時点の武器と得点へ戻し、残機だけは3にそろえて、そのステージの頭から始める。
 * ステージ1だけは最初から始めるのと同じなので、やり直しに数えない。
 */
export function retryStage(state: GameState): GameState {
  const { checkpoint } = state;
  return { ...createGameState(), ...checkpoint, checkpoint, segment: checkpoint.stage > 0 ? 'arrive' : 'route', retries: checkpoint.stage > 0 ? state.retries + 1 : state.retries };
}

/** クリアの得点。やり直した飛行は残機がそろえられているので、残機の得点を付けない。 */
export function clearBonus(state: GameState): number {
  return state.retries > 0 ? 0 : state.lives * GAME_CONFIG.lifeBonus;
}
