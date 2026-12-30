/**
 * 曲・揺れ・レーザーが共有する拍の計算。時刻はすべてAudioContextの時計（曲の先頭からの秒）で受け取り、
 * frame時間は積算しない。128BPMなら90秒の飛行がちょうど48小節になる。
 */
export const BPM = 128;
export const SECONDS_PER_BEAT = 60 / BPM;
export const BEATS_PER_BAR = 4;
export const STEPS_PER_BEAT = 4;
export const STEPS_PER_BAR = STEPS_PER_BEAT * BEATS_PER_BAR;
export const SECONDS_PER_STEP = SECONDS_PER_BEAT / STEPS_PER_BEAT;
/** 裏の16分を遅らせる割合。kickの乗る表の拍は動かさない。 */
const SWING = 0.14;

export type SectionId = 'intro' | 'groove' | 'break' | 'drop' | 'peak';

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

export const SECTIONS: readonly Section[] = [
  { id: 'intro', startBar: 0, energy: 0.55, kick: true, clap: false, bass: true, stab: false, arp: false, pad: false },
  { id: 'groove', startBar: 8, energy: 0.8, kick: true, clap: true, bass: true, stab: true, arp: false, pad: false },
  { id: 'break', startBar: 22, energy: 0.3, kick: false, clap: false, bass: false, stab: true, arp: false, pad: true },
  { id: 'drop', startBar: 26, energy: 1, kick: true, clap: true, bass: true, stab: true, arp: true, pad: false },
  { id: 'peak', startBar: 42, energy: 1, kick: true, clap: true, bass: true, stab: true, arp: true, pad: true },
];

export function sectionAt(bar: number): Section {
  let current = SECTIONS[0];
  for (const section of SECTIONS) if (bar >= section.startBar) current = section;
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

export function grooveAt(seconds: number): GrooveFrame {
  const position = beatAt(seconds);
  const section = sectionAt(position.bar);
  const accent = position.index % BEATS_PER_BAR === 0 ? 1 : 0.82;
  const pulse = section.kick ? beatPulse(position.phase) * accent * section.energy : 0;
  return { ...position, active: true, energy: section.energy, pulse };
}
