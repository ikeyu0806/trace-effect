import * as THREE from 'three';
import { WATER_Y } from '../render/BudBackdrop';
import { Builder, mix, paint, rgb, smooth, TAU, type PaintWorld } from '../shapeKit';
import type { BossId } from './specs';

/**
 * ボス2〜5の姿の見本。まだゲームには出さない。動きと攻撃を付けるときの元にする。
 * どれも、つつみと同じ色の決まりに従う: 体は葡萄色と生成り、弱点は金、縁は紅。
 */
const v3 = (x: number, y: number, z = 0): THREE.Vector3 => new THREE.Vector3(x, y, z);
const PLUM = rgb(0x2a0e42);
const PLUM_LIT = rgb(0x7a3a9c);
const IVORY = rgb(0xffe2ac);
const GOLD = rgb(0xffa82a);
const PALE = rgb(0xffe08a);
const BARK = rgb(0x6a4a58);
const WATER = rgb(0x4fb4d8);

/** 弱点の灯。つつみと同じく、金の粒の束にする。 */
function lamp(builder: Builder, center: THREE.Vector3, size: number, way = v3(0, 0, 1), count = 40): void {
  const side = v3(0, 1, 0.01).cross(way).normalize();
  const over = way.clone().cross(side);
  for (let index = 0; index < count; index += 1) {
    const turn = index * 2.39996;
    const tilt = (1.45 / Math.sqrt(count)) * Math.sqrt(index);
    const axis = way.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(side, Math.cos(turn) * Math.sin(tilt)).addScaledVector(over, Math.sin(turn) * Math.sin(tilt)).normalize();
    const a = v3(0.3, 1, 0.1).cross(axis).normalize();
    const b = axis.clone().cross(a);
    // つつみの灯と同じ、先に小さな粒の付いた糸の束。粒だけを集めると卵の塊に見える。
    const end = center.clone().addScaledVector(axis, size * (1.25 + 0.12 * Math.sin(index * 5)));
    builder.strand(new THREE.LineCurve3(center, end), (v) => size * (0.07 - 0.03 * v), (v) => mix(GOLD, PALE, v), 5, 2, 0.35);
    builder.add((u, v) => {
      const r = size * 0.1 * Math.sin(Math.PI * (0.04 + 0.92 * v));
      return { p: end.clone().addScaledVector(axis, (v - 0.5) * size * 0.3).addScaledVector(a, Math.cos(u * TAU) * r).addScaledVector(b, Math.sin(u * TAU) * r), c: PALE, light: 0.45 };
    }, 7, 5);
  }
}

