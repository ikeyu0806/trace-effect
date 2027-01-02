import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ITEM_PRESENTATION, type ItemKind } from './config';

const TAU = Math.PI * 2;
type Point = readonly [number, number];

const clean = (geometry: THREE.BufferGeometry): THREE.BufferGeometry => {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  flat.deleteAttribute('uv');
  return flat;
};
const ball = (x: number, y: number, r: number, z = 0): THREE.BufferGeometry => clean(new THREE.SphereGeometry(r, 20, 14).translate(x, y, z));
/** 2点を結ぶ、太さの変わる棒。 */
const bar = ([ax, ay]: Point, [bx, by]: Point, from: number, to: number, sides = 10): THREE.BufferGeometry => {
  const length = Math.hypot(bx - ax, by - ay);
  return clean(new THREE.CylinderGeometry(to, from, length, sides).rotateZ(Math.atan2(by - ay, bx - ax) - Math.PI / 2).translate((ax + bx) / 2, (ay + by) / 2, 0));
};
const arc = (radius: number, thick: number, from: number, sweep: number, x = 0, y = 0): THREE.BufferGeometry => clean(new THREE.TorusGeometry(radius, thick, 8, 40, sweep).rotateZ(from).translate(x, y, 0));
const box = (w: number, h: number, d: number, x = 0, y = 0): THREE.BufferGeometry => clean(new THREE.BoxGeometry(w, h, d).translate(x, y, 0));
/** 尖った星。pointsは腕の数。 */
const star = (x: number, y: number, outer: number, inner: number, points = 4, turn = 0): THREE.BufferGeometry => {
  const shape = new THREE.Shape(
    Array.from({ length: points * 2 }, (_, index) => {
      const angle = turn + Math.PI / 2 + (index / (points * 2)) * TAU;
      const r = index % 2 ? inner : outer;
      return new THREE.Vector2(Math.cos(angle) * r, Math.sin(angle) * r);
    }),
  );
  return clean(new THREE.ExtrudeGeometry(shape, { depth: 0.14, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.05, bevelSegments: 1 }).translate(x, y, -0.07));
};
const spiral = (turn: number): THREE.BufferGeometry[] => {
  const at = (t: number): Point => {
    const angle = turn + t * 4.4;
    const r = 0.16 + t * 0.95;
    return [Math.cos(angle) * r, Math.sin(angle) * r];
  };
  return Array.from({ length: 22 }, (_, index) => bar(at(index / 22), at((index + 1.3) / 22), 0.14 - index * 0.004, 0.14 - index * 0.004, 7));
};

/** lightは明るく光る所、bodyは色の付いた所、darkは沈む所。 */
type Parts = { light?: THREE.BufferGeometry[]; body?: THREE.BufferGeometry[]; dark?: THREE.BufferGeometry[] };

