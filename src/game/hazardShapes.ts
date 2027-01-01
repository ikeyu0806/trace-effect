import * as THREE from 'three';
import type { HazardKind } from './config';

/** 面の1点。色はlinear、lightは自分で光る強さ。 */
interface Sample {
  p: THREE.Vector3;
  c: THREE.Color;
  light?: number;
}
type Surface = (u: number, v: number) => Sample;

const TAU = Math.PI * 2;
const rgb = (hex: number): THREE.Color => new THREE.Color(hex);
const mix = (a: THREE.Color, b: THREE.Color, t: number): THREE.Color => a.clone().lerp(b, THREE.MathUtils.clamp(t, 0, 1));
/** aで0、bで1。aが大きければ減る向きになる。 */
const smooth = (a: number, b: number, x: number): number => (a < b ? THREE.MathUtils.smoothstep(x, a, b) : 1 - THREE.MathUtils.smoothstep(x, b, a));

// 飛来物は、世界の翡翠色と青から離れた葡萄色でそろえ、縁だけ明るくする。
const PLUM = rgb(0x260c38);
const PLUM_LIT = rgb(0x6f3690);
const IVORY = rgb(0xffe6b4);

/** 部品を1つの形へまとめて持つ。飛来物1個を1回の描画で済ませる。 */
class Builder {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly color: number[] = [];
  private readonly light: number[] = [];
  private readonly index: number[] = [];

  /** 面を格子にする。法線は差分で求め、閉じた向きの継ぎ目に影の線を出さない。 */
  add(sample: Surface, columns: number, rows: number): this {
    const step = 1e-3;
    const base = this.position.length / 3;
    for (let row = 0; row <= rows; row += 1) {
      for (let column = 0; column <= columns; column += 1) {
        const u = column / columns;
        const v = THREE.MathUtils.clamp(row / rows, 2 * step, 1 - 2 * step);
        const { p, c, light = 0 } = sample(u, v);
        const du = sample(u + step, v).p.sub(sample(u - step, v).p);
        const dv = sample(u, v + step).p.sub(sample(u, v - step).p);
        const n = du.cross(dv).normalize();
        this.position.push(p.x, p.y, p.z);
        this.normal.push(n.x, n.y, n.z);
        this.color.push(c.r, c.g, c.b);
        this.light.push(light);
        if (row < rows && column < columns) {
          const a = base + row * (columns + 1) + column;
          this.index.push(a, a + 1, a + columns + 1, a + 1, a + columns + 2, a + columns + 1);
        }
      }
    }
    return this;
  }

  /** 太さの変わる細い管。 */
  strand(curve: THREE.Curve<THREE.Vector3>, width: (v: number) => number, color: (v: number) => THREE.Color, sides: number, rows: number, light = 0): this {
    const up = new THREE.Vector3(0.31, 0.9, 0.3).normalize();
    return this.add((u, v) => {
      const tangent = curve.getTangent(THREE.MathUtils.clamp(v, 0, 1));
      const side = new THREE.Vector3().crossVectors(tangent, up).normalize();
      const over = new THREE.Vector3().crossVectors(side, tangent);
      const r = width(v);
      return { p: curve.getPoint(THREE.MathUtils.clamp(v, 0, 1)).addScaledVector(side, Math.cos(u * TAU) * r).addScaledVector(over, Math.sin(u * TAU) * r), c: color(v), light };
    }, sides, rows);
  }

  mesh(material: THREE.Material): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    geometry.setAttribute('light', new THREE.Float32BufferAttribute(this.light, 1));
    geometry.setIndex(this.index);
    return new THREE.Mesh(geometry, material);
  }
}

/** 乾いた植物の肌。赤みと艶が強いと肉に見えるので、どちらも抑える。縁に危険を示す紅い光が回り、翡翠色の背景から輪郭が浮く。 */
function skin(roughness: number, film: number, rimGain: number): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness, metalness: 0.05 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.filmAmount = { value: film };
    shader.uniforms.rimColor = { value: rgb(0xff8a72).multiplyScalar(rimGain) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float light;\nvarying float vLight;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLight = light;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float filmAmount;\nuniform vec3 rimColor;\nvarying float vLight;')
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        float facing = saturate(abs(dot(normal, normalize(vViewPosition))));
        vec3 film = 0.6 + 0.4 * cos(6.28318 * (facing * 1.3 + normal.x * 0.4 + vec3(0.0, 0.35, 0.65)));
        outgoingLight *= mix(vec3(1.0), film * 1.35, filmAmount);
        outgoingLight += vColor * vLight;
        outgoingLight += rimColor * pow(1.0 - facing, 2.6);
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => 'hazard-skin';
  return material;
}

/** 莢の胴。Z方向に長く、両端がとがる。turnは断面の角度。 */
function podPoint(turn: number, z: number, wall: number, twist: number): THREE.Vector3 {
  const taper = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(z), 1.7)), 0.95);
  const a = turn + twist * z;
  const r = 0.52 * taper * wall;
  return new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, z);
}

