/**
 * 曲・揺れ・レーザーが共有する拍の計算。時刻はすべてAudioContextの時計（曲の先頭からの秒）で受け取り、
 * frame時間は積算しない。128BPMなら、惑星までの道中がちょうど49小節になる。
 */
export const BPM = 128;
export const SECONDS_PER_BEAT = 60 / BPM;
export const BEATS_PER_BAR = 4;
export const STEPS_PER_BEAT = 4;
export const STEPS_PER_BAR = STEPS_PER_BEAT * BEATS_PER_BAR;
export const SECONDS_PER_STEP = SECONDS_PER_BEAT / STEPS_PER_BEAT;
/** 裏の16分を遅らせる割合。kickの乗る表の拍は動かさない。 */
const SWING = 0.14;

export type SectionId = 'intro' | 'groove' | 'break' | 'drop' | 'peak' | 'boss';
/** route=道中、hush=ボスの登場、boss=ボス戦、wake=起きた惑星。 */
export type Track = 'route' | 'hush' | 'boss' | 'wake';

export interface Section {
  id: SectionId;
  startBar: number;
  /** 揺れとレーザーの強さ（0〜1）。 */
  energy: number;
  kick: boolean;
  clap: boolean;
  bass: boolean;
  stab: boolean;
  arp: boolean;
  pad: boolean;
}

/** 道中の小節は、flight.tsの場所の切れ目に合わせる。 */
const ROUTE: readonly Section[] = [
  { id: 'intro', startBar: 0, energy: 0.55, kick: true, clap: false, bass: true, stab: false, arp: false, pad: false },
  { id: 'groove', startBar: 4, energy: 0.8, kick: true, clap: true, bass: true, stab: true, arp: false, pad: false },
  // 惑星へ近づく間と、氷の月へ向かう間は、太鼓を抜いて景色を見せる。
  { id: 'break', startBar: 10, energy: 0.3, kick: false, clap: false, bass: false, stab: true, arp: false, pad: true },
  { id: 'drop', startBar: 14, energy: 1, kick: true, clap: true, bass: true, stab: true, arp: true, pad: false },
  { id: 'break', startBar: 28, energy: 0.3, kick: false, clap: false, bass: false, stab: true, arp: false, pad: true },
  { id: 'peak', startBar: 33, energy: 1, kick: true, clap: true, bass: true, stab: true, arp: true, pad: true },
];

export const TRACKS: Record<Track, readonly Section[]> = {
  route: ROUTE,
  hush: [{ id: 'break', startBar: 0, energy: 0.3, kick: false, clap: false, bass: false, stab: false, arp: false, pad: true }],
  // 始めの2小節は太鼓と低音だけで詰め、そこから全部を重ねる。
  boss: [
    { id: 'boss', startBar: 0, energy: 0.9, kick: true, clap: false, bass: true, stab: false, arp: false, pad: true },
    { id: 'boss', startBar: 2, energy: 1, kick: true, clap: true, bass: true, stab: true, arp: true, pad: true },
  ],
  // 眠りが解けると、音が一つずつ戻ってくる。
  wake: [
    { id: 'break', startBar: 0, energy: 0.35, kick: false, clap: false, bass: false, stab: false, arp: false, pad: true },
    { id: 'break', startBar: 1, energy: 0.45, kick: false, clap: false, bass: false, stab: false, arp: true, pad: true },
    { id: 'groove', startBar: 3, energy: 0.6, kick: false, clap: false, bass: true, stab: true, arp: true, pad: true },
    { id: 'drop', startBar: 5, energy: 0.9, kick: true, clap: true, bass: true, stab: true, arp: true, pad: true },
  ],
};

export function sectionAt(bar: number, track: Track = 'route'): Section {
  const sections = TRACKS[track];
  let current = sections[0];
  for (const section of sections) if (bar >= section.startBar) current = section;
  return current;
}

export interface BeatPosition {
  /** 曲の先頭からの拍（小数）。 */
  beat: number;
  index: number;
  phase: number;
  bar: number;
}

export function beatAt(seconds: number): BeatPosition {
  const beat = Math.max(0, seconds) / SECONDS_PER_BEAT;
  const index = Math.floor(beat);
  return { beat, index, phase: beat - index, bar: Math.floor(index / BEATS_PER_BAR) };
}

/** kickの音量に沿う山。拍の頭から約25msで立ち上がり、次の拍までに消える。 */
export function beatPulse(phase: number): number {
  const seconds = phase * SECONDS_PER_BEAT;
  const attack = Math.min(1, seconds / 0.025);
  return attack * Math.exp(-Math.max(0, seconds - 0.025) * 8) * Math.min(1, (1 - phase) * 6);
}

export function stepTime(step: number): number {
  return (step + (step % 2 === 1 ? SWING : 0)) * SECONDS_PER_STEP;
}

/**
 * 先読み範囲で鳴らすstepを返す。処理落ちで過ぎたstepは、まとめて鳴らさず飛ばす。
 */
export function stepsToSchedule(nextStep: number, now: number, lookahead: number): { steps: number[]; nextStep: number } {
  const steps: number[] = [];
  let step = nextStep;
  while (stepTime(step) < now + lookahead) {
    if (stepTime(step) >= now) steps.push(step);
    step += 1;
  }
  return { steps, nextStep: step };
}

export interface GrooveFrame extends BeatPosition {
  /** 曲が進んでいる間だけtrue。 */
  active: boolean;
  energy: number;
  /** 区間の強さとkickの有無を掛けた、拍の山（0〜1）。 */
  pulse: number;
}

export const SILENT_GROOVE: GrooveFrame = { active: false, beat: 0, index: 0, phase: 0, bar: 0, energy: 0, pulse: 0 };

export function grooveAt(seconds: number, track: Track = 'route'): GrooveFrame {
  const position = beatAt(seconds);
  const section = sectionAt(position.bar, track);
  const accent = position.index % BEATS_PER_BAR === 0 ? 1 : 0.82;
  const pulse = section.kick ? beatPulse(position.phase) * accent * section.energy : 0;
  return { ...position, active: true, energy: section.energy, pulse };
}
