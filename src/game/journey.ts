/**
 * 90秒の飛行を、色と光が変わる区間へ分ける。
 * 閉じた外の葉から、露のくぼみ、乾いた莢の吹きだまり、花粉の靄を抜け、つぼみの先の光へ近づく。
 */
export type JourneyId = 'leaf' | 'dew' | 'pods' | 'pollen' | 'bloom';

export interface JourneyLook {
  id: JourneyId;
  destination: string;
  /** 光の透ける薄い所、肉の厚い所、影、水、外からの光、外の空。 */
  thin: number;
  flesh: number;
  shade: number;
  water: number;
  glow: number;
  sky: number;
  /** つぼみの口の開き。0で閉じ、1で満開。 */
  open: number;
  fogDensity: number;
  dustTint: readonly [number, number, number];
  sunColor: number;
  sunIntensity: number;
  keyIntensity: number;
  bounceColor: number;
  bounceIntensity: number;
  hemiIntensity: number;
  exposure: number;
}

export interface JourneyStop {
  at: number;
  id: JourneyId;
  destination: string;
  look: Omit<JourneyLook, 'id' | 'destination'>;
}

export const JOURNEY_STOPS: readonly JourneyStop[] = [
  {
    at: 0,
    id: 'leaf',
    destination: 'OUTER LEAF / 01',
    look: {
      thin: 0xbfe6dc, flesh: 0x4f9a9c, shade: 0x123a5c, water: 0x08263c, glow: 0xf4ffe6, sky: 0xa9d8e0,
      open: 0, fogDensity: 0.0026, dustTint: [0.7, 1, 0.95], sunColor: 0xfff4dc, sunIntensity: 3.2, keyIntensity: 2.2, bounceColor: 0x7fd0e8, bounceIntensity: 1.3, hemiIntensity: 0.62, exposure: 0.98,
    },
  },
  {
    at: 0.22,
    id: 'dew',
    destination: 'DEW HOLLOW / 02',
    look: {
      thin: 0xc2dcf6, flesh: 0x4c86bc, shade: 0x142c66, water: 0x081e44, glow: 0xe8f6ff, sky: 0xa4c8ee,
      open: 0.05, fogDensity: 0.003, dustTint: [0.7, 0.9, 1], sunColor: 0xeaf6ff, sunIntensity: 3.1, keyIntensity: 2.3, bounceColor: 0x6fa8ff, bounceIntensity: 1.5, hemiIntensity: 0.66, exposure: 0.98,
    },
  },
  {
    at: 0.44,
    id: 'pods',
    destination: 'DRY PODS / 03',
    look: {
      thin: 0xe6e8c0, flesh: 0x7fa884, shade: 0x1c4652, water: 0x0a2c38, glow: 0xfff2c8, sky: 0xd4dcb8,
      open: 0.1, fogDensity: 0.0032, dustTint: [1, 0.95, 0.7], sunColor: 0xfff0c8, sunIntensity: 3.1, keyIntensity: 2.1, bounceColor: 0xa8d8c0, bounceIntensity: 1.2, hemiIntensity: 0.58, exposure: 0.97,
    },
  },
  {
    at: 0.68,
    id: 'pollen',
    destination: 'GOLD DUST / 04',
    look: {
      thin: 0xf8e6c4, flesh: 0xb4a688, shade: 0x38465e, water: 0x1a2c44, glow: 0xffe6b0, sky: 0xecd8b4,
      open: 0.18, fogDensity: 0.0034, dustTint: [1, 0.86, 0.6], sunColor: 0xffe8c0, sunIntensity: 3.2, keyIntensity: 2.2, bounceColor: 0xc8c0d0, bounceIntensity: 1.3, hemiIntensity: 0.62, exposure: 0.98,
    },
  },
  {
    at: 1,
    id: 'bloom',
    destination: 'IN BLOOM / 05',
    look: {
      thin: 0xf8f2ec, flesh: 0x8fbcc8, shade: 0x2a5078, water: 0x0e3350, glow: 0xfff2d4, sky: 0xbfdcee,
      open: 0.34, fogDensity: 0.0024, dustTint: [1, 0.95, 0.85], sunColor: 0xfff6e4, sunIntensity: 3.7, keyIntensity: 2.4, bounceColor: 0x9fd0ff, bounceIntensity: 1.3, hemiIntensity: 0.64, exposure: 0.98,
    },
  },
];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpHex(a: number, b: number, t: number): number {
  const channel = (shift: number): number => Math.round(lerp((a >> shift) & 255, (b >> shift) & 255, t)) << shift;
  return channel(16) | channel(8) | channel(0);
}

const COLOR_KEYS = ['thin', 'flesh', 'shade', 'water', 'glow', 'sky', 'sunColor', 'bounceColor'] as const;
const NUMBER_KEYS = ['open', 'fogDensity', 'sunIntensity', 'keyIntensity', 'bounceIntensity', 'hemiIntensity', 'exposure'] as const;

/** 飛行進行度0〜1から、今の区間の見た目を取り出す。区間の境は滑らかに混ぜる。 */
export function sampleJourney(progress: number): JourneyLook {
  const t = Math.min(1, Math.max(0, progress));
  const stops = JOURNEY_STOPS;
  let index = 0;
  while (index < stops.length - 2 && t >= stops[index + 1].at) index += 1;
  const from = stops[index];
  const to = stops[index + 1];
  const linear = (t - from.at) / (to.at - from.at);
  const mix = linear * linear * (3 - 2 * linear);
  const named = mix < 0.5 ? from : to;
  const look = { ...from.look, id: named.id, destination: named.destination };
  for (const key of COLOR_KEYS) look[key] = lerpHex(from.look[key], to.look[key], mix);
  for (const key of NUMBER_KEYS) look[key] = lerp(from.look[key], to.look[key], mix);
  const [red, green, blue] = from.look.dustTint.map((value, channel) => lerp(value, to.look.dustTint[channel], mix));
  return { ...look, dustTint: [red, green, blue] };
}