/** 閉じた莢。筋がねじれながら両端へ絞られ、合わせ目は見せない。 */
function pod(): THREE.Mesh {
  return new Builder()
    .add((u, v) => {
      const z = v * 2 - 1;
      const turn = u * TAU;
      const rib = Math.pow(0.5 + 0.5 * Math.cos(turn * 7), 2);
      const p = podPoint(turn, z, 1 + 0.16 * rib, 0.9);
      const tip = smooth(0.8, 1, Math.abs(z));
      return { p, c: mix(mix(PLUM, PLUM_LIT, rib * 0.85), IVORY, 0.55 * smooth(0.82, 1, rib) + tip * 0.3), light: 0.12 + 0.25 * rib };
    }, 98, 34)
    .mesh(skin(0.60, 0.12, 0.6));
}

/**
 * 割れた片莢。乾いた莢は、裂けると皮がらせんに巻く。くぼみのある舟形にすると耳や口に見えるので、平たい帯だけで作る。
 * 断面を一周する1枚の面なので、縁に厚みがある。
 */
function husk(): THREE.Mesh {
  const turns = 1.55;
  return new Builder().add((u, v) => {
    const angle = (v - 0.5) * turns * TAU;
    const taper = Math.pow(Math.sin(Math.PI * (0.03 + 0.94 * v)), 0.55);
    const section = u * TAU;
    const across = Math.cos(section);
    const depth = Math.sin(section);
    // 巻きは中ほどで太く、両端へ細くほどける。
    const r = 0.50 * (0.45 + 0.55 * taper) + depth * 0.045 + 0.05 * across * across;
    const z = (v - 0.5) * 1.75 + across * 0.235 * taper;
    const outside = smooth(-0.3, 0.3, depth);
    const rib = Math.pow(0.5 + 0.5 * Math.cos(across * Math.PI * 3), 2);
    const rim = smooth(0.84, 0.99, Math.abs(across));
    const face = mix(mix(rgb(0x8a6440), rgb(0xd8b888), rib), mix(PLUM, PLUM_LIT, rib), outside);
    return { p: new THREE.Vector3(Math.cos(angle) * r, Math.sin(angle) * r, z), c: mix(face, IVORY, rim * 0.9), light: 0.12 + 0.34 * rim };
  }, 28, 72).mesh(skin(0.62, 0.12, 0.55));
}

/** 綿毛の種。細い種から柄が伸び、先で毛が傘に開く。 */
function fluff(): THREE.Mesh {
  const builder = new Builder().add((u, v) => {
    const angle = u * TAU;
    const r = Math.pow(Math.sin(v * Math.PI), 0.8) * 0.2 * (1 + 0.12 * Math.cos(angle * 5));
    return { p: new THREE.Vector3(Math.cos(angle) * r, -0.32 - v * 0.8, Math.sin(angle) * r), c: mix(PLUM_LIT, PLUM, v), light: 0.2 };
  }, 20, 12);
  builder.strand(new THREE.LineCurve3(new THREE.Vector3(0, -0.4, 0), new THREE.Vector3(0, 0.25, 0)), () => 0.032, () => PLUM_LIT, 5, 1, 0.3);
  const count = 22;
  for (let index = 0; index < count; index += 1) {
    const turn = index * 2.39996;
    const open = 0.3 + 1.0 * Math.sqrt((index + 0.5) / count);
    const at = (reach: number, rise: number) => new THREE.Vector3(Math.cos(turn) * Math.sin(open) * reach, 0.25 + Math.cos(open) * reach + rise, Math.sin(turn) * Math.sin(open) * reach);
    builder.strand(new THREE.QuadraticBezierCurve3(at(0, 0), at(0.55, -0.06), at(1.05, 0.12)), (v) => 0.02 + 0.055 * smooth(0.45, 0.85, v) * (1 - smooth(0.85, 1, v) * 0.9), (v) => mix(PLUM_LIT, rgb(0xd9bdf2), smooth(0.35, 0.9, v)), 4, 7, 0.3);
  }
  return builder.mesh(skin(0.4, 0.1, 0.5));
}

