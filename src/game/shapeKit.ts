import * as THREE from 'three';

/** 面の1点。色はlinear、lightは自分で光る強さ。 */
export interface Sample {
  p: THREE.Vector3;
  c: THREE.Color;
  light?: number;
}
export type Surface = (u: number, v: number) => Sample;

export const TAU = Math.PI * 2;
export const rgb = (hex: number): THREE.Color => new THREE.Color(hex);
export const mix = (a: THREE.Color, b: THREE.Color, t: number): THREE.Color => a.clone().lerp(b, THREE.MathUtils.clamp(t, 0, 1));
/** aで0、bで1。aが大きければ減る向きになる。 */
export const smooth = (a: number, b: number, x: number): number => (a < b ? THREE.MathUtils.smoothstep(x, a, b) : 1 - THREE.MathUtils.smoothstep(x, b, a));

/** 部品を1つの形へまとめて持つ。1個を1回の描画で済ませる。 */
export class Builder {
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
export function skin(roughness: number, film: number, rimGain: number, rimColor = 0xff8a72): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness, metalness: 0.05 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.filmAmount = { value: film };
    shader.uniforms.rimColor = { value: rgb(rimColor).multiplyScalar(rimGain) };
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

/** 場面で共有する値。mirroredは水面の映りこみを描いている間だけ1。 */
export interface PaintWorld {
  time: { value: number };
  mirrored: { value: number };
}

/**
 * 光源を使わない、絵の具のような肌。水面の映りこみ用の場面には光源が無いので、ボスと景色はこれで描く。
 * 右奥の口の光と、手前の上からの光だけを、向きから計算する。
 */
export function paint(world: PaintWorld, waterY: number, rim: THREE.Color, extra: Record<string, { value: unknown }> = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...extra, time: world.time, mirrored: world.mirrored, rim: { value: rim }, flash: extra.flash ?? { value: 0 } },
    vertexShader: PAINT_VERTEX,
    fragmentShader: PAINT_FRAGMENT.replace('WATER_LEVEL', waterY.toFixed(2)),
    side: THREE.DoubleSide,
  });
}

const PAINT_VERTEX = /* glsl */ `
attribute vec3 color;
attribute float light;
varying vec3 vTint;
varying vec3 vWorld;
varying vec3 vNormalWorld;
varying float vLight;
void main() {
  mat4 place = modelMatrix;
  #ifdef USE_INSTANCING
  place = modelMatrix * instanceMatrix;
  #endif
  vec4 world = place * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormalWorld = normalize(mat3(place) * normal);
  vTint = color;
  vLight = light;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

/** ボスの花びらも、同じ光の当て方で描く。 */
export const PAINT_LIGHT = /* glsl */ `
vec3 paintLight(vec3 tint, float glow, vec3 normal, vec3 world, vec3 rim, float flash) {
  vec3 view = normalize(cameraPosition - world);
  vec3 n = normalize(normal);
  if (dot(n, view) < 0.0) n = -n;
  float facing = clamp(dot(n, view), 0.0, 1.0);
  float front = 0.5 + 0.5 * dot(n, normalize(vec3(-0.45, 0.72, 0.62)));
  float back = max(0.0, dot(n, normalize(vec3(0.42, 0.30, -0.86))));
  vec3 color = tint * (0.16 + 1.15 * front * front) + tint * back * 0.7;
  color += tint * glow;
  color += rim * pow(1.0 - facing, 2.6);
  return mix(color, vec3(1.6, 1.25, 0.9), flash);
}
`;

const PAINT_FRAGMENT = /* glsl */ `
uniform float mirrored;
uniform vec3 rim;
uniform float flash;
varying vec3 vTint;
varying vec3 vWorld;
varying vec3 vNormalWorld;
varying float vLight;
${PAINT_LIGHT}
void main() {
  if (mirrored > 0.5 && vWorld.y < WATER_LEVEL) discard;
  gl_FragColor = vec4(paintLight(vTint, vLight, vNormalWorld, vWorld, rim, flash), 1.0);
}
`;
