import { describe, expect, it } from 'vitest';
import { GAME_CONFIG } from '../config';
import { advanceBoss, createBoss, damageBoss, forceOpen, planAttack, SHELL_LEAK, strikeHits, type BossEvent, type BossState } from './logic';
import { BOSS_WRAP as SPEC } from './specs';

/** dpsで撃ち続けたときの、倒すまでの秒数と起きたこと。coreShareは、開いている間に弱点へ当たる割合。 */
function fight(dps: number, coreShare = 1): { seconds: number; events: BossEvent[] } {
  let state = createBoss(SPEC);
  const events: BossEvent[] = [];
  const step = 1 / 60;
  for (let seconds = 0; seconds < 600; seconds += step) {
    const advanced = advanceBoss(state, SPEC, step);
    events.push(...advanced.events);
    const open = advanced.state.posture === 'open';
    const core = damageBoss(advanced.state, SPEC, open ? dps * step * coreShare : 0, 'core');
    const shell = damageBoss(core.state, SPEC, open ? dps * step * (1 - coreShare) : dps * step, 'shell');
    events.push(...core.events, ...shell.events);
    state = shell.state;
    if (state.posture === 'defeated') return { seconds, events };
  }
  return { seconds: Infinity, events };
}

describe('boss battle', () => {
  it('opens by itself even when nobody shoots', () => {
    let state = createBoss(SPEC);
    let seconds = 0;
    while (state.posture !== 'open' && seconds < 60) {
      state = advanceBoss(state, SPEC, 0.05).state;
      seconds += 0.05;
    }
    expect(seconds).toBeLessThan(SPEC.phases[0].closed + 1.5);
  });

  it('opens sooner the more it is shot', () => {
    const loosened = damageBoss(createBoss(SPEC), SPEC, SPEC.phases[0].guard, 'shell').state;
    expect(advanceBoss(loosened, SPEC, 0.01).events).toContainEqual({ type: 'open' });
    expect(advanceBoss(forceOpen(createBoss(SPEC), SPEC), SPEC, 0.01).events).toContainEqual({ type: 'open' });
  });

  it('takes full damage only on the open core', () => {
    const open: BossState = { ...createBoss(SPEC), posture: 'open' };
    expect(damageBoss(open, SPEC, 10, 'core').state.hp).toBe(SPEC.hp - 10);
    expect(damageBoss(open, SPEC, 10, 'shell').state.hp).toBeCloseTo(SPEC.hp - 10 * SHELL_LEAK);
    expect(damageBoss(createBoss(SPEC), SPEC, 10, 'shell').state.hp).toBeCloseTo(SPEC.hp - 10 * SHELL_LEAK);
  });

  it('never skips a phase, and is safe while it changes', () => {
    const open: BossState = { ...createBoss(SPEC), posture: 'open' };
    const hit = damageBoss(open, SPEC, 9999, 'core');
    expect(hit.events).toEqual([{ type: 'phase', phase: 1 }]);
    expect(hit.state).toMatchObject({ phase: 1, posture: 'stagger', hp: SPEC.hp * SPEC.phases[0].until });
    expect(damageBoss(hit.state, SPEC, 9999, 'core').state).toBe(hit.state);
  });

  it('can be defeated by the weakest steady fire, in all three phases', () => {
    // 威力1の花粉が、的の大きさの分だけ抑えられて毎秒およそ16。その7割を当てる人を下限にする。
    const { seconds, events } = fight(16, 0.7);
    expect(seconds).toBeLessThan(110);
    expect(events.filter((event) => event.type === 'phase')).toHaveLength(2);
  });

  it('lasts long enough to be seen at full power', () => {
    expect(fight(38).seconds).toBeGreaterThan(12);
  });
});

describe('attacks', () => {
  const limit = GAME_CONFIG.fieldWidth * 0.5;
  const xs = Array.from({ length: 27 }, (_, index) => -limit + (index / 26) * limit * 2);
  const ys = Array.from({ length: 11 }, (_, index) => GAME_CONFIG.fieldMinY + (index / 10) * (GAME_CONFIG.fieldMaxY - GAME_CONFIG.fieldMinY));

  it('always leaves a way out that the ship can reach in time', () => {
    for (const attack of ['bracts', 'sweep', 'fan', 'wall'] as const) {
      for (const shipX of xs) {
        for (const shipY of [ys[0], ys[5], ys[10]]) {
          for (const roll of [0, 0.5, 0.99]) {
            const strikes = planAttack(attack, { x: shipX, y: shipY }, roll);
            const reachable = xs.some((x) => ys.some((y) => Math.hypot(x - shipX, y - shipY) < 7 && strikes.every((strike) => !strikeHits(strike, x, y))));
            expect(reachable, `${attack} from ${shipX.toFixed(1)}, ${shipY}`).toBe(true);
          }
        }
      }
    }
  });

  it('aims at where the ship is, so standing still is hit', () => {
    for (const attack of ['bracts', 'sweep', 'fan'] as const) {
      expect(planAttack(attack, { x: 1, y: 0 }, 0.5).some((strike) => strikeHits(strike, 1, 0))).toBe(true);
    }
  });
});
