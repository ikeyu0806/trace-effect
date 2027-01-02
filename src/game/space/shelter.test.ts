import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { bend, passage, PILLARS } from './passage';
import { clearLine, inIce } from './shelter';

const ship = new THREE.Vector3(0, 0, 0);
/** 通路の中の点を、画面の中の位置にする。 */
const onScreen = (travel: number, depth: number, x = 0, y = 0): THREE.Vector3 => {
  const tube = passage(depth);
  const there = bend(depth);
  const here = bend(travel);
  return new THREE.Vector3(tube.x + x + there.x - here.x, tube.y + y + there.y - here.y, travel - depth);
};

describe('what stands between the ship and a target', () => {
  it('sees everything in open space', () => {
    expect(clearLine({ travel: -900, boulders: [] }, ship, new THREE.Vector3(6, 3, -90))).toBe(true);
  });

  it('does not see through a drifting boulder, but sees past it', () => {
    const shelter = { travel: -900, boulders: [{ lane: new THREE.Vector3(0, 0, -20), radius: 3 }] };
    expect(clearLine(shelter, ship, new THREE.Vector3(0, 0, -50))).toBe(false);
    expect(clearLine(shelter, ship, new THREE.Vector3(12, 0, -50))).toBe(true);
    expect(clearLine(shelter, ship, new THREE.Vector3(0, 0, -12))).toBe(true);
  });

  it('does not see around a bend of the cave', () => {
    let hidden = 0;
    for (let travel = 180; travel < 420; travel += 4) {
      const target = onScreen(travel, travel + 110);
      if (!clearLine({ travel, boulders: [] }, ship, target)) hidden += 1;
      const near = onScreen(travel, travel + 6);
      const from = onScreen(travel, travel);
      if (!PILLARS.some((pillar) => pillar.depth > travel && pillar.depth < travel + 6)) expect(clearLine({ travel, boulders: [] }, from, near)).toBe(true);
    }
    expect(hidden).toBeGreaterThan(5);
  });

  it('does not see through a pillar', () => {
    const [pillar] = PILLARS;
    const travel = pillar.depth - 20;
    const there = bend(pillar.depth);
    const here = bend(travel);
    const middle = { x: (pillar.tip.x * 0.8 + pillar.base.x * 0.2) + there.x - here.x, y: (pillar.tip.y * 0.8 + pillar.base.y * 0.2) + there.y - here.y };
    const from = new THREE.Vector3(middle.x, middle.y, 0);
    expect(clearLine({ travel, boulders: [] }, from, new THREE.Vector3(middle.x, middle.y, -24))).toBe(false);
  });

  it('stops shots in the wall, not in the passage', () => {
    expect(inIce({ travel: 200, boulders: [] }, onScreen(200, 240))).toBe(false);
    expect(inIce({ travel: 200, boulders: [] }, onScreen(200, 240, 12))).toBe(true);
    expect(inIce({ travel: -50, boulders: [] }, new THREE.Vector3(50, 0, -10))).toBe(false);
  });
});
