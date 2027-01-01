import * as THREE from 'three';
import type { GrooveFrame } from '../audio/beat';
import { BEAMS_PER_RIG, beamPose, LASER_RIGS } from '../clubLights';

/** 飛来物の出現位置（z=-150）より奥に置き、飛来物やアイテムの手前へは光を重ねない。 */
const RIG_DEPTH = -185;
const BEAM_LENGTH = 260;
const BEAM_WIDTH = 9;
/** つぼみの静けさに合わせて弱め、扇の開きも狭める。 */
const GAIN = 0.07;
const SWING = 0.3;

/** 花びらのすき間から差す光。どれも上から水面へ降りる。baseは+Y軸からの回転角。 */
const RIGS: readonly { x: number; y: number; base: number }[] = [
  { x: -128, y: 92, base: Math.PI + 0.42 },
  { x: -62, y: 98, base: Math.PI + 0.2 },
  { x: 12, y: 102, base: Math.PI },
  { x: 92, y: 98, base: Math.PI - 0.2 },
  { x: 150, y: 92, base: Math.PI - 0.42 },
];

/** 自機の真珠の艶に合わせた淡い組。8小節ごとに替える。 */
const PALETTES: readonly (readonly [number, number])[] = [
  [0xd8f4ff, 0xfff0d0],
  [0xcfe0ff, 0xd8fff0],
  [0xf0e4ff, 0xfff4d8],
];

const VERTEX = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying vec2 vScreen;
void main() {
  vUv = uv;
  vColor = instanceColor;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  vScreen = gl_Position.xy / gl_Position.w;
}
`;

const FRAGMENT = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying vec2 vScreen;
void main() {
  float across = abs(vUv.x - 0.5) * 2.0;
  float core = 0.35 * exp(-across * across * 30.0);
  float haze = exp(-across * across * 9.0) * 0.5 * (1.0 - across);
  float along = smoothstep(0.0, 0.02, vUv.y) * pow(1.0 - vUv.y, 1.3);
  // 飛来物が現れて近づく画面中央は暗くし、照準と警告枠を読みやすく保つ。
  float clear = mix(0.3, 1.0, smoothstep(0.15, 0.75, length(vScreen * vec2(1.0, 0.9))));
  gl_FragColor = vec4(vColor * (core + haze) * along * clear, 1.0);
}
`;

export class ClubLasers {
  readonly mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private level = 0;
  private lastBeat = 0;
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3(BEAM_WIDTH, BEAM_LENGTH, 1);
  private readonly axis = new THREE.Vector3(0, 0, 1);
  private readonly color = new THREE.Color();

  constructor() {
    this.mesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0),
      new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
      LASER_RIGS * BEAMS_PER_RIG,
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -60;
    this.apply(0, 0, 0);
  }

  /** motionは動きと明滅の強さ。視差軽減の設定では小さい値が渡る。 */
  update(delta: number, groove: GrooveFrame, depthRatio: number, motion: number): void {
    const target = groove.active ? (0.35 + groove.energy * 0.65) * (0.75 + depthRatio * 0.25) * (motion < 1 ? 0.5 : 1) : 0;
    this.level = THREE.MathUtils.damp(this.level, target, 4, delta);
    if (groove.active) this.lastBeat = groove.beat;
    this.mesh.visible = this.level > 0.01;
    if (this.mesh.visible) this.apply(this.lastBeat, groove.pulse, motion);
  }

  private apply(beat: number, pulse: number, motion: number): void {
    const palette = PALETTES[Math.floor(beat / 32) % PALETTES.length];
    RIGS.forEach((rig, rigIndex) => {
      this.position.set(rig.x, rig.y, RIG_DEPTH);
      for (let beam = 0; beam < BEAMS_PER_RIG; beam += 1) {
        const index = rigIndex * BEAMS_PER_RIG + beam;
        // 視差軽減では拍ごとの動きをやめ、1/8の速さでゆっくり流す。
        const pose = motion < 1 ? beamPose((beat / 8) % 16, pulse * motion, rigIndex, beam) : beamPose(beat, pulse, rigIndex, beam);
        this.rotation.setFromAxisAngle(this.axis, rig.base + pose.angle * SWING);
        this.mesh.setMatrixAt(index, this.matrix.compose(this.position, this.rotation, this.scale));
        this.mesh.setColorAt(index, this.color.setHex(palette[rigIndex % 2]).multiplyScalar(pose.gain * this.level * 1.7 * GAIN));
      }
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}
