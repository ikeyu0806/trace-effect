import * as THREE from 'three';
import { boundingRadius, cloneWithMaterials, type GameAssets } from './assets';
import { HAZARD_STATS, type HazardKind } from './config';
import { maxPips, remainingPips } from './integrity';

interface FlashMaterial {
  material: THREE.MeshStandardMaterial;
  baseColor: THREE.Color;
  baseEmissive: THREE.Color;
  baseIntensity: number;
}

export interface Hazard {
  id: number;
  kind: HazardKind;
  object: THREE.Object3D;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  hp: number;
  maxHp: number;
  radius: number;
  flash: number;
  age: number;
  materials: FlashMaterial[];
  pips: THREE.Sprite[];
}

const FLASH_COLOR = new THREE.Color(1.0, 0.8, 0.62);
const PIP_LIVE = new THREE.Color(1.0, 0.94, 0.72);
const PIP_CRITICAL = new THREE.Color(1.0, 0.24, 0.3);
const PIP_GONE = new THREE.Color(0.1, 0.12, 0.18);
/** 傷むほど、乾いて色が抜ける。 */
const DAMAGE_COLOR = new THREE.Color(0xc08a72);

/** 明るい花びらの前でも暗い水の前でも数えられるよう、濃い縁を付けた点。 */
const PIP_TEXTURE = (() => {
  let texture: THREE.Texture | null = null;
  return () => {
    if (texture) return texture;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D canvas is unavailable');
    context.fillStyle = '#04101f';
    context.beginPath();
    context.arc(32, 32, 30, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#fff';
    context.beginPath();
    context.arc(32, 32, 19, 0, Math.PI * 2);
    context.fill();
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  };
})();

/** 庭に残された飛来物（綿毛の種、莢、片莢、巻いた芽、蜜の玉）の生成・移動・被弾発光・破棄を扱う。 */
export class HazardField {
  readonly hazards: Hazard[] = [];
  private nextId = 1;
  private readonly templateRadius = new Map<THREE.Object3D, number>();

  constructor(private readonly assets: GameAssets, private readonly scene: THREE.Scene) {
    for (const template of Object.values(assets.hazards)) {
      this.templateRadius.set(template, boundingRadius(template));
    }
  }

  spawn(kind: HazardKind, position: THREE.Vector3, velocity: THREE.Vector3): Hazard {
    const stats = HAZARD_STATS[kind];
    const template = this.assets.hazards[kind];
    const body = cloneWithMaterials(template);
    // 見た目の最も外側を当たり半径に合わせ、触れて見えたら当たるようにする。
    body.scale.setScalar(stats.radius / (this.templateRadius.get(template) ?? 1));
    if (kind === 'husk') {
      // 巻いた帯が横から見え、閉じた莢と見分けられる向きにする。
      body.rotation.set((Math.random() - 0.5) * 0.9, Math.PI * 0.5 + (Math.random() - 0.5) * 1.1, Math.random() * Math.PI * 2, 'ZXY');
    } else if (kind === 'sprout') {
      // 巻きの形が読めるよう、渦の面を手前へ向ける。
      body.rotation.set((Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.2, Math.random() * Math.PI * 2);
    } else body.rotation.set(Math.random() * Math.PI * 2, Math.random() * Math.PI * 2, Math.random() * Math.PI * 2);
    const object = new THREE.Group();
    object.add(body);
    object.position.copy(position);

    const materials: FlashMaterial[] = [];
    body.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const material = child.material as THREE.MeshStandardMaterial;
      materials.push({
        material,
        baseColor: material.color.clone(),
        baseEmissive: material.emissive.clone(),
        baseIntensity: material.emissiveIntensity,
      });
    });
    const pips = this.createPips(stats.hp, stats.radius);
    for (const pip of pips) object.add(pip);

    const spinScale = kind === 'sprout' ? 0.9 : kind === 'fluff' ? 1.6 : 0.7;
    const hazard: Hazard = {
      id: this.nextId++,
      kind,
      object,
      position: object.position,
      velocity: velocity.clone(),
      spin: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2 * spinScale),
      hp: stats.hp,
      maxHp: stats.hp,
      radius: stats.radius,
      flash: 0,
      age: 0,
      materials,
      pips,
    };
    if (kind === 'sprout') hazard.spin.set(0, 0, Math.sign(hazard.spin.z || 1) * (0.6 + Math.random() * 0.6));
    if (kind === 'husk') hazard.spin.set(0, 0, Math.sign(hazard.spin.z || 1) * (0.5 + Math.random() * 0.6));
    this.scene.add(object);
    this.hazards.push(hazard);
    this.refreshPips(hazard);
    return hazard;
  }

  private createPips(maxHp: number, radius: number): THREE.Sprite[] {
    const count = maxPips(maxHp);
    const pips: THREE.Sprite[] = [];
    const spacing = Math.min(0.38, (radius * 1.7) / Math.max(1, count - 1));
    const y = radius + 0.55;
    const map = PIP_TEXTURE();
    for (let index = 0; index < count; index += 1) {
      const pip = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map,
          color: PIP_LIVE,
          depthWrite: false,
          transparent: true,
          
        }),
      );
      pip.position.set((index - (count - 1) * 0.5) * spacing, y, 0);
      pip.scale.setScalar(0.3);
      pips.push(pip);
    }
    return pips;
  }

  private refreshPips(hazard: Hazard): void {
    const live = remainingPips(hazard.hp);
    const critical = live <= 2 && hazard.maxHp > 2;
    for (let index = 0; index < hazard.pips.length; index += 1) {
      const pip = hazard.pips[index];
      const filled = index < live;
      pip.material.color.copy(filled ? (critical ? PIP_CRITICAL : PIP_LIVE) : PIP_GONE);
      pip.material.opacity = filled ? 1 : 0.3;
    }
  }

  /** 撃破されたらtrue。 */
  damage(hazard: Hazard, amount: number): boolean {
    if (hazard.hp <= 0) return false;
    hazard.hp -= amount;
    hazard.flash = Math.min(1, hazard.flash + 0.6);
    this.refreshPips(hazard);
    return hazard.hp <= 0;
  }

  update(delta: number): void {
    for (const hazard of this.hazards) {
      hazard.age += delta;
      hazard.position.addScaledVector(hazard.velocity, delta);
      const body = hazard.object.children[0];
      body.rotation.x += hazard.spin.x * delta;
      body.rotation.y += hazard.spin.y * delta;
      body.rotation.z += hazard.spin.z * delta;
      // 遠方で急に現れないよう、出現直後は拡大しながらフェードインさせる。
      hazard.object.scale.setScalar(Math.min(1, 0.3 + hazard.age * 1.4));
      hazard.flash = Math.max(0, hazard.flash - delta * 10);
      const broken = 1 - Math.max(0, hazard.hp) / hazard.maxHp;
      for (const entry of hazard.materials) {
        entry.material.color.copy(entry.baseColor).lerp(DAMAGE_COLOR, broken * 0.5);
        entry.material.emissive.copy(entry.baseEmissive).multiplyScalar(entry.baseIntensity).lerp(FLASH_COLOR, Math.max(hazard.flash * 0.35, broken * 0.22));
        entry.material.emissiveIntensity = hazard.flash > 0 ? 1 + hazard.flash * 0.6 : entry.baseIntensity + broken * 0.45;
        if (hazard.flash === 0 && broken === 0) {
          entry.material.emissive.copy(entry.baseEmissive);
          entry.material.emissiveIntensity = entry.baseIntensity;
        }
      }
      const near = THREE.MathUtils.clamp((hazard.position.z + 110) / 90, 0.15, 1);
      for (const pip of hazard.pips) pip.scale.setScalar(0.36 - near * 0.06);
    }
  }

  remove(hazard: Hazard): void {
    const index = this.hazards.indexOf(hazard);
    if (index >= 0) this.hazards.splice(index, 1);
    hazard.object.removeFromParent();
    hazard.object.traverse((child) => {
      if (child instanceof THREE.Mesh || child instanceof THREE.Sprite) {
        (Array.isArray(child.material) ? child.material : [child.material]).forEach((material) => material.dispose());
      }
    });
  }

  clear(): void {
    while (this.hazards.length) this.remove(this.hazards[this.hazards.length - 1]);
  }
}
