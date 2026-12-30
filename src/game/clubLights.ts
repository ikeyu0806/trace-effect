/** クラブ照明のレーザーの動き。拍だけから決まる純粋な計算で、描画はfx/ClubLasersが持つ。 */
export const LASER_RIGS = 5;
export const BEAMS_PER_RIG = 4;
const PATTERN_BEATS = 16;
const PATTERN_COUNT = 3;

export interface BeamPose {
  /** rigの基準方向からの角度（rad）。 */
  angle: number;
  /** 明るさ（0〜1）。拍の間も消灯はさせない。 */
  gain: number;
}

const easeOut = (t: number): number => 1 - (1 - Math.min(1, t)) ** 3;
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** 拍ごとの目標角。隣のrigとは逆へ振る。 */
function swing(beatIndex: number, side: number): number {
  return [-0.42, 0.18, 0.42, -0.18][((beatIndex % 4) + 4) % 4] * side;
}

function patternAngle(pattern: number, beat: number, rig: number, beam: number): number {
  const offset = beam - (BEAMS_PER_RIG - 1) / 2;
  const side = rig % 2 === 0 ? 1 : -1;
  const index = Math.floor(beat);
  const phase = beat - index;
  switch (pattern) {
    case 0: // 4拍で1往復の大きな首振り
      return offset * 0.16 + Math.sin((beat * Math.PI) / 4) * 0.45 * side;
    case 1: // 拍ごとに次の角度へ素早く動いて止まる
      return offset * 0.2 + mix(swing(index - 1, side), swing(index, side), easeOut(phase * 2.4));
    default: // 扇が2拍で開き、2拍で閉じる
      return offset * (0.24 - Math.cos((beat * Math.PI) / 2) * 0.17) + Math.sin((beat * Math.PI) / 16) * 0.2 * side;
  }
}

export function beamPose(beat: number, pulse: number, rig: number, beam: number): BeamPose {
  const phrase = Math.floor(beat / PATTERN_BEATS);
  const pattern = phrase % PATTERN_COUNT;
  let angle = patternAngle(pattern, beat, rig, beam);
  // 振り付けの切り替わりは1拍かけてつなぐ。
  const intoPhrase = beat - phrase * PATTERN_BEATS;
  if (phrase > 0 && intoPhrase < 1) angle = mix(patternAngle((phrase - 1) % PATTERN_COUNT, beat, rig, beam), angle, easeOut(intoPhrase));
  return { angle, gain: Math.min(1, 0.34 + 0.66 * pulse) };
}
