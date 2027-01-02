import * as THREE from 'three';
import { ITEM_PRESENTATION, type ItemKind } from './config';
import { Builder, mix, rgb, skin, smooth, TAU } from './shapeKit';

const v3 = (x: number, y: number, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z);
const WHITE = rgb(0xffffff);

/** 1種ごとの色。明るい所、地の色、影の三つだけで描き、遠くでも色と形が残るようにする。 */
function tones(kind: ItemKind): { lit: THREE.Color; base: THREE.Color; deep: THREE.Color } {
  const base = rgb(ITEM_PRESENTATION[kind].color);
  return { lit: mix(base, WHITE, 0.55), base, deep: base.clone().multiplyScalar(0.32) };
}

/** 丸い粒。yの向きへ伸ばすと雫や種になる。 */
function grain(builder: Builder, center: THREE.Vector3, radius: number, color: (v: number) => THREE.Color, light: number, stretch = 1, point = 0): void {
  builder.add((u, v) => {
    const angle = u * TAU;
    const tilt = v * Math.PI;
    // pointが大きいほど、上の端がとがる。
    const r = radius * Math.sin(tilt) * (1 - point * smooth(0.55, 1, v) * 0.55);
    return { p: center.clone().add(v3(Math.cos(angle) * r, -Math.cos(tilt) * radius * (stretch + point * smooth(0.5, 1, v) * 0.7), Math.sin(angle) * r)), c: color(v), light };
  }, 16, 12);
}

/** 葉を1枚。rootからdirectionへ伸び、halfWidthの幅を持つ。 */
function leaf(builder: Builder, root: THREE.Vector3, direction: THREE.Vector3, halfWidth: number, color: (edge: number, v: number) => THREE.Color, light: number, curl = 0.2): void {
  const length = direction.length();
  const along = direction.clone().normalize();
  const side = v3(-along.y, along.x);
  builder.add((u, v) => {
    const t = u * 2 - 1;
    const width = halfWidth * Math.pow(Math.sin(Math.PI * (0.05 + 0.93 * Math.pow(v, 0.8))), 0.85);
    const p = root.clone().addScaledVector(along, v * length).addScaledVector(side, t * width);
    p.z += curl * v * v - 0.35 * width * (1 - t * t);
    return { p, c: color(Math.abs(t), v), light };
  }, 10, 14);
}