/** みずかさね: 三段に重なった丸い葉と、いちばん上の大きな露。段を支える節が弱点。 */
function pads(): Builder {
  const builder = new Builder();
  const tiers = [
    { y: 1.5, r: 15.5, x: 0, tilt: 0.05 },
    { y: 11, r: 11.5, x: 1.4, tilt: -0.1 },
    { y: 19, r: 7.8, x: -1.2, tilt: 0.14 },
  ];
  tiers.forEach((tier, index) => {
    const below = tiers[index - 1] ?? { y: WATER_Y - 2, x: 0 };
    builder.strand(new THREE.CatmullRomCurve3([v3(below.x, below.y), v3((below.x + tier.x) / 2 + (index % 2 ? 1 : -1) * 0.8, (below.y + tier.y) / 2), v3(tier.x, tier.y)]), (v) => 1.15 - index * 0.2 + 0.5 * Math.pow(Math.abs(v * 2 - 1), 3), (v) => mix(PLUM, PLUM_LIT, v), 14, 16, 0.1);
    lamp(builder, v3((below.x + tier.x) / 2 + (index % 2 ? 1 : -1) * 0.8, (below.y + tier.y) / 2, 0.8), 1.5, v3(0, 0.1, 1).normalize(), 30);
    const at = (r: number, angle: number, lift: number) => {
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      return v3(tier.x + x, tier.y + lift + x * tier.tilt + z * 0.1, z);
    };
    // 縁が立ち上がって、水を抱えた葉。表と裏の二枚で厚みを付ける。
    for (const skin of [0, 1]) {
      builder.add((u, v) => {
        const angle = u * TAU;
        const wave = 0.5 * Math.sin(angle * 7 + index) * v * v;
        const r = tier.r * (v + 0.02 * Math.sin(angle * 7) * v);
        const vein = Math.pow(0.5 + 0.5 * Math.cos(angle * 16), 8);
        const rim = smooth(0.93, 0.99, v);
        return { p: at(r, angle, 2.4 * Math.pow(v, 4) + wave - skin * 0.35), c: mix(mix(PLUM, PLUM_LIT, 0.2 + 0.5 * vein + 0.3 * v), IVORY, rim * 0.95), light: 0.12 + rim * 0.2 };
      }, 112, 16);
    }
    builder.add((u, v) => {
      const angle = u * TAU;
      return { p: at(tier.r * 0.86 * v, angle, 1.1 + 0.05 * Math.sin(v * 40)), c: mix(WATER, rgb(0xdaf6ff), 0.3 + 0.5 * smooth(0.85, 1, v)), light: 0.2 };
    }, 64, 8);
    // 縁からこぼれる水の筋。
    for (let drop = 0; drop < 4 + index; drop += 1) {
      const angle = 0.5 + drop * 1.35 + index * 0.6;
      const top = at(tier.r * 1.0, angle, 2.1);
      const end = index === 0 ? WATER_Y : tiers[index - 1].y + 1.5;
      builder.strand(new THREE.LineCurve3(top, v3(top.x * 1.03, end, top.z * 1.03)), (v) => 0.16 * (1 - 0.6 * v), () => rgb(0xbfeaff), 5, 2, 0.35);
    }
  });
  // 上に載った露。つぶれた雫にして、暗い水の中に光の筋を通す。
  builder.add((u, v) => {
    const angle = u * TAU;
    const tilt = v * Math.PI;
    const r = 5.6 * Math.sin(tilt) * (1 - 0.16 * v);
    const shine = Math.pow(0.5 + 0.5 * Math.cos(angle * 3 + v * 5), 6);
    return { p: v3(-1.2 + Math.cos(angle) * r, 24 - Math.cos(tilt) * 4.1 + 2.0 * smooth(0.8, 1, v), Math.sin(angle) * r), c: mix(rgb(0x1a5a86), rgb(0xd6f5ff), 0.25 + 0.6 * shine * smooth(0.2, 0.6, v) + 0.4 * smooth(0.9, 1, v)), light: 0.2 };
  }, 56, 26);
  return builder;
}

