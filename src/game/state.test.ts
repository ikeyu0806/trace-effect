import { describe, expect, it } from 'vitest';
import { GAME_CONFIG } from './config';
import { legOf, ROUTE_TIME } from './flight';
import {
  advanceFlight,
  clearBonus,
  collectItem,
  comboMultiplier,
  consumeNova,
  createGameState,
  defeatBoss,
  isContested,
  retryStage,
  SEGMENT_TIME,
  extendThreshold,
  registerCollision,
  registerCut,
  resolveCollision,
  type GameState,
} from './state';

const playing = (overrides: Partial<GameState> = {}): GameState => ({ ...createGameState(), phase: 'playing', ...overrides });

describe('game state', () => {
  it('starts with three lives, spread weapon and one nova', () => {
    expect(createGameState()).toMatchObject({ phase: 'ready', lives: 3, depth: 0, elapsed: 0, weapon: 'meteor', weaponLevel: 1, novaStock: 1 });
  });

  it('caps depth at the configured maximum', () => {
    let state = playing();
    for (let index = 0; index < 8; index += 1) state = registerCut(state);
    expect(state.depth).toBe(GAME_CONFIG.maxDepth);
  });

  it('never reduces depth below zero', () => {
    expect(registerCollision(playing())).toMatchObject({ depth: 0, lives: 2 });
  });

  it('ends on the third unprotected collision', () => {
    let state = playing();
    for (let index = 0; index < 3; index += 1) state = registerCollision({ ...state, invulnerable: 0 });
    expect(state).toMatchObject({ phase: 'gameover', lives: 0 });
  });

  it('ignores collisions while invulnerable', () => {
    const { state, outcome } = resolveCollision(playing({ invulnerable: 1 }));
    expect(outcome).toBe('ignored');
    expect(state.lives).toBe(3);
  });

  it('breaks the shield instead of losing a life', () => {
    const { state, outcome } = resolveCollision(playing({ shield: true }));
    expect(outcome).toBe('shieldBroken');
    expect(state).toMatchObject({ shield: false, lives: 3, invulnerable: GAME_CONFIG.invulnerableAfterShieldBreak });
  });

  it('drops a weapon level on hit and falls back to spread at level one', () => {
    const hitOnce = registerCollision(playing({ weapon: 'comet', weaponLevel: 2 }));
    expect(hitOnce).toMatchObject({ weapon: 'comet', weaponLevel: 1 });
    const hitTwice = registerCollision({ ...hitOnce, invulnerable: 0 });
    expect(hitTwice).toMatchObject({ weapon: 'meteor', weaponLevel: 1 });
  });

  it('expires combo and timers over time', () => {
    const state = advanceFlight(playing({ combo: 6, comboTimer: 0.5, overdrive: 1, invulnerable: 0.2 }), 0.6);
    expect(state).toMatchObject({ combo: 0, comboTimer: 0, overdrive: 0.4, invulnerable: 0 });
  });
});

describe('scoring', () => {
  it('raises the multiplier every five combo and caps it', () => {
    expect(comboMultiplier(1)).toBe(1);
    expect(comboMultiplier(5)).toBe(1.5);
    expect(comboMultiplier(100)).toBe(GAME_CONFIG.maxComboMultiplier);
  });

  it('awards an extra life at score thresholds', () => {
    expect(extendThreshold(0)).toBe(20000);
    expect(extendThreshold(2)).toBe(100000);
    const state = registerCut(playing({ score: 19950, lives: 2 }), 100);
    expect(state).toMatchObject({ lives: 3, extendsAwarded: 1 });
  });
});

