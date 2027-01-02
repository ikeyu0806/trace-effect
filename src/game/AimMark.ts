import * as THREE from 'three';
import type { AimCandidate } from './targeting';

const project = (point: THREE.Vector3, camera: THREE.Camera, width: number, height: number, out: THREE.Vector3): THREE.Vector3 => {
  out.copy(point).project(camera);
  return out.set((out.x * 0.5 + 0.5) * width, (-out.y * 0.5 + 0.5) * height, out.z);
};

/** 自動照準の印。狙っている相手を水色のひし形で囲む。相手がいなければ、弾の飛ぶ先に小さく出す。 */
export class AimMark {
  private readonly at = new THREE.Vector3();
  private readonly edge = new THREE.Vector3();
  private readonly top = new THREE.Vector3();
  private size = 20;
  private id: number | null = null;

  constructor(private readonly element: HTMLElement) {}

  update(target: AimCandidate | null, ahead: THREE.Vector3, camera: THREE.Camera, width: number, height: number, delta: number): void {
    const center = project(target?.position ?? ahead, camera, width, height, this.at);
    this.element.hidden = center.z >= 1;
    if (this.element.hidden) return;
    this.element.dataset.locked = `${target !== null}`;
    let goal = 18;
    if (target) {
      this.top.copy(target.position);
      this.top.y += target.radius;
      goal = THREE.MathUtils.clamp((center.y - project(this.top, camera, width, height, this.edge).y) * 2.1, 26, 150);
      // 新しい相手へは、外から締まるように付く。
      if (target.id !== this.id) this.size = goal * 1.9;
    }
    this.id = target?.id ?? null;
    this.size = THREE.MathUtils.damp(this.size, goal, 14, delta);
    this.element.style.setProperty('--size', `${this.size.toFixed(1)}px`);
    this.element.style.transform = `translate(${center.x.toFixed(1)}px, ${center.y.toFixed(1)}px) translate(-50%, -50%)`;
  }

  hide(): void {
    this.element.hidden = true;
    this.id = null;
  }
}