/** からかご: 葉脈だけになった実。正面に一つだけ大きなすき間があり、奥の灯が見える。 */
function cage(): Builder {
  const builder = new Builder();
  const at = (angle: number, v: number, out = 0) => {
    const r = 11.8 * Math.pow(Math.sin(Math.PI * (0.035 + 0.945 * Math.pow(v, 0.82))), 0.72) * (1 + 0.05 * Math.cos(angle * 5)) + out;
    return v3(Math.sin(angle) * r, 24 - v * 27, Math.cos(angle) * r);
  };
  const ribs = 15;
  const gap = 0.62;
  for (let index = 0; index <= ribs; index += 1) {
    const angle = gap + (index / ribs) * (TAU - gap * 2);
    const main = index % 3 === 0;
    builder.strand(new THREE.CatmullRomCurve3(Array.from({ length: 15 }, (_, step) => at(angle + 0.05 * Math.sin(step * 0.9 + index), step / 14))), (v) => (main ? 0.5 : 0.28) * (0.7 + 0.5 * Math.abs(v - 0.5)), (v) => mix(mix(PLUM, PLUM_LIT, 0.6), IVORY, (main ? 0.7 : 0.3) * v), 7, 42, 0.14);
    if (index === ribs) continue;
    // 網の目。欠けた所を残し、干からびたものに見せる。
    for (let row = 1; row < 14; row += 1) {
      if ((index * 7 + row * 5) % 11 === 0) continue;
      const next = angle + (TAU - gap * 2) / ribs;
      const lift = ((index * 3 + row * 2) % 5 - 2) * 0.012;
      builder.strand(new THREE.CatmullRomCurve3([at(angle, row / 14.5), at((angle + next) / 2, row / 14.5 + lift + 0.02, 0.1), at(next, row / 14.5 + lift * 2)]), () => 0.13, () => mix(PLUM_LIT, IVORY, 0.45), 5, 6, 0.1);
    }
  }
  // 上のつるし茎と、反った萼。
  builder.strand(new THREE.CatmullRomCurve3([v3(5, 52), v3(2, 40), v3(-0.6, 30), v3(0, 23)]), (v) => 0.7 + 0.5 * v, () => mix(PLUM, PLUM_LIT, 0.5), 10, 18, 0.1);
  for (let index = 0; index < 6; index += 1) {
    const turn = (index / 6) * TAU + 0.3;
    builder.add((u, v) => {
      const t = u * 2 - 1;
      const width = 2.2 * Math.pow(Math.sin(Math.PI * (0.12 + 0.86 * v)), 0.8);
      const out = 0.8 + 7.4 * v;
      const p = v3(Math.sin(turn) * out + Math.cos(turn) * t * width, 24.4 + 1.6 * Math.sin(v * 2.4) - 2.4 * v * v + 0.4 * t * t, Math.cos(turn) * out - Math.sin(turn) * t * width);
      return { p, c: mix(mix(PLUM, PLUM_LIT, 0.4 + 0.4 * Math.cos(t * 8) ** 4), IVORY, smooth(0.82, 1, Math.abs(t))), light: 0.12 };
    }, 10, 14);
  }
  // 中につるされた種の房。下の三つが落ちかけている。
  for (let index = 0; index < 11; index += 1) {
    const turn = index * 2.39996;
    const end = v3(Math.cos(turn) * 3.1, 15 - index * 0.95, Math.sin(turn) * 2.6 + 1);
    builder.strand(new THREE.QuadraticBezierCurve3(v3(0, 23.4), v3(end.x * 0.3, 19, end.z * 0.3), end), () => 0.1, () => mix(PLUM_LIT, IVORY, 0.5), 5, 6, 0.1);
    // 羽の付いた種。丸い粒にすると、虫の卵や繭に見える。
    const way = v3(Math.cos(index * 1.3), 0, Math.sin(index * 1.3) * 0.5);
    for (const side of [-1, 1]) {
      builder.add((u, v) => {
        const t = u * 2 - 1;
        const width = 0.72 * Math.pow(Math.sin(Math.PI * (0.06 + 0.8 * v)), 0.75);
        return { p: end.clone().addScaledVector(way, side * (0.15 + 1.5 * v * v) + t * width).add(v3(0, -v * 3.4, 0.3 * t * t)), c: mix(mix(GOLD, PALE, v), IVORY, smooth(0.7, 1, Math.abs(t))), light: 0.4 - 0.2 * v };
      }, 7, 10);
    }
  }
  return builder;
}

