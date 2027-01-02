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
  spawnIntervalStart: 1.25,
  spawnIntervalEnd: 0.62,
  maxHazardsStart: 5,
  maxHazardsEnd: 10,
  lampInterval: 12,
  itemInterval: 8,
  firstItemDelay: 3,
  itemSpawnZ: -110,
  itemSpeed: 24,
  /** 飛来物が、景色の流れに加えて近づいてくる速さ。 */
  hazardApproach: 4,
  boulderInterval: 3.6,
  fieldWidth: 13,
  fieldMinY: -2.5,
  fieldMaxY: 2.7,
  keyboardMoveSpeed: 10,
  keyboardMoveSpeedY: 7.5,
  shipHitRadius: 0.95,
  itemMagnetRadius: 6,
  itemPickupRadius: 1.9,
  /** 壁、柱、漂う氷に当たったときに減る残機。0なら押し戻されるだけで、1なら被弾と同じになる。 */
  wallDamage: 0,
  /** 船の中心と壁の間に空けておく距離。 */
  wallMargin: 0.8,
  /** 当たって押し戻される速さと、操作が効きにくい秒数。 */
  bumpSpeed: 15,
  bumpTime: 0.3,
} as const;

/** 流星群、衛星、彗星の尾、重力波、星座。どれも相手を自動で狙い、違うのは届き方と当たり方。 */
export type WeaponId = 'meteor' | 'satellite' | 'comet' | 'gravity' | 'constellation';
/** 大気の膜（1回守る）、明けの明星（残機）、超新星（一掃）、スイングバイ（連射）。 */
export type SupportItemId = 'film' | 'morningStar' | 'supernova' | 'swingby';
export type ItemKind = WeaponId | SupportItemId;

export const WEAPON_IDS: readonly WeaponId[] = ['meteor', 'satellite', 'comet', 'gravity', 'constellation'];
export const ITEM_KINDS: readonly ItemKind[] = [...WEAPON_IDS, 'film', 'morningStar', 'supernova', 'swingby'];

export interface ItemPresentation {
  name: string;
  /** 名前を知らなくても分かる、効き目の言葉。 */
  effect: string;
  color: number;
}

export const ITEM_PRESENTATION: Record<ItemKind, ItemPresentation> = {
  meteor: { name: '流星群', effect: '近くで散らす', color: 0xffd25a },
  satellite: { name: '衛星', effect: '別々に追う', color: 0x62e6a8 },
  comet: { name: '彗星の尾', effect: '遠くまで貫く', color: 0x6fd0ff },
  gravity: { name: '重力波', effect: '当たると広がる', color: 0x8f8cff },
  constellation: { name: '星座', effect: '次々つながる', color: 0xfff2d8 },
  film: { name: '大気の膜', effect: '1回守る', color: 0x58b8ff },
  morningStar: { name: '明けの明星', effect: '残機＋1', color: 0xffa06a },
  supernova: { name: '超新星', effect: '一掃', color: 0xff6fa8 },
  swingby: { name: 'スイングバイ', effect: '連射', color: 0x7af0f0 },
};

/**
 * 惑星からこぼれた夢のかけら。見ていた物の形をしている。
 * shardは破片、windowは明かりのついた窓、umbrellaは回る傘、stairsは輪になった階段、lampは消し忘れた街灯。
 */
export type HazardKind = 'shard' | 'window' | 'umbrella' | 'stairs' | 'lamp';

export interface HazardStats {
  hp: number;
  radius: number;
  points: number;
}

export const HAZARD_STATS: Record<HazardKind, HazardStats> = {
  shard: { hp: 2, radius: 0.95, points: 100 },
  window: { hp: 6, radius: 1.7, points: 250 },
  umbrella: { hp: 4, radius: 1.6, points: 200 },
  stairs: { hp: 14, radius: 2.5, points: 500 },
  lamp: { hp: 8, radius: 1.7, points: 500 },
};