/** 巻いた芽。土に出会えないまま伸び、自分に巻きついた。外側の小さな葉が歯車ではなく波に見えるよう、先ほど細かくする。 */
function sprout(): THREE.Mesh {
  const turns = 2.35;
  const spiral = (v: number): THREE.Vector3 => {
    const angle = v * turns * TAU;
    const r = 0.86 * Math.exp(-v * 1.95) - 0.11;
    return new THREE.Vector3(Math.cos(angle) * r, Math.sin(angle) * r, 0.34 * Math.sin(v * 2.6) - 0.12);
  };
  const builder = new Builder().add((u, v) => {
    const center = spiral(v);
    const outward = new THREE.Vector3(center.x, center.y, 0).normalize();
    const angle = u * TAU;
    const width = (0.19 * Math.pow(1 - v, 0.72) + 0.06) * (0.5 + 0.5 * smooth(0, 0.07, v));
    // 巻きの外側にだけ、たたまれた葉が並ぶ。
    const outer = Math.pow(Math.max(0, Math.cos(angle)), 3);
    const leaf = Math.pow(0.5 + 0.5 * Math.cos(v * turns * TAU * 5), 1.4) * smooth(0.04, 0.16, v);
    const r = width * (1 + outer * leaf * 0.85);
    const p = center.addScaledVector(outward, Math.cos(angle) * r);
    p.z += Math.sin(angle) * width * 0.95;
    return { p, c: mix(mix(PLUM, PLUM_LIT, 0.35 + 0.4 * Math.abs(Math.sin(angle))), IVORY, outer * (0.25 + 0.65 * leaf)), light: 0.14 + 0.35 * outer * leaf };
  }, 14, 150);
  // 巻きの根もとへ伸びる茎と、左右に少しずつずれて付く小さな葉。葉を1枚だけ立てると、果物の印に見える。
  const stem = new THREE.CatmullRomCurve3([new THREE.Vector3(0.80, 0.02, -0.12), new THREE.Vector3(0.78, -0.42, -0.10), new THREE.Vector3(0.58, -0.88, -0.02), new THREE.Vector3(0.22, -1.28, 0.06)]);
  builder.strand(stem, (v) => 0.06 + 0.06 * Math.sin(Math.PI * Math.min(1, 0.25 + v * 0.75)), (v) => mix(PLUM_LIT, PLUM, v), 7, 14, 0.14);
  for (let index = 0; index < 6; index += 1) {
    const at = 0.16 + index * 0.145;
    const root = stem.getPoint(at);
    const along = stem.getTangent(at);
    const out = new THREE.Vector3(along.y, -along.x, 0).multiplyScalar(index % 2 === 0 ? 1 : -1);
    builder.add((u, v) => {
      const t = u * 2 - 1;
      const width = 0.10 * Math.pow(Math.sin(Math.PI * (0.06 + 0.92 * v)), 0.8);
      const reach = v * (0.42 - index * 0.025);
      const p = root.clone().addScaledVector(out, reach * 0.85).addScaledVector(along, -reach * 0.5 - t * width);
      p.z += 0.14 * v * v + 0.05 * t * t;
      return { p, c: mix(mix(PLUM_LIT, PLUM, 0.4 * v), IVORY, 0.7 * smooth(0.6, 1, Math.abs(t))), light: 0.14 };
    }, 6, 8);
  }
  return builder.mesh(skin(0.62, 0.1, 0.55));
}

/**
 * 蜜の玉。開かない花にたまり続けた蜜を、五枚のがくが隙間なく抱えている。
 * 玉をのぞかせると目や卵に見えるので、蜜は、がくを内側から透かす光だけで見せる。
 */
function nectar(): THREE.Mesh {
  const builder = new Builder();
  for (let index = 0; index < 5; index += 1) {
    const start = (index / 5) * TAU;
    builder.add((u, v) => {
      const t = u * 2 - 1;
      const tilt = Math.PI * (0.985 - 0.95 * v);
      // となりのがくの下へ片脇を差し入れ、上でねじれて一点に寄り合う。
      const angle = start + v * 1.5 + t * 0.86;
      const crease = Math.pow(Math.abs(t), 3);
      const r = 0.78 + 0.075 * t + 0.10 * (1 - t * t) * Math.sin(Math.PI * v);
      const p = new THREE.Vector3(Math.cos(angle) * Math.sin(tilt) * r, Math.cos(tilt) * r + 0.5 * Math.pow(v, 7), Math.sin(angle) * Math.sin(tilt) * r);
      // 下ほど蜜がたまって明るく、脈と縁は濃い。
      const pool = smooth(0.85, 0.1, v) * (1 - crease);
      const vein = Math.pow(0.5 + 0.5 * Math.cos(t * 13), 4);
      const glow = pool * (1 - 0.55 * vein);
      return { p, c: mix(mix(PLUM, PLUM_LIT, 0.35 + 0.4 * vein), rgb(0xff8420), glow * 0.85), light: 0.08 + 0.75 * glow };
    }, 16, 22);
  }
  // 底の合わせ目は、へたと短い茎で覆う。
  builder.add((u, v) => {
    const angle = u * TAU;
    const r = (0.34 * Math.pow(1 - v, 1.5) + 0.07) * (1 + 0.14 * Math.cos(angle * 5) * (1 - v));
    return { p: new THREE.Vector3(Math.cos(angle) * r, -0.70 - 0.42 * v, Math.sin(angle) * r), c: mix(PLUM_LIT, PLUM, v), light: 0.1 };
  }, 20, 8);
  return builder.mesh(skin(0.5, 0.1, 0.55));
}

/** 飛来物の種類ごとの立体。podは必ず二つのhuskへ分かれ、huskからはfluffがこぼれる。 */
export const HAZARD_SHAPES: Record<HazardKind, () => THREE.Object3D> = { fluff, husk, pod, sprout, nectar };
