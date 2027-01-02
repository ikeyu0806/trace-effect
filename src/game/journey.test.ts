import { describe, expect, it } from 'vitest';
import { JOURNEY_STOPS, stageLook } from './journey';
import { STAGES } from './stages';

describe('stageLook', () => {
  it('gives every stage its own look, in order', () => {
    expect(STAGES.map((_, index) => stageLook(index, 0).id)).toEqual(['leaf', 'dew', 'pods', 'pollen', 'bloom']);
  });

  it('loosens the bud a little in every stage, but never fully before the clear', () => {
    const opens = JOURNEY_STOPS.map((_, index) => stageLook(index, 0).open);
    for (let index = 1; index < opens.length; index += 1) expect(opens[index]).toBeGreaterThan(opens[index - 1]);
    expect(opens[opens.length - 1]).toBeLessThan(0.5);
  });

  it('drifts only slightly towards the next place during a route', () => {
    const start = stageLook(0, 0);
    const end = stageLook(0, 1);
    expect(end.thin).not.toBe(start.thin);
    expect(end.open).toBeLessThan(stageLook(1, 0).open);
    expect(stageLook(0, 2)).toEqual(end);
  });
});
