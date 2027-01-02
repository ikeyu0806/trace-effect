import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { WEAPON_IDS } from './config';
import { buildChain, distanceToSegment, linkDepth, scatterTargets, steerTowards, weaponSpec } from './weapons';

const target = (id: number, x: number, z: number) => ({ id, position: new THREE.Vector3(x, 0, z) });

describe('weapon specs', () => {
  it('clamps levels into the defined range', () => {
    expect(weaponSpec('meteor', 0).count).toBe(4);
    expect(weaponSpec('meteor', 9).count).toBe(6);
  });

  it('never gets weaker with a level', () => {
    for (const weapon of WEAPON_IDS) {
      const rate = [1, 2, 3].map((level) => weaponSpec(weapon, level)).map(({ damage, count, interval }) => (damage * count) / interval);
      expect(rate[1]).toBeGreaterThan(rate[0]);
      expect(rate[2]).toBeGreaterThan(rate[1]);
    }
  });

  it('gives each weapon its own reach, although all of them aim by themselves', () => {
    const range = (weapon: (typeof WEAPON_IDS)[number]) => weaponSpec(weapon, 1).range;
    expect(range('meteor')).toBeLessThan(range('gravity'));
    expect(range('comet')).toBeGreaterThan(range('satellite'));
  });
});

describe('meteor shower', () => {
  it('spreads wider the further it goes, around the target', () => {
    const near = scatterTargets(new THREE.Vector3(), new THREE.Vector3(0, 0, -10), 0.1, 5, 0);
    const far = scatterTargets(new THREE.Vector3(), new THREE.Vector3(0, 0, -60), 0.1, 5, 0);
    expect(near[0].z).toBe(-10);
    for (const point of near.slice(1)) expect(point.distanceTo(near[0])).toBeCloseTo(1);
    for (const point of far.slice(1)) expect(point.distanceTo(far[0])).toBeCloseTo(6);
  });
});

describe('satellite shots', () => {
  it('turn no faster than the turn rate and keep speed', () => {
    const velocity = new THREE.Vector3(0, 0, -40);
    const steered = steerTowards(velocity, new THREE.Vector3(), new THREE.Vector3(100, 0, 0), 2, 0.1);
    expect(steered.length()).toBeCloseTo(40);
    expect(steered.angleTo(velocity)).toBeCloseTo(0.2);
  });
});

describe('constellation', () => {
  it('links from the aimed one to nearby ones without repeats', () => {
    const all = [target(1, 0, -10), target(2, 5, -12), target(3, 9, -14), target(4, 60, -14)];
    expect(buildChain(all[1], all, 5, 8).map(({ id }) => id)).toEqual([2, 3]);
    expect(buildChain(all[0], all, 5, 8).map(({ id }) => id)).toEqual([1, 2, 3]);
    expect(buildChain(null, all, 5, 8)).toEqual([]);
  });

  it('goes deeper when there is less to link', () => {
    expect(linkDepth(3, 3)).toBe(1);
    expect(linkDepth(3, 1)).toBeCloseTo(1.8);
    expect(linkDepth(3, 0)).toBe(0);
  });
});

describe('segment distance', () => {
  it('measures perpendicular and endpoint distance', () => {
    const start = new THREE.Vector3(0, 0, 0);
    const end = new THREE.Vector3(0, 0, -10);
    expect(distanceToSegment(new THREE.Vector3(2, 0, -5), start, end)).toBeCloseTo(2);
    expect(distanceToSegment(new THREE.Vector3(0, 0, 3), start, end)).toBeCloseTo(3);
  });
});
