import * as THREE from 'three';
import { ITEM_KINDS, type ItemKind } from './config';

const SIZE = 144;

/** 流れてくる立体を1つずつ写し、開始画面の一覧と武器の表示に使う絵にする。 */
export function renderItemIcons(renderer: THREE.WebGLRenderer, items: Record<ItemKind, THREE.Object3D>): Record<ItemKind, string> {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1.5, 1.5, 1.5, -1.5, 0.1, 20);
  camera.position.z = 8;
  const key = new THREE.DirectionalLight(0xffffff, 2.6);
  key.position.set(-3, 5, 6);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8090b0, 1.5), key);
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE, { samples: 4 });
  const pixels = new Uint8Array(SIZE * SIZE * 4);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext('2d');
  const alpha = renderer.getClearAlpha();
  const color = renderer.getClearColor(new THREE.Color());
  renderer.setClearColor(0x000000, 0);
  const icons = {} as Record<ItemKind, string>;
  for (const kind of ITEM_KINDS) {
    const object = items[kind].clone(true);
    scene.add(object);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, pixels);
    object.removeFromParent();
    if (!context) continue;
    const image = context.createImageData(SIZE, SIZE);
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        const from = ((SIZE - 1 - y) * SIZE + x) * 4;
        const to = (y * SIZE + x) * 4;
        for (let channel = 0; channel < 3; channel += 1) image.data[to + channel] = Math.pow(pixels[from + channel] / 255, 1 / 2.2) * 255;
        image.data[to + 3] = pixels[from + 3];
      }
    }
    context.putImageData(image, 0, 0);
    icons[kind] = canvas.toDataURL();
  }
  renderer.setRenderTarget(null);
  renderer.setClearColor(color, alpha);
  target.dispose();
  return icons;
}
