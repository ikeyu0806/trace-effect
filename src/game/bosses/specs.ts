export type BossId = 'rings';
/** arcs=縦に飛ぶ輪の欠片、sweep=横に飛ぶ輪の欠片、fan=三つの氷の玉、wall=逃げ場を一つ残した玉の壁、shards=夢の破片を落とす。 */
export type AttackId = 'arcs' | 'sweep' | 'fan' | 'wall' | 'shards';

export interface BossPhaseSpec {
  /** 体力の割合がこれ以下になったら、次の段へ移る。最後の段は0。 */
  until: number;
  /** 何もされなくても開くまでの秒数。 */
  closed: number;
  open: number;
  /** 閉じた輪をゆるめるのに要る、当てた量。 */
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

export const BOSS_RINGS: BossSpec = {
  id: 'rings',
  name: '環の眠り',
  line: '起きなくてすむよう、輪を着込みつづけた眠り',
  hp: 420,
  points: 5000,
  phases: [
    { until: 0.66, closed: 9, open: 6, guard: 52, interval: 2.3, closedAttacks: ['arcs', 'fan', 'arcs'], openAttacks: ['fan'] },
    { until: 0.33, closed: 9, open: 6, guard: 60, interval: 2.1, closedAttacks: ['sweep', 'wall', 'shards', 'sweep'], openAttacks: ['fan', 'wall'] },
    { until: 0, closed: 8, open: 7, guard: 60, interval: 1.8, closedAttacks: ['arcs', 'sweep', 'wall'], openAttacks: ['arcs', 'fan', 'sweep'] },
  ],
};