describe('items', () => {
  it('switches weapon keeping level, and levels up on the same weapon', () => {
    const switched = collectItem(playing({ weaponLevel: 2 }), 'satellite');
    expect(switched).toMatchObject({ weapon: 'satellite', weaponLevel: 2 });
    const levelled = collectItem(switched, 'satellite');
    expect(levelled.weaponLevel).toBe(3);
    const capped = collectItem(levelled, 'satellite');
    expect(capped).toMatchObject({ weaponLevel: 3, score: 1000 });
  });

  it('applies shield, life, nova and overdrive with caps', () => {
    expect(collectItem(playing(), 'film').shield).toBe(true);
    expect(collectItem(playing({ lives: GAME_CONFIG.maxLives }), 'morningStar')).toMatchObject({ lives: GAME_CONFIG.maxLives, score: 2000 });
    expect(collectItem(playing(), 'supernova').novaStock).toBe(2);
    expect(collectItem(playing(), 'swingby').overdrive).toBe(GAME_CONFIG.overdriveDuration);
  });

  it('consumes nova only when stocked', () => {
    expect(consumeNova(playing({ novaStock: 0 }))).toBeNull();
    expect(consumeNova(playing())).toMatchObject({ novaStock: 0, invulnerable: GAME_CONFIG.invulnerableAfterNova });
  });
});

describe('the flight to the ringed planet', () => {
  const run = (state: GameState, seconds: number): GameState => {
    let next = state;
    for (let time = 0; time < seconds; time += 0.05) next = advanceFlight(next, 0.05);
    return next;
  };

  it('goes from the route to the boss, and waits there until it is woken', () => {
    const intro = run(playing(), ROUTE_TIME + 0.1);
    expect(intro).toMatchObject({ segment: 'bossIntro' });
    const fight = run(intro, SEGMENT_TIME.bossIntro + 300);
    expect(fight).toMatchObject({ segment: 'boss', phase: 'playing' });
    expect(defeatBoss(fight, 5000)).toMatchObject({ segment: 'bossDown', score: 5000, kills: 1 });
  });

  it('flies out, looks back, and ends on the way to the next planet', () => {
    const seen = new Set<string>();
    let state = defeatBoss(playing({ segment: 'boss' }), 5000);
    for (let time = 0; time < 60 && state.phase === 'playing'; time += 0.05) {
      seen.add(state.segment);
      expect(isContested(state)).toBe(false);
      state = advanceFlight(state, 0.05);
    }
    expect([...seen]).toEqual(['bossDown', 'depart', 'lookBack', 'ahead']);
    expect(state.phase).toBe('complete');
  });

  it('cannot be hurt, and keeps its timers, while only watching', () => {
    const watching = playing({ segment: 'bossIntro', overdrive: 5 });
    expect(isContested(watching)).toBe(false);
    expect(resolveCollision(watching).outcome).toBe('ignored');
    expect(advanceFlight(watching, 1).overdrive).toBe(5);
    expect(consumeNova(watching)).toBeNull();
    expect(defeatBoss(watching, 5000)).toBe(watching);
  });

  it('retries from the ice moon with the loadout and score it was reached with, and three lives', () => {
    const before = playing({ elapsed: legOf('dive').from - 0.02, weapon: 'comet', weaponLevel: 3, novaStock: 2, score: 24000, kills: 60, extendsAwarded: 1, lives: 1 });
    const entered = run(before, 0.1);
    expect(entered.checkpoint.elapsed).toBe(legOf('dive').from);
    const lost: GameState = { ...entered, segment: 'boss', phase: 'gameover', lives: 0, weapon: 'meteor', weaponLevel: 1, novaStock: 0, score: 31000, kills: 90, shield: true, overdrive: 4 };
    const again = retryStage(lost);
    expect(again).toMatchObject({ phase: 'ready', segment: 'route', elapsed: legOf('dive').from, lives: 3, weapon: 'comet', weaponLevel: 3, novaStock: 2, score: 24000, kills: 60, extendsAwarded: 1, shield: false, overdrive: 0, retries: 1 });
    expect(retryStage({ ...again, phase: 'gameover' }).retries).toBe(2);
  });

  it('treats a retry before the ice moon as a fresh flight', () => {
    expect(retryStage(playing({ phase: 'gameover', score: 900, kills: 4 }))).toEqual(createGameState());
  });

  it('gives no bonus for lives that a retry handed out', () => {
    expect(clearBonus(playing({ lives: 3 }))).toBe(3 * GAME_CONFIG.lifeBonus);
    expect(clearBonus(playing({ lives: 3, retries: 1 }))).toBe(0);
  });
});
