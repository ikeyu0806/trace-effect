import * as THREE from 'three';
import { NOISE_GLSL } from '../render/glsl';
import type { Air } from './matter';

/**
 * 空。星、銀河、環の惑星、次の海の惑星を、向きだけから描く。
 * 近づくところから環の上、振り返るところまで、同じ一枚で途切れずにつなぐ。
 */
const SPACE = /* glsl */ `
precision highp float;
uniform float time;
uniform float scroll;
uniform vec3 sun;
/** 環の惑星。位置、半径、輪の面の向き。 */
uniform vec3 globeAt;
uniform float globeR;
uniform vec3 pole;
/** 輪の粒が見えるほど近いか。 */
uniform float near;
/** 惑星の色の戻り具合と、輪を内から外へ走る目覚めの位置。 */
uniform float wake;
uniform float wave;
uniform float spin;
/** 次の惑星。 */
uniform vec3 seaAt;
uniform float seaR;
varying vec3 vDir;
${NOISE_GLSL}

vec3 stars(vec3 d) {
  vec3 sum = vec3(0.0);
  for (int layer = 0; layer < 3; layer++) {
    float s = layer == 0 ? 46.0 : layer == 1 ? 92.0 : 170.0;
    vec3 p = d * s;
    vec3 cell = floor(p);
    vec3 h = hash33(cell + float(layer) * 19.0);
    float on = step(layer == 2 ? 0.80 : 0.90, hash13(cell + 7.3));
    float r = length(fract(p) - 0.5 - (h - 0.5) * 0.5);
    float size = layer == 0 ? 0.13 : layer == 1 ? 0.13 : 0.24;
    float power = mix(0.25, layer == 0 ? 1.5 : 2.2, pow(h.x, 5.0));
    float spot = smoothstep(size, 0.0, r);
    // 明るい星が四角い点に見えないよう、中心だけを光らせて外へ薄くぼかす。
    sum += on * power * (layer == 0 ? spot * spot * spot : spot) * mix(vec3(0.72, 0.84, 1.15), vec3(1.15, 0.92, 0.82), h.y);
  }
  return sum;
}

vec3 galaxy(vec3 d, vec3 axis, vec3 a, vec3 b) {
  float band = exp(-pow(dot(d, normalize(axis)) * 3.0, 2.0));
  float cloud = fbm(d * 2.6 + 3.0, 4);
  float dust = fbm(d * 6.5 + 11.0, 4);
  vec3 color = mix(a, b, smoothstep(0.3, 0.65, cloud)) * (0.10 + band * 0.9) * smoothstep(0.22, 0.75, cloud);
  return color * smoothstep(0.66, 0.38, dust) + color * 0.25;
}

/** 球の覆い。nは面の向き、tは距離、missは縁からの離れ(半径1)。 */
float globe(vec3 d, vec3 c, float r, out vec3 n, out float t, out float miss) {
  float b = dot(d, c);
  float q = dot(c, c) - b * b;
  float far = length(c);
  float wide = asin(min(r / far, 1.0));
  miss = acos(clamp(b / far, -1.0, 1.0)) / wide - 1.0;
  if (b < 0.0) { n = -d; t = 1e9; return 0.0; }
  t = b - sqrt(max(r * r - q, 0.0));
  n = normalize(d * t - c);
  float w = 1.6 * length(vec2(dFdx(miss), dFdy(miss)));
  return smoothstep(0.0, -clamp(w, 1e-4, 0.03), miss);
}

vec3 haze(vec3 d, vec3 c, float miss, vec3 color, float sharp) {
  vec3 side = normalize(d * dot(d, c) - c);
  float lit = smoothstep(-0.55, 0.75, dot(side, sun));
  return color * lit * exp(-max(miss, 0.0) * sharp);
}

float ridge(vec3 p) { return 1.0 - abs(valueNoise(p) * 2.0 - 1.0); }
vec3 twist(vec3 p, float k) { float a = p.y * k; float s = sin(a), c = cos(a); return vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z); }
`;

