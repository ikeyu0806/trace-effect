import type { BossId } from './bosses/specs';
import type { JourneyId } from './journey';

/** 庭師が一度は「ここにしよう」と決めた5つの場所。 */
export interface StageSpec {
  id: JourneyId;
  name: string;
  /** 道中の長さ（秒）。128BPMの30小節にあたる。 */
  duration: number;
  /** 飛来物を止めて景色を見せる間。道中の先頭からの秒。 */
  vista: readonly [number, number];
  /** その場所に仮に置かれたもの。 */
  boss: BossId;
}

const ROUTE = 56.25;
/** 曲のbreak（17〜20小節目）に重ねる。 */
const VISTA = [30, 37.5] as const;

export const STAGES: readonly StageSpec[] = [
  { id: 'leaf', name: '外の葉', duration: ROUTE, vista: VISTA, boss: 'wrap' },
  { id: 'dew', name: '露のくぼみ', duration: ROUTE, vista: VISTA, boss: 'pads' },
  { id: 'pods', name: '乾いた莢', duration: ROUTE, vista: VISTA, boss: 'cage' },
  { id: 'pollen', name: '金の粉', duration: ROUTE, vista: VISTA, boss: 'trellis' },
  { id: 'bloom', name: '花の中', duration: ROUTE, vista: VISTA, boss: 'notyet' },
];

/** いま戦えるボス。まだいないステージは、道中の終わりで次へ移る。 */
export const PLAYABLE_BOSSES: readonly BossId[] = ['wrap'];

export function stageAt(index: number): StageSpec {
  return STAGES[Math.min(STAGES.length - 1, Math.max(0, index))];
}

export function hasBoss(index: number): boolean {
  return PLAYABLE_BOSSES.includes(stageAt(index).boss);
}

export function isLastStage(index: number): boolean {
  return index >= STAGES.length - 1;
}

/** 道中の進みと、いまのステージから決まる激しさ（0〜1）。ボス戦では道中の終わりの値を使う。 */
export function stageIntensity(index: number, elapsed: number): number {
  const progress = Math.min(1, Math.max(0, elapsed / stageAt(index).duration));
  return Math.min(1, (index / (STAGES.length - 1)) * 0.62 + progress * 0.38);
}

export function inVista(index: number, elapsed: number): boolean {
  const [from, to] = stageAt(index).vista;
  return elapsed >= from && elapsed < to;
}
