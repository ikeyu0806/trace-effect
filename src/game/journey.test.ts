import { describe, expect, it } from 'vitest';
import { JOURNEY_STOPS, sampleJourney } from './journey';

describe('sampleJourney', () => {
  it('starts inside the closed bud', () => {
    const look = sampleJourney(0);
    expect(look.id).toBe('leaf');
    expect(look.destination).toBe('OUTER LEAF / 01');
    expect(look.open).toBe(0);
  });

  it('passes every region in order', () => {
    expect([0, 0.28, 0.5, 0.72, 0.96].map((progress) => sampleJourney(progress).id)).toEqual(['leaf', 'dew', 'pods', 'pollen', 'bloom']);
  });

  it('loosens the bud a little in every region, but never fully before the clear', () => {
    const opens = JOURNEY_STOPS.map((stop) => sampleJourney(stop.at).open);
    for (let index = 1; index < opens.length; index += 1) expect(opens[index]).toBeGreaterThan(opens[index - 1]);
    expect(opens[opens.length - 1]).toBeLessThan(0.5);
  });

  it('clamps out-of-range progress and mixes colors between regions', () => {
    expect(sampleJourney(2)).toEqual(sampleJourney(1));
    expect(sampleJourney(-1)).toEqual(sampleJourney(0));
    const { thin } = sampleJourney(0.11);
    expect(thin).not.toBe(JOURNEY_STOPS[0].look.thin);
    expect(thin).not.toBe(JOURNEY_STOPS[1].look.thin);
  });
});
