import { describe, expect, it } from 'vitest';
import { BAR, cruiseSpeed, legAt, legOf, LEGS, mayAttack, ROUTE_TIME, travelAt } from './flight';

describe('the way to the sleeping planet', () => {
  it('runs from space to the cave without a gap, on whole bars', () => {
    expect(LEGS.map((leg) => leg.id)).toEqual(['space', 'approach', 'ring', 'dive', 'cave']);
    for (let index = 1; index < LEGS.length; index += 1) expect(LEGS[index].from).toBe(LEGS[index - 1].to);
    expect((ROUTE_TIME / BAR) % 1).toBeCloseTo(0);
  });

  it('moves exactly as fast as it says, so the crack arrives when the music does', () => {
    const step = 1e-3;
    for (let time = legOf('ring').from + 0.1; time < ROUTE_TIME - 0.1; time += 0.37) {
      if (legAt(time - step).id !== legAt(time + step).id) continue;
      expect((travelAt(time + step) - travelAt(time - step)) / (2 * step)).toBeCloseTo(cruiseSpeed(time), 1);
    }
    expect(travelAt(legOf('dive').to)).toBeCloseTo(0);
    expect(travelAt(legOf('dive').to - 1e-6)).toBeCloseTo(0, 2);
  });

  it('never lets anything arrive while the view is changing', () => {
    for (let time = 0; time < ROUTE_TIME; time += 0.1) {
      if (!mayAttack(time, 3.5) || legAt(time).calm) continue;
      expect(legAt(time + 3.5).calm).toBe(false);
    }
  });
});
