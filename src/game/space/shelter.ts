import * as THREE from 'three';
import { distanceToSegment } from '../weapons';
import { bend, pillarOffset, PILLARS, wallRatio } from './passage';

/** 弾と視線をさえぎる物。travelは入口を0とした船の深さ。 */
export interface Shelter {
  travel: number;
  boulders: readonly { lane: THREE.Vector3; radius: number }[];
}

/** 画面の中の点が、壁か柱の中にあるか。 */
export function inIce({ travel }: Shelter, point: THREE.Vector3): boolean {
  const depth = travel - point.z;
  if (depth <= 0) return false;
  const there = bend(depth);
  const here = bend(Math.max(0, travel));
  const x = point.x - there.x + here.x;
  const y = point.y - there.y + here.y;
  return wallRatio(x, y, depth) > 1.06 || PILLARS.some((pillar) => Math.abs(pillar.depth - depth) < pillar.radius && pillarOffset(pillar, x, y).distance < pillar.radius);
}

const STEP = 4;

/** fromからtoまで、何にもさえぎられないか。壁の向こうの相手を狙わないために使う。 */
export function clearLine(shelter: Shelter, from: THREE.Vector3, to: THREE.Vector3): boolean {
  if (shelter.boulders.some(({ lane, radius }) => lane.z > to.z && lane.z < from.z && distanceToSegment(lane, from, to) < radius * 0.8)) return false;
  const { travel } = shelter;
  if (travel - to.z <= 0) return true;
  const point = new THREE.Vector3();
  const steps = Math.ceil(from.distanceTo(to) / STEP);
  for (let index = 1; index < steps; index += 1) if (wallAt(travel, point.lerpVectors(from, to, index / steps))) return false;
  // 柱は薄いので、柱のある深さちょうどで確かめる。
  const here = bend(Math.max(0, travel));
  return PILLARS.every((pillar) => {
    const z = travel - pillar.depth;
    if (z >= from.z || z <= to.z) return true;
    point.lerpVectors(from, to, (from.z - z) / (from.z - to.z));
    const there = bend(pillar.depth);
    return pillarOffset(pillar, point.x - there.x + here.x, point.y - there.y + here.y).distance > pillar.radius * 0.9;
  });
}

function wallAt(travel: number, point: THREE.Vector3): boolean {
  const depth = travel - point.z;
  if (depth <= 0) return false;
  const there = bend(depth);
  const here = bend(Math.max(0, travel));
  return wallRatio(point.x - there.x + here.x, point.y - there.y + here.y, depth) > 1.06;
}
