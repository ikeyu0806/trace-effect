export type BossId = 'wrap' | 'pads' | 'cage' | 'trellis' | 'notyet';
/** bracts=縦の葉、sweep=横の葉、fan=三つの実、wall=逃げ場を一つ残した実の壁、fluff=綿毛を落とす。 */
export type AttackId = 'bracts' | 'sweep' | 'fan' | 'wall' | 'fluff';

export interface BossPhaseSpec {
  /** 体力の割合がこれ以下になったら、次の段へ移る。最後の段は0。 */
  until: number;
  /** 何もされなくても開くまでの秒数。 */
  closed: number;
  open: number;
  /** 閉じた殻をゆるめるのに要る、当てた量。 */
  guard: number;
  interval: number;
  closedAttacks: readonly AttackId[];
  openAttacks: readonly AttackId[];
}

export interface BossSpec {
  id: BossId;
  name: string;
  /** 登場のときに出す一行。 */
  line: string;
  hp: number;
  points: number;
  phases: readonly BossPhaseSpec[];
}

export const BOSS_WRAP: BossSpec = {
  id: 'wrap',
  name: 'つつみ',
  line: 'まだ早い、と葉を足されつづけたつぼみ',
  hp: 390,
  points: 5000,
  phases: [
    { until: 0.66, closed: 9, open: 6.5, guard: 48, interval: 2.3, closedAttacks: ['bracts', 'fan', 'bracts'], openAttacks: ['fan'] },
    { until: 0.33, closed: 9, open: 6.5, guard: 56, interval: 2.2, closedAttacks: ['sweep', 'wall', 'fluff', 'sweep'], openAttacks: ['fan', 'wall'] },
    { until: 0, closed: 8, open: 8, guard: 56, interval: 1.9, closedAttacks: ['bracts', 'sweep', 'wall'], openAttacks: ['bracts', 'fan', 'sweep'] },
  ],
};