const SHAPES: Record<ItemKind, (builder: Builder) => void> = {
  /** 寄り集まった粒と、外へ散りはじめた小さな粒。 */
  pollen(builder) {
    const { lit, base, deep } = tones('pollen');
    grain(builder, v3(0, 0, 0.22), 0.44, (v) => mix(base, lit, v), 0.4);
    for (let index = 0; index < 6; index += 1) {
      const angle = (index / 6) * TAU + 0.26;
      grain(builder, v3(Math.cos(angle) * 0.62, Math.sin(angle) * 0.62), 0.34, (v) => mix(deep, base, 0.35 + v * 0.65), 0.35);
      const out = angle + TAU / 12;
      grain(builder, v3(Math.cos(out) * 1.2, Math.sin(out) * 1.2), index % 2 ? 0.15 : 0.19, () => lit, 0.5);
    }
  },
  /** 先の巻いたつると、互い違いの葉。 */
  vine(builder) {
    const { lit, base, deep } = tones('vine');
    const points: THREE.Vector3[] = [v3(-0.55, -1.25), v3(-0.35, -0.72), v3(0.1, -0.3), v3(0.02, 0.18)];
    for (let index = 0; index <= 16; index += 1) {
      const angle = Math.PI * 1.05 - (index / 16) * TAU * 1.35;
      const r = 0.58 * (1 - index / 16) + 0.1;
      points.push(v3(0.42 + Math.cos(angle) * r, 0.5 + Math.sin(angle) * r, index * 0.012));
    }
    builder.strand(new THREE.CatmullRomCurve3(points), (v) => 0.145 * (1 - v * 0.45), (v) => mix(base, lit, v), 9, 90, 0.35);
    const face = (edge: number, v: number) => mix(mix(base, deep, 0.45 * (1 - v)), lit, smooth(0.16, 0.02, edge) * 0.8);
    leaf(builder, v3(-0.35, -0.72), v3(-0.72, 0.52), 0.30, face, 0.25);
    leaf(builder, v3(0.02, -0.38), v3(0.86, -0.36), 0.30, face, 0.25);
    leaf(builder, v3(0.03, 0.05), v3(-0.74, 0.62), 0.25, face, 0.25);
  },
  /** 下の縁からのぼる半円の日と、一本だけ長くまっすぐな光。 */
  sun(builder) {
    const { lit, base, deep } = tones('sun');
    builder.add((u, v) => {
      const angle = Math.PI * u;
      const r = 0.66 * Math.sin(v * Math.PI * 0.5);
      return { p: v3(Math.cos(angle) * r, -0.86 + Math.sin(angle) * r, 0.5 * Math.cos(v * Math.PI * 0.5)), c: mix(lit, base, v), light: 0.55 };
    }, 24, 8);
    const ray = (angle: number, from: number, to: number, width: number) => {
      const way = v3(Math.cos(angle), Math.sin(angle));
      const side = v3(-way.y, way.x);
      builder.add((u, v) => {
        const turn = u * TAU;
        const w = width * (1 - 0.72 * v);
        return { p: v3(0, -0.86).addScaledVector(way, from + (to - from) * v).addScaledVector(side, Math.cos(turn) * w).add(v3(0, 0, Math.sin(turn) * w * 0.6)), c: mix(lit, base, v), light: 0.5 };
      }, 8, 3);
    };
    ray(Math.PI / 2, 0.82, 2.25, 0.2);
    for (const side of [-1, 1]) {
      ray(Math.PI / 2 + side * 0.58, 0.84, 1.5, 0.13);
      ray(Math.PI / 2 + side * 1.1, 0.84, 1.28, 0.11);
    }
    builder.strand(new THREE.LineCurve3(v3(-1.1, -0.94), v3(1.1, -0.94)), () => 0.075, () => mix(base, deep, 0.5), 7, 1, 0.3);
  },
  /** 落ちる雫と、水に広がる三重の輪。 */
  ripple(builder) {
    const { lit, base } = tones('ripple');
    [0.42, 0.82, 1.24].forEach((radius, index) => {
      builder.add((u, v) => {
        const angle = u * TAU;
        const turn = v * TAU;
        const r = radius + Math.cos(turn) * 0.085;
        return { p: v3(Math.cos(angle) * r, -0.52 + Math.sin(angle) * r * 0.4 + Math.sin(turn) * 0.085, Math.sin(angle) * r * 0.5), c: mix(lit, base, index * 0.45), light: 0.45 };
      }, 56, 7);
    });
    grain(builder, v3(0, 0.42, 0.1), 0.34, (v) => mix(base, lit, v), 0.5, 1, 0.95);
  },
  /** 一本から、下へ枝分かれしていく根。上の切り口に、小さな芽の跡が二つ。 */
  root(builder) {
    const { lit, base, deep } = tones('root');
    const line = (points: THREE.Vector3[], thick: number, thin: number) =>
      builder.strand(new THREE.CatmullRomCurve3(points), (v) => THREE.MathUtils.lerp(thick, thin, v), (v) => mix(base, lit, v), 7, 16, 0.25);
    line([v3(0.05, 1.2), v3(-0.02, 0.7), v3(0.03, 0.2), v3(-0.04, -0.4), v3(0.06, -1.25)], 0.2, 0.05);
    line([v3(0, 0.55), v3(-0.38, 0.28), v3(-0.66, -0.14), v3(-1.08, -0.42)], 0.13, 0.045);
    line([v3(0, 0.3), v3(0.42, 0.1), v3(0.72, -0.3), v3(1.12, -0.5)], 0.13, 0.045);
    line([v3(-0.58, 0), v3(-0.62, -0.42), v3(-0.5, -0.82)], 0.085, 0.04);
    line([v3(0.62, -0.14), v3(0.56, -0.56), v3(0.7, -0.98)], 0.085, 0.04);
    line([v3(-0.02, -0.28), v3(-0.3, -0.62), v3(-0.28, -1.12)], 0.085, 0.04);
    const face = (edge: number) => mix(rgb(0x9fe27a), deep, edge * 0.5);
    leaf(builder, v3(0.02, 1.12), v3(-0.42, 0.2), 0.13, face, 0.3);
    leaf(builder, v3(0.02, 1.12), v3(0.42, 0.24), 0.13, face, 0.3);
  },
  /** 左右から抱き合う二枚の皮と、真ん中の種。 */
  skin(builder) {
    const { lit, base, deep } = tones('skin');
    // 左右対称の括弧に粒を置くと目に見えるので、全体を倒し、手前の皮で粒の下半分を隠す。
    const lean = (x: number, y: number, z: number): THREE.Vector3 => v3(x * 0.82 + y * 0.57, y * 0.82 - x * 0.57, z);
    builder.add((u, v) => {
      const angle = u * TAU;
      const r = 0.5 * Math.pow(Math.sin(Math.PI * (0.02 + 0.96 * v)), 0.8) * (1 - 0.35 * smooth(0.55, 1, v));
      const rib = Math.pow(0.5 + 0.5 * Math.cos(angle * 7), 4);
      return { p: lean(Math.cos(angle) * r + 0.1, -0.8 + v * 2.15, Math.sin(angle) * r), c: mix(rgb(0xb8763a), rgb(0xffe6b0), 0.3 + 0.7 * v - 0.3 * rib), light: 0.35 };
    }, 42, 18);
    // 後ろの大きな皮と、手前へ巻いた短い皮。
    for (const [front, top, half] of [[-1, 1.15, 0.95], [1, 0.25, 0.86]] as const) {
      builder.add((u, v) => {
        const t = u * 2 - 1;
        const width = half * Math.pow(Math.sin(Math.PI * (0.06 + (front > 0 ? 0.62 : 0.86) * v)), 0.7);
        const notch = front > 0 ? 0.22 * Math.cos(t * 7) * v : 0;
        const bow = Math.sqrt(Math.max(0, 1 - t * t * 0.85));
        const rim = Math.max(smooth(0.82, 1, Math.abs(t)), smooth(0.9, 1, v));
        return { p: lean(t * width, -1.2 + v * (top + 1.2) + notch, front * bow * width * 0.85), c: mix(mix(deep, base, 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.cos(t * 10), 2)), lit, rim), light: 0.25 + 0.2 * rim };
      }, 22, 20);
    }
  },
  /** 丸い球根から、芽が二枚立つ。根もとに短い根。 */
  bulb(builder) {
    const { lit, base, deep } = tones('bulb');
    builder.add((u, v) => {
      const angle = u * TAU;
      const r = 0.74 * Math.pow(Math.sin(Math.PI * Math.pow(0.02 + 0.97 * v, 0.72)), 0.78) * (1 - 0.35 * smooth(0.6, 1, v)) * (1 + 0.035 * Math.cos(angle * 9));
      const rib = Math.pow(0.5 + 0.5 * Math.cos(angle * 9), 3);
      return { p: v3(Math.cos(angle) * r, -0.92 + v * 1.25, Math.sin(angle) * r), c: mix(mix(rgb(0xc98a4a), rgb(0xfff0c0), v * 0.8), deep, rib * 0.4), light: 0.22 };
    }, 54, 20);
    const face = (edge: number, v: number) => mix(mix(base, deep, 0.5 * (1 - v)), lit, smooth(0.2, 0.02, edge));
    leaf(builder, v3(0.04, 0.2, 0.05), v3(-0.34, 1.12), 0.24, face, 0.4);
    leaf(builder, v3(0.0, 0.2, 0.12), v3(0.42, 0.9), 0.22, face, 0.4);
    for (const x of [-0.3, -0.1, 0.12, 0.32]) builder.strand(new THREE.QuadraticBezierCurve3(v3(x * 0.6, -0.86), v3(x, -1.05), v3(x * 1.5, -1.28)), (v) => 0.05 * (1 - v * 0.6), () => rgb(0xffe8c0), 5, 5, 0.3);
  },
  /** 開ききった六弁の花。 */
  bloom(builder) {
    const { lit, base, deep } = tones('bloom');
    for (let index = 0; index < 6; index += 1) {
      const angle = (index / 6) * TAU + Math.PI / 2;
      leaf(builder, v3(Math.cos(angle) * 0.14, Math.sin(angle) * 0.14, index % 2 ? 0.05 : 0), v3(Math.cos(angle) * 1.16, Math.sin(angle) * 1.16), 0.42, (edge, v) => mix(mix(deep, base, 0.25 + v), lit, smooth(0.72, 1, edge) * 0.8 + smooth(0.75, 1, v) * 0.4), 0.3, 0.3);
    }
    for (let index = 0; index < 9; index += 1) {
      const angle = index * 2.39996;
      const r = 0.1 * Math.sqrt(index);
      grain(builder, v3(Math.cos(angle) * r, Math.sin(angle) * r, 0.24), 0.085, () => rgb(0xffe27a), 0.7);
    }
  },
  /** 斜めの葉先に並んだ、三つの雫。 */
  dew(builder) {
    const { lit, base, deep } = tones('dew');
    // 垂れた葉を緑で大きく置き、波紋の雫と取り違えないようにする。
    builder.add((u, v) => {
      const t = u * 2 - 1;
      const width = 0.42 * Math.pow(Math.sin(Math.PI * (0.04 + 0.94 * v)), 0.75);
      return { p: v3(-1.3 + 2.6 * v, 0.55 + 0.55 * Math.sin(Math.PI * (0.15 + 0.8 * v)) + t * width, -0.1 - 0.25 * (1 - t * t)), c: mix(mix(rgb(0x1f8a5a), rgb(0x9af0b4), 1 - Math.abs(t) * 0.8), deep, smooth(0.14, 0.02, Math.abs(t)) * 0.6), light: 0.3 };
    }, 14, 20);
    ([[-0.72, -0.05, 0.27], [0.02, -0.3, 0.36], [0.74, -0.12, 0.24]] as const).forEach(([x, y, radius]) => {
      grain(builder, v3(x, y, 0.1), radius, (v) => mix(base, lit, 0.2 + v * 0.8), 0.45, 1.05, 1);
    });
    for (const [x, y] of [[-0.66, -0.66], [0.06, -1.1], [0.78, -0.72]] as const) grain(builder, v3(x, y), 0.1, () => lit, 0.5, 1.5);
  },
};

