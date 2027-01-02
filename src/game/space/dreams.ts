import * as THREE from 'three';
import type { HazardKind } from '../config';
import { joined, matter, rock, tinted, type Air } from './matter';

/** 夢のかけらの色。自機と弾の青白、当たる氷の白い縁と分けるため、黒い紫に紅紫の縁だけを光らせる。 */
const BODY = new THREE.Color(0x1b0a33);
const FACE = new THREE.Color(0x3a1560);
const EDGE = new THREE.Color(0xff3d9a).multiplyScalar(1.7);
const AMBER = new THREE.Color(1.9, 1.05, 0.34);
const LIT = new THREE.Color(1.5, 0.62, 1.15);

const TAU = Math.PI * 2;
const slab = (w: number, h: number, d: number, place: (g: THREE.BufferGeometry) => void): THREE.BufferGeometry => {
  const geometry = new THREE.BoxGeometry(w, h, d);
  place(geometry);
  return geometry;
};

/** 上りきれずに、自分へつながって輪になった階段。 */
const stairs = (): THREE.BufferGeometry[] =>
  Array.from({ length: 18 }, (_, index) => slab(0.5, 0.28, 1.15, (g) => g.rotateZ(-0.34).translate(1.45, 0, 0).rotateZ((index / 18) * TAU)));

/** 一枚だけ、まだ明かりの残る窓。 */
const pane = (): THREE.BufferGeometry[] => {
  const bar = (w: number, h: number, x: number, y: number) => slab(w, h, 0.34, (g) => g.translate(x, y, 0));
  return [bar(0.2, 2.5, -0.85, 0), bar(0.2, 2.5, 0.85, 0), bar(1.9, 0.2, 0, 1.25), bar(1.9, 0.2, 0, -1.25), bar(0.12, 2.4, 0, 0), bar(1.7, 0.12, 0, 0.1)];
};

/** 開いたまま回る傘。 */
const umbrella = (): THREE.BufferGeometry[] => {
  const top = new THREE.ConeGeometry(1.5, 0.75, 8, 1, true).translate(0, 0.75, 0);
  const stick = slab(0.12, 2.2, 0.12, (g) => g.translate(0, -0.2, 0));
  const hook = new THREE.TorusGeometry(0.26, 0.07, 5, 10, Math.PI).rotateZ(Math.PI).translate(0.26, -1.3, 0);
  return [top, stick, hook];
};

/** 消し忘れた街灯。 */
const lamp = (): THREE.BufferGeometry[] => [
  slab(0.16, 2.2, 0.16, (g) => g.translate(0, -0.55, 0)),
  slab(0.7, 0.16, 0.7, (g) => g.translate(0, -1.62, 0)),
  slab(0.9, 0.12, 0.9, (g) => g.translate(0, 0.5, 0)),
  new THREE.ConeGeometry(0.78, 0.45, 4).rotateY(Math.PI / 4).translate(0, 1.55, 0),
  ...[[-0.36, -0.36], [0.36, -0.36], [-0.36, 0.36], [0.36, 0.36]].map(([x, z]) => slab(0.09, 0.8, 0.09, (g) => g.translate(x, 0.92, z))),
];

export interface DreamTemplate {
  body: THREE.BufferGeometry;
  edges: THREE.BufferGeometry;
  edge: THREE.Color;
  /** 明かりの残る所。 */
  glass: { geometry: THREE.BufferGeometry; color: THREE.Color } | null;
}

/** 見た目の最も外側を半径1にそろえる。 */
function template(parts: THREE.BufferGeometry[], edge: THREE.Color, glass: DreamTemplate['glass'] = null): DreamTemplate {
  const body = joined(parts.map((part) => tinted(part, (_, n) => [Math.abs(n.x) > 0.5 ? FACE : BODY, Math.abs(n.x) > 0.5 ? 0.5 : 0.25])));
  body.computeBoundingBox();
  const center = (body.boundingBox as THREE.Box3).getCenter(new THREE.Vector3());
  body.translate(-center.x, -center.y, -center.z);
  const { position } = body.attributes;
  let reach = 0;
  for (let index = 0; index < position.count; index += 1) reach = Math.max(reach, Math.hypot(position.getX(index), position.getY(index), position.getZ(index)));
  const scale = 1 / reach;
  body.scale(scale, scale, scale);
  glass?.geometry.translate(-center.x, -center.y, -center.z).scale(scale, scale, scale);
  return { body, edges: new THREE.EdgesGeometry(body, 30), edge, glass };
}

export type DreamTemplates = Record<HazardKind, DreamTemplate>;

export function dreamTemplates(): DreamTemplates {
  return {
    shard: template([rock(5, 0, 0.9).scale(0.55, 0.9, 0.5)], EDGE),
    window: template(pane(), EDGE, { geometry: new THREE.PlaneGeometry(0.72, 1.02).translate(0.44, -0.55, 0), color: LIT }),
    umbrella: template(umbrella(), EDGE),
    stairs: template(stairs(), EDGE),
    lamp: template(lamp(), AMBER, { geometry: new THREE.BoxGeometry(0.56, 0.7, 0.56).translate(0, 0.92, 0), color: new THREE.Color(2.2, 1.35, 0.5) }),
  };
}

export interface Dream {
  object: THREE.Group;
  /** 当たった光り方。0〜1。 */
  hurt: { value: number };
  edge: THREE.LineBasicMaterial;
}

/** かけら1個。形は使い回し、光り方だけを1個ずつ持つ。 */
export function dream(air: Air, { body, edges, edge, glass }: DreamTemplate): Dream {
  const object = new THREE.Group();
  const hurt = { value: 0 };
  const material = matter(air, { flat: true, rim: 0, gloss: 0, film: 0.3, level: true }, hurt);
  // 縁の線が面に沈んで途切れないよう、面をわずかに奥へ置く。
  Object.assign(material, { polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 2 });
  const line = new THREE.LineBasicMaterial({ color: edge });
  object.add(new THREE.Mesh(body, material), new THREE.LineSegments(edges, line));
  if (glass) object.add(new THREE.Mesh(glass.geometry, new THREE.MeshBasicMaterial({ color: glass.color, side: THREE.DoubleSide })));
  return { object, hurt, edge: line };
}
