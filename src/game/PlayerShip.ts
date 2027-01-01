import * as THREE from 'three';
import { requireNode } from './assets';
import type { ParticleSystem } from './fx/Particles';
import { NOISE_GLSL } from './render/glsl';
import { applyEngineGlow, applyHullSkin, type HullUniforms } from './render/hullSkin';

const SURFACE_VERTEX = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewPosition;
void main() {
  vUv = uv;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vViewPosition = -mvPosition.xyz;
  vNormalView = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mvPosition;
}
`;

/** UVのUは割れ目の左右、Vは縁で0、後ろの端で1。 */
const WAKE_FRAGMENT = /* glsl */ `
uniform float time;
uniform float throttle;
uniform vec3 coreColor;
uniform vec3 edgeColor;
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewPosition;
${NOISE_GLSL}
void main() {
  // 補間の誤差で負になったままpowへ渡さない。
  float along = max(1.0 - vUv.y, 0.0);
  float flicker = fbm(vec3(vUv.x * 6.0, vUv.y * 5.0 - time * 14.0, time * 2.0), 3);
  // 真横から見ても消えきらない、薄い膜。
  float facing = sqrt(abs(dot(normalize(vNormalView), normalize(vViewPosition))));
  float sides = smoothstep(0.0, 0.22, 0.5 - abs(vUv.x - 0.5));
  // つぼみの脈と同じ疎密。後ろへ流れる縞として見せる。
  float bands = 0.82 + 0.18 * pow(max(0.5 + 0.5 * sin(vUv.y * 34.0 - time * 30.0), 0.0), 2.0);
  vec3 color = mix(edgeColor, coreColor, facing * along * along);
  gl_FragColor = vec4(color * pow(along, 1.6) * (0.55 + flicker * 0.9) * sides * bands * facing * throttle * WAKE_BRIGHTNESS, 1.0);
}
`;

/** 光の膜が流れる長さと明るさ。 */
const WAKE = { length: 4.4, brightness: 0.85 };

/** モデルが持つ割れ目の縁の線。左の尾の先から、付け根を通って、右の尾の先へ並ぶ。後ろが正のz。 */
function readWakeEdge(hullRoot: THREE.Object3D): THREE.Vector3[] {
  const values: unknown = hullRoot.userData.wake_edge;
  if (!Array.isArray(values) || values.length < 6 || values.length % 3 !== 0) throw new Error('wake edge not found in ship model');
  return Array.from({ length: values.length / 3 }, (_, index) => new THREE.Vector3().fromArray(values, index * 3));
}

/** 割れ目の縁から始まり、後ろへ流れる一枚の膜。zは長さ1あたり。 */
function wakeGeometry(line: readonly THREE.Vector3[]): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(1, 1, line.length - 1, 10);
  const { position, uv, normal } = geometry.attributes;
  // 縁の位置は、膜の長さを変えても動かないよう別に持つ。
  const edges = new Float32Array(position.count);
  for (let index = 0; index < position.count; index += 1) {
    const start = line[index % line.length];
    const u = uv.getX(index) * 2 - 1;
    const v = 1 - uv.getY(index);
    edges[index] = start.z;
    // 両端ほど短くし、流れを後ろで束ねる。
    position.setXYZ(index, start.x * (1 - 0.25 * v), start.y, v * (1 - 0.45 * u * u));
    normal.setXYZ(index, 0, 1, 0);
    uv.setXY(index, uv.getX(index), v);
  }
  geometry.setAttribute('edge', new THREE.BufferAttribute(edges, 1));
  return geometry;
}

const WAKE_VERTEX = SURFACE_VERTEX.replace('varying vec2 vUv;', 'attribute float edge;\nuniform float reach;\nvarying vec2 vUv;').replace(
  'vec4(position, 1.0)',
  'vec4(position.xy, edge + position.z * reach, 1.0)',
);

const SHIELD_FRAGMENT = /* glsl */ `
uniform float time;
uniform float strength;
uniform float hit;
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewPosition;
void main() {
  float fresnel = pow(max(1.0 - abs(dot(normalize(vNormalView), normalize(vViewPosition))), 0.0), 2.4);
  // 種の薄皮に広がる、同心円の震え。
  float ripple = pow(max(0.5 + 0.5 * sin(vUv.y * 90.0 + sin(vUv.x * 18.85) * 1.6 - time * 9.0), 0.0), 6.0);
  float sweep = smoothstep(0.08, 0.0, abs(fract(vUv.y * 2.0 - time * 0.6) - 0.5));
  vec3 color = vec3(0.25, 0.6, 1.0) * (fresnel * 1.4 + ripple * 0.2 + sweep * 0.25) + vec3(0.7, 0.9, 1.0) * hit * (0.12 + fresnel);
  gl_FragColor = vec4(color * strength, 1.0);
}
`;

interface Trail {
  socket: THREE.Object3D;
  points: THREE.Vector3[];
  mesh: THREE.Mesh;
}

const TRAIL_LENGTH = 34;
/** 被弾で始まった芽吹きの熱が引くまでの秒数。無敵時間の内側に収める。 */
const HEAT_DURATION = 1.5;

function requireMesh(root: THREE.Object3D, name: string): THREE.Mesh {
  const node = requireNode(root, name);
  if (!(node instanceof THREE.Mesh)) throw new Error(`mesh not found: ${name}`);
  return node;
}

function glowTexture(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas is unavailable');
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.18, 'rgba(255,255,255,0.65)');
  gradient.addColorStop(0.5, 'rgba(255,255,255,0.12)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export const GLOW_TEXTURE = (() => {
  let texture: THREE.Texture | null = null;
  return () => (texture ??= glowTexture());
})();

/**
 * 自機ヒトツブ（まかれなかった庭の最後の一粒。二枚の尾羽を持つ、継ぎ目のない種の船）の見た目。長い二枚の尾羽の間から流れる光の膜、尾の先のtrail、
 * 船首へ走る線と弾の出口の光、シールド、被弾で始まる芽吹きの熱と点滅を扱う。gameplayの位置はrootを外から動かす。
 */
export class PlayerShip {
  readonly root = new THREE.Group();
  readonly model: THREE.Object3D;
  private readonly flameUniforms = {
    time: { value: 0 },
    reach: { value: WAKE.length },
    throttle: { value: 1 },
    coreColor: { value: new THREE.Color(0.78, 0.9, 1.0) },
    edgeColor: { value: new THREE.Color(0.14, 0.4, 1.0) },
  };
  private readonly engineSockets: THREE.Object3D[] = [];
  private readonly engineGlows: THREE.Sprite[] = [];
  private readonly trails: Trail[] = [];
  private readonly shield: THREE.Mesh;
  private readonly shieldUniforms = { time: { value: 0 }, strength: { value: 0 }, hit: { value: 0 } };
  private readonly hull: HullUniforms;
  private readonly muzzleGlow: THREE.Sprite;
  private readonly weaponColor = new THREE.Color();
  private readonly engineLight = new THREE.PointLight(0x4f8dff, 0, 12, 2);
  /** 船首の左、右、先端。spreadの外側の弾は左右から、ほかは先端から出る。 */
  readonly muzzles: readonly THREE.Object3D[];
  readonly missilePods: readonly THREE.Object3D[];
  private shieldTarget = 0;
  /** 残機を使い切った後は、点滅の更新で機体を再表示しない。 */
  private present = true;
  private readonly scratch = new THREE.Vector3();
  private readonly overdriveCore = new THREE.Color(1.0, 0.95, 0.7);
  private readonly overdriveEdge = new THREE.Color(1.0, 0.45, 0.08);
  private readonly normalCore = new THREE.Color(0.78, 0.9, 1.0);
  private readonly normalEdge = new THREE.Color(0.14, 0.4, 1.0);

  constructor(model: THREE.Object3D, private readonly scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.model = model;
    // 通常の位置で、尾の先と流れる光まで画面に入る大きさと位置。
    this.model.scale.setScalar(0.5);
    this.model.position.z = 1.0;
    this.root.add(this.model);
    this.root.add(this.engineLight);

    const hullRoot = requireNode(model, 'LastSeed.Root');
    this.hull = applyHullSkin(requireMesh(model, 'LastSeed.Hull'), hullRoot, renderer);
    applyEngineGlow(requireMesh(model, 'LastSeed.Engine'), this.flameUniforms.throttle);

    const wakeMaterial = new THREE.ShaderMaterial({
      vertexShader: WAKE_VERTEX,
      fragmentShader: WAKE_FRAGMENT,
      defines: { WAKE_BRIGHTNESS: WAKE.brightness.toFixed(2) },
      uniforms: this.flameUniforms,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const wake = wakeGeometry(readWakeEdge(hullRoot));
    // 上下にわずかにずらした2枚で、厚みを出す。
    for (const lift of [-0.05, 0.05]) {
      const sheet = new THREE.Mesh(wake, wakeMaterial);
      sheet.position.y = lift;
      sheet.frustumCulled = false;
      hullRoot.add(sheet);
    }
    const engine = requireNode(model, 'LastSeed.Socket.Engine');
    this.engineSockets.push(engine);
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: GLOW_TEXTURE(), color: 0x8fb8ff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
    );
    glow.scale.set(2, 1, 1);
    engine.add(glow);
    this.engineGlows.push(glow);

    this.muzzles = ['MuzzleLeft', 'MuzzleRight', 'MuzzleBow'].map((name) => requireNode(model, `LastSeed.Socket.${name}`));
    this.missilePods = ['PodLeft', 'PodRight'].map((name) => requireNode(model, `LastSeed.Socket.${name}`));
    for (const name of ['TrailLeft', 'TrailRight']) this.trails.push(this.createTrail(requireNode(model, `LastSeed.Socket.${name}`)));
    this.muzzleGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: GLOW_TEXTURE(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
    );
    this.muzzles[2].add(this.muzzleGlow);

    this.shield = new THREE.Mesh(
      new THREE.SphereGeometry(1, 48, 24),
      new THREE.ShaderMaterial({
        vertexShader: SURFACE_VERTEX,
        fragmentShader: SHIELD_FRAGMENT,
        uniforms: this.shieldUniforms,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    // 長い船首まで包むため、中心を前へずらす。
    this.shield.scale.set(2.15, 1.25, 5);
    this.shield.position.set(0, 0, 1.35);
    this.shield.visible = false;
    this.root.add(this.shield);
  }

  private createTrail(socket: THREE.Object3D): Trail {
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(TRAIL_LENGTH * 2 * 3);
    const alphas = new Float32Array(TRAIL_LENGTH * 2);
    for (let index = 0; index < TRAIL_LENGTH; index += 1) {
      const fade = 1 - index / (TRAIL_LENGTH - 1);
      alphas[index * 2] = alphas[index * 2 + 1] = fade * fade;
    }
    const sides = new Float32Array(TRAIL_LENGTH * 2).map((_, index) => (index % 2 === 0 ? -1 : 1));
    const indices: number[] = [];
    for (let index = 0; index < TRAIL_LENGTH - 1; index += 1) {
      const a = index * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geometry.setIndex(indices);
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('alpha', new THREE.BufferAttribute(alphas, 1));
    geometry.setAttribute('side', new THREE.BufferAttribute(sides, 1));
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        vertexShader: /* glsl */ `
          attribute float alpha;
          attribute float side;
          varying float vAlpha;
          varying float vSide;
          void main() {
            vAlpha = alpha;
            vSide = side;
            gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          varying float vAlpha;
          varying float vSide;
          // 縁へ向けて消し、ひもではなく淡い筋に見せる。
          void main() { gl_FragColor = vec4(vec3(0.45, 0.66, 1.0) * vAlpha * 0.13 * pow(max(1.0 - abs(vSide), 0.0), 1.6), 1.0); }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    const start = socket.getWorldPosition(new THREE.Vector3());
    return { socket, mesh, points: Array.from({ length: TRAIL_LENGTH }, () => start.clone()) };
  }

  resetTrails(): void {
    this.root.updateMatrixWorld(true);
    for (const trail of this.trails) {
      const start = trail.socket.getWorldPosition(new THREE.Vector3());
      for (const point of trail.points) point.copy(start);
    }
  }

  setShield(active: boolean): void {
    this.shieldTarget = active ? 1 : 0;
  }

  flashShield(): void {
    this.shieldUniforms.hit.value = 1;
    this.shield.visible = true;
  }

  /** 撃った瞬間に、船首へ走る線と弾の出口を光らせる。 */
  showShot(): void {
    this.hull.shot.value = 1;
  }

  /** ぶつかると土に着いたと思い違い、芽吹きかけて内側から紅く透ける。色だけで、性能は変えない。 */
  stir(): void {
    this.hull.heat.value = 1;
  }

  setVisible(visible: boolean): void {
    this.present = visible;
    this.model.visible = visible;
    for (const socket of this.engineSockets) socket.visible = visible;
  }

  update(
    delta: number,
    elapsed: number,
    options: { throttle: number; overdrive: boolean; invulnerable: boolean; pulse: number; weaponColor: number; firing: boolean; worldSpeed: number; camera: THREE.Camera; exhaust: ParticleSystem | null },
  ): void {
    this.flameUniforms.time.value = elapsed;
    const throttle = options.throttle * (options.overdrive ? 1.35 : 1);
    this.flameUniforms.throttle.value = THREE.MathUtils.damp(this.flameUniforms.throttle.value, throttle, 8, delta);
    this.flameUniforms.coreColor.value.lerp(options.overdrive ? this.overdriveCore : this.normalCore, Math.min(1, delta * 6));
    this.flameUniforms.edgeColor.value.lerp(options.overdrive ? this.overdriveEdge : this.normalEdge, Math.min(1, delta * 6));
    const pulse = 1 + Math.sin(elapsed * 38) * 0.06 + Math.sin(elapsed * 23) * 0.05;
    this.flameUniforms.reach.value = WAKE.length * this.flameUniforms.throttle.value * pulse;
    for (const glow of this.engineGlows) {
      glow.material.color.copy(this.flameUniforms.edgeColor.value).lerp(this.flameUniforms.coreColor.value, 0.5);
      glow.material.opacity = 0.2 * this.flameUniforms.throttle.value;
    }
    this.weaponColor.setHex(options.weaponColor);
    this.hull.lineColor.value.lerp(this.weaponColor, Math.min(1, delta * 10));
    this.hull.shot.value = options.firing ? 1 : Math.max(0, this.hull.shot.value - delta * 9);
    this.hull.heat.value = Math.max(0, this.hull.heat.value - delta / HEAT_DURATION);
    const lit = 0.3 + this.hull.shot.value * 0.7 + options.pulse * 0.2;
    this.muzzleGlow.material.color.copy(this.hull.lineColor.value);
    this.muzzleGlow.material.opacity = Math.min(1, lit);
    this.muzzleGlow.scale.setScalar(1.1 + this.hull.shot.value * 1.5);
    this.engineLight.position.set(0, 0.1, -1.8);
    this.engineLight.color.copy(this.flameUniforms.edgeColor.value);
    this.engineLight.intensity = (this.present ? 1.6 : 0) * this.flameUniforms.throttle.value;

    this.model.visible = this.present && (!options.invulnerable || Math.floor(elapsed * 16) % 2 === 0);
    // 船が消えている間は、航跡だけが残らないよう一緒に隠す。
    for (const trail of this.trails) trail.mesh.visible = this.model.visible;

    this.shieldUniforms.time.value = elapsed;
    this.shieldUniforms.hit.value = Math.max(0, this.shieldUniforms.hit.value - delta * 2.5);
    this.shieldUniforms.strength.value = THREE.MathUtils.damp(this.shieldUniforms.strength.value, this.shieldTarget, 6, delta);
    this.shield.visible = this.shieldUniforms.strength.value > 0.01 || this.shieldUniforms.hit.value > 0.01;
    if (this.shield.visible && this.shieldTarget === 0) this.shieldUniforms.strength.value = Math.max(this.shieldUniforms.strength.value, this.shieldUniforms.hit.value);

    this.root.updateMatrixWorld(true);
    if (options.exhaust && this.present) {
      for (const socket of this.engineSockets) {
        socket.getWorldPosition(this.scratch);
        options.exhaust.spawn({
          position: this.scratch.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.15, 0.3)),
          velocity: new THREE.Vector3((Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8, options.worldSpeed * 0.9),
          life: 0.35,
          size: 0.32,
          sizeEnd: 0.05,
          color: this.flameUniforms.edgeColor.value,
          drag: 0.5,
          alpha: 0.5,
        });
      }
    }
    this.updateTrails(delta, options.worldSpeed, options.camera);
  }

  private updateTrails(delta: number, worldSpeed: number, camera: THREE.Camera): void {
    const toCamera = new THREE.Vector3();
    const tangent = new THREE.Vector3();
    const side = new THREE.Vector3();
    for (const trail of this.trails) {
      for (let index = trail.points.length - 1; index > 0; index -= 1) {
        trail.points[index].copy(trail.points[index - 1]);
        trail.points[index].z += worldSpeed * delta;
      }
      trail.socket.getWorldPosition(trail.points[0]);
      const positions = trail.mesh.geometry.attributes.position as THREE.BufferAttribute;
      for (let index = 0; index < trail.points.length; index += 1) {
        const point = trail.points[index];
        const next = trail.points[Math.min(trail.points.length - 1, index + 1)];
        tangent.subVectors(next, point);
        if (tangent.lengthSq() < 1e-6) tangent.set(0, 0, 1);
        toCamera.subVectors(camera.position, point);
        side.crossVectors(tangent, toCamera).normalize().multiplyScalar(0.05 + 0.16 * (index / trail.points.length));
        positions.setXYZ(index * 2, point.x + side.x, point.y + side.y, point.z + side.z);
        positions.setXYZ(index * 2 + 1, point.x - side.x, point.y - side.y, point.z - side.z);
      }
      positions.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const trail of this.trails) trail.mesh.removeFromParent();
  }
}
