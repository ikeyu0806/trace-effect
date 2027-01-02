import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { buildItem } from './itemShapes';
import { ITEM_KINDS, type ItemKind } from './config';

export interface GameAssets {
  ship: THREE.Object3D;
  items: Record<ItemKind, THREE.Object3D>;
}

/** GLTFLoaderはnode名から「.」などを除くため、比較は英数字だけで行う。 */
export function normalizeName(name: string): string {
  return name.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
}

export function requireNode(root: THREE.Object3D, blenderName: string): THREE.Object3D {
  const wanted = normalizeName(blenderName);
  let found: THREE.Object3D | undefined;
  root.traverse((child) => {
    if (!found && normalizeName(child.name) === wanted) found = child;
  });
  if (!found) throw new Error(`model node not found: ${blenderName}`);
  return found;
}

export async function loadGameAssets(onProgress: (ratio: number) => void): Promise<GameAssets> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const ship = (await loader.loadAsync('/models/last_seed_ship.glb', (event) => onProgress(event.total ? Math.min(1, event.loaded / event.total) : 0.5))).scene;
  onProgress(1);
  // 自機のmodelに入っている見本の雫は、使わないので外す。
  requireNode(ship, 'LastSeed.Dewdrop').removeFromParent();
  const items = Object.fromEntries(ITEM_KINDS.map((kind) => [kind, buildItem(kind) as THREE.Object3D])) as Record<ItemKind, THREE.Object3D>;
  return { ship, items };
}
