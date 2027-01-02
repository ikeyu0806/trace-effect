import * as THREE from 'three';
import { NOISE_GLSL } from '../render/glsl';
import { CHAMBER_AT } from '../flight';
import { dice } from './dice';
import { matter, plain, rock, type Air } from './matter';
import { bend, PASSAGE_GLSL, PILLARS, type Pillar } from './passage';

/** 洞窟の見た目を動かす値。 */
export interface CaveUniforms {
  /** 入口を0とした船の深さ。 */
  travel: { value: number };
  /** 天井の裂け目の広がり。起きると1になる。 */
  open: { value: number };
  /** 起きた惑星の暖かい光。 */
  dawn: { value: number };
  /** 出口の深さ。 */
  exitAt: { value: number };
}

/** 入口は外へ向かって開く。月の側の穴も、この大きさに合わせる。 */
const FLARE = 1.2;
const ACROSS = 60;
const ROWS = 240;
const STEP = 1.5;

const RIDGE = 'float ridge(vec3 p) { return 1.0 - abs(valueNoise(p) * 2.0 - 1.0); }';

/** 氷の壁。当たりの楕円より内側へは、決して出っ張らない。 */
function walls(air: Air, cave: CaveUniforms): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1, ACROSS, ROWS),
    new THREE.ShaderMaterial({
      uniforms: { time: air.time, ...cave },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        uniform float travel; varying vec3 vPlace; varying vec3 vRaw; varying vec2 vU;
        ${NOISE_GLSL}
        ${PASSAGE_GLSL}
        void main() {
          float row = (1.0 - uv.y) * ${ROWS.toFixed(1)};
          float z = 24.0 - row * ${STEP.toFixed(2)} + mod(travel, ${STEP.toFixed(2)});
          float d = travel - z;
          float a = uv.x * 6.28318 - 1.5708;
          vec4 tube = passage(d);
          float k = mod(uv.x * ${ACROSS.toFixed(1)} + 0.5, ${ACROSS.toFixed(1)});
          vec3 h = hash33(vec3(floor(k), floor(d / ${STEP.toFixed(2)} + 0.5), 4.0));
          float wide = smoothstep(12.0, 30.0, tube.z);
          vec3 at = vec3(cos(a) * 1.3, sin(a) * 1.3, d * 0.05);
          float out_ = 1.02 + (0.30 + 0.25 * wide) * valueNoise(at) + 0.13 * abs(valueNoise(at * 4.0) * 2.0 - 1.0) + (0.07 - 0.03 * wide) * h.x;
          out_ *= 1.0 + ${FLARE.toFixed(2)} * exp(-max(d, 0.0) / 12.0);
          vec2 q = tube.xy + vec2(cos(a) * tube.z, sin(a) * tube.w) * out_;
          vU = vec2(uv.x, d);
          vRaw = vec3(q, -d);
          vec4 w = vec4(q + bend(d) - bend(travel), z, 1.0);
          vPlace = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform float time; uniform float open; uniform float dawn; uniform float exitAt; varying vec3 vPlace; varying vec3 vRaw; varying vec2 vU;
        ${NOISE_GLSL}
        ${RIDGE}
        void main() {
          float d = vU.y;
          float rough = 5.0 * valueNoise(vRaw * 0.5);
          if (d < 0.0 || d > exitAt - rough) discard;
          float top = abs(vU.x - 0.5);
          float slit = 0.050 + 0.036 * sin(d * 0.030 + 0.4) + 0.030 * (valueNoise(vec3(d * 0.16, 2.0, 1.0)) - 0.5) + 0.014 * (valueNoise(vec3(d * 0.7, 6.0, 1.0)) - 0.5);
          slit = slit * smoothstep(8.0, 60.0, d) + open * (0.09 + 0.02 * valueNoise(vec3(d * 0.3, 3.0, 8.0)));
          if (top < slit) discard;
          float lip = exp(-(top - slit) * 22.0) * smoothstep(0.0, 0.03, slit);
          vec3 v = normalize(cameraPosition - vPlace);
          vec3 n = normalize(cross(dFdx(vPlace), dFdy(vPlace)));
          if (dot(n, v) < 0.0) n = -n;
          vec3 b = normalize(n + (vec3(valueNoise(vRaw * 1.1), valueNoise(vRaw * 1.1 + 9.0), valueNoise(vRaw * 1.1 + 17.0)) - 0.5) * 0.55 + (vec3(valueNoise(vRaw * 4.1), valueNoise(vRaw * 4.1 + 9.0), valueNoise(vRaw * 4.1 + 17.0)) - 0.5) * 0.25);
          float facing = clamp(dot(b, v), 0.0, 1.0);
          vec3 into = refract(-v, b, 0.76);
          vec3 deep = vec3(0.0);
          for (int i = 1; i <= 3; i++) {
            vec3 p = vRaw + into * float(i) * 1.5;
            deep += pow(ridge(p * vec3(0.11, 0.20, 0.09) + valueNoise(p * 0.35) * 0.7), 34.0) * vec3(0.018, 0.12, 0.23) / float(i);
          }
          float cloud = fbm(vRaw * 0.16 + into * 1.2, 3);
          float sky = smoothstep(0.42, 0.02, top);
          float pane = hash13(floor(n * 6.0) + 3.0);
          vec3 color = mix(vec3(0.002, 0.010, 0.040), vec3(0.008, 0.085, 0.19), smoothstep(0.25, 0.75, cloud)) * (0.30 + 1.25 * sky) * (0.80 + 0.42 * pane);
          color += deep * (0.30 + 0.9 * sky);
          vec3 h = normalize(normalize(vec3(0.15, 0.9, -0.35)) + v);
          color += vec3(0.75, 0.92, 1.1) * pow(max(dot(b, h), 0.0), 46.0) * 0.42 * (0.10 + sky);
          color += vec3(0.16, 0.46, 0.80) * pow(1.0 - facing, 4.0) * 0.30;
          // 起きた惑星の光が、氷の中を渡っていく。
          vec3 iris = 0.55 + 0.45 * cos(6.28318 * (d * 0.006 + top * 1.6 - time * 0.12 + vec3(0.0, 0.33, 0.62)));
          color += dawn * (iris * vec3(0.55, 0.40, 0.42) * (0.18 + 0.5 * pane * cloud) + vec3(0.9, 0.55, 0.28) * deep.b * 3.0);
          color += vec3(0.72, 0.93, 1.15) * lip * (0.85 - dawn * 0.35);
          color += vec3(0.8, 0.95, 1.2) * exp(-(exitAt - rough - d) * 0.25);
          float dist = length(cameraPosition - vPlace);
          // 通路の先は明るく、広間の奥は深く沈める。
          float hall = smoothstep(${(CHAMBER_AT - 30).toFixed(1)}, ${(CHAMBER_AT + 70).toFixed(1)}, d);
          vec3 far = mix(mix(vec3(0.20, 0.62, 0.86), vec3(0.018, 0.085, 0.20), hall), vec3(0.34, 0.20, 0.34), dawn * 0.75);
          gl_FragColor = vec4(max(mix(far, color, exp(-pow(dist * 0.0078, 2.6))), 0.0), 1.0);
        }`,
    }),
  );
  mesh.frustumCulled = false;
  return mesh;
}

/** 六角の結晶。根は太く、先は斜めに欠けてとがる。長さ1の向きはY。 */
function prism(seed: number, tip: number): THREE.BufferGeometry {
  const random = dice(seed);
  const geometry = new THREE.CylinderGeometry(0.78, 1.25, 1, 6, 1).translate(0, 0.5, 0).toNonIndexed();
  const lean = random() * 6;
  const { position } = geometry.attributes;
  for (let index = 0; index < position.count; index += 1) {
    if (position.getY(index) < 0.5) continue;
    const r = Math.hypot(position.getX(index), position.getZ(index));
    const a = Math.atan2(position.getZ(index), position.getX(index));
    position.setY(index, r < 0.1 ? 1 : 1 - tip * (0.7 + 0.5 * Math.sin(a + lean)));
  }
  geometry.computeVertexNormals();
  return geometry;
}

const ENV = /* glsl */ `vec3 env(vec3 d) { float up = smoothstep(-0.3, 1.0, d.y); return mix(vec3(0.003, 0.02, 0.07), vec3(0.03, 0.17, 0.34), up * up) + vec3(0.9, 1.0, 1.15) * pow(max(dot(d, normalize(vec3(0.1, 0.95, -0.3))), 0.0), 24.0) + vec3(0.06, 0.34, 0.5) * pow(max(-d.z, 0.0), 6.0); }`;

/** 透ける氷。暗い壁から見分けられるよう、明るく白い。 */
function ice(air: Air): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { fog: air.fog, fogDensity: air.fogDensity },
    vertexShader: /* glsl */ `
      varying vec3 vPlace; varying vec3 vN; varying vec3 vSelf; varying float vUp;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vec3 s = vec3(dot(modelMatrix[0].xyz, modelMatrix[0].xyz), dot(modelMatrix[1].xyz, modelMatrix[1].xyz), dot(modelMatrix[2].xyz, modelMatrix[2].xyz));
        vPlace = w.xyz; vN = mat3(modelMatrix) * (normal / s); vSelf = position * sqrt(s); vUp = position.y;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 fog; uniform float fogDensity; varying vec3 vPlace; varying vec3 vN; varying vec3 vSelf; varying float vUp;
      ${NOISE_GLSL}
      ${RIDGE}
      ${ENV}
      void main() {
        vec3 v = normalize(cameraPosition - vPlace);
        vec3 n = normalize(normalize(vN) + (vec3(valueNoise(vSelf * 0.9), valueNoise(vSelf * 0.9 + 9.0), valueNoise(vSelf * 0.9 + 17.0)) - 0.5) * 0.20);
        float facing = clamp(dot(n, v), 0.0, 1.0);
        vec3 through = vec3(env(refract(-v, n, 0.80)).r, env(refract(-v, n, 0.74)).g, env(refract(-v, n, 0.68)).b);
        float flaw = pow(ridge(vSelf * 0.55 + refract(-v, n, 0.7) * 1.5), 12.0) + 0.6 * pow(ridge(vSelf * 1.3 + 7.0), 16.0);
        vec3 tint = vec3(0.54, 0.70, 0.88);
        vec3 color = through * tint * 1.25 + env(reflect(-v, n)) * (0.06 + 0.94 * pow(1.0 - facing, 3.0)) * 1.2 + tint * flaw * 0.06;
        color *= 0.55 + 0.6 * clamp(vUp, 0.0, 1.0);
        color += (vec3(0.10, 0.22, 0.32) + vec3(0.30, 0.42, 0.50) * max(n.y * 0.6 + n.z * 0.5, 0.0) * (0.6 + 0.8 * valueNoise(vSelf * 2.2)));
        float dist = length(cameraPosition - vPlace);
        gl_FragColor = vec4(mix(color, fog, 1.0 - exp(-pow(dist * fogDensity, 2.0))), 1.0);
      }`,
  });
}

/**
 * 当たる氷の印。避ける物にそろえた橙の縁は、当たる物にだけ付ける。
 * 飾りの氷は縁を光らせず、暗いまま船の通り道の外に置く。
 */
const SOLID_EDGE = new THREE.Color(1.55, 0.66, 0.30);
const edgeMaterial = new THREE.LineBasicMaterial({ color: SOLID_EDGE });

/** 当たる氷の塊（環の上を漂う）。半径1。 */
export function boulderTemplate(air: Air): THREE.Group {
  const group = new THREE.Group();
  const body = matter(air, { flat: true, gloss: 0.5, rim: 0.6, level: true });
  Object.assign(body, { polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 2 });
  const geometry = rock(13, 1, 0.3);
  let reach = 0;
  const { position } = geometry.attributes;
  for (let index = 0; index < position.count; index += 1) reach = Math.max(reach, Math.hypot(position.getX(index), position.getY(index), position.getZ(index)));
  geometry.scale(1 / reach, 1 / reach, 1 / reach);
  group.add(new THREE.Mesh(plain(geometry, 0x93a8c8, 0.05), body), new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 24), edgeMaterial));
  return group;
}

/** 氷の洞窟。壁と、当たる柱。 */
export class Cave {
  readonly group = new THREE.Group();
  readonly uniforms: CaveUniforms = { travel: { value: -1e4 }, open: { value: 0 }, dawn: { value: 0 }, exitAt: { value: 1e9 } };
  private readonly pillars: { spec: Pillar; object: THREE.Object3D }[];

  constructor(air: Air) {
    const shapes = [3, 8, 14].map((seed) => prism(seed, 0.3));
    const edges = shapes.map((shape) => new THREE.EdgesGeometry(shape, 20));
    const solid = ice(air);
    this.group.add(walls(air, this.uniforms));
    this.pillars = PILLARS.map((spec, index) => {
      const object = new THREE.Group();
      object.add(new THREE.Mesh(shapes[index % 3], solid), new THREE.LineSegments(edges[index % 3], edgeMaterial));
      const way = new THREE.Vector3(spec.tip.x - spec.base.x, spec.tip.y - spec.base.y, 0);
      object.scale.set(spec.radius, way.length(), spec.radius);
      object.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize());
      this.group.add(object);
      return { spec, object };
    });
  }

  /** 物の位置を、船の深さに合わせる。 */
  update(travel: number): void {
    this.uniforms.travel.value = travel;
    const here = bend(travel);
    for (const { spec, object } of this.pillars) {
      object.visible = spec.depth - travel < 300 && spec.depth - travel > -16;
      if (!object.visible) continue;
      const turn = bend(spec.depth);
      object.position.set(spec.base.x + turn.x - here.x, spec.base.y + turn.y - here.y, travel - spec.depth);
    }
  }
}

/** 割れ目のある氷の月。近づくと、割れ目の口がそのまま洞窟の入口になる。 */
export class IceMoon {
  readonly mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;

  constructor(air: Air, cave: CaveUniforms) {
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(1, 96, 64),
      new THREE.ShaderMaterial({
        uniforms: { sun: air.sun, time: air.time, dawn: cave.dawn, size: { value: 260 }, way: { value: 1 } },
        vertexShader: /* glsl */ `
          varying vec3 vN; varying vec3 vPlace;
          void main() { vN = position; vec4 w = modelMatrix * vec4(position, 1.0); vPlace = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: /* glsl */ `
          uniform vec3 sun; uniform float time; uniform float dawn; uniform float size; uniform float way; varying vec3 vN; varying vec3 vPlace;
          ${NOISE_GLSL}
          ${RIDGE}
          void main() {
            vec3 n = normalize(vN);
            vec2 p = n.xy * size - vec2(0.0, 0.3);
            float front = step(0.0, n.z * way);
            float jag = (valueNoise(vec3(p * 0.22, 1.0)) - 0.5) * 0.30;
            float hole = length(p / vec2(${(8.4 * (1 + FLARE) * 0.98).toFixed(2)}, ${(6.6 * (1 + FLARE) * 0.98).toFixed(2)})) + jag;
            if (front > 0.5 && hole < 0.92) discard;
            // 口から上下へ走る、大きな割れ目。
            float bendy = (valueNoise(vec3(p.y * 0.045, 4.0, 2.0)) - 0.5) * size * 0.16 + (valueNoise(vec3(p.y * 0.19, 8.0, 2.0)) - 0.5) * size * 0.035;
            float reach = size * 0.72;
            float width = size * 0.030 * smoothstep(reach, 0.0, abs(p.y));
            float crack = front * smoothstep(width, width * 0.3, abs(p.x - bendy * smoothstep(0.0, 40.0, abs(p.y)))) * step(0.01, width);
            float glow = front * exp(-abs(p.x - bendy * smoothstep(0.0, 40.0, abs(p.y))) / (size * 0.05)) * smoothstep(reach, 0.0, abs(p.y));
            float high = fbm(n * 3.0 + 2.0, 5);
            float veins = pow(ridge(n * 5.0 + high * 1.4), 14.0) + 0.5 * pow(ridge(n * 13.0 + high * 2.0), 16.0);
            vec3 bump = normalize(n + (vec3(fbm(n * 14.0, 4), fbm(n * 14.0 + 9.0, 4), fbm(n * 14.0 + 17.0, 4)) - 0.47) * 0.8 + (vec3(valueNoise(vPlace * 0.35), valueNoise(vPlace * 0.35 + 9.0), valueNoise(vPlace * 0.35 + 17.0)) - 0.5) * 0.35);
            float lit = smoothstep(-0.05, 1.0, dot(bump, sun));
            vec3 v = normalize(cameraPosition - vPlace);
            vec3 color = mix(vec3(0.06, 0.10, 0.20), vec3(0.34, 0.46, 0.66), smoothstep(0.3, 0.7, high)) * (lit * 1.5 + 0.16 + 0.22 * max(bump.z * way, 0.0));
            color += veins * vec3(0.05, 0.20, 0.32) * (0.5 + lit);
            color += vec3(0.20, 0.42, 0.80) * pow(1.0 - max(dot(n, v), 0.0), 3.0) * 0.35;
            vec3 inner = mix(vec3(0.10, 0.62, 0.95), vec3(1.0, 0.72, 0.50), dawn * 0.7);
            color += inner * glow * 0.38;
            color = mix(color, inner * (1.1 + 0.25 * sin(time * 1.3)), crack);
            color += front * vec3(0.55, 0.85, 1.1) * exp(-max(hole - 0.92, 0.0) * 9.0);
            gl_FragColor = vec4(max(color, 0.0), 1.0);
          }`,
      }),
    );
    this.mesh.frustumCulled = false;
  }

  /** faceは割れ目の向く側。1で手前（入口）、-1で奥（出口）。zは割れ目の口の位置。 */
  place(z: number, radius: number, face: 1 | -1, grow = 1): void {
    const { mesh } = this;
    mesh.material.uniforms.size.value = radius;
    mesh.material.uniforms.way.value = face;
    mesh.scale.setScalar(Math.max(1e-3, radius * grow));
    mesh.position.set(0, 0, z - face * radius);
  }
}
