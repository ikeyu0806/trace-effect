import { describe, expect, it } from 'vitest';
import { GAME_CONFIG } from '../config';
import { CHAMBER_AT, ROUTE_TIME, legOf, travelAt } from '../flight';
import { keepInside, passage, PILLAR_CLEARANCE, pillarOffset, PILLARS, wallRatio } from './passage';

const SHIP = GAME_CONFIG.shipHitRadius;
/** 船が動ける範囲のうち、その深さで何にも当たらない場所。 */
const free = (depth: number): { x: number; y: number }[] => {
  const spots: { x: number; y: number }[] = [];
  const near = PILLARS.filter((pillar) => Math.abs(pillar.depth - depth) < 3);
  for (let x = -6.5; x <= 6.5; x += 0.5) {
    for (let y = GAME_CONFIG.fieldMinY; y <= GAME_CONFIG.fieldMaxY; y += 0.4) {
      if (wallRatio(x, y, depth, GAME_CONFIG.wallMargin) > 1) continue;
      if (near.some((pillar) => pillarOffset(pillar, x, y).distance < pillar.radius + SHIP)) continue;
      spots.push({ x, y });
    }
  }
  return spots;
};

describe('the ice cave', () => {
  it('can always be flown through, and the next opening can be reached in time', () => {
    for (let depth = 0; depth < travelAt(ROUTE_TIME); depth += 5) expect(free(depth).length, `depth ${depth}`).toBeGreaterThan(20);
    const seconds = (PILLARS[1].depth - PILLARS[0].depth) / 36;
    const reach = GAME_CONFIG.keyboardMoveSpeed * seconds * 0.8;
    for (let index = 1; index < PILLARS.length; index += 1) {
      const next = free(PILLARS[index].depth);
      for (const from of free(PILLARS[index - 1].depth)) {
        expect(next.some((to) => Math.hypot(to.x - from.x, to.y - from.y) < reach)).toBe(true);
      }
    }
  });

  it('leaves the promised clearance past every pillar', () => {
    for (const pillar of PILLARS) {
      const tube = passage(pillar.depth);
      const way = { x: pillar.tip.x - pillar.base.x, y: pillar.tip.y - pillar.base.y };
      const length = Math.hypot(way.x, way.y);
      let gap = 0;
      while (wallRatio(pillar.tip.x + (way.x / length) * gap, pillar.tip.y + (way.y / length) * gap, pillar.depth) < 1) gap += 0.05;
      expect(gap - pillar.radius, `depth ${pillar.depth}, a ${tube.a}`).toBeGreaterThan(PILLAR_CLEARANCE - 0.4);
    }
  });

  it('widens into a hall big enough for the sleep, after the route', () => {
    expect(passage(CHAMBER_AT + 80)).toMatchObject({ x: 0, a: 38, b: 31 });
    expect(PILLARS.every((pillar) => pillar.depth < CHAMBER_AT - 60)).toBe(true);
    expect(legOf('cave').to).toBe(ROUTE_TIME);
  });

  it('pushes the ship back inside, and only when it is out', () => {
    expect(keepInside(0, 0, 200, 1)).toBeNull();
    const back = keepInside(30, 0, 200, 1);
    expect(back && wallRatio(back.x, back.y, 200, 1)).toBeCloseTo(1);
    expect(keepInside(30, 0, -5, 1)).toBeNull();
  });
});
