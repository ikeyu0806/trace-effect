export const GAME_CONFIG = {
  startLives: 3,
  maxLives: 5,
  maxDepth: 4,
  maxNovaStock: 3,
  maxWeaponLevel: 3,
  hitStopDuration: 0.04,
  invulnerableAfterHit: 2.4,
  invulnerableAfterShieldBreak: 1,
  invulnerableAfterNova: 1.5,
  overdriveDuration: 8,
  lifeBonus: 3000,
  /** ボス戦でアイテムが流れる間隔。途切れると詰まるので、道中より確かに出す。 */
  bossItemInterval: 8,
  comboWindow: 2,
  comboStep: 5,
  maxComboMultiplier: 4,
  extendScores: [20000, 50000],
  extendEvery: 50000,
  spawnZ: -150,
  spawnIntervalStart: 1.1,
  spawnIntervalEnd: 0.5,
  maxHazardsStart: 4,
  maxHazardsEnd: 9,
  nectarInterval: 11,
  itemInterval: 6.5,
  firstItemDelay: 3,
  itemSpawnZ: -120,
  itemSpeedRatio: 0.7,
  hazardSpeedStart: 30,
  hazardSpeedEnd: 42,
  projectileSpeed: 78,
  fieldWidth: 13,
  fieldMinY: -2.5,
  fieldMaxY: 2.7,
  keyboardMoveSpeed: 10,
  keyboardMoveSpeedY: 7.5,
  shipHitRadius: 0.95,
  itemMagnetRadius: 6,
  itemPickupRadius: 1.9,
} as const;

/** 花粉、つる、日ざし、波紋、根。まく日のために用意され、使われなかった支度。 */
export type WeaponId = 'pollen' | 'vine' | 'sun' | 'ripple' | 'root';
/** 種の皮（1回守る）、球根（残機）、開花（一掃）、朝つゆ（連射）。 */
export type SupportItemId = 'skin' | 'bulb' | 'bloom' | 'dew';
export type ItemKind = WeaponId | SupportItemId;

export const WEAPON_IDS: readonly WeaponId[] = ['pollen', 'vine', 'sun', 'ripple', 'root'];
export const ITEM_KINDS: readonly ItemKind[] = [...WEAPON_IDS, 'skin', 'bulb', 'bloom', 'dew'];

export interface ItemPresentation {
  name: string;
  /** 名前を知らなくても分かる、効き目の言葉。 */
  effect: string;
  color: number;
}

export const ITEM_PRESENTATION: Record<ItemKind, ItemPresentation> = {
  pollen: { name: '花粉', effect: '広がる', color: 0xffc93c },
  vine: { name: 'つる', effect: '追いかける', color: 0x4be07a },
  sun: { name: '日ざし', effect: '貫く', color: 0xff8a5c },
  ripple: { name: '波紋', effect: '広くさらう', color: 0x4fa8ff },
  root: { name: '根', effect: 'つながる', color: 0xfff0d4 },
  skin: { name: '種の皮', effect: '1回守る', color: 0xb4b8ff },
  bulb: { name: '球根', effect: '残機＋1', color: 0xd2ff78 },
  bloom: { name: '開花', effect: '一掃', color: 0xff5f96 },
  dew: { name: '朝つゆ', effect: '連射', color: 0x6ff2ea },
};

/**
 * まかれなかった庭に残されたもの。土の代わりを求めて、ただ一つの固い物である自機へ寄ってくる。
 * fluffは綿毛の種、podは閉じた莢、huskは割れた片莢、sproutは土のないまま巻いた芽、nectarは固まった蜜の玉。
 */
export type HazardKind = 'fluff' | 'husk' | 'pod' | 'nectar' | 'sprout';

export interface HazardStats {
  hp: number;
  radius: number;
  points: number;
}

export const HAZARD_STATS: Record<HazardKind, HazardStats> = {
  fluff: { hp: 2, radius: 1.05, points: 100 },
  husk: { hp: 4, radius: 1.65, points: 200 },
  pod: { hp: 9, radius: 2.6, points: 400 },
  nectar: { hp: 6, radius: 1.6, points: 500 },
  sprout: { hp: 5, radius: 1.7, points: 300 },
};
