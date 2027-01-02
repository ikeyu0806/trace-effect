import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LOST_GRACE, MIN_HOLD, NO_LOCK, leadPoint, rankTargets, updateLock, type AimCandidate, type AimField } from './targeting';

const at = (id: number, x: number, y: number, z: number, extra: Partial<AimCandidate> = {}): AimCandidate => ({
  id, position: new THREE.Vector3(x, y, z), velocity: new THREE.Vector3(0, 0, 30), radius: 1, hp: 4, ...extra,
});
const field = (candidates: AimCandidate[], extra: Partial<AimField<AimCandidate>> = {}): AimField<AimCandidate> => ({
  origin: new THREE.Vector3(), forward: new THREE.Vector3(0, 0, -1), steer: new THREE.Vector3(), range: 100, candidates, threatens: () => false, visible: () => true, ...extra,
});
const first = (f: AimField<AimCandidate>) => rankTargets(f)[0]?.target.id ?? null;

describe('choosing who to aim at', () => {
  it('takes the one on the line the ship is flying', () => {
    expect(first(field([at(1, 8, 0, -40), at(2, 0.5, 0, -50)]))).toBe(2);
  });

  it('puts something about to hit the ship first', () => {
    const candidates = [at(1, 0.5, 0, -50), at(2, 3, 0, -40)];
    expect(first(field(candidates))).toBe(1);
    expect(first(field(candidates, { threatens: (c) => c.id === 2 }))).toBe(2);
  });

  it('puts an open weak point before everything, even off the line', () => {
    expect(first(field([at(1, 0, 0, -20), at(-1, 14, 9, -47, { weak: true })], { threatens: (c) => c.id === 1 }))).toBe(-1);
  });

  it('never aims behind, out of reach, at the dead, or behind a wall', () => {
    expect(first(field([at(1, 0, 0, 8)]))).toBeNull();
    expect(first(field([at(1, 0, 0, -140)]))).toBeNull();
    expect(first(field([at(1, 0, 0, -30, { hp: 0 })]))).toBeNull();
    expect(first(field([at(1, 0, 0, -30), at(2, 6, 0, -30)], { visible: (c) => c.id !== 1 }))).toBe(2);
    expect(first(field([at(-1, 0, 0, -30, { weak: true })], { visible: () => false }))).toBeNull();
  });

  it('follows the ship when it is steered towards another', () => {
    const candidates = [at(1, -4, 0, -40), at(2, 4, 0, -40)];
    expect(first(field(candidates, { origin: new THREE.Vector3(-3, 0, 0) }))).toBe(1);
    expect(first(field(candidates, { origin: new THREE.Vector3(3, 0, 0) }))).toBe(2);
    expect(first(field(candidates, { steer: new THREE.Vector3(1, 0, 0) }))).toBe(2);
  });

  it('chooses the same one whichever way the scene is turned', () => {
    const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.8, 2.1, -0.4));
    const origin = new THREE.Vector3(3, -8, 12);
    const candidates = [at(1, 5, 1, -30), at(2, 1, -1, -44), at(3, -7, 2, -25), at(4, 0, 0, 12)];
    const turned = candidates.map((c) => ({ ...c, position: c.position.clone().applyQuaternion(turn).add(origin) }));
    const plain = rankTargets(field(candidates)).map((entry) => entry.target.id);
    expect(rankTargets(field(turned, { origin, forward: new THREE.Vector3(0, 0, -1).applyQuaternion(turn) })).map((entry) => entry.target.id)).toEqual(plain);
  });
});

describe('holding the aim', () => {
  it('does not flicker between two that are about as good', () => {
    let lock = NO_LOCK;
    let changes = 0;
    for (let frame = 0; frame < 240; frame += 1) {
      const wobble = Math.sin(frame * 0.9) * 0.6;
      const before = lock.id;
      ({ lock } = updateLock(lock, field([at(1, -1 + wobble, 0, -40), at(2, 1 + wobble, 0, -40)]), 1 / 60));
      if (before !== null && lock.id !== before) changes += 1;
    }
    expect(changes).toBe(0);
  });

  it('moves on when another is clearly better, after a short hold', () => {
    const far = at(1, 0, 0, -60);
    let { lock } = updateLock(NO_LOCK, field([far]), 0.016);
    const both = field([at(1, 9, 0, -40), at(2, 0, 0, -30)]);
    lock = updateLock(lock, both, 0.1).lock;
    expect(lock.id).toBe(1);
    for (let time = 0; time <= MIN_HOLD; time += 0.05) lock = updateLock(lock, both, 0.05).lock;
    expect(lock.id).toBe(2);
  });

  it('keeps a target that is hidden for a moment, then gives it up', () => {
    let { lock } = updateLock(NO_LOCK, field([at(1, 0, 0, -40)]), 0.016);
    const hidden = field([at(1, 0, 0, -40)], { visible: () => false });
    const glimpse = updateLock(lock, hidden, 0.05);
    expect(glimpse.target?.id).toBe(1);
    lock = glimpse.lock;
    for (let time = 0; time < LOST_GRACE; time += 0.05) lock = updateLock(lock, hidden, 0.05).lock;
    expect(lock.id).toBeNull();
  });

  it('turns to a weak point the moment it opens', () => {
    const { lock } = updateLock(NO_LOCK, field([at(1, 0, 0, -20)]), 0.016);
    expect(updateLock(lock, field([at(1, 0, 0, -20), at(-1, 5, 5, -47, { weak: true })]), 0.016).target?.id).toBe(-1);
  });

  it('lets go when the target is gone', () => {
    const { lock } = updateLock(NO_LOCK, field([at(1, 0, 0, -20)]), 0.016);
    expect(updateLock(lock, field([]), 0.016)).toEqual({ lock: NO_LOCK, target: null });
  });
});

describe('leading the shot', () => {
  it('aims where the target will be', () => {
    const target = at(1, 0, 0, -60, { velocity: new THREE.Vector3(6, 0, 30) });
    const point = leadPoint(new THREE.Vector3(), target, 90);
    const time = point.length() / 90;
    expect(point.distanceTo(target.position.clone().addScaledVector(target.velocity, time))).toBeLessThan(0.3);
  });
});
