import * as THREE from 'three';

/** 船体の肌を毎frame動かすための値。 */
export interface HullUniforms {
  /** 操縦席から船首へ走る線の色。いまの武器の色に合わせる。 */
  lineColor: { value: THREE.Color };
  /** 撃った瞬間に1になり、すぐ0へ戻る。線と船首が光る。 */
  shot: { value: number };
  /** 被弾で始まった芽吹きの熱。1で紅く透け、0で眠りに戻る。 */
  heat: { value: number };
}

/**
 * 柔らかい面光源だけの小さな部屋。景色だけを映すと銀白の船体が沈むので、
 * 船体にはこの部屋を映して面の丸みを読ませる。
 */
function createStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const scene = new THREE.Scene();
  const geometry = new THREE.SphereGeometry(20, 48, 24);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: /* glsl */ `
      varying vec3 vDirection;
      void main() {
        vDirection = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vDirection;
      void main() {
        vec3 d = normalize(vDirection);
        vec3 color = mix(vec3(0.045, 0.050, 0.070), vec3(0.24, 0.25, 0.28), smoothstep(-0.5, 0.9, d.y));
        color += vec3(1.22, 1.20, 1.18) * smoothstep(0.80, 0.95, dot(d, normalize(vec3(-0.55, 0.80, 0.35))));
        color += vec3(0.60, 0.63, 0.70) * smoothstep(0.72, 0.96, dot(d, normalize(vec3(0.85, 0.35, 0.20))));
        color += vec3(0.40, 0.42, 0.48) * smoothstep(0.86, 0.98, dot(d, normalize(vec3(0.10, 0.25, -1.0))));
        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
  scene.add(new THREE.Mesh(geometry, material));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const texture = pmrem.fromScene(scene, 0.02, 0.1, 100).texture;
  pmrem.dispose();
  geometry.dispose();
  material.dispose();
  return texture;
}

const HULL_VERTEX = /* glsl */ `
#include <project_vertex>
vHullPosition = (hullSpace * vec4(position, 1.0)).xyz;
vHullNormal = mat3(hullSpace) * normal;
vHullRay = vHullPosition - (hullSpace * inverse(modelViewMatrix) * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
`;

const HULL_PARS = /* glsl */ `
#include <common>
uniform vec3 lineColor;
uniform float shot;
uniform float heat;
varying vec3 vHullPosition;
varying vec3 vHullNormal;
varying vec3 vHullRay;

// 背の中心での風防の前端と後端、両端が流れ着く位置（前が正）、両脇への回り込みの角度。
const vec4 CANOPY = vec4(3.7, -0.3, -2.3, 1.5);
const float BOW = 8.7;

// 背から両脇へ回り込み、後ろへ細く消える三日月。内側で正。
float canopyEdge(vec3 p) {
  float u = atan(abs(p.x), p.y * 1.9) / CANOPY.w;
  float reach = CANOPY.w * 1.9;
  float frontSpan = CANOPY.x - CANOPY.z;
  float backSpan = CANOPY.y - CANOPY.z;
  float front = CANOPY.x - frontSpan * u * u + p.z;
  float back = -p.z - CANOPY.y + backSpan * pow(u, 1.6);
  front /= length(vec2(1.0, 2.0 * frontSpan * u / reach));
  back /= length(vec2(1.0, 1.6 * backSpan * pow(u, 0.6) / reach));
  return u < 1.0 ? min(front, back) - 0.03 : -1.0;
}
`;

const HULL_FRAGMENT = /* glsl */ `
vec3 hullView = normalize(vViewPosition);
float hullFacing = saturate(dot(normal, hullView));
vec3 hullWorldNormal = inverseTransformDirection(normal, viewMatrix);

// 薄い膜の光路差に当たる値。面の向きで動き、船体の場所でもゆっくり変わる。
float filmPath = 1.7 * (hullFacing * 1.1 + 0.45 * hullWorldNormal.x - 0.35 * hullWorldNormal.z)
  + 0.075 * vHullPosition.z + 0.12 * vHullPosition.x + 0.18 * vHullPosition.y;
vec3 film = 0.62 + 0.38 * cos(6.28318 * (filmPath + vec3(0.0, 0.36, 0.64)));
film /= dot(film, vec3(0.30, 0.55, 0.15));
// 銀白が地で、虹は縁へ寄るほど薄く差すだけにする。
float filmAmount = FILM_BASE + FILM_EDGE * pow(1.0 - hullFacing, 1.6);

// 明るい所をなだらかに抑え、bloomで白く飛ばさない。色味を残すため3色へ同じ倍率を掛ける。
outgoingLight *= HULL_EXPOSURE;
float hullPeak = max(outgoingLight.r, max(outgoingLight.g, outgoingLight.b));
outgoingLight /= 1.0 + max(hullPeak - 0.44, 0.0) / 0.70;
// 翡翠色や桃色の区間でも銀に見えるよう、環境の色かぶりを半分だけ抜く。
outgoingLight = mix(outgoingLight, vec3(dot(outgoingLight, vec3(0.30, 0.55, 0.15))) * vec3(0.97, 1.0, 1.05), 0.5);
outgoingLight *= mix(vec3(1.0), film, filmAmount);

// 面と同じ高さの青いガラス。視線を少し奥まで延ばした所の絵を見せ、傾くと中がずれて動く。
float canopyDistance = canopyEdge(vHullPosition);
float canopySoft = clamp(fwidth(canopyDistance), 0.012, 0.08);
float canopyMask = smoothstep(-canopySoft, canopySoft, canopyDistance);
vec3 canopyRay = normalize(vHullRay);
vec3 canopyDeep = vHullPosition + canopyRay * 0.55 / max(dot(-canopyRay, normalize(vHullNormal)), 0.35);
vec3 glass = mix(vec3(0.008, 0.030, 0.13), vec3(0.022, 0.10, 0.36), smoothstep(0.0, 0.5, canopyEdge(canopyDeep)));
glass += vec3(0.05, 0.20, 0.50) * smoothstep(1.9, 0.1, length((vec2(canopyDeep.x, -canopyDeep.z) - vec2(0.0, 1.9)) / vec2(1.1, 0.35)));
float canopyFresnel = pow(1.0 - hullFacing, 3.0);
glass = glass * (1.0 - canopyFresnel) + outgoingLight * (0.12 + 0.7 * canopyFresnel);
outgoingLight *= 1.0 - 0.45 * smoothstep(-0.10, 0.0, canopyDistance) * (1.0 - canopyMask);
outgoingLight = mix(outgoingLight, glass, canopyMask);

// 操縦席の先から船首へ走る一本の線。弾の出口まで続き、撃つたびに船首へ向けて光る。
float forward = -vHullPosition.z;
float along = saturate((forward - CANOPY.x) / (BOW - CANOPY.x));
float lineWidth = mix(0.030, 0.075, along);
float lineSoft = max(fwidth(vHullPosition.x), 0.004);
float line = smoothstep(lineWidth + lineSoft, lineWidth - lineSoft, abs(vHullPosition.x)) * step(0.0, normalize(vHullNormal).y) * step(CANOPY.x + 0.12, forward);
// 船首の先は輪のように色が付き、ここから弾が出ると分かるようにする。
float bow = smoothstep(BOW - 1.15, BOW - 0.95, forward);
vec3 lineLight = lineColor * (0.55 + 0.45 * along + shot * 1.8);
outgoingLight = mix(outgoingLight, lineLight, line * (0.75 + 0.25 * along));
outgoingLight = mix(outgoingLight, lineColor * (0.5 + shot * 1.5), bow * 0.8);

// 当たると芽吹きの熱が起き、船尾の側から紅く透ける。
float glow = heat * (0.45 + 0.55 * smoothstep(8.0, -5.0, forward)) * (0.55 + 0.45 * hullFacing);
outgoingLight = mix(outgoingLight, vec3(1.15, 0.16, 0.20), glow * 0.85);
#include <opaque_fragment>
`;

const FILM = { base: 0.07, edge: 0.22, exposure: 0.74 };

/** 船体のmeshへ、銀白の肌、操縦席のガラス、船首への線を描く材質を付ける。hullRootは作図の座標を持つ親。 */
export function applyHullSkin(mesh: THREE.Mesh, hullRoot: THREE.Object3D, renderer: THREE.WebGLRenderer): HullUniforms {
  const material = mesh.material as THREE.MeshStandardMaterial & { defines: Record<string, string> };
  material.envMap = createStudioEnvironment(renderer);
  material.envMapIntensity = 1;
  material.roughness = 0.24;
  material.metalness = 0.5;
  material.color.setRGB(0.83, 0.835, 0.85);
  // 圧縮で頂点の座標が縮められているので、作図の座標へ戻す行列を渡す。
  hullRoot.updateWorldMatrix(true, true);
  const hullSpace = hullRoot.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  const uniforms: HullUniforms = { lineColor: { value: new THREE.Color(0x5fe8ff) }, shot: { value: 0 }, heat: { value: 0 } };
  material.defines = {
    ...material.defines,
    FILM_BASE: FILM.base.toFixed(3),
    FILM_EDGE: FILM.edge.toFixed(3),
    HULL_EXPOSURE: FILM.exposure.toFixed(3),
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { hullSpace: { value: hullSpace } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 hullSpace;\nvarying vec3 vHullPosition;\nvarying vec3 vHullNormal;\nvarying vec3 vHullRay;')
      .replace('#include <project_vertex>', HULL_VERTEX);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', HULL_PARS).replace('#include <opaque_fragment>', HULL_FRAGMENT);
  };
  material.customProgramCacheKey = () => 'hull-skin';
  material.needsUpdate = true;
  return uniforms;
}

/** 割れ目の縁の光の帯。中ほどが明るく、縁は深い青へ沈む。UVのUは縁で1。 */
export function applyEngineGlow(mesh: THREE.Mesh, throttle: { value: number }): void {
  const material = mesh.material as THREE.MeshStandardMaterial & { defines: Record<string, string> };
  material.defines = { ...material.defines, USE_UV: '' };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.throttle = throttle;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float throttle;')
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        float ember = 1.0 - clamp(vUv.x, 0.0, 1.0);
        outgoingLight = (mix(vec3(0.005, 0.03, 0.22), vec3(0.06, 0.28, 0.95), smoothstep(0.0, 0.55, ember)) + vec3(0.40, 0.52, 0.5) * pow(ember, 2.2)) * throttle;
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => 'engine-glow';
  material.needsUpdate = true;
}
