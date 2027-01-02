import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { NOISE_GLSL } from '../render/glsl';
import { dice } from './dice';

/** 場面で共有する光と流れ。 */
export interface Air {
  time: { value: number };
  scroll: { value: number };
  sun: { value: THREE.Vector3 };
  sunColor: { value: THREE.Color };
  above: { value: THREE.Color };
  below: { value: THREE.Color };
  rim: { value: THREE.Color };
  fog: { value: THREE.Color };
  fogDensity: { value: number };
  /** 星の丸みに合わせて、遠い物ほど沈める量。 */
  bend: { value: number };
}

export interface Look {
  flat?: boolean;
  /** 流れて戻ってくるまでの長さ。0なら流れない。 */
  span?: number;
  spin?: number;
  /** 薄い虹の強さ。 */
  film?: number;
  gloss?: number;
  rim?: number;
  glass?: boolean;
  /** 星の丸みに沈めない。動く物は画面の面にそろえる。 */
  level?: boolean;
}

const VERTEX = /* glsl */ `
attribute vec3 tint;
attribute float light;
uniform float time;
uniform float scroll;
uniform float bend;
varying vec3 vTint;
varying vec3 vPlace;
varying vec3 vN;
varying float vLight;
varying vec3 vSelf;
mat3 turn(vec3 a, float k) { float s = sin(k), c = cos(k), o = 1.0 - c; return mat3(o*a.x*a.x+c, o*a.x*a.y-a.z*s, o*a.z*a.x+a.y*s, o*a.x*a.y+a.z*s, o*a.y*a.y+c, o*a.y*a.z-a.x*s, o*a.z*a.x-a.y*s, o*a.y*a.z+a.x*s, o*a.z*a.z+c); }
void main() {
  mat4 place = modelMatrix;
  #ifdef USE_INSTANCING
  place = modelMatrix * instanceMatrix;
  #endif
  vec3 p = position;
  vSelf = position * length(place[0].xyz) + place[3].xyz;
  vec3 n = normal;
  #if SPIN > 0
  vec3 id = place[3].xyz;
  mat3 r = turn(normalize(sin(id * 1.7) + vec3(0.01, 0.2, 0.0)), time * 0.01 * float(SPIN) * (0.4 + 0.6 * sin(id.x + id.z)));
  p = r * p; n = r * n;
  #endif
  vec4 w = place * vec4(p, 1.0);
  #if SPAN > 0
  float z0 = place[3].z;
  w.z += mod(z0 + scroll, float(SPAN)) - float(SPAN) + 24.0 - z0;
  #endif
  vec2 away = w.xz - cameraPosition.xz;
  #ifndef LEVEL
  w.y -= dot(away, away) * bend;
  #endif
  vPlace = w.xyz;
  vN = mat3(place) * n;
  vTint = tint;
  vLight = light;
  #ifdef USE_INSTANCING_COLOR
  vTint *= instanceColor;
  #endif
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 sun;
uniform vec3 sunColor;
uniform vec3 above;
uniform vec3 below;
uniform vec3 rim;
uniform vec3 fog;
uniform float fogDensity;
uniform float time;
uniform float hurt;
varying vec3 vTint;
varying vec3 vPlace;
varying vec3 vN;
varying float vLight;
varying vec3 vSelf;
${NOISE_GLSL}
void main() {
  vec3 v = normalize(cameraPosition - vPlace);
  #ifdef FLAT
  vec3 n = normalize(cross(dFdx(vPlace), dFdy(vPlace)));
  #else
  vec3 n = normalize(vN);
  #endif
  if (dot(n, v) < 0.0) n = -n;
  vec3 tint = vTint;
  #ifdef FLAT
  // 面の中にも、細かい霜とひびを入れる。
  float frost = fbm(vSelf * 1.7, 3);
  tint *= 0.70 + 0.6 * frost;
  n = normalize(n + (vec3(valueNoise(vSelf * 3.0), valueNoise(vSelf * 3.0 + 9.0), valueNoise(vSelf * 3.0 + 17.0)) - 0.5) * 0.40);
  #endif
  float facing = clamp(dot(n, v), 0.0, 1.0);
  float lam = max(dot(n, sun), 0.0);
  float through = pow(max(dot(-v, sun), 0.0), 4.0);
  vec3 ambient = mix(below, above, n.y * 0.5 + 0.5);
  vec3 color = tint * (ambient + sunColor * (lam + through * 0.35));
  vec3 h = normalize(sun + v);
  color += sunColor * pow(max(dot(n, h), 0.0), 60.0) * float(GLOSS) * 0.1;
  vec3 film = 0.5 + 0.5 * cos(6.28318 * (facing * 1.2 + n.y * 0.3 + vec3(0.0, 0.33, 0.67)));
  color *= mix(vec3(1.0), film * 1.6, float(FILM) * 0.1);
  color += rim * pow(1.0 - facing, 3.0) * float(RIM) * 0.1;
  color += vTint * vLight;
  // 当たった瞬間に白く、傷むほど淡く光る。
  color = mix(color, vec3(1.5, 1.2, 1.5), hurt);
  float dist = length(cameraPosition - vPlace);
  float f = 1.0 - exp(-pow(dist * fogDensity, 2.0));
  #ifdef GLASS
  // 向こうが透ける。縁と、光を受けた面だけが見える。
  float a = 0.10 + 0.75 * pow(1.0 - facing, 2.0) + 0.5 * lam * lam;
  gl_FragColor = vec4(color + film * 0.28 * pow(1.0 - facing, 1.5), a * (1.0 - f) * smoothstep(3.0, 9.0, dist));
  #else
  gl_FragColor = vec4(mix(color, fog, f), 1.0);
  #endif
}
`;