const RING = /* glsl */ `
const float RING_IN = 1.34;
const float RING_OUT = 2.75;
vec4 ringSkin(float rr) {
  float fine = valueNoise(vec3(rr * 150.0, 3.0, 1.0));
  float wide = valueNoise(vec3(rr * 17.0, 9.0, 4.0));
  float a = smoothstep(RING_IN, RING_IN + 0.10, rr) * smoothstep(RING_OUT, RING_OUT - 0.05, rr);
  a *= 1.0 - 0.94 * smoothstep(0.045, 0.02, abs(rr - 2.12));
  a *= 1.0 - 0.8 * smoothstep(0.018, 0.006, abs(rr - 2.52));
  float lane = valueNoise(vec3(rr * 6.0, 2.0, 6.0));
  a *= (0.12 + 0.75 * wide * wide + 0.30 * fine) * (0.35 + 1.1 * lane);
  vec3 c = mix(vec3(0.20, 0.25, 0.48), vec3(0.95, 0.90, 1.0), wide * 0.75 + fine * 0.35);
  return vec4(c, clamp(a, 0.0, 1.0));
}
float ringShade(vec3 p, vec3 c, float r) {
  vec3 o = p - c;
  float b = dot(o, sun);
  float q = dot(o, o) - b * b;
  return b < 0.0 ? smoothstep(0.94, 1.03, sqrt(max(q, 0.0)) / r) : 1.0;
}
vec3 surf(vec3 n, vec3 d) {
  float s0 = sin(spin), c0 = cos(spin);
  vec3 m = vec3(c0 * n.x + s0 * n.z, n.y, -s0 * n.x + c0 * n.z);
  vec3 q = twist(m, 1.6) * 2.2;
  float warp = fbm(q, 4);
  float f = fbm(q * 1.4 + warp * 2.6, 4);
  float curl = ridge(q * 2.2 + f * 3.0);
  vec3 sleep = mix(vec3(0.075, 0.075, 0.19), vec3(0.26, 0.24, 0.46), f) + vec3(0.14, 0.15, 0.27) * pow(curl, 6.0);
  vec3 up = mix(vec3(0.16, 0.13, 0.46), vec3(0.72, 0.46, 0.60), smoothstep(0.30, 0.68, f)) + vec3(0.9, 0.72, 0.55) * pow(curl, 7.0) * 0.35;
  float lit = smoothstep(-0.12, 1.0, dot(n, sun));
  float facing = max(dot(n, -d), 0.0);
  vec3 c = mix(sleep * (lit * 1.25 + 0.05), up * (lit * 1.5 + 0.06), wake);
  c += mix(vec3(0.05, 0.08, 0.22), vec3(0.36, 0.32, 0.85), wake) * pow(1.0 - facing, 3.0) * (lit + 0.12);
  float cap = dot(n, pole);
  c += wake * vec3(0.2, 1.0, 0.85) * smoothstep(0.035, 0.0, abs(cap - 0.86 - 0.03 * sin(atan(n.x, n.z) * 9.0 + time))) * (1.0 - lit) * 1.2;
  return c;
}
/** 足もとの輪の粒。p.zは流れに合わせて動く。 */
float grains(vec3 g, float tr, float dy) {
  float dots = 0.0;
  for (int i = 0; i < 3; i++) {
    float s2 = i == 0 ? 1.5 : i == 1 ? 3.7 : 8.3;
    vec2 q = mat2(0.94, 0.34, -0.34, 0.94) * (g.xz + 1.6 * vec2(valueNoise(g * 0.4), valueNoise(g * 0.4 + 9.0))) * s2 + float(i) * 13.0;
    vec3 h = hash33(vec3(floor(q), float(i) + 2.0));
    float size = mix(0.06, 0.26, h.z * h.z * h.z);
    float px = s2 * tr * 0.0022 / max(abs(dy), 0.08);
    dots += smoothstep(size + px, size - px, length(fract(q) - 0.5 - (h.xy - 0.5) * 0.5)) * (0.25 + 0.75 * h.y) * step(0.55, h.z + 0.3 * h.x) * smoothstep(0.55, 0.15, px);
  }
  return min(dots * 0.85 + smoothstep(0.35, 0.8, fbm(g * 0.045, 3)) * 0.35, 0.95);
}
vec3 ringPlanet(vec3 d, vec3 sky) {
  vec3 c = globeAt;
  vec3 n; float t; float miss;
  float body = globe(d, c, globeR, n, t, miss);
  vec3 color = sky + haze(d, c, miss, mix(vec3(0.12, 0.16, 0.38), vec3(0.55, 0.45, 0.95), wake), mix(24.0, 11.0, wake));
  float tr = dot(c, pole) / dot(d, pole);
  vec3 p = d * tr;
  float rr = length(p - c) / globeR;
  vec4 ring = tr > 0.0 ? ringSkin(rr) : vec4(0.0);
  float s = max(dot(d, sun), 0.0);
  float shade = ringShade(p, c, globeR);
  // 内側から外へ、目覚めの光が走り、通った所から色が戻る。
  float awake = smoothstep(rr - 0.10, rr + 0.10, wave);
  float front = exp(-pow((rr - wave) * 9.0, 2.0)) * step(0.01, wave) * step(wave, 3.1);
  vec3 ice = ring.rgb * (0.045 + shade * mix(0.50, 0.95, awake) * (0.6 + mix(1.6, 0.25, awake) * pow(s, 6.0)));
  ice *= mix(vec3(1.0), 0.72 + 0.48 * cos(6.28318 * (rr * 0.85 + vec3(0.0, 0.33, 0.67))), awake * 0.85);
  // 起きた輪には、流れる粒のきらめきが戻る。
  float turn = atan(dot(p - c, normalize(cross(pole, vec3(0.3, 0.1, 1.0)))), dot(p - c, normalize(cross(pole, cross(pole, vec3(0.3, 0.1, 1.0))))));
  float stream = pow(valueNoise(vec3(rr * 60.0, turn * 26.0 - spin * 22.0 / rr, 2.0)), 5.0);
  ice += ring.rgb * awake * stream * 0.9 * shade;
  ice += vec3(1.2, 1.5, 2.0) * front * (0.25 + ring.a);
  float cover = ring.a;
  if (near > 0.0 && tr > 0.0) {
    float close = near * smoothstep(260.0, 18.0, tr);
    vec3 grain = mix(vec3(0.13, 0.17, 0.36), vec3(0.50, 0.56, 0.80), ring.r) * (0.06 + shade * (0.42 + 1.3 * pow(s, 5.0)));
    cover = mix(ring.a, ring.a * 0.8, near) * (1.0 - close);
    if (close > 0.01) cover += close * grains(vec3(p.x, 0.0, p.z - scroll), tr, d.y);
    cover *= mix(1.0, smoothstep(0.0, 0.006, abs(d.y)), near);
    ice = mix(ice, grain, near * (1.0 - awake));
  }
  cover = clamp(cover + front * 0.5 * step(RING_IN, rr) * step(rr, RING_OUT), 0.0, 1.0);
  bool over = tr > 0.0 && tr < t;
  if (!over) color = mix(color, ice, cover);
  if (body > 0.0) {
    vec3 skinColor = surf(n, d) * mix(1.0, 1.5, near * (1.0 - wake));
    float ts = -globeR * dot(n, pole) / dot(sun, pole);
    if (ts > 0.0) skinColor *= 1.0 - 0.7 * ringSkin(length(n * globeR + sun * ts) / globeR).a;
    color = mix(color, skinColor, body);
  }
  if (over) color = mix(color, ice, cover);
  return color;
}
`;

