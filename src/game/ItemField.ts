import * as THREE from 'three';
import { GAME_CONFIG, ITEM_KINDS, ITEM_PRESENTATION, type ItemKind } from './config';
import { GLOW_TEXTURE } from './PlayerShip';

export interface ItemPickup {
  kind: ItemKind;
  /** まっすぐな通路の中の位置。画面の中の位置は、曲がりを足して決める。 */
  lane: THREE.Vector3;
  object: THREE.Object3D;
  emblem: THREE.Object3D;
  ring: THREE.Object3D;
  velocity: THREE.Vector3;
  age: number;
  tag: HTMLElement;
}

const EMBLEM_SCALE = 1.36;
/** アイテムを包む円盤。中は形が読めるよう暗い宇宙の色に沈め、縁だけに効果の色を通す。 */
const discMaterial = (color: THREE.Color): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    uniforms: { tint: { value: color } },
    vertexShader: 'varying vec2 vPlace; varying float vFar; void main() { vPlace = position.xy / 2.1; vFar = -(modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).z; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform vec3 tint;
      varying vec2 vPlace;
      varying float vFar;
      void main() {
        float r = length(vPlace);
        float rim = smoothstep(0.62, 0.97, r);
        vec3 film = 0.6 + 0.4 * cos(6.28318 * (r * 1.4 + vPlace.y * 0.5 + vec3(0.0, 0.33, 0.62)));
        float shine = smoothstep(0.22, 0.0, length((vPlace - vec2(-0.48, 0.56)) * vec2(1.0, 1.5)));
        vec3 color = mix(vec3(0.004, 0.02, 0.05), mix(film, tint, 0.55) * 1.15, rim * rim) + vec3(0.9) * shine;
        // 外縁の白い線は、弾の光と重なっても「取る物」と分かるための印。
        float line = smoothstep(0.885, 0.91, r);
        color = mix(color, vec3(1.25, 1.2, 1.05), line);
        // 遠くでは光のにじみだけが残って白い玉に見えるので、暗くして形を残す。
        color *= mix(1.0, 0.42, smoothstep(30.0, 90.0, vFar));
        gl_FragColor = vec4(color, max(max(mix(0.88, 0.96, rim), shine), line) * smoothstep(1.0, 0.965, r));
      }`,
    transparent: true,
    depthWrite: false,
  });

/**
 * 流れてくる取得アイテム。宇宙の現象の形を正面に向け、
 * 白い輪と、回る粒と、名前タグで、夢のかけらや氷と一目で区別できるようにする。
 */
export class ItemField {
  readonly items: ItemPickup[] = [];
  private readonly projected = new THREE.Vector3();
  private readonly projectedEdge = new THREE.Vector3();
  private readonly beadGeometry = new THREE.SphereGeometry(0.17, 12, 8);
  private readonly backingGeometry = new THREE.CircleGeometry(2.1, 40);
  /** 材質は種類ごとに作り置く。取るたびに作り直すと、描画の準備で画面が止まる。 */
  private readonly discs = {} as Record<ItemKind, THREE.ShaderMaterial>;
  private readonly beads = {} as Record<ItemKind, THREE.MeshBasicMaterial>;
  private readonly halos = {} as Record<ItemKind, THREE.SpriteMaterial>;

  constructor(
    private readonly templates: Record<ItemKind, THREE.Object3D>,
    private readonly scene: THREE.Scene,
    private readonly tagLayer: HTMLElement,
    private readonly bendAt: (z: number, out: THREE.Vector3) => THREE.Vector3,
  ) {
    for (const kind of ITEM_KINDS) {
      const color = new THREE.Color(ITEM_PRESENTATION[kind].color);
      this.discs[kind] = discMaterial(color);
      this.beads[kind] = new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(1.2), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
      this.halos[kind] = new THREE.SpriteMaterial({ map: GLOW_TEXTURE(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.1 });
    }
  }

  /** 先に一度描いておく物。 */
  samples(): THREE.Object3D[] {
    return ITEM_KINDS.map((kind) => this.build(kind).object);
  }

  private build(kind: ItemKind): { object: THREE.Group; emblem: THREE.Object3D; ring: THREE.Group } {
    const emblem = this.templates[kind].clone(true);
    emblem.scale.setScalar(EMBLEM_SCALE);
    const ring = new THREE.Group();
    for (let index = 0; index < 3; index += 1) {
      const bead = new THREE.Mesh(this.beadGeometry, this.beads[kind]);
      const angle = (index / 3) * Math.PI * 2;
      bead.position.set(Math.cos(angle) * 2.35, Math.sin(angle) * 2.35, 0);
      ring.add(bead);
    }
    const halo = new THREE.Sprite(this.halos[kind]);
    halo.scale.setScalar(5);
    const backing = new THREE.Mesh(this.backingGeometry, this.discs[kind]);
    backing.position.z = -0.45;
    backing.renderOrder = -1;
    const object = new THREE.Group();
    object.add(backing, halo, emblem, ring);
    return { object, emblem, ring };
  }

  spawn(kind: ItemKind, position: THREE.Vector3, velocity: THREE.Vector3): void {
    const presentation = ITEM_PRESENTATION[kind];
    const { object, emblem, ring } = this.build(kind);
    object.position.copy(position);
    object.scale.setScalar(0.3);
    this.scene.add(object);

    const tag = document.createElement('span');
    tag.className = 'item-tag';
    tag.textContent = presentation.name;
    tag.style.setProperty('--item-color', `#${new THREE.Color(presentation.color).getHexString()}`);
    tag.hidden = true;
    this.tagLayer.append(tag);
    this.items.push({ kind, lane: position.clone(), object, emblem, ring, velocity: velocity.clone(), age: 0, tag });
  }

  /** shipに触れたアイテムを返し、場から取り除く。 */
  update(delta: number, shipPosition: THREE.Vector3, camera: THREE.Camera, width: number, height: number): ItemKind[] {
    const collected: ItemKind[] = [];
    for (let index = this.items.length - 1; index >= 0; index -= 1) {
      const item = this.items[index];
      item.age += delta;
      const offset = this.projected.subVectors(shipPosition, item.lane);
      const distance = offset.length();
      if (distance < GAME_CONFIG.itemMagnetRadius) {
        // 近づくと吸い寄せる。近いほど強く引く。
        const pull = (1 - distance / GAME_CONFIG.itemMagnetRadius) * 70;
        item.velocity.addScaledVector(offset.normalize(), pull * delta);
      }
      item.lane.addScaledVector(item.velocity, delta);
      this.keep(item.lane);
      item.object.position.copy(item.lane).add(this.bendAt(item.lane.z, this.projectedEdge));
      item.object.quaternion.copy(camera.quaternion);
      item.object.scale.setScalar(Math.min(1, 0.3 + item.age * 1.2));
      // 形が読めるよう正面を保ったまま、左右に揺らして立体感を出す。
      item.emblem.rotation.y = Math.sin(item.age * 1.8) * 0.45;
      item.emblem.position.y = Math.sin(item.age * 3) * 0.15;
      item.ring.rotation.z -= delta * 1.6;
      item.ring.scale.setScalar(1 + Math.sin(item.age * 5) * 0.05);
      if (item.lane.distanceTo(shipPosition) < GAME_CONFIG.itemPickupRadius) {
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

  /** 取る物が壁や柱の中を通らないよう、置く側が直す。 */
  keep: (lane: THREE.Vector3) => void = () => undefined;

  private removeAt(index: number): void {
    const [item] = this.items.splice(index, 1);
    if (!item) return;
    item.object.removeFromParent();
    item.tag.remove();
  }

  /** 取ったアイテムの形が、自機の所で開いて消える。 */
  private readonly opened: { object: THREE.Object3D; age: number }[] = [];

  showPickup(kind: ItemKind, position: THREE.Vector3): void {
    const object = this.templates[kind].clone(true);
    object.position.copy(position).add(new THREE.Vector3(0, 1.8, 0.6));
    this.scene.add(object);
    this.opened.push({ object, age: 0 });
  }

  updatePickups(delta: number, shipPosition: THREE.Vector3): void {
    for (let index = this.opened.length - 1; index >= 0; index -= 1) {
      const item = this.opened[index];
      item.age += delta;
      const t = item.age / 0.55;
      item.object.position.lerp(this.projectedEdge.copy(shipPosition).setY(shipPosition.y + 1.8), 0.2);
      // 大きく開いてから、細い光の筋に縮んで消える。
      const grow = 0.5 + 1.1 * (1 - Math.pow(1 - Math.min(1, t * 1.6), 3));
      item.object.scale.set(grow * Math.max(0.001, 1 - Math.max(0, t - 0.55) * 2.2), grow, grow);
      if (t < 1) continue;
      item.object.removeFromParent();
      this.opened.splice(index, 1);
    }
  }

  clear(): void {
    this.updatePickups(10, this.projected);
    while (this.items.length) this.removeAt(this.items.length - 1);
  }
}
