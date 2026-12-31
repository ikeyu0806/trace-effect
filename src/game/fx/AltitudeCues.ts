import * as THREE from 'three';
import type { JourneyLook } from '../journey';
import { GLOW_TEXTURE } from '../PlayerShip';
import { NOISE_GLSL } from '../render/glsl';

export const PLANE_Y = -5.6;
const SHADOW_POOL = 20;
const RUNNER_COUNT = 14;

export interface AltitudeBody {
  position: THREE.Vector3;
  radius: number;
}

const PLANE_VERTEX = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorld = worldPosition.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const PLANE_FRAGMENT = /* glsl */ `
uniform float time;
uniform vec3 tint;
uniform float opacity;
varying vec3 vWorld;
${NOISE_GLSL}

void main() {
  float radial = length(vWorld.xz);
  float ring = fract(radial * 0.012 - time * 0.03);
  float gaps = smoothstep(0.08, 0.0, abs(ring - 0.5) - 0.16);
  float ice = pow(fbm(vec3(vWorld.xz * 0.05, time * 0.06), 3), 1.6);
  // 炉の脈で震える鋳物砂が、節へ集まってできる模様（クラドニ図形）。砂は後ろへ流れ、形は拍より遅く移る。
  vec2 plate = vec2(vWorld.x, vWorld.z - time * 14.0) * 0.105;
  // 二つの振動の混ざり方。0へ近づけると節がただの格子になるので、下限を残す。
  float mode = 0.86 + 0.3 * sin(time * 0.3);
  float standing = cos(plate.x * 2.0) * cos(plate.y * 3.0) - mode * cos(plate.x * 3.0) * cos(plate.y * 2.0);
  float sand = smoothstep(0.16, 0.0, abs(standing));
  float fadeZ = smoothstep(6.0, -40.0, vWorld.z) * smoothstep(-200.0, -80.0, vWorld.z);
  float fadeX = smoothstep(52.0, 14.0, abs(vWorld.x));
  float dust = ice * 0.85 + gaps * 0.7 + sand * 0.95;
  float alpha = opacity * dust * fadeZ * fadeX * smoothstep(95.0, 28.0, radial);
  vec3 color = tint * (0.25 + ice * 1.1 + gaps * 0.65 + sand * 0.55);
  gl_FragColor = vec4(color, alpha);
}
`;

/**
 * プレイ空間の「床」。Cassiniが環の上を飛ぶ映像やプラネタリウムの黄道面のように、
 * 鋳物砂の平面と接触影で高さ（Y）を読ませる。砂には、湯を流した溝が進む向きに並ぶ。
 * 飛来物は回る塊、溝は寝たまま動かない長い線なので、当たらない景色だと形で分かる。
 */
export class AltitudeCues {
  readonly group = new THREE.Group();
  private readonly planeMaterial: THREE.ShaderMaterial;
  private readonly shadows: THREE.Sprite[] = [];
  private readonly runners: THREE.Mesh[] = [];

  constructor(scene: THREE.Scene) {
    this.planeMaterial = new THREE.ShaderMaterial({
      vertexShader: PLANE_VERTEX,
      fragmentShader: PLANE_FRAGMENT,
      uniforms: {
        time: { value: 0 },
        tint: { value: new THREE.Color(0xd4b07a) },
        opacity: { value: 0.5 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(120, 280, 1, 1), this.planeMaterial);
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(0, PLANE_Y, -90);
    plane.renderOrder = -20;
    this.group.add(plane);

    const shadowMap = GLOW_TEXTURE();
    for (let index = 0; index < SHADOW_POOL; index += 1) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: shadowMap,
          color: 0x04060c,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.MultiplyBlending,
          premultipliedAlpha: true,
          fog: true,
        }),
      );
      sprite.center.set(0.5, 0.5);
      sprite.visible = false;
      this.shadows.push(sprite);
      this.group.add(sprite);
    }
    this.createRunners();
    scene.add(this.group);
  }

  /** 湯を流した溝の跡。砂の面に描くだけの細長い板で、影のように薄く、両端は砂へ消える。 */
  private createRunners(): void {
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.rotateX(-Math.PI / 2);
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying float vDepth;
        void main() {
          vUv = uv;
          vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
          vDepth = -viewPosition.z;
          gl_Position = projectionMatrix * viewPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying float vDepth;
        void main() {
          float across = abs(vUv.x - 0.5) * 2.0;
          float ends = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.75, vUv.y);
          float groove = 1.0 - smoothstep(0.35, 0.62, across);
          float bank = smoothstep(0.5, 0.72, across) * (1.0 - smoothstep(0.72, 1.0, across));
          // 溝の底に、冷えかけた湯の赤が細く残る。
          float ember = (1.0 - smoothstep(0.0, 0.16, across)) * 0.5;
          vec3 color = vec3(0.012, 0.01, 0.012) * groove + vec3(0.16, 0.13, 0.10) * bank + vec3(0.30, 0.05, 0.012) * ember;
          float alpha = (groove * 0.5 + bank * 0.4) * ends * (1.0 - smoothstep(70.0, 170.0, vDepth));
          gl_FragColor = vec4(color, alpha);
        }
      `,
    });
    for (let index = 0; index < RUNNER_COUNT; index += 1) {
      const runner = new THREE.Mesh(geometry, material);
      this.placeRunner(runner, -10 - Math.random() * 190);
      this.group.add(runner);
      this.runners.push(runner);
    }
  }

  update(delta: number, elapsed: number, worldSpeed: number, look: JourneyLook, bodies: readonly AltitudeBody[]): void {
    this.planeMaterial.uniforms.time.value = elapsed;
    (this.planeMaterial.uniforms.tint.value as THREE.Color).setHex(look.planeTint);
    this.planeMaterial.uniforms.opacity.value = look.planeOpacity;

    let used = 0;
    for (const body of bodies) {
      const sprite = this.shadows[used];
      if (!sprite) break;
      const height = body.position.y - PLANE_Y;
      if (height < 0.2 || height > 14 || body.position.z > 16 || body.position.z < -140) {
        continue;
      }
      const size = body.radius * (1.6 + height * 0.18);
      sprite.visible = true;
      sprite.position.set(body.position.x, PLANE_Y + 0.04, body.position.z);
      sprite.scale.set(size, size * 0.55, 1);
      sprite.material.opacity = THREE.MathUtils.clamp(0.55 / (0.7 + height * 0.22), 0.08, 0.5);
      used += 1;
    }
    for (let index = used; index < this.shadows.length; index += 1) this.shadows[index].visible = false;

    const visibleCount = Math.round(this.runners.length * THREE.MathUtils.clamp(look.sceneryDensity, 0.08, 1));
    for (let index = 0; index < this.runners.length; index += 1) {
      const runner = this.runners[index];
      runner.visible = index < visibleCount;
      if (!runner.visible) continue;
      // 床の砂と同じ速さで流し、地面に付いて見せる。
      runner.position.z += worldSpeed * 0.72 * delta;
      if (runner.position.z > 34) this.placeRunner(runner, -190 - Math.random() * 30);
    }
  }

  private placeRunner(runner: THREE.Mesh, z: number): void {
    const side = (Math.random() < 0.5 ? -1 : 1) * (9 + Math.random() * 19);
    runner.scale.set(1.6 + Math.random() * 1.4, 1, 18 + Math.random() * 26);
    runner.position.set(side, PLANE_Y + 0.03, z);
  }
}