const SHAPES: Record<ItemKind, () => Parts> = {
  // 斜めに降る流れ星の群れ。
  meteor: () => {
    const heads: Point[] = [[-0.62, -0.72], [0.1, -0.35], [-0.72, 0.18], [0.62, -0.86], [0.55, 0.3]];
    return {
      light: heads.map(([x, y], index) => ball(x, y, index === 1 ? 0.2 : 0.14)),
      body: heads.map(([x, y], index) => bar([x, y], [x + (index === 1 ? 0.95 : 0.62), y + (index === 1 ? 1.1 : 0.74)], index === 1 ? 0.15 : 0.1, 0.01)),
    };
  },
  // 二枚の板を広げた衛星。
  satellite: () => ({
    light: [ball(0, 0.62, 0.11), bar([0, 0.25], [0, 0.6], 0.04, 0.04)],
    body: [-1, 1].flatMap((side) => [0, 1].map((index) => box(0.32, 0.72, 0.07, side * (0.6 + index * 0.38)))),
    dark: [box(0.44, 0.5, 0.4), bar([-1.1, 0], [1.1, 0], 0.045, 0.045), bar([0, -0.25], [0, -0.6], 0.1, 0.2)],
  }),
  // 長い尾を引く、一つの彗星。
  comet: () => ({
    light: [ball(-0.68, -0.62, 0.27)],
    body: [[1.1, 0.62], [0.95, 0.98], [0.55, 1.15]].map(([x, y], index) => bar([-0.66, -0.6], [x, y], 0.22, 0.03 + index * 0.01)),
  }),
  // 回りながら近づく二つの星と、外へ広がる渦。
  gravity: () => ({ body: [...spiral(0), ...spiral(Math.PI)], light: [ball(0.2, 0, 0.17), ball(-0.2, 0, 0.17)] }),
  // 線で結ばれた五つの星。
  constellation: () => {
    const stars: Point[] = [[-1.05, 0.5], [-0.5, -0.35], [0.02, 0.22], [0.5, -0.5], [1.02, 0.55]];
    return {
      light: stars.map(([x, y], index) => star(x, y, index % 2 ? 0.34 : 0.28, 0.1)),
      body: stars.slice(1).map((to, index) => bar(stars[index], to, 0.045, 0.045)),
    };
  },
  // 暗い惑星の縁を包む、明るい大気の弧。
  film: () => ({
    dark: [clean(new THREE.SphereGeometry(0.82, 32, 18).translate(0, -0.3, -0.2))],
    body: [arc(0.98, 0.09, 0.1, Math.PI - 0.2, 0, -0.3)],
    light: [arc(1.2, 0.045, 0.35, Math.PI - 0.7, 0, -0.3)],
  }),
  // 地平線の上の、明るい一つ星。
  morningStar: () => ({ light: [star(0, 0.28, 0.92, 0.2), star(0, 0.28, 0.45, 0.16, 4, Math.PI / 4)], body: [arc(2.2, 0.06, Math.PI * 0.35, Math.PI * 0.3, 0, -2.95), arc(2.2, 0.03, Math.PI * 0.37, Math.PI * 0.26, 0, -2.78)] }),
  // 四方へはじける星。中心は空けておく。
  supernova: () => ({
    light: Array.from({ length: 8 }, (_, index) => {
      const angle = (index / 8) * TAU;
      return bar([Math.cos(angle) * 0.34, Math.sin(angle) * 0.34], [Math.cos(angle) * 1.2, Math.sin(angle) * 1.2], 0.13, 0.01);
    }),
    body: Array.from({ length: 8 }, (_, index) => {
      const angle = ((index + 0.5) / 8) * TAU;
      return bar([Math.cos(angle) * 0.42, Math.sin(angle) * 0.42], [Math.cos(angle) * 0.92, Math.sin(angle) * 0.92], 0.1, 0.01);
    }),
  }),
  // 惑星を回りこんで加速する、矢じりの付いた道すじ。
  swingby: () => ({
    dark: [ball(0.1, -0.1, 0.42, -0.1)],
    body: [arc(0.84, 0.075, -Math.PI * 1.22, Math.PI * 1.28, 0.1, -0.1), bar([0.93, -0.06], [0.93, 0.5], 0.075, 0.075)],
    light: [bar([0.93, 0.42], [0.93, 1.1], 0.3, 0.01, 3)],
  }),
};

/** アイテムの形。正面から見て、一つの絵として読める。材質は使い回す。 */
export function buildItem(kind: ItemKind): THREE.Group {
  const color = new THREE.Color(ITEM_PRESENTATION[kind].color);
  const { light, body, dark } = SHAPES[kind]();
  const group = new THREE.Group();
  const add = (parts: THREE.BufferGeometry[] | undefined, material: THREE.Material) => {
    if (parts?.length) group.add(new THREE.Mesh(mergeGeometries(parts), material));
  };
  add(dark, new THREE.MeshStandardMaterial({ color: color.clone().lerp(new THREE.Color(0x1a2850), 0.7), roughness: 0.5, emissive: color, emissiveIntensity: 0.1 }));
  add(body, new THREE.MeshStandardMaterial({ color, roughness: 0.4, emissive: color, emissiveIntensity: 0.3 }));
  add(light, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, emissive: color.clone().lerp(new THREE.Color(0xffffff), 0.72), emissiveIntensity: 0.5 }));
  return group;
}