/** からみだい: 育つもののない支柱に、つるだけが二重に巻いた塔。交わる所の花が弱点。 */
function trellis(): Builder {
  const builder = new Builder();
  const top = 31;
  const reach = (y: number) => 9.6 - (y + 6) * 0.2;
  const posts = 4;
  const corner = (index: number, y: number) => {
    const angle = (index / posts) * TAU + Math.PI / 4;
    return v3(Math.cos(angle) * reach(y), y, Math.sin(angle) * reach(y));
  };
  for (let index = 0; index < posts; index += 1) {
    builder.strand(new THREE.LineCurve3(corner(index, WATER_Y - 2), corner(index, top + 1.5)), (v) => 0.55 - 0.18 * v, (v) => mix(BARK, IVORY, 0.35 + 0.45 * v), 7, 8, 0.1);
    for (let row = 0; row < 6; row += 1) {
      const y = -1.5 + row * 6;
      builder.strand(new THREE.LineCurve3(corner(index, y), corner(index + 1, y)), () => 0.3, () => mix(BARK, IVORY, 0.55), 6, 1, 0.1);
      if (row < 5) builder.strand(new THREE.LineCurve3(corner(index + (row % 2), y), corner(index + 1 - (row % 2), y + 6)), () => 0.18, () => mix(BARK, IVORY, 0.4), 5, 1, 0.08);
    }
  }
  const helix = (start: number, spin: number) => (v: number) => {
    const y = WATER_Y - 1 + v * (top + 5);
    const angle = start + spin * v * TAU * 1.5;
    const r = reach(y) * 0.98 + 0.9 * Math.sin(v * 21 + start);
    return v3(Math.sin(angle) * r, y, Math.cos(angle) * r);
  };
  const vines = [helix(0, 1), helix(0, -1)];
  vines.forEach((path, which) => {
    const points = Array.from({ length: 60 }, (_, index) => path(index / 59));
    builder.strand(new THREE.CatmullRomCurve3(points), (v) => 1.15 * (1 - v * 0.65), (v) => mix(PLUM, PLUM_LIT, 0.35 + 0.5 * v), 10, 170, 0.1);
    // つるに付く、対の葉。
    for (let index = 2; index < 30; index += 1) {
      // 花の咲く所には葉を出さない。
      if ([0.175, 0.34, 0.5, 0.665].some((flower) => Math.abs(index / 31 - flower) < 0.05)) continue;
      const root = path(index / 31);
      const out = v3(root.x, 0, root.z).normalize();
      const side = v3(-out.z, 0, out.x).multiplyScalar(index % 2 ? 1 : -1);
      const along = out.clone().multiplyScalar(0.55).add(side.multiplyScalar(0.8)).add(v3(0, 0.25 - (index % 3) * 0.3)).normalize();
      const across = along.clone().cross(v3(0, 1, 0)).cross(along).normalize();
      builder.add((u, v) => {
        const t = u * 2 - 1;
        const width = 1.25 * Math.pow(Math.sin(Math.PI * (0.05 + 0.93 * Math.pow(v, 0.75))), 0.8);
        const p = root.clone().addScaledVector(along, 0.6 + v * 3.6).addScaledVector(across, t * width).addScaledVector(out, 0.5 * t * t - v * v * 0.6);
        return { p, c: mix(mix(PLUM, PLUM_LIT, 0.3 + 0.5 * (1 - Math.abs(t))), IVORY, smooth(0.78, 1, Math.abs(t)) * 0.9), light: 0.12 };
      }, 8, 9);
    }
    // 先は支えを失い、空へ伸びて巻く。
    const tip = path(1);
    builder.strand(new THREE.CatmullRomCurve3(Array.from({ length: 16 }, (_, index) => tip.clone().add(v3((which ? -1 : 1) * (2.2 - Math.cos(index * 0.55) * (2.2 - index * 0.11)), index * 0.16 + Math.sin(index * 0.55) * (2.2 - index * 0.11) + 0.4, 0)))), (v) => 0.42 * (1 - 0.7 * v), () => PLUM_LIT, 7, 46, 0.12);
  });
  // 二本のつるが正面で交わる所に咲く花。
  for (const v of [0.34, 0.665]) {
    for (const back of [0, 1]) {
      const at = vines[0](v + (back ? -0.165 : 0));
      const way = v3(at.x, 0, at.z).normalize();
      const center = at.clone().addScaledVector(way, 2.4);
      const side = v3(way.z, 0, -way.x);
      for (let index = 0; index < 7; index += 1) {
        const turn = (index / 7) * TAU;
        const along = side.clone().multiplyScalar(Math.cos(turn)).add(v3(0, Math.sin(turn)));
        const across = side.clone().multiplyScalar(-Math.sin(turn)).add(v3(0, Math.cos(turn)));
        builder.add((u, w) => {
          const t = u * 2 - 1;
          const width = 1.5 * Math.pow(Math.sin(Math.PI * (0.06 + 0.9 * Math.pow(w, 0.8))), 0.75);
          return { p: center.clone().addScaledVector(along, 0.3 + w * 4).addScaledVector(across, t * width).addScaledVector(way, 1.3 * w * w - 0.3 * (1 - t * t)), c: mix(rgb(0xd88a3a), rgb(0xffe6c0), 0.25 + w * 0.8), light: 0.14 };
        }, 7, 9);
      }
      lamp(builder, center, 1.15, way, 26);
    }
  }
  return builder;
}