const SEA = /* glsl */ `
vec3 seaSurf(vec3 n, vec3 d) {
  vec3 q = twist(n, 1.1) * vec3(2.2, 3.0, 2.2);
  float warp = fbm(q * 1.3, 4);
  float cloud = smoothstep(0.50, 0.72, fbm(q * 1.5 + warp * 2.2, 5));
  float current = pow(ridge(q * 3.0 + warp * 4.0), 9.0);
  float lit = smoothstep(-0.10, 1.0, dot(n, sun));
  float facing = max(dot(n, -d), 0.0);
  vec3 sea = vec3(0.002, 0.022, 0.040) * (0.35 + lit * 1.9) + vec3(0.0, 0.030, 0.042) * current * (0.30 + 0.9 * (1.0 - lit));
  vec3 h = normalize(sun - d);
  sea += vec3(0.5, 0.7, 0.9) * (pow(max(dot(n, h), 0.0), 220.0) * 0.55 + pow(max(dot(n, h), 0.0), 18.0) * 0.10);
  vec3 c = mix(sea, vec3(0.08, 0.13, 0.19) * (0.05 + lit), cloud * 0.5);
  return c + vec3(0.03, 0.14, 0.20) * pow(1.0 - facing, 3.0) * (lit + 0.10);
}
vec3 seaPlanet(vec3 d, vec3 color) {
  vec3 n; float t; float miss;
  float body = globe(d, seaAt, seaR, n, t, miss);
  color += haze(d, seaAt, miss, vec3(0.04, 0.16, 0.24), 30.0);
  color = mix(color, seaSurf(n, d), body);
  // 三つの月は、大きさも色も欠け方も違う。
  vec3 side = normalize(cross(seaAt, vec3(0.0, 1.0, 0.0)));
  for (int i = 0; i < 3; i++) {
    vec3 at = seaAt + (i == 0 ? side * 1.34 + vec3(0.0, 0.50, 0.0) : i == 1 ? side * 0.62 + vec3(0.0, 1.16, 0.0) : side * -1.42 + vec3(0.0, 0.66, 0.0)) * seaR;
    at *= i == 1 ? 1.1 : 0.82;
    float r = seaR * (i == 0 ? 0.20 : i == 1 ? 0.13 : 0.085);
    vec3 m; float tm; float mm;
    float cover = globe(d, at, r, m, tm, mm);
    vec3 tint = i == 0 ? vec3(0.78, 0.84, 0.95) : i == 1 ? vec3(0.95, 0.74, 0.66) : vec3(0.60, 0.92, 0.86);
    if (cover > 0.001) color = mix(color, tint * (0.25 + 0.7 * fbm(m * 4.0 + float(i) * 5.0, 4)) * smoothstep(-0.04, 1.0, dot(m, sun)) * 0.9, cover);
  }
  return color;
}
`;

const VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
  gl_Position = p.xyww;
}
`;

const FRAGMENT = /* glsl */ `
${SPACE}
${RING}
${SEA}
void main() {
  vec3 d = normalize(vDir);
  float s = max(dot(d, sun), 0.0);
  vec3 color = stars(d) + galaxy(d, vec3(-0.35, 0.8, 0.45), vec3(0.018, 0.022, 0.08), vec3(0.11, 0.055, 0.19));
  color += vec3(1.0, 0.95, 0.9) * (pow(s, 3000.0) * 8.0 + pow(s, 260.0) * 0.16 + pow(s, 24.0) * 0.04);
  if (globeR > 0.0) color = ringPlanet(d, color);
  if (seaR > 0.0) color = seaPlanet(d, color);
  gl_FragColor = vec4(max(color, 0.0), 1.0);
}
`;

export interface SkyUniforms {
  globeAt: { value: THREE.Vector3 };
  globeR: { value: number };
  pole: { value: THREE.Vector3 };
  near: { value: number };
  wake: { value: number };
  wave: { value: number };
  spin: { value: number };
  seaAt: { value: THREE.Vector3 };
  seaR: { value: number };
}

export function createSky(air: Air): { mesh: THREE.Mesh; uniforms: SkyUniforms } {
  const uniforms: SkyUniforms = {
    globeAt: { value: new THREE.Vector3(0, 0, -1) }, globeR: { value: 0 }, pole: { value: new THREE.Vector3(0, 1, 0) }, near: { value: 0 },
    wake: { value: 0 }, wave: { value: 0 }, spin: { value: 0 }, seaAt: { value: new THREE.Vector3(0, 0, -1) }, seaR: { value: 0 },
  };
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 32),
    new THREE.ShaderMaterial({
      uniforms: { time: air.time, scroll: air.scroll, sun: air.sun, ...uniforms },
      vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.DoubleSide, depthWrite: false, depthTest: false,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  return { mesh, uniforms };
}
