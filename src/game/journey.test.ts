import { describe, expect, it } from 'vitest';
import { sampleJourney } from './journey';

describe('sampleJourney', () => {
  it('starts above the ring plane with the gas giant nearby', () => {
    const look = sampleJourney(0);
    expect(look.id).toBe('rings');
    expect(look.destination).toContain('RINGS');
    expect(look.gasGiant.z).toBeGreaterThan(-600);
    expect(look.planeOpacity).toBeGreaterThan(0.25);
  });

  it('passes the frozen chorus, then a denser otolith drift', () => {
    expect(sampleJourney(0.28).id).toBe('chorus');
    expect(sampleJourney(0.5).id).toBe('drift');
    expect(sampleJourney(0.5).sceneryDensity).toBeGreaterThan(sampleJourney(0.28).sceneryDensity);
  });

  it('fills the sky with warm noise before the singing star', () => {
    expect(sampleJourney(0.72).id).toBe('noise');
    expect(sampleJourney(0.72).nebula).toBeGreaterThan(0.7);
    expect(sampleJourney(0.96).id).toBe('star');
    expect(sampleJourney(0.96).destination).toContain('STAR');
  });

  it('sends both planets far behind by the final approach', () => {
    expect(sampleJourney(1).gasGiant.z).toBeLessThan(sampleJourney(0).gasGiant.z);
    expect(sampleJourney(1).icePlanet.z).toBeLessThan(sampleJourney(0.28).icePlanet.z);
    expect(sampleJourney(1).planeOpacity).toBeLessThan(0.15);
  });
});
