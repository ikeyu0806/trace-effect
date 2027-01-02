import { describe, expect, it } from 'vitest';
import { GAME_CONFIG } from './config';
import { hasBoss, STAGES } from './stages';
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
    expect(createGameState()).toMatchObject({ phase: 'ready', lives: 3, depth: 0, elapsed: 0, weapon: 'pollen', weaponLevel: 1, novaStock: 1 });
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
    const hitOnce = registerCollision(playing({ weapon: 'sun', weaponLevel: 2 }));
    expect(hitOnce).toMatchObject({ weapon: 'sun', weaponLevel: 1 });
    const hitTwice = registerCollision({ ...hitOnce, invulnerable: 0 });
    expect(hitTwice).toMatchObject({ weapon: 'pollen', weaponLevel: 1 });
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
    const switched = collectItem(playing({ weaponLevel: 2 }), 'vine');
    expect(switched).toMatchObject({ weapon: 'vine', weaponLevel: 2 });
    const levelled = collectItem(switched, 'vine');
    expect(levelled.weaponLevel).toBe(3);
    const capped = collectItem(levelled, 'vine');
    expect(capped).toMatchObject({ weaponLevel: 3, score: 1000 });
  });

  it('applies shield, life, nova and overdrive with caps', () => {
    expect(collectItem(playing(), 'skin').shield).toBe(true);
    expect(collectItem(playing({ lives: GAME_CONFIG.maxLives }), 'bulb')).toMatchObject({ lives: GAME_CONFIG.maxLives, score: 2000 });
    expect(collectItem(playing(), 'bloom').novaStock).toBe(2);
    expect(collectItem(playing(), 'dew').overdrive).toBe(GAME_CONFIG.overdriveDuration);
  });

  it('consumes nova only when stocked', () => {
    expect(consumeNova(playing({ novaStock: 0 }))).toBeNull();
    expect(consumeNova(playing())).toMatchObject({ novaStock: 0, invulnerable: GAME_CONFIG.invulnerableAfterNova });
  });
});

describe('stages', () => {
  const run = (state: GameState, seconds: number): GameState => {
    let next = state;
    for (let time = 0; time < seconds; time += 0.05) next = advanceFlight(next, 0.05);
    return next;
  };
  const duration = STAGES[0].duration;

  it('goes from the route to the boss, and waits there until it is defeated', () => {
    const intro = run(playing(), duration + 0.1);
    expect(intro).toMatchObject({ segment: 'bossIntro', stage: 0 });
    const fight = run(intro, SEGMENT_TIME.bossIntro + 300);
    expect(fight).toMatchObject({ segment: 'boss', stage: 0, phase: 'playing' });
    const down = defeatBoss(fight, 5000);
    expect(down).toMatchObject({ segment: 'bossDown', score: 5000, kills: 1 });
    const next = run(down, SEGMENT_TIME.bossDown + SEGMENT_TIME.depart + SEGMENT_TIME.arrive + 0.3);
    expect(next).toMatchObject({ segment: 'route', stage: 1 });
    expect(next.elapsed).toBeLessThan(0.5);
  });

  it('moves straight on from a stage that has no boss yet', () => {
    expect(hasBoss(1)).toBe(false);
    expect(run(playing({ stage: 1 }), duration + 0.1)).toMatchObject({ segment: 'depart', stage: 1 });
  });

  it('opens the bud after the last stage', () => {
    expect(run(playing({ stage: STAGES.length - 1 }), duration + 0.1).phase).toBe('approach');
  });

  it('can be flown from the first stage to the clear', () => {
    let state = playing();
    for (let time = 0; time < 600 && state.phase === 'playing'; time += 0.05) {
      state = advanceFlight(state, 0.05);
      if (state.segment === 'boss' && state.segmentTime > 40) state = defeatBoss(state, 5000);
    }
    expect(state).toMatchObject({ phase: 'approach', stage: STAGES.length - 1 });
  });

  it('cannot be hurt, and keeps its timers, while only watching', () => {
    const watching = playing({ segment: 'bossIntro', overdrive: 5 });
    expect(isContested(watching)).toBe(false);
    expect(resolveCollision(watching).outcome).toBe('ignored');
    expect(advanceFlight(watching, 1).overdrive).toBe(5);
    expect(consumeNova(watching)).toBeNull();
    expect(defeatBoss(watching, 5000)).toBe(watching);
  });

  it('retries a stage with the loadout and score it was entered with, and three lives', () => {
    const entered = run(playing({ stage: 0, segment: 'depart', weapon: 'sun', weaponLevel: 3, novaStock: 2, score: 24000, kills: 60, extendsAwarded: 1, lives: 1 }), SEGMENT_TIME.depart + 0.1);
    expect(entered.stage).toBe(1);
    const lost: GameState = { ...entered, phase: 'gameover', lives: 0, weapon: 'pollen', weaponLevel: 1, novaStock: 0, score: 31000, kills: 90, shield: true, overdrive: 4 };
    const again = retryStage(lost);
    expect(again).toMatchObject({ phase: 'ready', stage: 1, segment: 'arrive', lives: 3, weapon: 'sun', weaponLevel: 3, novaStock: 2, score: 24000, kills: 60, extendsAwarded: 1, shield: false, overdrive: 0, retries: 1 });
    expect(retryStage({ ...again, phase: 'gameover' }).retries).toBe(2);
  });

  it('treats a retry of the first stage as a fresh flight', () => {
    expect(retryStage(playing({ phase: 'gameover', score: 900, kills: 4 }))).toEqual(createGameState());
  });

  it('gives no bonus for lives that a retry handed out', () => {
    expect(clearBonus(playing({ lives: 3 }))).toBe(3 * GAME_CONFIG.lifeBonus);
    expect(clearBonus(playing({ lives: 3, retries: 1 }))).toBe(0);
  });
});