/** 光の値は場面で共有する。hurtだけは、物ごとに渡せる。 */
export function matter(air: Air, look: Look = {}, hurt: { value: number } = { value: 0 }): THREE.ShaderMaterial {
  const defines: Record<string, string | number> = {
    SPAN: look.span ?? 0,
    SPIN: look.spin ?? 0,
    FILM: Math.round((look.film ?? 0) * 10),
    GLOSS: Math.round((look.gloss ?? 0.4) * 10),
    RIM: Math.round((look.rim ?? 1) * 10),
  };
  if (look.flat) defines.FLAT = 1;
  if (look.glass) defines.GLASS = 1;
  if (look.level) defines.LEVEL = 1;
  return new THREE.ShaderMaterial({
    defines,
    uniforms: { ...air, hurt },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: THREE.DoubleSide,
    transparent: look.glass ?? false,
    depthWrite: !look.glass,
  });
}

/** 形に色と、自分で光る強さを塗る。 */
export function tinted(geometry: THREE.BufferGeometry, tint: (p: THREE.Vector3, n: THREE.Vector3) => [THREE.Color, number]): THREE.BufferGeometry {
  const { position, normal } = geometry.attributes;
  const colors = new Float32Array(position.count * 3);
  const lights = new Float32Array(position.count);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let index = 0; index < position.count; index += 1) {
    const [color, light] = tint(p.fromBufferAttribute(position, index), n.fromBufferAttribute(normal, index));
    color.toArray(colors, index * 3);
    lights[index] = light;
  }
  geometry.setAttribute('tint', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('light', new THREE.BufferAttribute(lights, 1));
  geometry.deleteAttribute('uv');
  return geometry;
}

export const plain = (geometry: THREE.BufferGeometry, hex: number, light = 0): THREE.BufferGeometry => {
  const color = new THREE.Color(hex);
  return tinted(geometry, () => [color, light]);
};

export function joined(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts.map((part) => (part.index ? part.toNonIndexed() : part)));
  if (!merged) throw new Error('parts do not share attributes');
  return merged;
}

/** でこぼこの岩。 */
export function rock(seed: number, detail = 1, rough = 0.34): THREE.BufferGeometry {
  const random = dice(seed);
  const knobs = Array.from({ length: 7 }, () => new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize());
  const geometry = new THREE.IcosahedronGeometry(1, detail);
  const { position } = geometry.attributes;
  const p = new THREE.Vector3();
  for (let index = 0; index < position.count; index += 1) {
    p.fromBufferAttribute(position, index).normalize();
    let reach = 1;
    knobs.forEach((knob, order) => (reach += rough * (order % 2 ? -1 : 1) * Math.max(0, p.dot(knob)) ** 3));
    p.multiplyScalar(reach);
    // 平らに割れた面を作り、芋のような丸みを消す。
    knobs.forEach((knob, order) => {
      const over = p.dot(knob) - (0.52 + order * 0.05);
      if (over > 0) p.addScaledVector(knob, -over);
    });
    position.setXYZ(index, p.x * 1.15, p.y * 0.8, p.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export function scatter(geometry: THREE.BufferGeometry, material: THREE.Material, count: number, place: (index: number, dummy: THREE.Object3D) => THREE.Color | void): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  const dummy = new THREE.Object3D();
  for (let index = 0; index < count; index += 1) {
    dummy.position.set(0, 0, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    const color = place(index, dummy);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
    if (color) mesh.setColorAt(index, color);
  }
  mesh.frustumCulled = false;
  return mesh;
}