/** 流れてくる立体。開始画面の一覧も、これを写して作る。 */
export function buildItem(kind: ItemKind): THREE.Mesh {
  const builder = new Builder();
  SHAPES[kind](builder);
  return builder.mesh(skin(0.5, 0, 0.35, ITEM_PRESENTATION[kind].color));
}

/** つるの弾。巻いた芽に小さな葉が二枚。進む向きは-Z。 */
export function buildVineShot(): THREE.Mesh {
  const builder = new Builder();
  const { lit, base } = tones('vine');
  const coil = Array.from({ length: 15 }, (_, index) => {
    const angle = index * 0.62;
    const r = 0.26 * (1 - index / 15) + 0.05;
    return v3(Math.cos(angle) * r, Math.sin(angle) * r, 0.5 - index * 0.085);
  });
  builder.strand(new THREE.CatmullRomCurve3(coil), (v) => 0.11 * (1 - v * 0.6), (v) => mix(base, lit, v), 6, 40, 0.9);
  leaf(builder, v3(0, 0, 0.3), v3(0.52, 0.22), 0.16, () => base, 0.7);
  leaf(builder, v3(0, 0, 0.3), v3(-0.52, 0.22), 0.16, () => base, 0.7);
  return builder.mesh(skin(0.5, 0, 0.3, 0x4be07a));
}
