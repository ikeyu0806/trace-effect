import * as THREE from 'three';
import { cloneWithMaterials } from './assets';
import { GAME_CONFIG, ITEM_PRESENTATION, type ItemKind } from './config';
import { GLOW_TEXTURE } from './PlayerShip';

export interface ItemPickup {
  kind: ItemKind;
  object: THREE.Object3D;
  emblem: THREE.Object3D;
  ring: THREE.Object3D;
  velocity: THREE.Vector3;
  age: number;
  tag: HTMLElement;
}

const EMBLEM_SCALE = 1.36;
/** アイテムを包む露の玉。中は形が読めるよう暗く沈め、縁だけに真珠の艶と効果の色を通す。 */
const dewMaterial = (color: THREE.Color): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    uniforms: { tint: { value: color } },
    vertexShader: 'varying vec2 vPlace; void main() { vPlace = position.xy / 2.1; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform vec3 tint;
      varying vec2 vPlace;
      void main() {
        float r = length(vPlace);
        float rim = smoothstep(0.62, 0.97, r);
        vec3 film = 0.6 + 0.4 * cos(6.28318 * (r * 1.4 + vPlace.y * 0.5 + vec3(0.0, 0.33, 0.62)));
        float shine = smoothstep(0.22, 0.0, length((vPlace - vec2(-0.48, 0.56)) * vec2(1.0, 1.5)));
        vec3 color = mix(vec3(0.004, 0.02, 0.05), mix(film, tint, 0.55) * 1.15, rim * rim) + vec3(0.9) * shine;
        // 外縁の白い線は、弾の光と重なっても「取る物」と分かるための印。
        float line = smoothstep(0.885, 0.91, r);
        color = mix(color, vec3(1.25, 1.2, 1.05), line);
        gl_FragColor = vec4(color, max(max(mix(0.88, 0.96, rim), shine), line) * smoothstep(1.0, 0.965, r));
      }`,
    transparent: true,
    depthWrite: false,
  });

/**
 * 単体で流れてくる取得アイテム。まく日のための支度の形を正面に向け、
 * 露の玉と、回る雫と、名前タグで、莢や巻いた芽と一目で区別できるようにする。
 */
export class ItemField {
  readonly items: ItemPickup[] = [];
  private readonly projected = new THREE.Vector3();
  private readonly projectedEdge = new THREE.Vector3();
  private readonly beadGeometry = new THREE.SphereGeometry(0.17, 12, 8);
  private readonly backingGeometry = new THREE.CircleGeometry(2.1, 40);

  constructor(
    private readonly templates: Record<ItemKind, THREE.Object3D>,
    private readonly scene: THREE.Scene,
    private readonly tagLayer: HTMLElement,
  ) {}

  spawn(kind: ItemKind, position: THREE.Vector3, velocity: THREE.Vector3): void {
    const presentation = ITEM_PRESENTATION[kind];
    const color = new THREE.Color(presentation.color);
    const emblem = cloneWithMaterials(this.templates[kind]);
    emblem.scale.setScalar(EMBLEM_SCALE);
    const ringMaterial = new THREE.MeshBasicMaterial({
      color: color.clone().multiplyScalar(1.2),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Group();
    for (let index = 0; index < 3; index += 1) {
      const bead = new THREE.Mesh(this.beadGeometry, ringMaterial);
      const angle = (index / 3) * Math.PI * 2;
      bead.position.set(Math.cos(angle) * 2.35, Math.sin(angle) * 2.35, 0);
      ring.add(bead);
    }

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: GLOW_TEXTURE(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.22 }),
    );
    halo.scale.setScalar(5);
    const backing = new THREE.Mesh(this.backingGeometry, dewMaterial(color));
    backing.position.z = -0.45;
    backing.renderOrder = -1;
    const object = new THREE.Group();
    object.add(backing, halo, emblem, ring);
    object.position.copy(position);
    object.scale.setScalar(0.3);
    this.scene.add(object);

    const tag = document.createElement('span');
    tag.className = 'item-tag';
    tag.textContent = presentation.name;
    tag.style.setProperty('--item-color', `#${color.getHexString()}`);
    tag.hidden = true;
    this.tagLayer.append(tag);
    this.items.push({ kind, object, emblem, ring, velocity: velocity.clone(), age: 0, tag });
  }

  /** shipに触れたアイテムを返し、場から取り除く。 */
  update(delta: number, shipPosition: THREE.Vector3, camera: THREE.Camera, width: number, height: number): ItemKind[] {
    const collected: ItemKind[] = [];
    for (let index = this.items.length - 1; index >= 0; index -= 1) {
      const item = this.items[index];
      item.age += delta;
      const offset = this.projected.subVectors(shipPosition, item.object.position);
      const distance = offset.length();
      if (distance < GAME_CONFIG.itemMagnetRadius) {
        // 近づくと吸い寄せる。近いほど強く引く。
        const pull = (1 - distance / GAME_CONFIG.itemMagnetRadius) * 70;
        item.velocity.addScaledVector(offset.normalize(), pull * delta);
      }
      item.object.position.addScaledVector(item.velocity, delta);
      item.object.scale.setScalar(Math.min(1, 0.3 + item.age * 1.2));
      // 形が読めるよう正面を保ったまま、左右に揺らして立体感を出す。
      item.emblem.rotation.y = Math.sin(item.age * 1.8) * 0.45;
      item.emblem.position.y = Math.sin(item.age * 3) * 0.15;
      item.ring.rotation.z -= delta * 1.6;
      item.ring.scale.setScalar(1 + Math.sin(item.age * 5) * 0.05);
      if (item.object.position.distanceTo(shipPosition) < GAME_CONFIG.itemPickupRadius) {
        collected.push(item.kind);
        this.removeAt(index);
        continue;
      }
      if (item.object.position.z > 14) {
        this.removeAt(index);
        continue;
      }
      this.projected.copy(item.object.position).project(camera);
      const visible = this.projected.z < 1;
      item.tag.hidden = !visible;
      if (visible) {
        const x = (this.projected.x * 0.5 + 0.5) * width;
        const y = (-this.projected.y * 0.5 + 0.5) * height;
        this.projectedEdge.copy(item.object.position).y -= 2.1 * item.object.scale.y;
        this.projectedEdge.project(camera);
        const gap = Math.max(14, (this.projected.y - this.projectedEdge.y) * 0.5 * height + 10);
        item.tag.style.transform = `translate(${x.toFixed(1)}px, ${(y + gap).toFixed(1)}px) translate(-50%, -50%)`;
      }
    }
    return collected;
  }

  private removeAt(index: number): void {
    const [item] = this.items.splice(index, 1);
    if (!item) return;
    item.object.removeFromParent();
    item.tag.remove();
    const materials = new Set<THREE.Material>();
    item.object.traverse((child) => {
      if (child instanceof THREE.Mesh || child instanceof THREE.Sprite) {
        (Array.isArray(child.material) ? child.material : [child.material]).forEach((material) => materials.add(material));
      }
    });
    materials.forEach((material) => material.dispose());
  }

  /** 取ったアイテムの形が、自機の所で大きく開いて消える。 */
  private readonly opened: { object: THREE.Object3D; materials: THREE.Material[]; age: number }[] = [];

  showPickup(kind: ItemKind, position: THREE.Vector3): void {
    const object = cloneWithMaterials(this.templates[kind]);
    object.position.copy(position).add(new THREE.Vector3(0, 0.4, 0.6));
    const materials: THREE.Material[] = [];
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const material = child.material as THREE.MeshStandardMaterial;
      material.transparent = true;
      material.depthWrite = false;
      materials.push(material);
    });
    this.scene.add(object);
    this.opened.push({ object, materials, age: 0 });
  }

  updatePickups(delta: number, shipPosition: THREE.Vector3): void {
    for (let index = this.opened.length - 1; index >= 0; index -= 1) {
      const item = this.opened[index];
      item.age += delta;
      const t = item.age / 0.55;
      item.object.position.lerp(shipPosition, 0.2);
      item.object.scale.setScalar(0.5 + 2.3 * (1 - Math.pow(1 - Math.min(1, t), 3)));
      for (const material of item.materials) material.opacity = Math.max(0, 0.85 * (1 - t));
      if (t < 1) continue;
      item.object.removeFromParent();
      for (const material of item.materials) material.dispose();
      this.opened.splice(index, 1);
    }
  }

  clear(): void {
    this.updatePickups(10, this.projected);
    while (this.items.length) this.removeAt(this.items.length - 1);
  }
}