/** まだの花: 自機と同じ真珠色の花。花びらの輪が別々に回り、すき間がそろうと中の灯が見える。 */
function notyet(): Builder {
  const builder = new Builder();
  const pearl = (phase: number) => new THREE.Color().setRGB(0.72 + 0.16 * Math.cos(TAU * phase), 0.74 + 0.13 * Math.cos(TAU * (phase + 0.35)), 0.82 + 0.13 * Math.cos(TAU * (phase + 0.65)));
  const rings = [
    { count: 16, inner: 9.5, length: 11.5, half: 3.2, lift: 0.12, z: -4 },
    { count: 14, inner: 7.2, length: 9.5, half: 2.9, lift: 0.42, z: -2.2 },
    { count: 12, inner: 5.2, length: 7.6, half: 2.5, lift: 0.72, z: -0.6 },
    { count: 9, inner: 3.4, length: 5.8, half: 2.2, lift: 1.02, z: 0.8 },
    { count: 7, inner: 2.0, length: 4.4, half: 1.7, lift: 1.3, z: 1.6 },
  ];
  const center = v3(0, 9, 0);
  rings.forEach((ring, level) => {
    for (let index = 0; index < ring.count; index += 1) {
      // 正面の下側に、輪ごとに少しずつずれたすき間を残す。
      const turn = -Math.PI / 2 + 0.3 + level * 0.22 + ((index + 0.5) / ring.count) * (TAU - 0.5);
      const along = v3(Math.cos(turn), Math.sin(turn));
      const across = v3(-Math.sin(turn), Math.cos(turn));
      builder.add((u, v) => {
        const t = u * 2 - 1;
        const width = ring.half * Math.pow(Math.sin(Math.PI * (0.1 + 0.8 * Math.pow(v, 0.72))), 0.55);
        const bow = ring.lift + 0.5 * v * v - 0.15;
        const notch = (level > 2 ? 1.1 : 0.5) * (1 - t * t) * smooth(0.8, 1, v);
        const reach = ring.inner + v * ring.length * Math.cos(bow) + notch;
        const p = center.clone().addScaledVector(along, reach).addScaledVector(across, t * width);
        p.z += ring.z + v * ring.length * Math.sin(bow) * 0.8 + (level > 2 ? 0.05 : 0.28) * t * t * width + (level > 2 ? 0 : 0.14 * Math.sin(v * 12 + index));
        const rim = smooth(0.84, 1, Math.max(Math.abs(t), v));
        return { p, c: mix(pearl(v * 0.9 + level * 0.17 + t * 0.15).multiplyScalar(0.35 + 0.6 * v), rgb(0xffffff), rim * 0.5), light: 0.06 + 0.14 * rim };
      }, 12, 16);
    }
  });
  lamp(builder, center.clone().add(v3(0, 0, 1)), 2.6, v3(0, 0, 1), 60);
  // 花を支える、太い茎と二枚の葉。
  builder.strand(new THREE.CatmullRomCurve3([v3(0, WATER_Y - 3, -7), v3(0.8, 0, -9), v3(0, 6, -7), v3(0, 9, -2)]), (v) => 2.1 - 0.5 * v, (v) => mix(PLUM, PLUM_LIT, 0.3 + 0.5 * v), 16, 22, 0.1);
  for (const side of [-1, 1]) {
    builder.add((u, v) => {
      const t = u * 2 - 1;
      const width = 3.4 * Math.pow(Math.sin(Math.PI * (0.06 + 0.92 * Math.pow(v, 0.8))), 0.8);
      return { p: v3(side * (1.2 + v * 21), -3 + 9 * Math.sin(v * 1.9) - v * v * 4 + t * width, -9 + 0.9 * t * t + v * 3), c: mix(mix(PLUM, PLUM_LIT, 0.3 + 0.4 * Math.cos(t * 9) ** 4), rgb(0xe8eaff), smooth(0.8, 1, Math.abs(t))), light: 0.1 };
    }, 12, 20);
  }
  return builder;
}

const STUDIES: Record<Exclude<BossId, 'wrap'>, () => Builder> = { pads, cage, trellis, notyet };

/** 見本を1体作る。水面の映りこみにも使えるよう、光源の要らない肌で塗る。 */
export function buildStudy(id: Exclude<BossId, 'wrap'>, world: PaintWorld): THREE.Mesh {
  const mesh = STUDIES[id]().mesh(paint(world, WATER_Y, rgb(0xff8a72).multiplyScalar(id === 'notyet' ? 0.12 : 0.4)));
  mesh.position.z = -47;
  mesh.frustumCulled = false;
  return mesh;
}
